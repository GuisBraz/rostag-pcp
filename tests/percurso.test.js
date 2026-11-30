import test from 'node:test';
import assert from 'node:assert/strict';
import * as Prog from '../js/dominio/programacao.js';

const forest = { id: 'fo', nome: 'Forest', area: 'usinagem', ativa: true, tipo: 'Mandrilhadora', fila: [] };
const ajust = { id: 'aj', nome: 'Ajustagem', area: 'usinagem', ativa: true, tipo: 'Ajustador', fila: [] };

test('OP sem recurso de máquina não entra em nenhuma máquina e aparece em "sem percurso"', () => {
  const semNada = { id: 'a', area: 'usinagem', status: 'aberta', numero: '1', projetoId: 'p' };
  const soExterno = { id: 'b', area: 'usinagem', status: 'aberta', numero: '2', projetoId: 'p', operacoes: [{ setor: 'SERVIÇO EXTERNO', horas: 2 }] };
  const ok = { id: 'c', area: 'usinagem', status: 'aberta', numero: '3', projetoId: 'p', operacoes: [{ setor: 'FOREST', horas: 5 }] };
  const ops = [semNada, soExterno, ok];
  assert.deepEqual(Prog.aguardandoNaMaquina(forest, ops, [forest, ajust], {}, 'usinagem').map((x) => x.op.id), ['c']);
  assert.deepEqual(Prog.aguardandoNaMaquina(ajust, ops, [forest, ajust], {}, 'usinagem').map((x) => x.op.id), []);
  const sem = Prog.semPercurso(ops, [forest, ajust], {}, 'usinagem');
  assert.deepEqual(sem.map((x) => [x.op.id, x.setores]), [['a', []], ['b', ['SERVIÇO EXTERNO']]]);
});

test('a ajustagem posta antes do fim da Forest espera e avisa o recurso anterior', () => {
  const o = { id: 'o', area: 'usinagem', status: 'aberta', numero: '02058501001', projetoId: 'p',
    operacoes: [{ setor: 'FOREST', horas: 4 }, { setor: 'AJUSTAGEM', horas: 1 }] };
  const ms = [Object.assign({}, forest, { fila: [{ opId: 'o', n: 0 }] }), Object.assign({}, ajust, { fila: [{ opId: 'o', n: 1 }] })];
  const ag = Prog.agendarTudo(ms, { o }, {}, {}, '2026-12-01T08:00');
  const aj = ag.aj[0];
  assert.equal(aj.espera, true);
  assert.equal(aj.anterior.n, 0);
  assert.equal(aj.anterior.fimDt, ag.fo[0].fimDt);
  assert.equal(aj.inicioDt >= ag.fo[0].fimDt, true);
  assert.equal(ag.fo[0].espera, false);
});
