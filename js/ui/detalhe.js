/* ---------------------------------------------------------------------------
   Detalhe do projeto — janelas de prazo, informações, ações de status,
   histórico, cronograma, observações por tarefa e conversa.
--------------------------------------------------------------------------- */
import { estado, buscarProjeto, projetoAtual, opsDoProjeto, nomeProjeto } from '../estado.js';
import * as Producao from '../dominio/producao.js';
import { abrirEditarProjeto } from './formulario.js';
import { prefs } from '../nucleo/prefs.js';
import { esc, br, hoje, difDias, dataDoInstante, horaDoInstante, numeroBr, nomeCurto } from '../nucleo/fmt.js';
import { T, plural, STATUS_LABEL, SIT_LABEL } from '../i18n/index.js';
import { DIAS_MAX_TAREFA } from '../dominio/constantes.js';
import * as Projeto from '../dominio/projeto.js';
import * as Cronograma from '../dominio/cronograma.js';
import * as Auth from '../dados/auth.js';
import { $, registrarAcoes } from './dom.js';
import { abrirModal, fecharModal, confirmar, pedirTexto } from './modal.js';
import { toast } from './toast.js';
import { persistir, redesenhar, avisoErro } from './app.js';
import { irPara } from './rota.js';
import { renderProjetos } from './projetos.js';
import { renderNotificacoes } from './notificacoes.js';
import { souGerencia, veAreasProjeto, renderAreasProjeto } from './gerencia.js';
import * as Pedidos from './pedidos.js';
import { renderCartoesTecnico, renderCartoesConsulta } from './projetoTecnico.js';
import * as Ops from '../dados/ops.js';
import * as Cascata from '../dados/cascata.js';
import * as DadosAvanco from '../dados/avanco.js';
import * as DadosComerciais from '../dados/comerciais.js';
import * as DadosTarefas from '../dados/tarefas.js';

function janela(rot, corpo, obs, corObs) {
  return '<div class="rot">' + rot + '</div><div class="datas">' + corpo + '</div>' +
    (obs ? '<div class="obs" style="color:' + (corObs || 'var(--ink-dim)') + '">' + esc(obs) + '</div>' : '');
}

export function renderDetalhe() {
  const p = projetoAtual();
  if (!p) { irPara('projetos'); return; }
  const st = Projeto.status(p), pr = Projeto.progresso(p), h = hoje();
  const c = Cronograma.calcular(p);
  const parado = st === 'paralisado';
  const podeGerir = Auth.souGPouCoordenador();

  $('detail-commessa').textContent = nomeProjeto(p);
  $('detail-titulo').textContent = p.descricao;
  $('detail-sub').textContent = p.cliente + ' · ' + T('f.gp') + ' ' + nomeCurto(p.gp) + ' · ' + T('d.tecnico') + ' ' + (nomeCurto(p.tecnico) || '—');
  const pill = $('detail-status-pill');
  pill.textContent = STATUS_LABEL(st);
  pill.className = 'pill pill-' + st;
  document.title = nomeProjeto(p) + ' · ROSTAG PCP';

  // --- janela do PCP ---
  const sitPcp = Projeto.situacaoPcp(p);
  if (Projeto.aguardandoCronograma(p)) {
    $('janela-pcp').innerHTML = janela(esc(T('d.janelaPcp')) + ' <span class="dot dot-aguardando" style="margin-left:4px"></span>',
      esc(T('sit.aguardando')), T(podeGerir ? 'd.aguardandoGestor' : 'd.aguardandoNota'), 'var(--amber-ink)') +
      (podeGerir ? '<button type="button" class="btn btn-primary btn-mini" style="margin-top:8px" data-acao="abrirEditarProjeto" data-arg="f-pcpInicio">' +
        esc(T('d.definirCronograma')) + '</button>' : '');
  } else {
    let obsPcp, corPcp;
    if (parado) { obsPcp = T('d.pcpParado', plural(Projeto.diasParadoAtual(p), 'x.dia', 'x.dias')); corPcp = 'var(--amber-ink)'; }
    else if (c.concluido) { obsPcp = T('d.pcpConcluido', br(c.fimPrevisto)); corPcp = 'var(--green)'; }
    else if (Projeto.pcpAtrasado(p)) { obsPcp = T('d.pcpAtrasado', plural(difDias(p.pcpFim, h), 'x.dia', 'x.dias')); corPcp = 'var(--rust)'; }
    else if (c.estouro > 0) { obsPcp = T('d.pcpEstouro', br(c.fimPrevisto), plural(c.estouro, 'x.dia', 'x.dias')); corPcp = 'var(--rust)'; }
    else { obsPcp = T('d.pcpProjecao', br(c.fimPrevisto), plural(c.duracaoTotal, 'x.dia', 'x.dias')); corPcp = 'var(--ink-dim)'; }
    $('janela-pcp').innerHTML = janela(
      esc(T('d.janelaPcp')) + ' <span class="dot dot-' + sitPcp + '" style="margin-left:4px" title="' + esc(SIT_LABEL(sitPcp)) + '"></span>',
      br(p.pcpInicio) + ' → ' + br(p.pcpFim), obsPcp, corPcp);
  }

  // --- janela da produção (começa no fim do PCP; avanço pelas peças aprovadas) ---
  const stOps = Producao.estatisticas(opsDoProjeto(p.id));
  const sitProd = Producao.situacao(p, stOps, h);
  const corProd = { atrasada: 'var(--rust)', concluida: 'var(--green)', andamento: 'var(--violet)', parada: 'var(--amber-ink)' }[sitProd] || 'var(--ink-dim)';
  let obsProd = T('prod.' + sitProd);
  if (sitProd === 'atrasada') obsProd += ' — ' + plural(Producao.diasAtraso(p, h), 'x.dia', 'x.dias');
  if (p.prodFim && p.entrega && p.prodFim > p.entrega) obsProd += ' · ' + T('d.prodDepoisEntrega', plural(difDias(p.entrega, p.prodFim), 'x.dia', 'x.dias'));
  const avanco = stOps.total
    ? '<div class="prod-avanco">' + [['fab.geral', stOps], ['area.caldeiraria', stOps.caldeiraria], ['area.usinagem', stOps.usinagem]].map(function (x) {
      return '<span><b>' + x[1].pct + '%</b> ' + esc(T(x[0])) + ' <span class="hint-inline">(' + esc(T('fab.pecasDeN', numeroBr(x[1].pecasFeitas), numeroBr(x[1].pecas))) + ')</span></span>';
    }).join('') + (stOps.pecasRnc ? '<span class="prod-rnc">' + esc(T('fab.pecasRnc', numeroBr(stOps.pecasRnc))) + '</span>' : '') + '</div>'
    : '<div class="hint-inline">' + esc(T('d.semOps')) + '</div>';
  $('janela-producao').innerHTML = janela(esc(T('d.janelaProd')) + ' <span class="pill-prod prod-' + sitProd + '">' + esc(T('prod.' + sitProd)) + '</span>',
    Producao.inicio(p) ? br(Producao.inicio(p)) + ' → ' + br(p.prodFim) : '—', obsProd, corProd) + processosHtml(p) + avanco;

  // --- entrega ---
  const dEnt = difDias(h, p.entrega);
  let obsEnt, corEnt;
  if (p.concluidoEm) {
    const dv = Projeto.desvio(p);
    obsEnt = dv > 0 ? T('d.entregue', br(p.concluidoEm), plural(dv, 'x.dia', 'x.dias'))
      : T('d.entregueAdiantado', br(p.concluidoEm), plural(Math.abs(dv), 'x.dia', 'x.dias'));
    corEnt = dv > 0 ? 'var(--rust)' : 'var(--green)';
  } else if (p.canceladoEm) { obsEnt = T('d.cancelado', br(p.canceladoEm)); corEnt = 'var(--ink-faint)'; }
  else if (dEnt < 0) { obsEnt = T('d.entregaAtraso', plural(-dEnt, 'x.dia', 'x.dias')); corEnt = 'var(--rust)'; }
  else {
    obsEnt = dEnt === 0 ? T('d.entregaHoje') : T('d.entregaFaltam', plural(dEnt, 'x.dia', 'x.dias'));
    corEnt = dEnt <= prefs.alerta ? 'var(--amber-ink)' : 'var(--ink-dim)';
  }
  $('janela-entrega').innerHTML = janela(esc(T('d.entregaProjeto')), br(p.entrega), obsEnt, corEnt);

  // --- ações: cancelar só existe depois de paralisar; planejador só cuida do checklist.
  // Paralisar e cancelar são da Gerência: o GP pede (Pedidos) e espera a resposta. ---
  $('detail-btn-editar').style.display = podeGerir ? '' : 'none';
  $('detail-btn-excluir').style.display = podeGerir ? '' : 'none';
  function botao(classe, acao, rotulo) { return '<button type="button" class="btn ' + classe + '" data-acao="' + acao + '">' + esc(rotulo) + '</button>'; }
  let acoes = '';
  const ger = souGerencia(), pedido = Projeto.pedidoPendente(p);
  if (podeGerir) {
    if (parado) {
      acoes = botao('btn-success', 'retomarProjeto', T('d.retomar')) +
        (ger ? botao('btn-danger', 'cancelarProjeto', T('d.cancelarProj')) : (pedido ? '' : botao('btn-danger', 'pedirCancelar', T('ped.pedirCancelar')))) +
        botao('btn-outline', 'abrirReagendar', T('d.reagendar'));
    } else if (Projeto.aberto(p)) {
      // a Gerência acompanha: quem marca a entrega é o GP
      acoes =         (ger ? botao('btn-warn', 'paralisarProjeto', T('d.paralisar')) : (pedido ? '' : botao('btn-warn', 'pedirParalisar', T('ped.pedirParalisar')))) +
        botao('btn-outline', 'abrirReagendar', T('d.reagendar')) +
        (pr === 100 ? '<span class="nota-ok">' + esc(T('d.cronograma100')) + '</span>' : '<span class="hint-txt">' + esc(T('d.avisoCancelar')) + '</span>');
    } else {
      acoes = botao('btn-outline', 'reabrirProjeto', T('d.reabrir'));
    }
  }
  $('detail-actions').innerHTML = Pedidos.htmlFaixaPedido(p) + acoes;

  // --- histórico ---
  const evs = [];
  if (p.dataSolicitacao) evs.push({ d: p.dataSolicitacao, t: T('h.solicitado') });
  if (p.pcpInicio) evs.push({ d: p.pcpInicio, t: T('h.inicioPcp') });
  const nomeCampo = { pcpInicio: T('d.inicioPcp'), pcpFim: T('d.fimPcp'), prodInicio: T('d.inicioProd'), prodFim: T('d.fimProd'), entrega: T('d.entregaCampo') };
  p.reagendamentos.forEach(function (r) {
    if (!r.em) return;
    evs.push({ d: r.em, t: T('h.movido', nomeCampo[r.campo] || r.campo, br(r.de), br(r.para)) +
      (r.motivo === 'edição' ? T('h.movidoEdicao') : '') + (r.por ? ' — ' + r.por : '') });
  });
  (p.paralisacoes || []).forEach(function (x) {
    evs.push({ d: x.inicio, t: T('h.paralisado', x.motivo ? ' — ' + x.motivo : '') });
    if (x.fim) evs.push({ d: x.fim, t: T('h.retomado', plural(difDias(x.inicio, x.fim), 'x.dia', 'x.dias')) });
  });
  p.checklist.forEach(function (it) { if (it.obs && it.obsEm) evs.push({ d: it.obsEm, t: T('h.obs', it.t) }); });
  (p.checklistLog || []).forEach(function (r) {
    evs.push({ d: r.em, t: T('h.ck.' + r.acao, r.t, r.de ? br(r.de) : '', r.para ? br(r.para) : '') + (r.por ? ' — ' + r.por : '') });
  });
  if (p.concluidoEm) evs.push({ d: p.concluidoEm, t: T('h.entregue') });
  if (p.canceladoEm) evs.push({ d: p.canceladoEm, t: T('h.cancelado') });
  evs.sort(function (a, b) { return a.d.localeCompare(b.d); });
  const hist = evs.slice().reverse().map(function (e) { return '<div class="ev"><b>' + br(e.d) + '</b> · ' + esc(e.t) + '</div>'; }).join('');
  $('detail-hist').innerHTML = hist;
  $('detail-hist-ger').innerHTML = hist;

  // --- cronograma: Gerência e GP acompanham (só leitura); o técnico edita o checklist ---
  if (Auth.areaProgramador() || Auth.souCQ()) { renderCartoesConsulta(p); return; }
  if (veAreasProjeto()) { renderAreasProjeto(p); return; }
  renderCartoesTecnico(p);
  $('detail-progress-bar').style.width = pr + '%';
  $('detail-progress-pct').textContent = pr + '%';
  // não redesenha a lista de tarefas enquanto alguém digita a duração de uma delas
  const editando = document.activeElement && document.activeElement.closest && document.activeElement.closest('#detail-checklist');
  if (!editando) {
    $('detail-checklist').innerHTML = c.itens.map(function (it) {
      const classePrev = it.situacao === 'atrasada' ? ' prev-atrasada' : (it.situacao === 'chegando' ? ' prev-chegando' : '');
      const temObs = !!(p.checklist[it.idx].obs || '').trim();
      return '<div class="crono-item ' + (it.done ? 'done' : '') + '">' +
        '<input type="checkbox" ' + (it.done ? 'checked' : '') + ' data-change="marcarItem" data-arg="' + it.idx + '" aria-label="' + esc(it.t) + '">' +
        '<span class="nome"><span class="dot dot-' + it.situacao + '" title="' + esc(SIT_LABEL(it.situacao)) + '"></span>' +
          '<span title="' + esc(it.t) + '">' + esc(it.t) + '</span></span>' +
        '<input class="dias" type="number" min="0" max="' + DIAS_MAX_TAREFA + '" value="' + it.dias + '" data-change="mudarDias" data-arg="' + it.idx + '" ' +
          (it.done || it.fixo ? 'disabled' : '') + ' aria-label="' + esc(T('cr.duracao') + ' — ' + it.t) + '">' +
        (it.fixo ? '<span class="data data-fixa' + classePrev + '" title="' + esc(T('cr.fixa')) + '">📌 ' + br(it.fim) + '</span>'
          : it.done ? '<span class="data' + classePrev + '" title="' + esc(T('cr.deAte', br(it.inicio), br(it.fim))) + '">' + br(it.fim) + '</span>'
          : '<input type="date" class="data data-ed' + classePrev + '" value="' + esc(it.fim || '') + '" min="' + esc(it.inicio || '') + '" max="' + esc(p.pcpFim || '') + '" data-change="mudarFimTarefa" data-arg="' + it.idx + '" title="' + esc(T('cr.deAte', br(it.inicio), br(it.fim))) + '" aria-label="' + esc(T('cr.previstoDe', it.t)) + '">') +
        '<span class="data real">' + (it.done ? br(it.doneAt) : '—') + '</span>' +
        '<button type="button" class="obs-btn' + (temObs ? ' tem' : '') + '" data-acao="abrirObs" data-arg="' + it.idx + '" title="' +
          esc(temObs ? T('cr.obsVer') : T('cr.obsAdd')) + '" aria-label="' + esc(T('cr.obs') + ' — ' + it.t) + '">' + (temObs ? '📝' : '＋') + '</button>' +
        (it.done || it.fixo ? '<span></span>' : '<button type="button" class="rm" data-acao="removerItem" data-arg="' + it.idx + '" title="' + esc(T('cr.remover')) + '" aria-label="' + esc(T('cr.remover') + ' — ' + it.t) + '">✕</button>') + '</div>';
    }).join('');
  }

  const selPos = $('detail-checklist-pos');
  if (selPos && document.activeElement !== selPos) {
    const atualPos = selPos.value;
    selPos.innerHTML = '<option value="">' + esc(T('cr.posFim')) + '</option>' +
      p.checklist.map(function (it, k) { return '<option value="' + (k + 1) + '">' + esc(T('cr.posDepois', it.t)) + '</option>'; }).join('');
    selPos.value = atualPos && Number(atualPos) <= p.checklist.length ? atualPos : '';
  }
  const cont = { atrasada: 0, chegando: 0 };
  c.itens.forEach(function (i) { if (cont[i.situacao] != null) cont[i.situacao]++; });
  $('crono-resumo').innerHTML =
    '<span>' + esc(T('cr.termino')) + ': <b>' + br(c.fimPrevisto) + '</b></span>' +
    '<span>' + esc(T('cr.duracaoTotal')) + ': <b>' + c.duracaoTotal + '</b> ' + esc(T(c.duracaoTotal === 1 ? 'x.dia' : 'x.dias')) + '</span>' +
    (cont.atrasada ? '<span style="color:var(--rust)">' + esc(T('cr.atrasadas')) + ': <b>' + cont.atrasada + '</b></span>' : '') +
    (cont.chegando ? '<span style="color:var(--amber-ink)">' + esc(T('cr.vencendo')) + ': <b>' + cont.chegando + '</b></span>' : '');
  $('crono-alerta').innerHTML = (c.estouro > 0 && !parado)
    ? '<div class="crono-alerta">' + esc(T('cr.alertaEstouro', plural(c.estouro, 'x.dia', 'x.dias'), br(p.pcpFim))) + '</div>' : '';
}

// Processos ligados do projeto, cada um com a sua janela
function processosHtml(p) {
  const proc = Projeto.processosDe(p);
  const on = Projeto.PROCESSOS.filter(function (k) { return proc[k].on; });
  if (!on.length) return '';
  return '<div class="proc-janelas">' + on.map(function (k) {
    const x = proc[k];
    return '<span class="proc-jan" title="' + esc(T('proc.' + k)) + '">' + Projeto.SIMBOLO_PROCESSO[k] + ' <b>' + esc(T('proc.' + k)) + '</b> ' +
      (x.ini ? br(x.ini) + ' → ' + br(x.fim) : '<span class="hint-inline">—</span>') + '</span>';
  }).join('') + '</div>';
}

// Toda mudança feita no detalhe passa por aqui.
function aplicar(mensagem) {
  renderDetalhe();
  renderProjetos();          // mantém a ordem usada pelo ↑/↓ coerente
  renderNotificacoes();
  if (mensagem) toast(mensagem);
  return persistir().catch(function () { /* persistir já avisou e desfez */ });
}

/* ------------------------------------------------------------ status */
/* Fluxo: em andamento → paralisado → cancelado. Paralisar para o projeto
   inteiro (PCP, produção e entrega). Retomar fecha o período e devolve o
   projeto para "aguardando cronograma": o GP monta um cronograma macro novo. */
function paralisarProjeto() {
  const p = projetoAtual();
  pedirTexto(T('q.paralisar', nomeProjeto(p), br(hoje())), {
    titulo: T('d.paralisar'), rotuloCampo: T('q.motivoRot'), placeholder: T('q.motivoPh'), textoOk: T('d.paralisar')
  }).then(function (motivo) {
    if (motivo === null || !buscarProjeto(p.id)) return;
    Pedidos.aplicarParalisar(p, motivo);
    p.pedido = null;
    aplicar(T('t.paralisado'));
  });
}
function retomarProjeto() {
  const p = projetoAtual();
  const dias = Projeto.diasParadoAtual(p);
  confirmar(T('q.retomar', nomeProjeto(p), plural(dias, 'x.dia', 'x.dias')), { titulo: T('d.retomar'), textoOk: T('d.retomar') }).then(function (ok) {
    if (!ok || !buscarProjeto(p.id)) return;
    const aberta = Projeto.pausaAtual(p);
    if (aberta) aberta.fim = hoje();
    p.status = 'ativo';
    p.pedido = null;   // retomou: um pedido de cancelamento perde o sentido
    p.cronogramaDefinido = false;
    aplicar(T('t.retomado', plural(dias, 'x.dia', 'x.dias'))).then(function () {
      // se a gravação foi recusada, a tela voltou para o projeto parado: não avisa
      const atual = buscarProjeto(p.id);
      if (atual && atual.status !== 'paralisado' && p.gpUid) Auth.criarNotificacao(p.gpUid, 'cronograma', T('notif.retomado', nomeProjeto(p), plural(dias, 'x.dia', 'x.dias')), p.id);
    });
  });
}
function cancelarProjeto() {
  const p = projetoAtual();
  if (p.status !== 'paralisado') { toast(T('d.avisoCancelar'), { tipo: 'erro' }); return; }
  pedirTexto(T('q.cancelar', nomeProjeto(p), plural(Projeto.diasParadoAtual(p), 'x.dia', 'x.dias')),
    { titulo: T('d.cancelarProj'), rotuloCampo: T('ped.motivoRot'), placeholder: T('q.motivoPh'), textoOk: T('d.cancelarProj'), perigo: true }).then(function (motivo) {
    if (motivo === null || !buscarProjeto(p.id)) return;
    if (!motivo) { toast(T('ped.semMotivo'), { tipo: 'erro' }); return; }
    Pedidos.aplicarCancelar(p, motivo);
    p.pedido = null;
    aplicar(T('t.canceladoT'));
  });
}
function reabrirProjeto() {
  const p = projetoAtual();
  confirmar(T('q.reabrir', nomeProjeto(p)), { titulo: T('d.reabrir'), textoOk: T('d.reabrir') }).then(function (ok) {
    if (!ok || !buscarProjeto(p.id)) return;
    p.status = 'ativo'; p.concluidoEm = null; p.canceladoEm = null;
    aplicar(T('t.reaberto'));
  });
}
function excluirProjeto() {
  if (!Auth.souGPouCoordenador()) return;
  const p = projetoAtual();
  const ops = opsDoProjeto(p.id);
  confirmar(T('q.excluirTudo', nomeProjeto(p), ops.length), { titulo: T('btn.excluir'), textoOk: T('btn.excluir'), perigo: true }).then(function (ok) {
    if (!ok) return;
    // tudo o que é do projeto (OPs, RNCs, PGMs, tarefas, conversa, planilha,
    // comerciais, serviços e as filas das máquinas), por último o projeto
    Cascata.apagarProjeto(p, ops.map(function (o) { return o.id; }), Auth.souGerente() ? estado.maquinas : []).then(function (r) {
      estado.projetos = estado.projetos.filter(function (x) { return x.id !== p.id; });
      irPara('projetos');
      redesenhar();
      const falhou = r.partes.filter(function (x) { return !x.ok; }).map(function (x) { return x.nome; });
      toast(T('t.excluidoTudo', nomeProjeto(p), ops.length) + (falhou.length ? ' ' + T('t.excluidoResto', falhou.join(', ')) : ''));
    }).catch(function (e) { avisoErro(e); });
  });
}

/* --------------------------------------------------------- reagendar */
/* Reprogramar: quem decide é o GP (ou o gerente). Cada data muda sozinha —
   a produção não é atrelada ao PCP. */
function abrirReagendar() {
  const p = projetoAtual();
  if (Projeto.aguardandoCronograma(p)) { abrirEditarProjeto('f-pcpInicio'); return; }
  $('reagendar-box').style.display = 'flex';
  $('reagendar-campo').value = Projeto.status(p) === 'atrasado' ? 'entrega' : 'pcpFim';
  atualizarDataReagendar();
  $('reagendar-data').focus();
}
function atualizarDataReagendar() {
  const p = projetoAtual();
  const campo = $('reagendar-campo').value;
  if (p) $('reagendar-data').value = p[campo] || (campo === 'prodInicio' ? Producao.inicio(p) || '' : '');
}
export function fecharReagendar() { const box = $('reagendar-box'); if (box) box.style.display = 'none'; }
export function reagendarAberto() { return $('reagendar-box').style.display === 'flex'; }
function confirmarReagendar() {
  const p = projetoAtual();
  const campo = Projeto.CAMPOS_DATA.indexOf($('reagendar-campo').value) >= 0 ? $('reagendar-campo').value : 'pcpFim';
  const nova = $('reagendar-data').value;
  const nomes = { pcpInicio: T('d.inicioPcp'), pcpFim: T('d.fimPcp'), prodInicio: T('d.inicioProd'), prodFim: T('d.fimProd'), entrega: T('d.entregaCampo') };
  if (!nova) { toast(T('t.escolhaData'), { tipo: 'erro' }); return; }
  const novas = { pcpInicio: p.pcpInicio, pcpFim: p.pcpFim, prodInicio: p.prodInicio || null, prodFim: p.prodFim, entrega: p.entrega };
  novas[campo] = nova;
  const v = Projeto.validarCronograma(novas);
  if (!v.ok) { toast(v.msg, { tipo: 'erro' }); return; }
  const antigo = p[campo];
  if (antigo === nova) { fecharReagendar(); return; }
  Projeto.registrarReprogramacao(p, { [campo]: nova }, Auth.nomeExibicao(), 'reagendamento');
  p[campo] = nova;
  fecharReagendar();
  Projeto.avisosCronograma(p).forEach(function (a) { toast(a, { tipo: 'erro' }); });
  aplicar(T('t.novaData', nomes[campo], br(nova), br(antigo))).then(function () {
    // notificação 3: o técnico fica sabendo que as datas mudaram
    if (p.responsavelUid) Auth.criarNotificacao(p.responsavelUid, 'datas', T('notif.datasCampo', nomeProjeto(p), nomes[campo], br(nova)), p.id);
  });
}

/* ---------------------------------------------------------- checklist */
function marcarItem(_valor, _b, el) {
  const p = projetoAtual(), i = Number(el.dataset.arg), it = p && p.checklist[i];
  if (!it) return;
  it.done = el.checked;
  it.doneAt = it.done ? hoje() : null;
  el.blur();
  aplicar();
}
// Reajuste dentro do prazo: se não couber no fim do PCP, desfaz e avisa.
function reajustar(p, fixo, desfazer) {
  const r = Projeto.redistribuir(p, fixo);
  if (r.ok) return true;
  desfazer();
  toast(T('cr.naoCabe', br(p.pcpFim)), { tipo: 'erro' });
  renderDetalhe();
  return false;
}
function fimDa(p, i) { const c = Cronograma.calcular(Object.assign({}, p, { checklist: p.checklist.slice() })); return c.itens[i] ? c.itens[i].fim : null; }
function mudarDias(valor, _b, el) {
  const p = projetoAtual(), i = Number(el.dataset.arg), it = p && p.checklist[i];
  if (!it || it.done) return;
  const antes = it.dias, deFim = fimDa(p, i);
  it.dias = Math.min(DIAS_MAX_TAREFA, Math.max(0, Math.round(Number(valor)) || 0));
  el.blur();
  if (!reajustar(p, i, function () { it.dias = antes; })) return;
  Projeto.registrarChecklist(p, 'remarcou', it.t, Auth.nomeExibicao(), deFim, fimDa(p, i));
  aplicar();
}
// O técnico muda a data prevista (fim) de uma tarefa: vira a duração dela.
function mudarFimTarefa(valor, _b, el) {
  const p = projetoAtual(), i = Number(el.dataset.arg), it = p && p.checklist[i];
  if (!it || it.done || !valor) return;
  const c = Cronograma.calcular(p), ini = c.itens[i] && c.itens[i].inicio;
  el.blur();
  if (!ini || valor < ini) { toast(T('cr.antesDoInicio', br(ini)), { tipo: 'erro' }); renderDetalhe(); return; }
  if (p.pcpFim && valor > p.pcpFim) { toast(T('cr.naoCabe', br(p.pcpFim)), { tipo: 'erro' }); renderDetalhe(); return; }
  const antes = it.dias, deFim = c.itens[i].fim;
  it.dias = Math.min(DIAS_MAX_TAREFA, Math.max(1, Cronograma.duracaoUtil(ini, valor, p.paralisacoes)));
  if (!reajustar(p, i, function () { it.dias = antes; })) return;
  Projeto.registrarChecklist(p, 'remarcou', it.t, Auth.nomeExibicao(), deFim, fimDa(p, i));
  aplicar();
}
function addItemChecklist() {
  const input = $('detail-checklist-new'), t = input.value.trim().slice(0, 160);
  const p = projetoAtual();
  if (!t || !p) { input.focus(); return; }
  const dias = Math.min(DIAS_MAX_TAREFA, Math.max(0, Number($('detail-checklist-dias').value) || 0));
  const pos = $('detail-checklist-pos').value === '' ? p.checklist.length : Math.min(p.checklist.length, Number($('detail-checklist-pos').value));
  // sem duração: entra com a média das não feitas (o reajuste divide o tempo)
  const naoFeitas = p.checklist.filter(function (i) { return !i.done; });
  const media = naoFeitas.length ? Math.max(1, Math.round(naoFeitas.reduce(function (a, i) { return a + (Number(i.dias) || 0); }, 0) / naoFeitas.length)) : 1;
  p.checklist.splice(pos, 0, { t: t, dias: dias || media, done: false, doneAt: null, obs: '', obsEm: null });
  if (!reajustar(p, dias ? pos : undefined, function () { p.checklist.splice(pos, 1); })) return;
  Projeto.registrarChecklist(p, 'incluiu', t, Auth.nomeExibicao());
  input.value = '';
  $('detail-checklist-dias').value = '0';
  aplicar();
  input.focus();
}
function removerItem(idx) {
  const p = projetoAtual(), i = Number(idx), it = p && p.checklist[i];
  if (!it) return;
  if (it.done) { toast(T('cr.naoApagaFeita'), { tipo: 'erro' }); return; }
  const id = p.id, copia = JSON.parse(JSON.stringify(it));
  confirmar(T('cr.apagarQ', it.t), { titulo: T('cr.remover'), textoOk: T('btn.excluir'), perigo: true }).then(function (ok) {
    if (!ok || !buscarProjeto(id)) return;
    p.checklist.splice(i, 1);
    Projeto.redistribuir(p);
    Projeto.registrarChecklist(p, 'apagou', copia.t, Auth.nomeExibicao());
    aplicar(T('t.tarefaRemovida'));
  });
}

/* -------------------------------------------------------- observação */
let obs = null;   // { id, idx }
function abrirObs(idx) {
  const p = projetoAtual(), i = Number(idx), it = p && p.checklist[i];
  if (!it) return;
  obs = { id: p.id, idx: i };
  $('obs-tarefa').textContent = it.t;
  $('obs-texto').value = it.obs || '';
  $('obs-apagar').style.display = (it.obs || '').trim() ? 'inline-block' : 'none';
  abrirModal('modal-obs', { foco: 'obs-texto', aoFechar: function () { obs = null; } });
}
function salvarObs(apagar) {
  if (!obs) return;
  const p = buscarProjeto(obs.id), it = p && p.checklist[obs.idx];
  if (!it) { fecharModal('modal-obs'); return; }
  const txt = apagar ? '' : $('obs-texto').value.trim().slice(0, 2000);
  it.obs = txt;
  it.obsEm = txt ? hoje() : null;
  fecharModal('modal-obs');
  aplicar(T(txt ? 'cr.obsSalva' : 'cr.obsApagada')).then(function () {
    // observação de GP/coordenador avisa quem cuida do projeto
    if (txt && p.responsavelUid && Auth.souGPouCoordenador()) {
      Auth.criarNotificacao(p.responsavelUid, 'observacao', T('notif.observacao', it.t, p.commessa), p.id);
    }
  });
}

/* --------------------------------------------------------------- chat */
let pararChat = null, chatDoProjeto = null;
export function atualizarInscricaoChat() {
  const alvo = Auth.logado() && !Auth.areaProgramador() && !Auth.souCQ() ? estado.idDetalhe : null;
  if (alvo === chatDoProjeto && pararChat) return;
  if (pararChat) { pararChat(); pararChat = null; }
  chatDoProjeto = alvo;
  const lista = $('detail-chat-lista');
  if (lista) lista.innerHTML = '';
  if (alvo) pararChat = Auth.escutarChat(alvo, renderChat);
}
export function pararInscricaoChat() {
  if (pararChat) { pararChat(); pararChat = null; }
  chatDoProjeto = null;
}
function renderChat(msgs) {
  const el = $('detail-chat-lista');
  if (!el) return;
  if (msgs === null) { el.innerHTML = '<div class="hint-txt">' + esc(T('chat.indisponivel')) + '</div>'; return; }
  const meuUid = Auth.uid();
  const noFim = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.innerHTML = msgs.length ? msgs.map(function (m) {
    const meu = m.autorUid === meuUid;
    const quando = m.criadoEm && dataDoInstante(m.criadoEm) ? br(dataDoInstante(m.criadoEm)) + ' ' + horaDoInstante(m.criadoEm) : '';
    return '<div class="chat-msg' + (meu ? ' meu' : '') + '">' +
      '<div class="chat-autor">' + esc(m.autorNome || '—') + (quando ? ' <span class="chat-quando">' + esc(quando) + '</span>' : '') + '</div>' +
      '<div class="chat-texto">' + esc(m.texto) + '</div></div>';
  }).join('') : '<div class="hint-txt">' + esc(T('chat.vazio')) + '</div>';
  if (noFim || msgs.length && msgs[msgs.length - 1].autorUid === meuUid) el.scrollTop = el.scrollHeight;
}
function enviarChat() {
  const input = $('detail-chat-texto');
  const txt = input.value.trim().slice(0, 2000);
  if (!txt || !estado.idDetalhe) return;
  input.value = '';
  const p = projetoAtual();
  Auth.enviarMensagemChat(estado.idDetalhe, txt).then(function () {
    // notificação 13: GP e técnico do projeto (menos quem escreveu)
    if (p) Auth.notificarVarios([p.gpUid, p.responsavelUid], 'chat', T('notif.chat', nomeProjeto(p), Auth.nomeExibicao(), txt.slice(0, 200)), p.id);
  }).catch(function (e) {
    input.value = txt;
    toast(T('chat.erro'), { tipo: 'erro' });
    console.warn(e);
  });
}

document.addEventListener('change', function (e) {
  if (e.target && e.target.id === 'reagendar-campo') atualizarDataReagendar();
});

registrarAcoes({
  paralisarProjeto: paralisarProjeto, retomarProjeto: retomarProjeto,
  cancelarProjeto: cancelarProjeto, reabrirProjeto: reabrirProjeto, excluirProjeto: excluirProjeto,
  pedirParalisar: function () { Pedidos.pedir(projetoAtual(), 'paralisar'); },
  pedirCancelar: function () { Pedidos.pedir(projetoAtual(), 'cancelar'); },
  abrirReagendar: abrirReagendar, fecharReagendar: fecharReagendar, confirmarReagendar: confirmarReagendar,
  marcarItem: marcarItem, mudarDias: mudarDias, mudarFimTarefa: mudarFimTarefa, addItemChecklist: addItemChecklist, removerItem: removerItem,
  abrirObs: abrirObs, salvarObs: function () { salvarObs(false); }, apagarObs: function () { salvarObs(true); },
  fecharObs: function () { fecharModal('modal-obs'); },
  enviarChat: enviarChat
});
