/* ---------------------------------------------------------------------------
   Carga — telas de carga máquina (usinagem) e carga fábrica (caldeiraria).
     programador de usinagem → carga máquina · programador de caldeiraria →
     carga fábrica · Gerente de PCP → as duas (abas)
   O cálculo fica em dominio/carga.js; a gravação em dados/carga.js.
--------------------------------------------------------------------------- */
import { estado } from '../estado.js';
import { esc, br, brCurto, hoje } from '../nucleo/fmt.js';
import { T, plural } from '../i18n/index.js';
import * as Carga from '../dominio/carga.js';
import * as Projeto from '../dominio/projeto.js';
import * as Producao from '../dominio/producao.js';
import * as Auth from '../dados/auth.js';
import * as DadosCarga from '../dados/carga.js';
import { kpi } from './componentes.js';
import * as Cal from '../dominio/calendario.js';
import { htmlEditor } from './calendarioEditor.js';
import { abrirModal, fecharModal } from './modal.js';
import { agendasAtuais } from './programacao.js';
import { renderCargaMaquina } from './cargaMaquina.js';
import { $, registrarAcoes } from './dom.js';
import { confirmar } from './modal.js';
import { toast } from './toast.js';
import { avisoErro } from './app.js';
import * as DadosProg from '../dados/programacao.js';
import { desenhar, cor, falhaGrafico } from './graficos.js';

let abaCarga = null;          // 'usinagem' | 'cortes' (máquinas da caldeiraria)

function areasPermitidas() {
  const p = Auth.papel();
  if (p === 'prog_usinagem') return ['usinagem'];
  if (p === 'prog_caldeiraria') return ['cortes'];
  if (p === 'gerente_pcp') return ['usinagem', 'cortes'];
  return [];
}
function podeEditar(area) { return areasPermitidas().indexOf(area) >= 0; }
function fmtNum(n, casas) {
  return Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: casas == null ? 0 : casas, minimumFractionDigits: 0 });
}
function rotSemana(s, i) { return i === 0 ? T('cg.estaSemana') : brCurto(s.inicio); }

// Situação da leitura automática do Protheus (Gerência, administrador e programadores)
function renderProtheus() {
  const el = $('pth-situacao'), s = estado.protheus;
  if (!el) return;
  el.hidden = !s;
  if (!s) return;
  const quando = function (iso) { return iso ? brCurto(iso.slice(0, 10)) + ' ' + iso.slice(11, 16) : '—'; };
  const sem = (s.semProjeto || []).map(function (x) { return x.commessa + ' (' + x.ops + ')'; });
  el.className = 'pth-situacao' + (s.ok ? '' : ' pth-erro');
  el.innerHTML = '<b>' + esc(T('pth.titulo')) + '</b> ' +
    (s.ok ? esc(T('pth.ok', quando(s.ultimaLeitura), s.usinagem || 0, s.caldeiraria || 0))
      : esc(T('pth.erro', quando(s.ultimaLeitura), s.erro || '—', quando(s.ultimaOk)))) +
    (sem.length ? ' · <span title="' + esc(sem.join(', ')) + '">' + esc(T('pth.semProjeto', sem.length)) + '</span>' : '');
}

export function renderCarga() {
  renderProtheus();
  const areas = areasPermitidas();
  if (!areas.length) return;
  if (areas.indexOf(abaCarga) < 0) abaCarga = areas[0];
  $('carga-abas').innerHTML = areas.length > 1 ? areas.map(function (a) {
    return '<button type="button" class="carga-aba' + (a === abaCarga ? ' ativa' : '') + '" role="tab" aria-selected="' + (a === abaCarga) + '"' +
      ' data-acao="abaCarga" data-arg="' + a + '">' + esc(T('cg.aba.' + a)) + '</button>';
  }).join('') : '';
  renderUsinagem();
}

/* ------------------------------------------------------- carga máquina */
export function resumoMaquinas(h) {
  const sems = Carga.semanas(Carga.SEMANAS_PADRAO, h);
  // só a usinagem (os cortes da caldeiraria têm a programação deles)
  const maquinas = (estado.maquinas || []).filter(function (m) { return m.ativa !== false && m.area !== 'caldeiraria'; });
  const r = Carga.cargaMaquinas(estado.ops, estado.projetos, maquinas, sems, h, estado.setores, agendasAtuais(h),
    function (m, s) { return Cal.horasNoPeriodo(m, s.inicio, s.fim); });
  const capSemanas = sems.map(function (_s, i) { return r.linhas.reduce(function (t, l) { return t + l.capSemanas[i]; }, 0); });
  const semana = r.linhas.map(function (l) { return l.porSemana; })
    .reduce(function (acc, v) { return acc.map(function (x, i) { return x + v[i]; }); }, sems.map(function () { return 0; }));
  return { sems: sems, r: r, capTotal: capSemanas[0], capSemanas: capSemanas, semana: semana };
}

// Setores que aparecem nos PDFs das OPs de usinagem e a máquina de cada um.
function renderSetores(editar) {
  const ativas = (estado.maquinas || []).filter(function (m) { return m.ativa !== false && m.area !== 'caldeiraria'; });
  const vistos = {};
  estado.ops.forEach(function (o) {
    if (o.area !== 'usinagem' || !Array.isArray(o.operacoes)) return;
    o.operacoes.forEach(function (x) { const k = Carga.chaveSetor(x.setor); if (k && !vistos[k]) vistos[k] = x.setor; });
  });
  const mapa = estado.setores || {};
  const resolvidoK = function (k) { return Object.prototype.hasOwnProperty.call(mapa, k) || !!Carga.maquinaDoSetor(vistos[k], ativas, null); };
  // os que ainda não têm máquina vêm primeiro
  const chaves = Object.keys(vistos).sort(function (a, b) { return (resolvidoK(a) ? 1 : 0) - (resolvidoK(b) ? 1 : 0) || a.localeCompare(b); });
  if (!chaves.length) { $('cu-setores').innerHTML = '<div class="hint-txt">' + esc(T('cg.semSetores')) + '</div>'; return; }
  const pend = chaves.filter(function (k) { return !resolvidoK(k); }).length;
  $('cu-setores').innerHTML = (pend ? '<div class="cg-setores-pend">⚠ ' + esc(T('cg.setoresPend', pend)) + '</div>' : '') + chaves.map(function (k) {
    const temEscolha = Object.prototype.hasOwnProperty.call(mapa, k);
    const auto = temEscolha ? null : Carga.maquinaDoSetor(vistos[k], ativas, null);
    const atual = temEscolha ? (mapa[k] === '' ? '' : mapa[k]) : '__auto';
    const nomeDe = function (id) { const m = ativas.find(function (x) { return x.id === id; }); return m ? m.nome : '—'; };
    const resolvido = temEscolha || !!auto;
    if (!editar) {
      const txt = temEscolha ? (mapa[k] ? nomeDe(mapa[k]) : T('cg.naoMaquina')) : (auto ? nomeDe(auto) + ' (' + T('cg.auto') + ')' : T('cg.semEscolha'));
      return '<div class="carga-setor' + (resolvido ? '' : ' pendente') + '"><b>' + esc(vistos[k]) + '</b><span class="hint-txt">' + esc(txt) + '</span></div>';
    }
    const opcoes = '<option value="__auto"' + (atual === '__auto' ? ' selected' : '') + '>' + esc(auto ? T('cg.autoCom', nomeDe(auto)) : T('cg.semEscolha')) + '</option>' +
      '<option value=""' + (atual === '' ? ' selected' : '') + '>' + esc(T('cg.naoMaquina')) + '</option>' +
      ativas.map(function (m) { return '<option value="' + esc(m.id) + '"' + (atual === m.id ? ' selected' : '') + '>' + esc(m.nome) + '</option>'; }).join('');
    return '<div class="carga-setor' + (resolvido ? '' : ' pendente') + '"><b>' + esc(vistos[k]) + '</b>' +
      '<select data-change="escolherSetor" data-arg="' + esc(k) + '" aria-label="' + esc(T('cg.maquinaDoSetor', vistos[k])) + '">' + opcoes + '</select></div>';
  }).join('');
}

function areaMaq() { return abaCarga === 'cortes' ? 'caldeiraria' : 'usinagem'; }
function daArea(m) { return (m.area === 'caldeiraria' ? 'caldeiraria' : 'usinagem') === areaMaq(); }
let semGraf = 0;   // semana escolhida no gráfico (0 = esta semana)
function corFaixa(pct) { const f = Carga.faixa(pct); return cor(f === 'sobrecarga' ? '--rust' : (f === 'alta' ? '--amber' : '--green')); }
function renderUsinagem() {
  const h = hoje(), cortes = abaCarga === 'cortes';
  const editar = podeEditar(abaCarga);
  // a carga em horas por semana (resumo, gráfico e tabela) é da usinagem
  $('cu-resumo').style.display = cortes ? 'none' : '';
  const bloco = document.querySelector('#cu-config .carga-bloco');
  if (bloco) bloco.style.display = cortes ? 'none' : '';
  $('cu-setores-card').style.display = cortes ? 'none' : '';
  if (!cortes) cargaSemanal(h);

  // programação: aguardando, fila de cada máquina, finalizadas
  renderCargaMaquina('cu-programacao', areaMaq());

  // máquinas e recursos em cartões (agrupados pelo tipo; recursos à parte)
  const maqsArea = (estado.maquinas || []).filter(daArea);
  const tipos = Array.from(new Set(maqsArea.filter(function (m) { return !m.recurso; }).map(function (m) { return String(m.tipo || '').trim(); }).filter(Boolean))).sort();
  const grupos = {};
  maqsArea.forEach(function (m) { const g = m.recurso ? '__rec' : (String(m.tipo || '').trim() || T('cm.semTipo')); (grupos[g] = grupos[g] || []).push(m); });
  const cartao = function (m) {
    const nFila = (m.fila || []).filter(function (f) { return !f.feita; }).length;
    return '<div class="cg-maq' + (m.ativa === false ? ' inativa' : '') + (editar ? ' editavel' : '') + '"' + (editar ? ' data-acao="abrirMaquina" data-arg="' + esc(m.id) + '" role="button" tabindex="0"' : '') + '>' +
      '<div class="cg-maq-nome">' + esc(m.nome) + '</div><div class="cg-maq-tipo">' + esc(m.tipo || '—') + '</div>' +
      '<div class="cg-maq-det">' + esc(T('cg.naFila', nFila)) + (m.calendario ? ' · ' + esc(T('cg.calProprioCurto')) : '') + (m.ativa === false ? ' · ' + esc(T('cg.inativa')) : '') + '</div>' +
      (editar ? '<button type="button" class="cg-maq-x" data-acao="excluirMaquina" data-arg="' + esc(m.id) + '" title="' + esc(T('btn.excluir')) + '" aria-label="' + esc(T('btn.excluir') + ' — ' + m.nome) + '">🗑</button>' : '') + '</div>';
  };
  const nomesGrupos = Object.keys(grupos).filter(function (g) { return g !== '__rec'; }).sort();
  let html = nomesGrupos.map(function (g) {
    return '<div class="cg-grupo"><div class="cg-grupo-tit">' + esc(g) + '</div><div class="cg-maqs">' + grupos[g].map(cartao).join('') + '</div></div>';
  }).join('');
  if (editar) html += '<div class="cg-grupo"><div class="cg-maqs"><button type="button" class="cg-maq cg-maq-nova" data-acao="novaMaquina">' + esc(T('cg.novaMaquina')) + '</button></div></div>';
  if (!cortes) {
    const recs = grupos.__rec || [];
    const faltam = [['Ajustagem', 'Ajustador'], ['Controle de Qualidade', 'Inspetor de qualidade']].filter(function (x) { return !recs.some(function (m) { return m.nome === x[0]; }); });
    html += '<div class="cg-grupo"><div class="cg-grupo-tit">' + esc(T('cg.recursosTit')) + '</div><div class="cg-maqs">' + recs.map(cartao).join('') +
      (editar ? faltam.map(function (x) { return '<button type="button" class="cg-maq cg-maq-nova" data-acao="novoRecurso" data-arg="' + esc(x[0]) + '" data-arg2="' + esc(x[1]) + '">+ ' + esc(x[0]) + '</button>'; }).join('') +
        '<button type="button" class="cg-maq cg-maq-nova" data-acao="novoRecurso">' + esc(T('cg.novoRecurso')) + '</button>' : '') + '</div></div>';
  }
  $('cu-maquinas').innerHTML = (maqsArea.length || editar ? html : '<div class="hint-txt">' + esc(T('cg.nenhumaMaquina')) + '</div>') +
    (cortes ? turnoCorteHtml(maqsArea, editar) : '');
  $('maq-tipos').innerHTML = tipos.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('');

  // Datas e horas da área
  $('cu-calendario').innerHTML = htmlEditor(areaMaq(), editar);
  if (!cortes) renderSetores(editar);
}

// Carga semanal: semanas em cima (clique escolhe) e as máquinas da semana embaixo; tabela opcional
function cargaSemanal(h) {
  const x = resumoMaquinas(h), r = x.r;
  const pctSemana = Carga.ocupacao(x.semana[0], x.capTotal);
  const semProg = r.resumo.semMaquina + r.resumo.semHoras;
  $('cu-resumo').innerHTML =
    kpi(T('cg.maquinas'), String(r.linhas.length)) +
    kpi(T('cg.capSemana'), fmtNum(x.capTotal) + ' h') +
    kpi(T('cg.estaSemanaK'), '<span class="carga-' + Carga.faixa(pctSemana) + '-txt">' + fmtNum(x.semana[0], 1) + ' h · ' + pctSemana + '%</span>') +
    kpi(T('cg.semProgramacao'), '<span style="color:var(' + (semProg ? '--amber-ink' : '--green') + ')">' + semProg + '</span>');
  if (semGraf >= x.sems.length) semGraf = 0;
  // tabela (dentro de "ver tabela")
  if (!r.linhas.length) {
    $('cu-grade').innerHTML = '<div class="empty-state">' + esc(T(podeEditar('usinagem') ? 'cg.semMaquinasEdit' : 'cg.semMaquinas')) + '</div>';
  } else {
    const cab = '<tr><th>' + esc(T('cg.maquina')) + '</th>' + x.sems.map(function (s, i) { return '<th>' + esc(rotSemana(s, i)) + '</th>'; }).join('') + '</tr>';
    const linhas = r.linhas.map(function (l) {
      return '<tr><td class="carga-maq"><b>' + esc(l.maquina.nome) + '</b><span>' + esc(T('cg.capSem', fmtNum(l.capSemanas[0]))) + '</span></td>' +
        l.porSemana.map(function (v, i) {
          const pct = Carga.ocupacao(v, l.capSemanas[i]);
          return '<td><div class="carga-cel carga-' + (v ? Carga.faixa(pct) : 'vazia') + '" title="' + esc(T('cg.celTit', fmtNum(v, 1), fmtNum(l.capSemanas[i]))) + '">' +
            (v ? '<b>' + pct + '%</b><span>' + fmtNum(v, 1) + ' h</span>' : '<span>—</span>') + '</div></td>';
        }).join('') + '</tr>';
    }).join('');
    const total = '<tr class="carga-total"><td><b>' + esc(T('cg.total')) + '</b></td>' + x.semana.map(function (v, i) {
      const pct = Carga.ocupacao(v, x.capSemanas[i]);
      return '<td><div class="carga-cel carga-' + (v ? Carga.faixa(pct) : 'vazia') + '">' + (v ? '<b>' + pct + '%</b><span>' + fmtNum(v, 1) + ' h</span>' : '<span>—</span>') + '</div></td>';
    }).join('') + '</tr>';
    $('cu-grade').innerHTML = '<div class="carga-grade-wrap"><table class="carga-grade">' + cab + linhas + total + '</table></div>';
  }
  if (!window.Chart) { falhaGrafico('chartCargaSemanas'); falhaGrafico('chartCargaMaquinas'); return; }
  const fonte = { family: 'Inter', size: 11 };
  const pcts = x.semana.map(function (v, i) { return Carga.ocupacao(v, x.capSemanas[i]); });
  desenhar('chartCargaSemanas', { type: 'bar',
    data: { labels: x.sems.map(rotSemana), datasets: [
      { type: 'bar', label: T('cg.cargaPct'), data: pcts, order: 2, borderRadius: 6, borderSkipped: false,
        backgroundColor: pcts.map(function (p, i) { const c = corFaixa(p); return i === semGraf ? c : c + 'AA'; }),
        borderColor: pcts.map(function (_p, i) { return i === semGraf ? cor('--ink') : 'transparent'; }), borderWidth: 2 },
      { type: 'line', label: T('cg.capacidade100'), data: x.sems.map(function () { return 100; }), order: 1, borderColor: cor('--ink-dim'), borderDash: [6, 4], borderWidth: 2, pointRadius: 0, fill: false }] },
    options: { responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      onClick: function (_e, els) { if (els && els.length) { semGraf = els[0].index; cargaSemanal(hoje()); } },
      plugins: { legend: { display: false },
        tooltip: { callbacks: { label: function (c) { return c.datasetIndex ? '' : T('cg.tipSemana', c.parsed.y, fmtNum(x.semana[c.dataIndex], 1), fmtNum(x.capSemanas[c.dataIndex])); } } } },
      scales: { x: { grid: { display: false }, ticks: { font: fonte, color: cor('--ink-dim') } },
        y: { beginAtZero: true, suggestedMax: 120, ticks: { font: fonte, color: cor('--ink-dim'), callback: function (v) { return v + '%'; } }, grid: { color: cor('--line-soft') } } } } });
  // máquinas na semana escolhida (da mais carregada para a menos)
  const ls = r.linhas.map(function (l) { return { nome: l.maquina.nome, h: l.porSemana[semGraf], cap: l.capSemanas[semGraf], pct: Carga.ocupacao(l.porSemana[semGraf], l.capSemanas[semGraf]) }; })
    .sort(function (a, b) { return b.pct - a.pct || b.h - a.h; });
  $('cg-graf-maq-tit').textContent = T('cg.maqNaSemana', rotSemana(x.sems[semGraf], semGraf));
  $('cg-graf-maq-box').style.height = Math.max(160, ls.length * 34 + 40) + 'px';
  desenhar('chartCargaMaquinas', { type: 'bar',
    data: { labels: ls.map(function (l) { return l.nome; }), datasets: [{ label: T('cg.cargaPct'), data: ls.map(function (l) { return l.pct; }),
      backgroundColor: ls.map(function (l) { return corFaixa(l.pct); }), borderRadius: 5, borderSkipped: false }] },
    options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: function (c) { const l = ls[c.dataIndex]; return T('cg.tipSemana', l.pct, fmtNum(l.h, 1), fmtNum(l.cap)); } } } },
      scales: { x: { beginAtZero: true, suggestedMax: 120, ticks: { font: fonte, color: cor('--ink-dim'), callback: function (v) { return v + '%'; } }, grid: { color: function (c) { return c.tick && c.tick.value === 100 ? cor('--ink-dim') : cor('--line-soft'); } } },
        y: { grid: { display: false }, ticks: { font: fonte, color: cor('--ink') } } } } });
}

/* ------------------------------------------- editar máquina / recurso */
let editando = null;   // { id?, recurso }
function abrirMaquina(m, novo) {
  editando = { id: m && m.id || null, recurso: !!(novo ? novo.recurso : m && m.recurso) };
  $('maq-titulo').textContent = T(editando.recurso ? (editando.id ? 'cg.editarRecurso' : 'cg.novoRecursoTit') : (editando.id ? 'cg.editarMaquina' : 'cg.novaMaquinaTit'));
  $('maq-tipo-rot').textContent = T(editando.recurso ? 'cg.quemFaz' : 'cm.tipoRot');
  $('maq-nome').value = (m && m.nome) || (novo && novo.nome) || '';
  $('maq-tipo').value = (m && m.tipo) || (novo && novo.tipo) || '';
  $('maq-ativa').checked = !m || m.ativa !== false;
  $('maq-cal-proprio').checked = !!(m && m.calendario);
  $('maq-cal-proprio').disabled = !editando.id;
  $('maq-excluir').hidden = !editando.id;
  $('maq-erro').textContent = '';
  $('maq-calendario').innerHTML = m && m.calendario ? htmlEditor('maq:' + m.id, true) : (editando.id ? '' : '<div class="hint-txt">' + esc(T('cg.calDepois')) + '</div>');
  abrirModal('modal-maquina', { foco: 'maq-nome', aoFechar: function () { editando = null; } });
}
export function renderJanelaMaquina() {
  if (!editando || !editando.id || !$('modal-maquina').classList.contains('open')) return;
  const m = maquinaPorId(editando.id);
  if (!m) return;
  const foco = document.activeElement && document.activeElement.closest && document.activeElement.closest('#maq-calendario');
  if (!foco) $('maq-calendario').innerHTML = m.calendario ? htmlEditor('maq:' + m.id, true) : '';
}
function excluirMaq(id) {
  const m = maquinaPorId(id); if (!m) return;
  const ativas = (m.fila || []).filter(function (f) { return !f.feita; }).length;
  confirmar(T('cg.excluirMaquinaQ2', m.nome, ativas), { titulo: T('btn.excluir'), textoOk: T('btn.excluir'), perigo: true }).then(function (ok) {
    if (!ok) return;
    // as operações já finalizadas nela passam para outra do mesmo tipo (não voltam a "aguardando")
    const feitas = (m.fila || []).filter(function (f) { return f.feita; });
    const irma = (estado.maquinas || []).find(function (x) { return x.id !== m.id && x.area === m.area && String(x.tipo || '') === String(m.tipo || ''); });
    const antes = feitas.length && irma ? DadosProg.salvarFila(irma.id, (irma.fila || []).concat(feitas)) : Promise.resolve();
    antes.then(function () { return DadosCarga.excluirMaquina(id); }).then(function () { fecharModal('modal-maquina'); toast(T('cg.maquinaExcluida', m.nome)); })
      .catch(function (e) { avisoErro(e); });
  });
}
function turnoCorteHtml(maqs, editar) {
  const linhas = [];
  maqs.forEach(function (m) { Object.keys(m.extras || {}).sort().forEach(function (d) { linhas.push({ m: m, d: d, t: m.extras[d] }); }); });
  return '<div class="panel-title cm-turno-tit">' + esc(T('cg.turnoTit')) + '</div><div class="panel-note">' + esc(T('cg.turnoNota')) + '</div>' +
    (linhas.length ? linhas.map(function (x) {
      return '<div class="carga-maq-linha"><b>' + esc(x.m.nome) + '</b><span class="mono">' + esc(br(x.d)) + '</span><span class="pill-cf ' + (x.t === 'extensao' ? 'cf-prazo' : 'cf-atraso') + '">' + esc(T('cg.extra.' + x.t)) + '</span>' +
        (editar ? '<button type="button" class="rm" data-acao="tirarExtraMaq" data-arg="' + esc(x.m.id) + '" data-arg2="' + esc(x.d) + '" aria-label="' + esc(T('btn.excluir')) + '">✕</button>' : '') + '</div>';
    }).join('') : '<div class="hint-txt">' + esc(T('cg.semExtras')) + '</div>') +
    (editar && maqs.length ? '<div class="carga-maq-form"><select id="cu-ext-maq" aria-label="' + esc(T('cg.maquina')) + '">' + maqs.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.nome) + '</option>'; }).join('') + '</select>' +
      '<input type="date" id="cu-ext-dia" aria-label="' + esc(T('cg.extDia')) + '"><select id="cu-ext-tipo" aria-label="' + esc(T('cg.extTipo')) + '"><option value="extensao">' + esc(T('cg.extra.extensao')) + '</option><option value="folga">' + esc(T('cg.extra.folga')) + '</option></select>' +
      '<button type="button" class="btn btn-outline" data-acao="addExtraMaq">' + esc(T('cg.adicionar')) + '</button></div>' : '');
}

/* ------------------------------------------------------- carga fábrica */
export function resumoFabrica(h) {
  const sems = Carga.semanas(Carga.SEMANAS_PADRAO, h);
  const cap = (estado.cfgFabrica || {}).capacidadeKgSemana || 0;
  return { sems: sems, r: Carga.cargaFabrica(estado.ops, estado.projetos, cap, sems, h) };
}

// Barras da carga por semana + linha da capacidade (usado também no painel).
export function desenharGraficoKg(id, sems, valores, capacidade, unidade) {
  const corBarra = valores.map(function (v) {
    const f = Carga.faixa(Carga.ocupacao(v, capacidade));
    return capacidade ? cor(f === 'sobrecarga' ? '--rust' : (f === 'alta' ? '--amber' : '--teal')) : cor('--teal');
  });
  const ds = [{ type: 'bar', label: T('cg.programado'), data: valores.map(function (v) { return Math.round(v * 10) / 10; }),
    backgroundColor: corBarra, borderRadius: 6, borderSkipped: false, order: 2 }];
  if (capacidade) ds.push({ type: 'line', label: T('cg.capacidade'), data: sems.map(function () { return capacidade; }),
    borderColor: cor('--ink-dim'), borderDash: [6, 4], borderWidth: 2, pointRadius: 0, fill: false, order: 1 });
  const fonte = { family: 'Inter', size: 11 };
  desenhar(id, { type: 'bar',
    data: { labels: sems.map(rotSemana), datasets: ds },
    options: { responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
      plugins: { legend: { display: true, position: 'bottom', labels: { color: cor('--ink-dim'), font: fonte, boxWidth: 10, boxHeight: 10, usePointStyle: true } },
        tooltip: { callbacks: { label: function (c) { return c.dataset.label + ': ' + fmtNum(c.parsed.y, 1) + ' ' + unidade; } } } },
      scales: { x: { grid: { display: false }, ticks: { font: fonte, color: cor('--ink-dim') } },
        y: { beginAtZero: true, ticks: { font: fonte, color: cor('--ink-dim') }, grid: { color: cor('--line-soft') } } } } });
}

/* --------------------------------------------------------------- ações */
function maquinaPorId(id) { return (estado.maquinas || []).find(function (m) { return m.id === id; }); }
function salvarMaq(m, mudanca) {
  const nova = Object.assign({}, m, mudanca);
  if (!String(nova.nome || '').trim() || !(Number(nova.horasDia) > 0 && Number(nova.horasDia) <= 24)) {
    toast(T('cg.maquinaInvalida'), { tipo: 'erro' }); renderCarga(); return;
  }
  DadosCarga.salvarMaquina(nova).catch(function (e) { avisoErro(e); renderCarga(); });
}

registrarAcoes({
  escolherSetor: function (v, _b, el) {
    DadosCarga.salvarSetor(el.dataset.arg, v === '__auto' ? null : v).catch(function (e) { avisoErro(e); renderCarga(); });
  },
  abaCarga: function (a) { abaCarga = a; renderCarga(); },
  abrirMaquina: function (id) { const m = maquinaPorId(id); if (m) abrirMaquina(m); },
  novaMaquina: function () { abrirMaquina(null, { recurso: false }); },
  novoRecurso: function (nome, tipo) { abrirMaquina(null, { recurso: true, nome: nome || '', tipo: tipo || '' }); },
  salvarMaquinaModal: function () {
    if (!editando) return;
    const nome = $('maq-nome').value.trim(), tipo = $('maq-tipo').value.trim();
    if (!nome) { $('maq-erro').textContent = T('cg.maquinaInvalida'); $('maq-nome').focus(); return; }
    const base = editando.id ? maquinaPorId(editando.id) : { horasDia: 8, area: areaMaq() };
    const dados = Object.assign({}, base, { nome: nome, tipo: tipo, ativa: $('maq-ativa').checked, recurso: editando.recurso });
    DadosCarga.salvarMaquina(dados).then(function () { fecharModal('modal-maquina'); toast(T('cg.maquinaSalva', nome)); }).catch(function (e) { avisoErro(e); });
  },
  excluirMaquinaModal: function () { if (editando && editando.id) excluirMaq(editando.id); },
  calProprioMaquina: function (_v, _b, el) {
    if (!editando || !editando.id) return;
    const m = maquinaPorId(editando.id); if (!m) return;
    // liga: começa com uma cópia do calendário geral; desliga: volta ao geral
    DadosCarga.salvarMaquina(Object.assign({}, m, { calendario: el.checked ? Cal.doArea(m.area) : null })).catch(function (e) { avisoErro(e); });
  },
  editarMaquinaNome: function (v, _b, el) { const m = maquinaPorId(el.dataset.arg); if (m) salvarMaq(m, { nome: v }); },
  editarMaquinaHoras: function (v, _b, el) { const m = maquinaPorId(el.dataset.arg); if (m) salvarMaq(m, { horasDia: Number(v) }); },
  editarMaquinaTipo: function (v, _b, el) { const m = maquinaPorId(el.dataset.arg); if (m) salvarMaq(m, { tipo: v }); },
  editarMaquinaAtiva: function (_v, _b, el) { const m = maquinaPorId(el.dataset.arg); if (m) salvarMaq(m, { ativa: el.checked }); },
  editarMaquinaExtensao: function (_v, _b, el) { const m = maquinaPorId(el.dataset.arg); if (m) salvarMaq(m, { extensao: el.checked }); },
  addExtraMaq: function () {
    const m = maquinaPorId($('cu-ext-maq').value), d = $('cu-ext-dia').value, t = $('cu-ext-tipo').value;
    if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast(T('com.erroData'), { tipo: 'erro' }); return; }
    const ex = Object.assign({}, m.extras || {}); ex[d] = t === 'folga' ? 'folga' : 'extensao';
    salvarMaq(m, { extras: ex });
  },
  tirarExtraMaq: function (id, d) { const m = maquinaPorId(id); if (!m) return; const ex = Object.assign({}, m.extras || {}); delete ex[d]; salvarMaq(m, { extras: ex }); },
  excluirMaquina: function (id) { excluirMaq(id); },
});
