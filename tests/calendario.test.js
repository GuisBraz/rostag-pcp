import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cal from '../js/dominio/calendario.js';

const maq = (extra) => ({ id: 'm', area: 'usinagem', ...extra });

test('padrão: seg–sex 06–23 (1º + 2º turno), sábado 07–14, domingo fechado', () => {
  Cal.definir(null);
  assert.deepEqual(Cal.intervalos(maq(), '2026-11-30'), [[360, 1380]]);   // segunda
  assert.deepEqual(Cal.intervalos(maq(), '2026-12-05'), [[420, 840]]);    // sábado
  assert.deepEqual(Cal.intervalos(maq(), '2026-12-06'), []);              // domingo
  assert.equal(Cal.horasNoPeriodo(maq(), '2026-11-30', '2026-12-06'), 17 * 5 + 7);
});

test('3º turno que vira a noite, almoço descontado e exceções por data', () => {
  Cal.definir({ usinagem: {
    turnos: [{ id: 'a', nome: '1º', ini: '06:00', fim: '14:00', almIni: '11:00', almFim: '12:00' }, { id: 'c', nome: '3º', ini: '22:00', fim: '05:00' }],
    semana: { 1: ['a', 'c'], 2: ['a'] },
    excecoes: [{ data: '2026-12-06', turnos: ['a'] }, { data: '2026-12-01', turnos: [] }, { data: '2026-12-02', turnos: ['a'], ate: '18:00' }] } });
  // segunda: 06–11, 12–14 e 22–24; o 3º turno continua na terça de 0h às 5h
  assert.deepEqual(Cal.intervalos(maq(), '2026-11-30'), [[360, 660], [720, 840], [1320, 1440]]);
  // terça 01/12 está fechada (exceção), mas recebe o resto do 3º turno de segunda
  assert.deepEqual(Cal.intervalos(maq(), '2026-12-01'), [[0, 300]]);
  // domingo 06/12 com o 1º turno (dia extra); quarta 02/12 com hora extra até 18h
  assert.deepEqual(Cal.intervalos(maq(), '2026-12-06'), [[360, 660], [720, 840]]);
  assert.deepEqual(Cal.intervalos(maq(), '2026-12-02'), [[360, 660], [720, 1080]]);
  // máquina com calendário próprio
  const propria = maq({ id: 'p', calendario: { turnos: [{ id: 'x', ini: '08:00', fim: '12:00' }], semana: { 1: ['x'] } } });
  assert.deepEqual(Cal.intervalos(propria, '2026-11-30'), [[480, 720]]);
  Cal.definir(null);
});

test('cortes: calendário da caldeiraria com extensão até 22h', () => {
  Cal.definir(null);
  const corte = { id: 'k', area: 'caldeiraria', extras: { '2026-12-01': 'folga' } };
  assert.deepEqual(Cal.intervalos(corte, '2026-11-30'), [[420, 1020]]);
  assert.deepEqual(Cal.intervalos(corte, '2026-12-01'), []);
  assert.deepEqual(Cal.intervalos({ ...corte, extensao: true, id: 'k2' }, '2026-11-30'), [[420, 1320]]);
});
