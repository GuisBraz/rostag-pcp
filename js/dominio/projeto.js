/* ---------------------------------------------------------------------------
   Projeto — regras de negócio, sem DOM nem Firebase.
--------------------------------------------------------------------------- */
import { hoje, difDias, dataValida, br } from '../nucleo/fmt.js';
import { T } from '../i18n/index.js';
import * as Cronograma from './cronograma.js';
import { CHECKLIST_PADRAO, DIAS_MAX_TAREFA } from './constantes.js';
import * as Contratos from './contratos.js';

// Status do PROJETO: marcados à mão têm prioridade; o resto vem da entrega.
export function status(p) {
  if (p.status === 'cancelado') return 'cancelado';
  if (p.status === 'concluido') return 'concluido';
  if (p.status === 'paralisado') return 'paralisado';
  return p.entrega < hoje() ? 'atrasado' : 'andamento';
}
// "Aberto" = ainda dá trabalho. Paralisado conta como aberto.
export function aberto(p) { const s = status(p); return s !== 'concluido' && s !== 'cancelado'; }

// Pedido do GP aguardando a Gerência (paralisar ou cancelar o projeto).
export const PEDIDOS = ['paralisar', 'cancelar'];
export function pedidoPendente(p) { return p && p.pedido && PEDIDOS.indexOf(p.pedido.tipo) >= 0 ? p.pedido : null; }

// Paralisações: a última sem 'fim' é a que está correndo agora.
export function pausaAtual(p) {
  const ps = p.paralisacoes || [];
  const u = ps[ps.length - 1];
  return (u && !u.fim) ? u : null;
}
export function diasParadoAtual(p) {
  const a = pausaAtual(p);
  return a ? difDias(a.inicio, hoje()) : 0;
}
export function diasParadoTotal(p) {
  const h = hoje();
  return (p.paralisacoes || []).reduce(function (soma, x) { return soma + difDias(x.inicio, x.fim || h); }, 0);
}
export function progresso(p) {
  if (!p.checklist || !p.checklist.length) return 0;
  return Math.round(p.checklist.filter(function (i) { return i.done; }).length / p.checklist.length * 100);
}
export function ciclo(p) { return p.concluidoEm ? difDias(p.dataSolicitacao || p.pcpInicio, p.concluidoEm) : null; }
export function desvio(p) { return p.concluidoEm ? difDias(p.entrega, p.concluidoEm) : null; }
// Cronograma macro: PCP (início e fim) + fim da Produção. A Produção começa
// no fim do PCP. Projeto novo nasce sem datas, "aguardando cronograma", até
// o GP definir — e o técnico só passa a vê-lo depois disso.
export function temCronograma(p) { return !!(p.pcpInicio && p.pcpFim); }
export function aguardandoCronograma(p) { return !temCronograma(p) || p.cronogramaDefinido === false; }

// Situação do PCP: só faz sentido em projeto aberto.
export function situacaoPcp(p) {
  if (!aberto(p)) return 'concluida';
  if (aguardandoCronograma(p)) return 'aguardando';
  return Cronograma.resumo(p).situacao;
}

// PCP passou do fim com tarefa aberta (notificação 15).
export function pcpAtrasado(p) {
  return aberto(p) && temCronograma(p) && p.pcpFim < hoje() && !Cronograma.calcular(p).concluido;
}

const OBRIGATORIOS = [
  { campo: 'commessa', rot: 'fm.commessaN' },
  { campo: 'descricao', rot: 'fm.descricaoN' },
  { campo: 'entrega', rot: 'fm.entregaN' }
];
export const LIMITES = { commessa: 40, cliente: 80, descricao: 160, om: 40 };

// Fonte única de verdade: usada pelo formulário e pela importação.
// Datas do cronograma são opcionais na criação, mas vêm em conjunto.
export function validar(d, projetos, idEditando) {
  const faltando = OBRIGATORIOS.filter(function (o) { return !d[o.campo]; });
  if (faltando.length) {
    return { ok: false, campos: faltando.map(function (o) { return o.campo; }),
      msg: T('fm.faltou', faltando.map(function (o) { return T(o.rot); }).join(', ')) };
  }
  const datas = ['pcpInicio', 'pcpFim', 'prodInicio', 'prodFim', 'entrega', 'dataSolicitacao'].filter(function (c) { return d[c] && !dataValida(d[c]); });
  if (datas.length) return { ok: false, campos: datas, msg: T('fm.errData') };
  const longos = Object.keys(LIMITES).filter(function (c) { return d[c] && String(d[c]).length > LIMITES[c]; });
  if (longos.length) return { ok: false, campos: longos, msg: T('fm.errLongo') };
  const v = validarCronograma(d);
  if (!v.ok) return v;
  if (d.dataSolicitacao && d.pcpInicio && d.dataSolicitacao > d.pcpInicio) {
    return { ok: false, campos: ['dataSolicitacao'], msg: T('fm.errSolic') };
  }
  // contrato com OM: cada OM é um projeto (commessa + OM não repete); projeto novo exige a OM
  if (Contratos.ehContrato(d.commessa)) {
    if (!d.om && !idEditando) return { ok: false, campos: ['om'], msg: T('fm.errOmFalta', Contratos.base(d.commessa)) };
    const b = Contratos.base(d.commessa);
    const dupOm = d.om && projetos.some(function (p) { return p.id !== idEditando && Contratos.base(p.commessa) === b && Contratos.mesmaOm(p.om, d.om); });
    if (dupOm) return { ok: false, campos: ['om'], msg: T('fm.errDupOm', b, d.om) };
    return { ok: true, avisos: avisosCronograma(d) };
  }
  const chave = String(d.commessa).trim().toLowerCase();
  const dup = projetos.some(function (p) { return p.id !== idEditando && String(p.commessa).trim().toLowerCase() === chave; });
  if (dup) return { ok: false, campos: ['commessa'], msg: T('fm.errDup', d.commessa) };
  return { ok: true, avisos: avisosCronograma(d) };
}

// Ordem das datas do cronograma macro. Tudo vazio vale (aguardando cronograma);
// o PCP vem em par (início e fim). A produção é independente do PCP (o GP
// decide): só não pode terminar antes de começar.
// Passar da entrega não bloqueia — vira aviso (avisosCronograma).
export function validarCronograma(d) {
  const algum = d.pcpInicio || d.pcpFim || d.prodInicio || d.prodFim;
  if (!algum) return { ok: true };
  const faltam = ['pcpInicio', 'pcpFim'].filter(function (c) { return !d[c]; });
  if (faltam.length) {
    return { ok: false, campos: faltam, msg: T('fm.faltou', faltam.map(function (c) { return T('fm.' + c + 'N'); }).join(', ')) };
  }
  if (d.pcpFim < d.pcpInicio) {
    return { ok: false, campos: ['pcpFim', 'pcpInicio'], msg: T('fm.errPcpFim', br(d.pcpFim), br(d.pcpInicio)) };
  }
  if (d.prodInicio && d.prodFim && d.prodFim < d.prodInicio) {
    return { ok: false, campos: ['prodFim', 'prodInicio'], msg: T('fm.errProdFim', br(d.prodFim), br(d.prodInicio)) };
  }
  return { ok: true };
}
export function avisosCronograma(d) {
  const avisos = [];
  if (d.entrega && d.prodFim && d.prodFim > d.entrega) avisos.push(T('fm.avisoProdDepoisEntrega', br(d.prodFim), br(d.entrega), difDias(d.entrega, d.prodFim)));
  else if (d.entrega && d.pcpFim && d.pcpFim > d.entrega) avisos.push(T('fm.avisoPcpDepoisEntrega', br(d.pcpFim), br(d.entrega)));
  return avisos;
}

// Distribui os dias úteis da janela do PCP entre as tarefas que ainda estão
// com duração 0 (projeto recém-definido). Tarefas já ajustadas à mão ficam
// como estão. Primeira versão — o ajuste fino fica para depois.
export function distribuirTarefas(p) {
  if (!temCronograma(p) || !p.checklist || !p.checklist.length) return false;
  if (p.checklist.some(function (i) { return Number(i.dias) > 0 || i.done; })) return false;
  const total = Cronograma.duracaoUtil(p.pcpInicio, p.pcpFim, p.paralisacoes);
  const dias = dividirDias(p.checklist.map(function (i) { return i.t; }), total);
  p.checklist.forEach(function (i, k) { i.dias = dias[k]; });
  return true;
}

// Datas do cronograma macro que entram no histórico de reprogramação.
export const CAMPOS_DATA = ['pcpInicio', 'pcpFim', 'prodInicio', 'prodFim', 'entrega'];

// Registra no histórico o que mudou entre as datas antigas e as novas.
export function registrarReprogramacao(p, novas, quem, motivo) {
  const mudou = [];
  CAMPOS_DATA.forEach(function (c) {
    if (novas[c] === undefined || (p[c] || null) === (novas[c] || null)) return;
    if (p[c]) p.reagendamentos.push({ campo: c, de: p[c], para: novas[c] || null, em: hoje(), motivo: motivo || 'reagendamento', por: quem || null });
    mudou.push(c);
  });
  return mudou;
}

export function novoId() {
  const aleatorio = (typeof crypto !== 'undefined' && crypto.getRandomValues)
    ? Array.from(crypto.getRandomValues(new Uint8Array(5)), function (b) { return b.toString(36).padStart(2, '0'); }).join('').slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return 'p_' + Date.now().toString(36) + '_' + aleatorio;
}

/* ------------------------------------------------- checklist padrão do PCP */
function chaveTarefa(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

// Tarefas que costumam levar mais tempo pesam 3 na divisão dos dias; as outras, 1.
const PESADAS = /CRIARLM|LISTADEMATERIAIS|LISTADEAVANCO|APROVEITAMENTODECHAPAS|DETALHAMENTODECHAPAS|DETALHARASPOSICOES|ORDEMDEPRODUCAO|ORDENSDEPRODUCAO/;
export function pesoTarefa(t) { return PESADAS.test(chaveTarefa(t)) ? 3 : 1; }

/**
 * Divide "total" dias úteis entre as tarefas pelo peso: a primeira começa no
 * início do PCP e a última termina no fim (a soma é o total). Com menos dias
 * que tarefas, as leves ficam com 0 (dividem o dia) e as pesadas com 1.
 */
export function dividirDias(nomes, total) {
  const pesos = nomes.map(pesoTarefa);
  const n = nomes.length;
  if (!n) return [];
  total = Math.max(0, Math.round(total || 0));
  const minimo = pesos.map(function (w) { return total >= n ? 1 : (w > 1 ? 1 : 0); });
  let base = minimo.reduce(function (a, b) { return a + b; }, 0);
  if (base > total) {   // nem as pesadas cabem: 1 dia para as primeiras pesadas
    let resta = total;
    return pesos.map(function (w) { if (w > 1 && resta > 0) { resta--; return 1; } return 0; });
  }
  const sobra = total - base, somaPesos = pesos.reduce(function (a, b) { return a + b; }, 0);
  const exato = pesos.map(function (w) { return sobra * w / somaPesos; });
  const dias = exato.map(function (x, i) { return minimo[i] + Math.floor(x); });
  let falta = total - dias.reduce(function (a, b) { return a + b; }, 0);
  // o que sobra do arredondamento vai para as maiores frações (pesadas primeiro no empate)
  const ordem = exato.map(function (x, i) { return i; }).sort(function (a, b) { return (exato[b] - Math.floor(exato[b])) - (exato[a] - Math.floor(exato[a])) || pesos[b] - pesos[a] || a - b; });
  for (let k = 0; falta > 0; k = (k + 1) % n) { dias[ordem[k]]++; falta--; }
  return dias.map(function (d) { return Math.min(DIAS_MAX_TAREFA, d); });
}

// Equivalências entre a lista antiga e a nova (o que já foi marcado não se perde).
const EQUIVALENTES = {
  ANALISEDEESCOPO: ['ANALISEDEESCOPOEDESENHOS'],
  SCITENSCRITICOS: ['SOLICITARITENSCRITICOSQUANDOAPLICAVEL', 'SOLICITARITENSCRITICOS'],
  CRIARLM: ['CRIARLISTADEMATERIAIS'],
  APROVEITAMENTODELAMINADOS: ['CRIARAPROVEITAMENTODELAMINADOS'],
  SCLAMINADOS: ['EMITIRSCDELAMINADOS'],
  APROVEITAMENTODECHAPAS: ['DETALHARASPOSICOESEMCHAPAS', 'CRIARAPROVEITAMENTODECHAPAS'],
  SCCHAPAS: ['EMITIRSCDASCHAPAS', 'EMITIRSCDECHAPAS'],
  DETALHAMENTODEDOBRAQUANDOAPLICAVEL: ['CRIARCROQUIDEDOBRAQUANDOAPLICAVEL'],
  SCDOBRAQUANDOAPLICAVEL: ['EMITIRSCDEDOBRAQUANDOAPLICAVEL'],
  CRIARORDEMDEPRODUCAO: ['CRIARASORDENSDEPRODUCAO'],
  IMPRIMIRASOPS: ['IMPRIMIRASOPS'],
  ENTREGAROSDOCUMENTOS: ['ENTREGAROSDOCUMENTOSPARAARESPONSAVELOPPGMEPP']
};

/**
 * Troca o checklist do projeto pela lista nova, se o PCP ainda não terminou.
 * Tarefas equivalentes levam o que já estava marcado (feito, data, observação);
 * os dias são redistribuídos pelo peso. Devolve true se mudou.
 */
export function migrarChecklist(p, nomesNovos) {
  if (!p || !Array.isArray(p.checklist)) return false;
  const atual = p.checklist.map(function (i) { return chaveTarefa(i.t); });
  const novos = nomesNovos.map(chaveTarefa);
  if (atual.length === novos.length && atual.every(function (k, i) { return k === novos[i]; })) return false;
  if (temCronograma(p) && p.checklist.length && Cronograma.calcular(p).concluido) return false;   // PCP já concluído: fica como está
  const usados = {};
  const acha = function (k) {
    const alvos = [k].concat(EQUIVALENTES[k] || []);
    for (let i = 0; i < p.checklist.length; i++) {
      if (!usados[i] && alvos.indexOf(atual[i]) >= 0) { usados[i] = true; return p.checklist[i]; }
    }
    return null;
  };
  const total = temCronograma(p) ? Cronograma.duracaoUtil(p.pcpInicio, p.pcpFim, p.paralisacoes) : 0;
  const dias = dividirDias(nomesNovos, total);
  p.checklist = nomesNovos.map(function (t, i) {
    const velho = acha(novos[i]);
    return { t: t, dias: temCronograma(p) ? dias[i] : 0, done: !!(velho && velho.done), doneAt: velho ? velho.doneAt || null : null,
      obs: velho ? velho.obs || '' : '', obsEm: velho ? velho.obsEm || null : null };
  });
  return true;
}
export const MAX_TAREFAS_PADRAO = 60;
export const MAX_TEXTO_TAREFA = 120;

// Limpa a lista editada: sem linhas vazias, texto e duração dentro do limite.
export function normalizarPadrao(itens) {
  return (Array.isArray(itens) ? itens : []).map(function (i) {
    return { t: String((i && i.t) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO_TAREFA),
      dias: Math.min(DIAS_MAX_TAREFA, Math.max(0, Math.round(Number(i && i.dias) || 0))) };
  }).filter(function (i) { return i.t; }).slice(0, MAX_TAREFAS_PADRAO);
}
// Lista da equipe (config/checklist) ou, sem ela, a de fábrica.
export function listaPadrao(itensEquipe) {
  const l = normalizarPadrao(itensEquipe);
  return l.length ? l : CHECKLIST_PADRAO.map(function (t) { return { t: t, dias: 0 }; });
}
// Projeto novo nasce com as tarefas padrão. Com duração 0, o sistema
// distribui os dias da janela do PCP quando o cronograma for definido.
export function checklistNovo(itensEquipe) {
  return listaPadrao(itensEquipe).map(function (i) {
    return { t: i.t, dias: i.dias, done: false, doneAt: null, obs: '', obsEm: null };
  });
}
// Resumo das mudanças do editor. Cada item editado traz "orig" (posição na
// lista de antes) ou null quando é novo.
export function resumoMudancasPadrao(antes, depois) {
  const usados = {};
  let novas = 0, renomeadas = 0, duracoes = 0, ordem = false, ultimo = -1;
  depois.forEach(function (i) {
    if (i.orig == null || !antes[i.orig]) { novas++; return; }
    usados[i.orig] = true;
    if (antes[i.orig].t !== i.t) renomeadas++;
    if ((antes[i.orig].dias || 0) !== (i.dias || 0)) duracoes++;
    if (i.orig < ultimo) ordem = true;
    ultimo = i.orig;
  });
  const removidas = antes.filter(function (_x, k) { return !usados[k]; }).length;
  return { total: depois.length, novas: novas, removidas: removidas, renomeadas: renomeadas, duracoes: duracoes, ordem: ordem,
    mudou: !!(novas || removidas || renomeadas || duracoes || ordem) };
}

// Normaliza qualquer versão anterior do projeto para o formato atual.
// schema 1 = array cru · 2 = prazo único · 3 = PCP + entrega · 4 = documento por projeto
export function migrarProjeto(bruto) {
  const o = Object.assign({}, bruto);
  const h = hoje();
  o.id = (typeof o.id === 'string' && /^[\w-]{1,80}$/.test(o.id)) ? o.id : novoId();
  o.commessa = String(o.commessa || '—');
  o.cliente = o.cliente || '—';
  o.descricao = String(o.descricao || '');
  o.tipoServico = o.tipoServico || '';
  o.gp = o.gp || '—';
  o.gpUid = o.gpUid || null;
  o.tecnico = String(o.tecnico || '');
  o.om = o.om || '';
  o.dataSolicitacao = dataValida(o.dataSolicitacao) ? o.dataSolicitacao : null;
  o.responsavelUid = o.responsavelUid || null;
  o.prodInicio = dataValida(o.prodInicio) ? o.prodInicio : null;
  o.prodFim = dataValida(o.prodFim) ? o.prodFim : null;
  delete o.setor;                                   // campo removido do app

  if (o.cronogramaDefinido === false) {
    // projeto novo, ainda sem cronograma: as datas ficam vazias até o GP definir
    o.pcpInicio = dataValida(o.pcpInicio) ? o.pcpInicio : null;
    o.pcpFim = dataValida(o.pcpFim) ? o.pcpFim : null;
    o.entrega = dataValida(o.entrega) ? o.entrega : (o.pcpFim || h);
  } else {
    // schema 1 e 2 tinham inicio + prazo. Viram janela do PCP + entrega.
    o.pcpInicio = dataValida(o.pcpInicio) ? o.pcpInicio : (dataValida(o.inicio) ? o.inicio : h);
    o.entrega = dataValida(o.entrega) ? o.entrega : (dataValida(o.prazo) ? o.prazo : o.pcpInicio);
    o.pcpFim = dataValida(o.pcpFim) ? o.pcpFim : (dataValida(o.prazo) ? o.prazo : o.entrega);
    if (o.pcpFim < o.pcpInicio) o.pcpFim = o.pcpInicio;
    // projeto de antes do cronograma macro: a entrega não é mais forçada a
    // vir depois do PCP (atraso agora é aviso, não erro)
  }
  delete o.inicio; delete o.prazo;
  if (!o.prodInicio && o.prodFim && o.pcpFim && o.prodFim < o.pcpFim) o.prodFim = o.pcpFim;

  if (['ativo', 'paralisado', 'concluido', 'cancelado'].indexOf(o.status) < 0) o.status = 'ativo';
  o.paralisacoes = (Array.isArray(o.paralisacoes) ? o.paralisacoes : [])
    .filter(function (x) { return x && dataValida(x.inicio); })
    .map(function (x) { return { inicio: x.inicio, fim: dataValida(x.fim) ? x.fim : null, motivo: String(x.motivo || '') }; });
  // schema 3 cancelava direto; agora cancelar exige passar por paralisado
  if (o.status === 'cancelado' && !o.paralisacoes.length && dataValida(o.canceladoEm)) {
    o.paralisacoes.push({ inicio: o.canceladoEm, fim: o.canceladoEm, motivo: 'migrado' });
  }
  o.pedido = pedidoPendente(o) && (o.status === 'ativo' || o.status === 'paralisado') ? {
    tipo: o.pedido.tipo, motivo: String(o.pedido.motivo || '').slice(0, 200),
    porUid: o.pedido.porUid || null, porNome: String(o.pedido.porNome || ''), em: o.pedido.em || null
  } : null;
  o.motivoCancelamento = o.status === 'cancelado' ? String(o.motivoCancelamento || '').slice(0, 200) : '';
  o.concluidoEm = o.status === 'concluido' ? (dataValida(o.concluidoEm) ? o.concluidoEm : o.entrega) : null;
  o.canceladoEm = o.status === 'cancelado' ? (dataValida(o.canceladoEm) ? o.canceladoEm : o.entrega) : null;

  o.reagendamentos = (Array.isArray(o.reagendamentos) ? o.reagendamentos : []).map(function (r) {
    return { campo: CAMPOS_DATA.indexOf(r.campo) >= 0 ? r.campo : 'entrega', de: r.de || null, para: r.para || null,
      em: r.em || null, motivo: r.motivo || 'reagendamento', por: r.por || null };
  });
  o.checklist = (Array.isArray(o.checklist) ? o.checklist : []).map(function (i) {
    const r = { t: String(i.t || ''), dias: Math.min(DIAS_MAX_TAREFA, Math.max(0, Number(i.dias) || 0)),
      done: !!i.done, doneAt: dataValida(i.doneAt) ? i.doneAt : null,
      obs: String(i.obs || ''), obsEm: dataValida(i.obsEm) ? i.obsEm : null };
    if (dataValida(i.fixo)) r.fixo = i.fixo;   // 📌 data fixa (Emissão de SC MP em "SC chapas")
    return r;
  });
  return o;
}

export function migrar(bruto) {
  if (Array.isArray(bruto)) return bruto.map(migrarProjeto);
  if (bruto && Array.isArray(bruto.projetos)) return bruto.projetos.map(migrarProjeto);
  throw new Error('formato desconhecido');
}

/* ---------------------------------------- checklist editável pelo técnico
   Incluir, apagar ou remarcar uma tarefa reajusta as durações das tarefas
   ainda não feitas para o cronograma continuar terminando no fim do PCP.
   Tarefa concluída não muda. "fixo": a tarefa que acabou de ser mexida
   (mantém a duração nova; as outras se ajustam em volta). */
export function redistribuir(p, fixo) {
  if (!p || !p.pcpInicio || !p.pcpFim || !(p.checklist || []).length) return { ok: true };
  const lista = p.checklist, pausas = p.paralisacoes || [];
  const c = Cronograma.recalcular(p);
  const primeiro = lista.findIndex(function (i) { return !i.done; });
  if (primeiro < 0) return { ok: true };
  const temData = function (it) { return !it.done && /^\d{4}-\d{2}-\d{2}$/.test(it.fixo || ''); };
  // trechos separados pelas tarefas de data fixa (📌): cada trecho reparte o seu tempo
  let inicio = c.itens[primeiro].inicio, k = primeiro;
  while (k < lista.length) {
    let ate = k;
    while (ate < lista.length && !temData(lista[ate])) ate++;
    // fim do trecho: a véspera da data fixa (a tarefa fixa fica com pelo menos o próprio dia), ou o fim do PCP
    const limite = ate < lista.length ? addDiasUteis(lista[ate].fixo, -1, pausas) : p.pcpFim;
    const r = repartir(lista, k, ate, inicio, limite, fixo, pausas);
    if (!r.ok) return r;
    if (ate >= lista.length) break;
    inicio = Cronograma.proximoUtil(addDias(lista[ate].fixo, 1), pausas);
    k = ate + 1;
  }
  return { ok: true };
}
function addDias(d, n) { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
// n dias corridos e depois o dia útil anterior (para "a véspera" cair num dia de trabalho)
function addDiasUteis(d, n, pausas) { let x = addDias(d, n), g = 0; while (Cronograma.duracaoUtil(x, x, pausas) === 0 && g++ < 30) x = addDias(x, -1); return x; }
// Reparte os dias úteis de [inicio, limite] entre as tarefas não feitas de lista[de..ate)
function repartir(lista, de, ate, inicio, limite, fixo, pausas) {
  const livre = !inicio || inicio > limite ? 0 : Cronograma.duracaoUtil(inicio, limite, pausas);
  const ajustaveis = [];
  let ocupado = 0;
  for (let k = de; k < ate; k++) {
    const it = lista[k];
    if (it.done || k === fixo) { ocupado += Math.max(0, Number(it.dias) || 0); continue; }
    ajustaveis.push(k);
  }
  const resta = livre - ocupado;
  if (!ajustaveis.length) return resta >= 0 ? { ok: true } : { ok: false, motivo: 'naoCabe', falta: -resta };
  if (resta < ajustaveis.length) return { ok: false, motivo: 'naoCabe', falta: ajustaveis.length - resta };
  const pesos = ajustaveis.map(function (k) { return Math.max(1, Number(lista[k].dias) || 0); });
  const soma = pesos.reduce(function (a, b) { return a + b; }, 0);
  const extra = resta - ajustaveis.length;
  const exato = pesos.map(function (w) { return extra * w / soma; });
  const dias = exato.map(function (x) { return 1 + Math.floor(x); });
  let falta = resta - dias.reduce(function (a, b) { return a + b; }, 0);
  exato.map(function (x, i) { return { i: i, f: x - Math.floor(x) }; }).sort(function (a, b) { return b.f - a.f; })
    .forEach(function (o) { if (falta > 0) { dias[o.i]++; falta--; } });
  ajustaveis.forEach(function (k, i) { lista[k].dias = Math.min(DIAS_MAX_TAREFA, dias[i]); });
  return { ok: true };
}

// Emissão de SC MP: fixa a data da tarefa "SC chapas" do checklist (sem a data, solta)
export function fixarScMp(p, data) {
  const k = (p.checklist || []).findIndex(function (i) { return String(i.t || '').toUpperCase().replace(/[^A-Z]/g, '') === 'SCCHAPAS'; });
  if (k < 0) return false;
  if (data) p.checklist[k].fixo = data; else delete p.checklist[k].fixo;
  return true;
}

// Histórico das mudanças do técnico no checklist (só deste projeto).
export const MAX_LOG = 200;
export function registrarChecklist(p, acao, tarefa, quem, de, para) {
  const r = { em: hoje(), acao: acao, t: String(tarefa || '').slice(0, 160), por: String(quem || '').slice(0, 60) };
  if (de) r.de = de;
  if (para) r.para = para;
  p.checklistLog = (p.checklistLog || []).concat([r]).slice(-MAX_LOG);
}

/* ------------------------------------------- processos do projeto
   O PM liga o que o projeto tem e dá início e fim a cada um. Caldeiraria tem
   etapas (Montagem, Solda, Acabamento) e Ensaios tem tipos (EVS, L.P, P.M, U.S,
   Teste de estanqueidade): o PM marca as que o projeto tem, cada uma com início
   e fim; a janela do processo vai do 1º início ao último fim delas. Ensaios pode
   ficar sem tipo (completa depois). Marcos: Emissão de SC MP (fixa a tarefa
   "SC chapas" do checklist) e Emissão de PC MP (só um marco no cronograma).
   A janela de produção (prodInicio → prodFim) que o resto do site usa vai do
   1º início ao último fim dos processos. */
export const PROCESSOS = ['cald', 'usi', 'ens', 'pint', 'dec', 'mont'];
export const SIMBOLO_PROCESSO = { cald: '🔨', usi: '⚙️', ens: '🔬', pint: '🎨', dec: '🫧', mont: '🔧' };
export const ETAPAS = { cald: ['montagem', 'solda', 'acabamento'], ens: ['evs', 'lp', 'pm', 'us', 'estanq'] };

function par(x) { return { on: !!(x && x.on), ini: x && dataValida(x.ini) ? x.ini : null, fim: x && dataValida(x.fim) ? x.fim : null }; }
// Processos do projeto, normalizados; projeto antigo (sem a escolha): Cald + Usi com a janela de produção
export function processosDe(p) {
  const r = {};
  const tem = p && p.processos && typeof p.processos === 'object';
  PROCESSOS.forEach(function (k) {
    const x = tem ? (p.processos[k] || {}) : null;
    r[k] = tem ? par(x) : { on: k === 'cald' || k === 'usi', ini: p && p.prodInicio || null, fim: p && p.prodFim || null };
    if (ETAPAS[k]) {
      const et = {};
      ETAPAS[k].forEach(function (e) { et[e] = par(x && x.etapas ? x.etapas[e] : null); });
      r[k].etapas = et;
      // janela do processo: das etapas marcadas (se tiverem datas)
      const datas = ETAPAS[k].filter(function (e) { return et[e].on && et[e].ini && et[e].fim; });
      if (r[k].on && datas.length) {
        r[k].ini = datas.map(function (e) { return et[e].ini; }).sort()[0];
        r[k].fim = datas.map(function (e) { return et[e].fim; }).sort().pop();
      }
    }
  });
  return r;
}
// Marcos do projeto: { scMp, pcMp } (datas ou null)
export function marcosDe(p) {
  const m = (p && p.marcos) || {};
  return { scMp: dataValida(m.scMp) ? m.scMp : null, pcMp: dataValida(m.pcMp) ? m.pcMp : null };
}
// Confere os processos ligados (e as etapas marcadas) e devolve a janela de produção
export function validarProcessos(proc, entrega) {
  let ini = null, fim = null;
  const avisos = [];
  const conferir = function (x, campo, nome) {
    if (!!x.ini !== !!x.fim) return { ok: false, campos: [campo + '-' + (x.ini ? 'fim' : 'ini')], msg: T('fm.errProcPar', nome) };
    if (x.ini && x.fim < x.ini) return { ok: false, campos: [campo + '-fim'], msg: T('fm.errProcOrdem', nome) };
    return null;
  };
  for (let n = 0; n < PROCESSOS.length; n++) {
    const k = PROCESSOS[n], x = proc[k];
    if (!x || !x.on) continue;
    let datasProc = [];
    if (ETAPAS[k]) {
      for (let j = 0; j < ETAPAS[k].length; j++) {
        const e = ETAPAS[k][j], y = (x.etapas || {})[e];
        if (!y || !y.on) continue;
        const erro = conferir(y, 'proc-' + k + '-' + e, T('proc.' + k) + ' — ' + T('etapa.' + e));
        if (erro) return erro;
        if (y.ini) datasProc.push([y.ini, y.fim]);
      }
    }
    if (!datasProc.length) {
      const erro = conferir(x, 'proc-' + k, T('proc.' + k));
      if (erro) return erro;
      if (x.ini) datasProc.push([x.ini, x.fim]);
    }
    datasProc.forEach(function (d) {
      if (!ini || d[0] < ini) ini = d[0];
      if (!fim || d[1] > fim) fim = d[1];
    });
    const fimK = datasProc.map(function (d) { return d[1]; }).sort().pop();
    if (fimK && entrega && fimK > entrega) avisos.push(T('fm.avisoProcEntrega', T('proc.' + k), br(fimK), br(entrega)));
  }
  const fimCald = (function () { const c = proc.cald; if (!c || !c.on) return null; const l = (ETAPAS.cald.map(function (e) { const y = (c.etapas || {})[e]; return y && y.on ? y.fim : null; }).filter(Boolean)); return l.length ? l.sort().pop() : c.fim; })();
  if (proc.pint && proc.pint.on && proc.pint.ini && fimCald && proc.pint.ini < fimCald) avisos.push(T('fm.avisoPintCald'));
  return { ok: true, prodInicio: ini, prodFim: fim, avisos: avisos };
}
