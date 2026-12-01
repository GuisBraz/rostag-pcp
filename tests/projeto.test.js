import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prefs } from '../js/nucleo/prefs.js';
import { hoje, addDias } from '../js/nucleo/fmt.js';
import * as Projeto from '../js/dominio/projeto.js';
import { CHECKLIST_PADRAO } from '../js/dominio/constantes.js';

prefs.idioma = 'pt';
const base = { commessa: '2026-001', descricao: 'Teste', pcpInicio: '2026-01-05', pcpFim: '2026-01-30', entrega: '2026-02-27' };
function com(extra) { return Object.assign({}, base, extra); }

test('status: marcado à mão vence a data; senão vem da entrega', () => {
  assert.equal(Projeto.status({ status: 'cancelado', entrega: '2000-01-01' }), 'cancelado');
  assert.equal(Projeto.status({ status: 'paralisado', entrega: '2000-01-01' }), 'paralisado');
  assert.equal(Projeto.status({ status: 'ativo', entrega: addDias(hoje(), -1) }), 'atrasado');
  assert.equal(Projeto.status({ status: 'ativo', entrega: hoje() }), 'andamento');
});

test('validar: obrigatórios, ordem das datas e commessa repetida', () => {
  assert.ok(Projeto.validar(base, [], null).ok);
  const sem = Projeto.validar(com({ descricao: '' }), [], null);
  assert.equal(sem.ok, false);
  assert.deepEqual(sem.campos, ['descricao']);
  assert.equal(Projeto.validar(com({ pcpFim: '2026-01-01' }), [], null).ok, false);
  assert.equal(Projeto.validar(com({ pcpInicio: '2026-02-31' }), [], null).ok, false);
  const existentes = [{ id: 'a', commessa: ' 2026-001 ' }];
  assert.equal(Projeto.validar(base, existentes, null).ok, false);
  assert.ok(Projeto.validar(base, existentes, 'a').ok, 'editando o próprio projeto não acusa duplicado');
});

test('cronograma macro: datas opcionais na criação, PCP em par, produção independente do PCP', () => {
  const semDatas = { commessa: '2026-002', descricao: 'Novo', entrega: '2026-03-01' };
  assert.ok(Projeto.validar(semDatas, [], null).ok, 'gerente cria sem cronograma');
  assert.equal(Projeto.validar(Object.assign({}, semDatas, { pcpInicio: '2026-01-05' }), [], null).ok, false);
  // a produção não é atrelada ao PCP: o GP escolhe; só não termina antes de começar
  assert.ok(Projeto.validar(com({ prodInicio: '2026-01-10', prodFim: '2026-01-20' }), [], null).ok, 'produção pode sobrepor o PCP');
  assert.equal(Projeto.validar(com({ prodInicio: '2026-02-10', prodFim: '2026-02-01' }), [], null).ok, false, 'fim antes do início da produção');
  assert.ok(Projeto.validar(com({ prodFim: '2026-02-20' }), [], null).ok);
});

test('cronograma macro: passar da entrega só avisa', () => {
  const r = Projeto.validar(com({ prodFim: '2026-03-10' }), [], null);
  assert.ok(r.ok);
  assert.equal(r.avisos.length, 1);
  const r2 = Projeto.validar(com({ entrega: '2026-01-10' }), [], null);
  assert.ok(r2.ok);
  assert.equal(r2.avisos.length, 1);
});

test('aguardando cronograma e situação do PCP', () => {
  const novo = Projeto.migrarProjeto({ id: 'n', cronogramaDefinido: false, entrega: '2026-12-01', checklist: [] });
  assert.equal(novo.pcpInicio, null);
  assert.ok(Projeto.aguardandoCronograma(novo));
  assert.equal(Projeto.situacaoPcp(novo), 'aguardando');
  const antigo = Projeto.migrarProjeto({ id: 'a', pcpInicio: '2026-01-05', pcpFim: '2026-01-30', entrega: '2026-02-27' });
  assert.equal(Projeto.aguardandoCronograma(antigo), false, 'projeto de antes continua liberado');
});

test('reprogramação fica no histórico com quem mudou', () => {
  const p = Projeto.migrarProjeto({ id: 'r', pcpInicio: '2026-01-05', pcpFim: '2026-01-30', prodFim: '2026-02-20', entrega: '2026-02-27' });
  const mudou = Projeto.registrarReprogramacao(p, { pcpFim: '2026-02-03', prodFim: '2026-02-20' }, 'Ana');
  assert.deepEqual(mudou, ['pcpFim']);
  assert.equal(p.reagendamentos.length, 1);
  assert.equal(p.reagendamentos[0].por, 'Ana');
  assert.equal(p.reagendamentos[0].de, '2026-01-30');
});

test('distribui os dias úteis do PCP entre tarefas ainda zeradas', () => {
  const p = { pcpInicio: '2026-01-05', pcpFim: '2026-01-16', checklist: [{ dias: 0 }, { dias: 0 }, { dias: 0 }] };
  assert.ok(Projeto.distribuirTarefas(p));
  assert.equal(p.checklist.reduce((s, i) => s + i.dias, 0), 10);   // 2 semanas úteis
  assert.equal(Projeto.distribuirTarefas({ pcpInicio: '2026-01-05', pcpFim: '2026-01-16', checklist: [{ dias: 3 }] }), false);
});

test('validar: limite de tamanho dos textos', () => {
  assert.equal(Projeto.validar(com({ descricao: 'x'.repeat(200) }), [], null).ok, false);
});

test('migrarProjeto converte schema antigo (início + prazo)', () => {
  const p = Projeto.migrarProjeto({ id: 'old', commessa: 1, inicio: '2025-03-01', prazo: '2025-04-01', status: 'xyz', setor: 'A' });
  assert.equal(p.commessa, '1');
  assert.equal(p.pcpInicio, '2025-03-01');
  assert.equal(p.pcpFim, '2025-04-01');
  assert.equal(p.entrega, '2025-04-01');
  assert.equal(p.status, 'ativo');
  assert.ok(!('setor' in p) && !('inicio' in p) && !('prazo' in p));
});

test('migrarProjeto corrige datas fora de ordem e lixo', () => {
  const p = Projeto.migrarProjeto({ id: 'x', pcpInicio: '2026-05-10', pcpFim: '2026-05-01', entrega: 'ontem',
    checklist: [{ t: 'a', dias: 500, done: 1, doneAt: 'nunca' }], paralisacoes: [{ inicio: 'x' }, { inicio: '2026-05-02' }] });
  assert.equal(p.pcpFim, '2026-05-10');
  assert.equal(p.entrega, '2026-05-10');
  assert.equal(p.checklist[0].dias, 90);
  assert.equal(p.checklist[0].done, true);
  assert.equal(p.checklist[0].doneAt, null);
  assert.equal(p.paralisacoes.length, 1);
});

test('migrarProjeto troca id inválido por um novo', () => {
  assert.match(Projeto.migrarProjeto({ id: '../../x"' }).id, /^p_/);
});

test('cancelado no schema 3 ganha a paralisação que o fluxo atual exige', () => {
  const p = Projeto.migrarProjeto({ id: 'c', status: 'cancelado', canceladoEm: '2025-06-01', pcpInicio: '2025-01-01', entrega: '2025-07-01' });
  assert.equal(p.paralisacoes.length, 1);
  assert.equal(p.canceladoEm, '2025-06-01');
});

test('progresso, paralisação e ciclo', () => {
  assert.equal(Projeto.progresso({ checklist: [{ done: true }, { done: false }, { done: true }, { done: true }] }), 75);
  assert.equal(Projeto.diasParadoAtual({ paralisacoes: [{ inicio: addDias(hoje(), -4), fim: null }] }), 4);
  assert.equal(Projeto.ciclo({ dataSolicitacao: '2026-01-01', concluidoEm: '2026-01-11' }), 10);
});

test('checklist novo tem as tarefas padrão zeradas', () => {
  const c = Projeto.checklistNovo();
  assert.equal(c.length, CHECKLIST_PADRAO.length);
  assert.ok(c.every((i) => i.dias === 0 && !i.done));
});

test('migrar aceita lista crua e backup exportado', () => {
  assert.equal(Projeto.migrar([{ id: 'a' }]).length, 1);
  assert.equal(Projeto.migrar({ schema: 4, projetos: [{ id: 'a' }, { id: 'b' }] }).length, 2);
  assert.throws(() => Projeto.migrar({ nada: true }));
});

test('checklist novo: dias divididos pelo peso, somando a janela do PCP', () => {
  const nomes = ['Análise de escopo', 'Criar lista de avanço', 'SC itens críticos', 'Criar LM', 'Aproveitamento de laminados', 'SC laminados',
    'Aproveitamento de chapas', 'SC chapas', 'Detalhamento de dobra (quando aplicável)', 'SC dobra (quando aplicável)',
    'Criar ordem de produção', 'Imprimir as OPs', 'Criar plano de pintura', 'Entregar os documentos'];
  const d20 = Projeto.dividirDias(nomes, 20);
  assert.equal(d20.reduce((a, b) => a + b, 0), 20);
  [1, 3, 6, 10].forEach(function (i) { assert.ok(d20[i] >= 2, nomes[i] + ' é pesada'); });
  assert.ok(d20.every(function (d) { return d >= 1; }));
  const d8 = Projeto.dividirDias(nomes, 8);           // menos dias que tarefas
  assert.equal(d8.reduce((a, b) => a + b, 0), 8);
  [1, 3, 6, 10].forEach(function (i) { assert.ok(d8[i] >= 1); });
  assert.equal(Projeto.dividirDias(nomes, 2).reduce((a, b) => a + b, 0), 2);
  assert.equal(Projeto.pesoTarefa('Criar LM'), 3);
  assert.equal(Projeto.pesoTarefa('SC laminados'), 1);
});

test('migrar checklist: mantém o que já foi feito e não mexe em PCP concluído', () => {
  const nomes = ['Análise de escopo', 'Criar lista de avanço', 'Criar LM', 'Entregar os documentos'];
  const p = { pcpInicio: '2026-11-02', pcpFim: '2026-11-13', paralisacoes: [], checklist: [
    { t: 'Análise de escopo e desenhos', dias: 2, done: true, doneAt: '2026-11-03', obs: 'ok', obsEm: 'x' },
    { t: 'Criar lista de materiais', dias: 2, done: false, doneAt: null, obs: '', obsEm: null },
    { t: 'Imprimir book em A3', dias: 2, done: true, doneAt: '2026-11-04', obs: '', obsEm: null }] };
  assert.equal(Projeto.migrarChecklist(p, nomes), true);
  assert.deepEqual(p.checklist.map((i) => i.t), nomes);
  assert.deepEqual([p.checklist[0].done, p.checklist[0].obs], [true, 'ok']);
  assert.equal(p.checklist[2].done, false);
  // a tarefa equivalente leva a data que já mostrava; a nova chega sem data
  assert.equal(p.checklist[2].prev, '2026-11-05');
  assert.equal(p.checklist[1].prev, null);
  assert.equal(Projeto.migrarChecklist(p, nomes), false);           // já está na lista nova
  const pronto = { pcpInicio: '2026-01-05', pcpFim: '2026-01-09', paralisacoes: [], checklist: [{ t: 'Velha', dias: 5, done: true, doneAt: '2026-01-09' }] };
  assert.equal(Projeto.migrarChecklist(pronto, nomes), false);
});
