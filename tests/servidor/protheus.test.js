// Protheus → OPs do PCP: regra das abas, horas, ligação com o projeto e o que gravar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { converter, planejar, horasOperacao, desenhoDa, maquinasFaltando } from '../../servidor/protheus/mapear.mjs';

const cfg = {
  maquinas: { '000300': 'SAN ROCCO', '000556': 'SAN ROCCO', '000353': 'TORNO TAUNOS', '00171': 'SERRA' },
  terceiros: { '000600': 'Montagem', '000601': 'Solda', '000602': 'Acabamento' }
};
const op = (n, clvl, extra) => Object.assign({ op: n, produto: '8000016140', qtd: 3, um: 'PC', emissao: '20261130', datpri: '20261130', datprf: '20261212', datrf: ' ', clvl, desc: 'DES. 545-03-01-01', especif: 'EIXO DE ACO' }, extra);
const oper = (n, operac, recurso, tempad, extra) => Object.assign({ op: n, operac, recurso, tempad, lotepad: 1, setup: 0.15, tpoper: '1' }, extra);
const entrada = {
  ops: [op('02139501001', '2026-004'), op('02139601001', '2026-004'), op('02139701001', '2026-004'), op('02139801001', ' '), op('02139901001', '2025-999')],
  operacoes: [
    // 1: usinagem (SAN ROCCO + TORNO TAUNOS)
    oper('02139501001', '02', '000353', 0.5), oper('02139501001', '01', '000300', 0.1),
    // 2: tem terceiros → caldeiraria, mesmo com máquina
    oper('02139601001', '01', '000300', 0.1), oper('02139601001', '02', '000601', 2),
    // 3: nenhum recurso da lista → ignorada (a consulta já filtra, mas a regra garante)
    // 4: sem commessa; 5: commessa sem projeto
    oper('02139801001', '01', '000300', 0.1), oper('02139901001', '01', '00171', 0.1)
  ],
  excluidas: ['021400', '02139001001']
};
const projetos = [{ id: 'p1', commessa: '2026-004', cliente: 'Cli', descricao: 'Skid', gpUid: 'gp1', responsavelUid: 'tec1', status: 'ativo' }];

test('horas da operação: setup + tempo × qtd ÷ lote; tempo fixo; lote zero vale 1', () => {
  assert.equal(horasOperacao({ setup: 0.15, tempad: 0.1, lotepad: 1, tpoper: '1' }, 36), 3.75);
  assert.equal(horasOperacao({ setup: 0.15, tempad: 2, lotepad: 10, tpoper: '1' }, 5), 1.15);
  assert.equal(horasOperacao({ setup: 1, tempad: 2, lotepad: 1, tpoper: '2' }, 50), 3);
  assert.equal(horasOperacao({ setup: 0, tempad: '0,5', lotepad: 0, tpoper: '1' }, 2), 1);
});

test('desenho tirado da descrição', () => {
  assert.equal(desenhoDa('DES. 545-03-01-01'), '545-03-01-01');
  assert.equal(desenhoDa('DES.B4820MX00530 REV.5'), 'B4820MX00530 REV.5');
  assert.equal(desenhoDa('CALÇOS DE CH. ASTM-A36'), 'CALÇOS DE CH. ASTM-A36');
});

test('regra das abas: terceiros → Carga Fábrica; máquina → Carga Máquina; o resto fica de fora', () => {
  const r = converter(entrada, cfg);
  const por = Object.fromEntries(r.ops.map((o) => [o.numero, o]));
  assert.equal(por['02139501001'].area, 'usinagem');
  assert.deepEqual(por['02139501001'].operacoes.map((x) => [x.n, x.setor, x.horas]), [['01', 'SAN ROCCO', 0.45], ['02', 'TORNO TAUNOS', 1.65]]);
  assert.equal(por['02139601001'].area, 'caldeiraria');
  assert.deepEqual(por['02139601001'].operacoes.map((x) => [x.setor, x.etapa, x.horas]), [['TERCEIROS SOLDA', 'Solda', 6.15]]);
  assert.equal(por['02139701001'], undefined);
  assert.equal(r.ignoradas, 1);
  assert.equal(por['02139501001'].campos.descricaoEspec, 'EIXO DE ACO');
  assert.equal(por['02139501001'].campos.fimPrev, '2026-12-12');
  assert.equal(por['02139501001'].campos.encerrada, null);
});

test('plano: cria as do projeto, guarda as sem projeto e sem commessa, e só regrava o que mudou', () => {
  const lidas = converter(entrada, cfg);
  const p1 = planejar(lidas, projetos, [], '2026-12-01T10:00');
  assert.equal(p1.criar.length, 2);
  assert.deepEqual(p1.semProjeto, [{ commessa: '2025-999', ops: 1 }]);
  assert.equal(p1.semCommessa, 1);
  assert.deepEqual(p1.porArea, { caldeiraria: 1, usinagem: 1 });
  const nova = p1.criar.find((c) => c.dados.numero === '02139501001').dados;
  assert.deepEqual([nova.projetoId, nova.gpUid, nova.tecnicoUid, nova.origem, nova.status, nova.produto], ['p1', 'gp1', 'tec1', 'protheus', 'aberta', '8000016140']);
  // segunda leitura igual: nada a gravar
  const existentes = p1.criar.map((c) => Object.assign({ id: c.id }, c.dados));
  assert.equal(planejar(lidas, projetos, existentes, '2026-12-01T10:05').atualizar.length, 0);
  // quantidade mudou no Protheus: atualiza só aquela, sem mexer na programação
  const outra = converter({ ...entrada, ops: entrada.ops.map((o) => (o.op === '02139501001' ? { ...o, qtd: 6 } : o)) }, cfg);
  const p3 = planejar(outra, projetos, existentes.map((e) => ({ ...e, maquinaId: 'm1' })), '2026-12-01T10:10');
  assert.equal(p3.atualizar.length, 1);
  assert.equal(p3.atualizar[0].dados.qtd, 6);
  assert.equal('maquinaId' in p3.atualizar[0].dados, false);
});

test('OP que já veio da planilha: reconhecida pelo número, a descrição da planilha fica', () => {
  const lidas = converter(entrada, cfg);
  const daPlanilha = [{ id: 'p1__usinagem__D1__1', projetoId: 'p1', area: 'usinagem', numero: '021395', descricao: 'CHAPA BASE', desenho: 'D1', origem: 'planilha', status: 'aberta' }];
  const p = planejar(lidas, projetos, daPlanilha, 'agora');
  const a = p.atualizar.find((x) => x.id === 'p1__usinagem__D1__1');
  assert.ok(a);
  assert.equal(a.dados.descricao, undefined);
  assert.equal(a.dados.descricaoEspec, 'EIXO DE ACO');
  assert.equal(p.criar.some((c) => c.dados.numero === '02139501001'), false);
});

test('apagada no Protheus: fica no PCP, marcada uma vez', () => {
  const lidas = converter(entrada, cfg);
  const ex = [{ id: 'x', projetoId: 'p1', area: 'usinagem', numero: '02140001001', pth: { h: 'a', excluida: false } }];
  const p = planejar(lidas, projetos, ex, 'agora');
  assert.equal(p.atualizar.find((a) => a.id === 'x').dados.pth.excluida, true);
  assert.equal(planejar(lidas, projetos, [{ ...ex[0], pth: { excluida: true } }], 'agora').atualizar.some((a) => a.id === 'x'), false);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Banco } from '../../servidor/banco.mjs';
import { Motor } from '../../servidor/motor.mjs';
import { lerUmaVez } from '../../servidor/protheus/integrador.mjs';
test('leitura completa: grava OPs, máquinas e a situação; erro de leitura fica registrado', async () => {
  const banco = new Banco(':memory:');
  const motor = new Motor(banco);
  const adm = { admin: true };
  motor.gravar(adm, { escritas: [
    { tipo: 'set', caminho: 'equipes/eq1', dados: { nome: 'SOFIR' } },
    { tipo: 'set', caminho: 'equipes/eq1/projetos/p1', dados: projetos[0] }
  ] });
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'pcp-pth-'));
  const arq = path.join(pasta, 'protheus.json');
  fs.writeFileSync(arq, JSON.stringify(Object.assign({ filial: '01', desde: '20261101' }, cfg)));
  const s = await lerUmaVez({ motor, banco, arqConfig: arq, ler: async () => entrada, agora: '2026-12-01T10:00:00' });
  assert.equal(s.ok, true);
  // 2025-999 não tinha projeto: o leitor cria o projeto e a OP entra nele
  assert.deepEqual([s.criadas, s.caldeiraria, s.usinagem, s.semCommessa, s.projetosCriados, s.semProjeto.length], [3, 1, 2, 1, 1, 0]);
  assert.equal(banco.listar('equipes/eq1/ops').length, 3);
  const novo = banco.ler('equipes/eq1/projetos/pth-2025999').dados;
  assert.deepEqual([novo.commessa, novo.origem, novo.gpUid, novo.cronogramaDefinido, novo.entrega, novo.status], ['2025-999', 'protheus', null, false, '2026-12-12', 'ativo']);
  assert.ok(novo.checklist.length > 0 && novo.checklist.every((i) => i.prev === null));
  assert.deepEqual(banco.listar('equipes/eq1/maquinas').map(([, r]) => r.dados.nome).sort(), ['SAN ROCCO', 'SERRA', 'TORNO TAUNOS']);
  assert.equal(banco.ler('equipes/eq1/config/protheus').dados.ultimaOk, '2026-12-01T10:00:00');
  // segunda leitura igual: nada novo
  const s2 = await lerUmaVez({ motor, banco, arqConfig: arq, ler: async () => entrada, agora: '2026-12-01T10:05:00' });
  assert.deepEqual([s2.criadas, s2.atualizadas], [0, 0]);
  // falha (rede, senha): situação com o erro e a última leitura boa preservada
  const s3 = await lerUmaVez({ motor, banco, arqConfig: arq, ler: async () => { throw new Error('Login failed'); }, agora: '2026-12-01T10:10:00' });
  assert.equal(s3.ok, false);
  assert.match(s3.erro, /Login failed/);
  assert.equal(s3.ultimaOk, '2026-12-01T10:05:00');
  banco.fechar();
  fs.rmSync(pasta, { recursive: true, force: true });
});

test('projeto criado só para commessa que não existe; concluído não é recriado', () => {
  const lidas = converter(entrada, cfg);
  const p = planejar(lidas, projetos, [], '2026-12-01T10:00', { criarProjetos: true });
  assert.deepEqual(p.projetosNovos.map((x) => x.dados.commessa), ['2025-999']);
  assert.equal(p.criar.find((c) => c.dados.numero === '02139901001').dados.projetoId, 'pth-2025999');
  const fechado = [{ id: 'pz', commessa: '2025-999', status: 'concluido' }];
  const q = planejar(lidas, projetos.concat(fechado), [], 'agora', { criarProjetos: true });
  assert.equal(q.projetosNovos.length, 0);
  assert.deepEqual(q.semProjeto, [{ commessa: '2025-999', ops: 1 }]);
});

test('máquinas da lista que faltam são criadas uma vez, pelo nome', () => {
  const f = maquinasFaltando(cfg, [{ id: 'a', nome: 'San Rocco' }], 'agora');
  assert.deepEqual(f.map((m) => m.dados.nome).sort(), ['SERRA', 'TORNO TAUNOS']);
  assert.equal(f[0].dados.area, 'usinagem');
});
