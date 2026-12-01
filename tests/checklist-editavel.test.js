import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redistribuir, validarProcessos, processosDe } from '../js/dominio/projeto.js';
import * as Cronograma from '../js/dominio/cronograma.js';

// janela de 10 dias úteis: 2026-11-02 (seg) a 2026-11-13 (sex)
const proj = (lista) => ({ pcpInicio: '2026-11-02', pcpFim: '2026-11-13', paralisacoes: [], status: 'ativo',
  checklist: lista.map(([t, dias, done]) => ({ t, dias, done: !!done, doneAt: done ? '2026-11-03' : null })) });
const fim = (p) => Cronograma.recalcular(p).fimPrevisto;

test('incluir uma tarefa: as não feitas encolhem e o fim continua no fim do PCP', () => {
  const p = proj([['A', 5], ['B', 5]]);
  p.checklist.push({ t: 'C', dias: 5, done: false });
  assert.equal(redistribuir(p).ok, true);
  assert.equal(p.checklist.reduce((a, i) => a + i.dias, 0), 10);
  assert.equal(fim(p), '2026-11-13');
});

test('apagar devolve o tempo; tarefa feita não muda', () => {
  const p = proj([['A', 2, true], ['B', 3], ['C', 3]]);
  p.checklist.splice(2, 1);
  redistribuir(p);
  assert.equal(p.checklist[0].dias, 2);
  assert.ok(fim(p) <= '2026-11-13');
});

test('remarcar uma tarefa: ela fica com a duração nova e as outras se ajustam; se não cabe, avisa', () => {
  const p = proj([['A', 3], ['B', 3], ['C', 4]]);
  p.checklist[0].dias = 6;
  assert.equal(redistribuir(p, 0).ok, true);
  assert.equal(p.checklist[0].dias, 6);
  assert.equal(p.checklist[1].dias + p.checklist[2].dias, 4);
  p.checklist[0].dias = 9;
  const r = redistribuir(p, 0);
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'naoCabe');
});

test('processos: janela de produção sai do 1º início ao último fim; par incompleto e ordem errada barram', () => {
  const proc = { cald: { on: true, ini: '2026-12-01', fim: '2026-12-10' }, usi: { on: true, ini: '2026-12-05', fim: '2026-12-15' },
    pint: { on: false, ini: null, fim: null }, mont: { on: true, ini: null, fim: null } };
  const v = validarProcessos(proc, '2026-12-12');
  assert.equal(v.ok, true);
  assert.equal(v.prodInicio, '2026-12-01');
  assert.equal(v.prodFim, '2026-12-15');
  assert.equal(v.avisos.length, 1);    // usinagem termina depois da entrega
  assert.equal(validarProcessos({ ...proc, cald: { on: true, ini: '2026-12-01', fim: null } }).ok, false);
  assert.equal(validarProcessos({ ...proc, cald: { on: true, ini: '2026-12-10', fim: '2026-12-01' } }).ok, false);
  // projeto antigo: Cald + Usi com a janela de produção
  const velho = processosDe({ prodInicio: '2026-11-01', prodFim: '2026-11-20' });
  assert.equal(velho.cald.on && velho.usi.on && !velho.pint.on, true);
  assert.equal(velho.usi.fim, '2026-11-20');
});

import * as Prog from '../js/dominio/programacao.js';
test('carga máquina: operação finalizada sai da fila ativa e não volta para "aguardando"; registro velho é enxugado', () => {
  const o = { id: 'o1', area: 'usinagem', status: 'aberta', numero: '02100001001', projetoId: 'p', operacoes: [{ setor: 'TORNO', horas: 2 }, { setor: 'FRESA', horas: 3 }] };
  const m = { id: 'm1', nome: 'Taunos', area: 'usinagem', ativa: true, tipo: 'Torno', fila: [{ opId: 'o1', n: 0, horas: 2, feita: '2026-11-20T10:00' }] };
  const ag = Prog.agendarTudo([m], { o1: o }, {}, {}, '2026-11-23T08:00');
  assert.equal(ag.m1[0].concluida, true);
  // a operação 0 já está na fila (feita): não é oferecida de novo na máquina dela
  assert.equal(Prog.aguardandoNaMaquina(m, [o], [m], {}, 'usinagem').some((x) => x.operacao.n === 0), false);
  // OP encerrada pelo CQ: o registro antigo sai; o recente fica
  const aprovada = { ...o, status: 'aprovada', finalizadoEm: '2026-10-01T10:00' };
  assert.equal(Prog.enxugarFila([{ opId: 'o1', n: 0 }], { o1: aprovada }, '2026-10-24').length, 0);
  assert.equal(Prog.enxugarFila([{ opId: 'o1', n: 0, feita: '2026-11-20T10:00' }], { o1: aprovada }, '2026-10-24').length, 1);
  assert.equal(Prog.enxugarFila(m.fila, { o1: o }, '2026-12-31').length, 1);   // OP aberta: o registro fica
});

import { fixarScMp, processosDe as proc2, validarProcessos as valida2 } from '../js/dominio/projeto.js';
test('Emissão de SC MP fixa "SC chapas": as tarefas antes e depois se ajustam em volta', () => {
  const p = { pcpInicio: '2026-11-02', pcpFim: '2026-11-13', paralisacoes: [], status: 'ativo',
    checklist: ['Análise', 'Criar LM', 'SC chapas', 'Criar OP', 'Entregar'].map((t) => ({ t, dias: 2, done: false })) };
  assert.equal(fixarScMp(p, '2026-11-09'), true);
  assert.equal(redistribuir(p).ok, true);
  const c = Cronograma.recalcular(p);
  assert.equal(c.itens[2].fim, '2026-11-09');           // SC chapas termina na data fixa
  assert.ok(c.itens[1].fim < '2026-11-09');             // as anteriores terminam antes
  assert.equal(c.fimPrevisto, '2026-11-13');            // e o resto fecha no fim do PCP
  fixarScMp(p, null);
  assert.equal(p.checklist[2].fixo, undefined);
});

test('processos: só Caldeiraria, Usinagem, Pintura e Montagem; projeto antigo com etapas vira uma janela só', () => {
  // gravado antes: Caldeiraria com etapas (sem janela própria), Ensaios e Decapagem ligados
  const antigo = { cald: { on: true, ini: null, fim: null, etapas: { montagem: { on: true, ini: '2026-12-01', fim: '2026-12-05' }, solda: { on: false }, acabamento: { on: true, ini: '2026-12-08', fim: '2026-12-10' } } },
    ens: { on: true, ini: '2026-12-11', fim: '2026-12-30' }, usi: { on: false }, pint: { on: false }, dec: { on: true, ini: '2026-12-11', fim: '2026-12-12' }, mont: { on: false } };
  const p = proc2({ processos: antigo });
  assert.deepEqual(Object.keys(p), ['cald', 'usi', 'pint', 'mont']);
  assert.deepEqual([p.cald.ini, p.cald.fim], ['2026-12-01', '2026-12-10']);
  assert.equal(p.cald.etapas, undefined);
  const v = valida2(p, '2026-12-20');
  assert.equal(v.ok, true);
  // Ensaios (até 30/12) não conta mais na janela de produção
  assert.deepEqual([v.prodInicio, v.prodFim], ['2026-12-01', '2026-12-10']);
  // Pintura começando antes do fim da Caldeiraria: aviso
  const comPint = { ...p, pint: { on: true, ini: '2026-12-09', fim: '2026-12-12' } };
  assert.equal(valida2(comPint, '2026-12-20').avisos.length, 1);
});

test('checklist: datas escolhidas pelo técnico; sem data não alarma; SC chapas fica na data do cadastro', () => {
  const p = { pcpInicio: '2026-11-02', pcpFim: '2026-11-13', paralisacoes: [], status: 'ativo',
    checklist: [{ t: 'Análise', dias: 0, done: false, prev: '2026-11-12' }, { t: 'Criar LM', dias: 0, done: false, prev: null },
      { t: 'SC chapas', dias: 0, done: false, prev: null, fixo: '2026-11-05' }, { t: 'Entregar', dias: 0, done: false, prev: '2026-11-20' }] };
  const c = Cronograma.recalcular(p);
  assert.equal(c.itens[0].fim, '2026-11-12');
  assert.equal(c.itens[1].fim, null);
  assert.equal(c.itens[1].situacao, 'planejada');
  // a tarefa anterior termina depois, mas o 📌 não se move
  assert.equal(c.itens[2].fim, '2026-11-05');
  assert.equal(c.fimPrevisto, '2026-11-20');
  assert.equal(c.semData, 1);
  // nada se redistribui com datas escolhidas
  assert.equal(redistribuir(p).ok, true);
  assert.equal(p.checklist[0].prev, '2026-11-12');
});

test('checklist antigo (encadeado) vira de datas escolhidas sem mudar nenhuma data', () => {
  const p = proj([['A', 2], ['B', 3], ['C', 1]]);
  const antes = Cronograma.recalcular(p).itens.map((i) => i.fim);
  Cronograma.fixarDatasAntigas(p);
  assert.equal(p.checklist.every(Cronograma.manual), true);
  assert.deepEqual(Cronograma.recalcular(p).itens.map((i) => i.fim), antes);
  // mudar uma não mexe nas outras
  p.checklist[1].prev = '2026-11-12';
  const depois = Cronograma.recalcular(p).itens.map((i) => i.fim);
  assert.deepEqual([depois[0], depois[2]], [antes[0], antes[2]]);
});

import { checklistNovo } from '../js/dominio/projeto.js';
test('projeto novo: tarefas sem data', () => {
  const l = checklistNovo(null);
  assert.ok(l.length > 0);
  assert.equal(l.every((i) => i.prev === null && Cronograma.manual(i)), true);
});

import { completarAno } from '../js/nucleo/fmt.js';
test('ano com 2 números vira 20xx', () => {
  assert.equal(completarAno('0026-12-02'), '2026-12-02');
  assert.equal(completarAno('0027-01-15'), '2027-01-15');
  assert.equal(completarAno('0005-03-01'), '2005-03-01');
  assert.equal(completarAno('2026-12-02'), '2026-12-02');
  assert.equal(completarAno('0202-12-02'), '0202-12-02');   // 3 números: fica como está
  assert.equal(completarAno(''), '');
});

import { migrarProjeto } from '../js/dominio/projeto.js';
test('a data fixa e a data escolhida sobrevivem à leitura do banco', () => {
  const p = migrarProjeto({ id: 'x', commessa: 'c', checklist: [{ t: 'SC chapas', dias: 2, done: false, fixo: '2026-12-10' },
    { t: 'A', dias: 0, done: false, prev: '2026-12-11' }, { t: 'B', dias: 0, done: false, prev: null }, { t: 'C', dias: 1, done: false }] });
  assert.equal(p.checklist[0].fixo, '2026-12-10');
  assert.equal(p.checklist[1].prev, '2026-12-11');
  assert.equal(p.checklist[2].prev, null);
  assert.equal(Cronograma.manual(p.checklist[3]), false);   // antiga continua antiga
});
