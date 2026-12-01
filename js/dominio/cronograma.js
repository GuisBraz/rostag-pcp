/* ---------------------------------------------------------------------------
   Cronograma — o encadeamento das tarefas do PCP.
   Uma tarefa começa quando a anterior termina. Se uma atrasa, as seguintes
   andam junto; a data prevista é sempre recalculada, nunca gravada.
--------------------------------------------------------------------------- */
import { prefs } from '../nucleo/prefs.js';
import { hoje, addDias, difDias, fds } from '../nucleo/fmt.js';
import { SIT_ORDEM } from './constantes.js';

const GUARDA = 40000;   // trava contra laço infinito com dados corrompidos

function contaFimDeSemana() { return prefs.fimDeSemana === 'sim'; }

// Dia que não produz: fim de semana (quando configurado) ou projeto parado.
function morto(d, pausas) {
  if (!contaFimDeSemana() && fds(d)) return true;
  if (!pausas || !pausas.length) return false;
  const h = hoje();
  return pausas.some(function (p) { return d >= p.inicio && d <= (p.fim || h); });
}
export function proximoUtil(d, pausas) {
  let guarda = 0;
  while (morto(d, pausas) && guarda++ < GUARDA) d = addDias(d, 1);
  return d;
}
// avança n dias produtivos a partir de d
export function avancar(d, n, pausas) {
  let atual = proximoUtil(d, pausas), i = 0, guarda = 0;
  while (i < n && guarda++ < GUARDA) { atual = addDias(atual, 1); if (!morto(atual, pausas)) i++; }
  return atual;
}
export function duracaoUtil(a, b, pausas) {
  let n = 0, d = a, guarda = 0;
  while (d <= b && guarda++ < GUARDA) { if (!morto(d, pausas)) n++; d = addDias(d, 1); }
  return n;
}

function situacao(item, fim, inicio, h, alerta, parado) {
  if (item.done) return 'concluida';
  if (parado) return 'parada';
  if (fim < h) return 'atrasada';
  if (fim <= addDias(h, alerta)) return 'chegando';
  if (inicio <= h) return 'andamento';
  return 'planejada';
}

const ehData = function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); };
// Tarefa com data escolhida pelo técnico: tem o campo "prev" (data ou null =
// ainda sem data). Tarefa antiga (de antes das datas manuais) não tem o campo
// e mostra a data do encadeamento antigo até o técnico mexer no checklist.
export function manual(item) { return !!item && Object.prototype.hasOwnProperty.call(item, 'prev'); }

// Encadeamento antigo (pela duração em dias): só para as tarefas antigas.
function encadeado(p, pausas) {
  let fimAnterior = null;
  return (p.checklist || []).map(function (item) {
    const dias = Math.max(0, Number(item.dias) || 0);
    let inicio, fim;
    if (!item.done && ehData(item.fixo)) {
      inicio = proximoUtil(fimAnterior ? addDias(fimAnterior, 1) : p.pcpInicio, pausas);
      fim = item.fixo < inicio ? inicio : item.fixo;
    } else if (dias === 0) {
      inicio = fim = fimAnterior || proximoUtil(p.pcpInicio, pausas);
    } else {
      inicio = proximoUtil(fimAnterior ? addDias(fimAnterior, 1) : p.pcpInicio, pausas);
      fim = avancar(inicio, dias - 1, pausas);
    }
    if (item.done && item.doneAt) fim = item.doneAt;
    fimAnterior = fim;
    return fim;
  });
}

// Devolve o cronograma calculado do projeto, sem alterar os dados gravados.
// A data de cada tarefa é a que o técnico escolheu ("prev"); "SC chapas" fica
// sempre na Emissão de SC MP do cadastro (📌, "fixo"); a concluída, na data
// em que foi feita. O início de uma tarefa é o dia seguinte à anterior com
// data (ou o início do PCP), só para os desenhos.
export function recalcular(p) {
  const h = hoje();
  const alerta = Number(prefs.alertaTarefa) || 2;
  const pausas = p.paralisacoes || [];
  const lista = p.checklist || [];
  const antigo = p.pcpInicio && lista.some(function (i) { return !manual(i); }) ? encadeado(p, pausas) : [];
  let fimAnterior = null;
  const itens = lista.map(function (item, idx) {
    const fixo = !item.done && ehData(item.fixo) ? item.fixo : null;
    let fim = item.done && item.doneAt ? item.doneAt
      : fixo || (manual(item) ? (ehData(item.prev) ? item.prev : null) : (antigo[idx] || null));
    let inicio = null;
    if (fim) {
      inicio = fimAnterior && fimAnterior < fim ? proximoUtil(addDias(fimAnterior, 1), pausas) : (p.pcpInicio && p.pcpInicio < fim ? proximoUtil(p.pcpInicio, pausas) : fim);
      if (inicio > fim) inicio = fim;
      fimAnterior = fim;
    }
    return {
      idx: idx, t: item.t, dias: fim && inicio ? duracaoUtil(inicio, fim, pausas) : 0, done: !!item.done, doneAt: item.doneAt || null, fixo: fixo,
      inicio: inicio, fim: fim, semData: !fim,
      situacao: !fim ? (item.done ? 'concluida' : (p.status === 'paralisado' && p.pcpInicio ? 'parada' : 'planejada'))
        : situacao(item, fim, inicio, h, alerta, p.status === 'paralisado'),
      atrasoDias: (fim && !item.done && fim < h) ? difDias(fim, h) : 0
    };
  });
  const datas = itens.map(function (i) { return i.fim; }).filter(Boolean).sort();
  const fimPrevisto = datas.length ? datas[datas.length - 1] : null;
  const concluido = itens.length > 0 && itens.every(function (i) { return i.done; });
  const comeco = p.pcpInicio || datas[0] || null;
  return {
    itens: itens,
    fimPrevisto: fimPrevisto,
    concluido: concluido,
    semData: itens.filter(function (i) { return i.semData && !i.done; }).length,
    estouro: (p.pcpFim && fimPrevisto && fimPrevisto > p.pcpFim) ? difDias(p.pcpFim, fimPrevisto) : 0,
    duracaoTotal: comeco && fimPrevisto && comeco <= fimPrevisto ? duracaoUtil(comeco, fimPrevisto, pausas) : 0,
    pausas: pausas,
    proxima: itens.find(function (i) { return !i.done; }) || null
  };
}

// Tarefas antigas viram tarefas de data escolhida, com a data que mostravam
// (chamado antes de o técnico mexer no checklist, para nada mudar de lugar).
export function fixarDatasAntigas(p) {
  const lista = p.checklist || [];
  if (!lista.some(function (i) { return !manual(i); })) return;
  const c = recalcular(p);
  lista.forEach(function (item, k) {
    if (manual(item)) return;
    item.prev = item.done || ehData(item.fixo) ? null : (c.itens[k].fim || null);
  });
}

// O cálculo é puro (mesmo projeto + mesmas preferências + mesmo dia = mesmo
// resultado), então vale memorizar: o painel recalcula tudo a cada render.
// A chave é o próprio objeto: projeto alterado vira objeto novo ou é
// invalidado explicitamente.
let cache = new WeakMap(), chaveCache = '';
export function invalidar() { cache = new WeakMap(); }
export function calcular(p) {
  const k = hoje() + '|' + prefs.alertaTarefa + '|' + prefs.fimDeSemana;
  if (k !== chaveCache) { chaveCache = k; cache = new WeakMap(); }
  let v = cache.get(p);
  if (!v) { v = recalcular(p); cache.set(p, v); }
  return v;
}

// Pior situação entre as tarefas — é o que aparece na lista de projetos.
export function resumo(p) {
  const c = calcular(p);
  if (c.concluido) return { situacao: 'concluida', crono: c };
  const presentes = {};
  c.itens.forEach(function (i) { presentes[i.situacao] = (presentes[i.situacao] || 0) + 1; });
  const pior = SIT_ORDEM.find(function (s) { return presentes[s]; }) || 'planejada';
  return { situacao: pior, contagem: presentes, crono: c };
}
