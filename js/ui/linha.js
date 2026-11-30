/* ---------------------------------------------------------------------------
   Cronograma de planejamento (no lugar da Linha do tempo), como o quadro do
   mural / MS Project: à esquerda a tabela de cada projeto (commessa, cliente,
   descrição, peso, status, matéria-prima, início / término / progresso de cada
   processo, previsão de embarque); à direita o Gantt por dia, com uma cor por
   processo e o embarque em preto. Período: 4 semanas ou até a última entrega.
   Só visualização (as datas mudam no projeto). Imprime em A1 deitado.
--------------------------------------------------------------------------- */
import { estado, nomeProjeto, opsDoProjeto } from '../estado.js';
import { esc, br, hoje, nomeCurto, addDias, difDias, numeroBr } from '../nucleo/fmt.js';
import { inicioSemana } from '../dominio/semana.js';
import * as Producao from '../dominio/producao.js';
import * as Cal from '../dominio/calendario.js';
import { T, STATUS_LABEL } from '../i18n/index.js';
import * as Projeto from '../dominio/projeto.js';
import { $, registrarAcoes } from './dom.js';
import { cor } from './graficos.js';
import * as Auth from '../dados/auth.js';
import * as Store from '../dados/store.js';

function idElemento(id) { return 'tl-item-' + String(id).replace(/[^\w-]/g, '_'); }

// Visão "Fábrica" (todos os projetos da equipe, para todos os cargos) ou
// "Meus projetos" (os de cada um). Lembrada neste navegador.
let visao = lerVisao();
function lerVisao() { try { return localStorage.getItem('rostag.linha.visao') === 'meus' ? 'meus' : 'fabrica'; } catch (e) { return 'fabrica'; } }
// quem tem projetos "seus": GP, técnico e programadores (a Gerência vê todos; o CQ, só a fábrica)
function temMeus() { const p = Auth.papel(); return p === 'gp' || p === 'tecnico' || !!Auth.areaProgramador(); }
function meus() {
  const area = Auth.areaProgramador();
  if (!area) return estado.projetos;
  const ids = new Set(estado.ops.filter(function (o) { return o.area === area; }).map(function (o) { return o.projetoId; }));
  return estado.projetos.filter(function (p) { return ids.has(p.id); });
}
function daFabrica() {
  if (Auth.souGerente()) return estado.projetos;
  if (!estado.projetosFabrica) {
    Store.escutarTodos(function (l) { estado.projetosFabrica = l; if (document.getElementById('tab-linha').classList.contains('active')) renderLinha(); },
      function () { estado.projetosFabrica = null; });
  }
  return estado.projetosFabrica || estado.projetos;
}

let periodo = lerPeriodo();
function lerPeriodo() { try { return localStorage.getItem('rostag.cp.periodo') === 'tudo' ? 'tudo' : '4sem'; } catch (e) { return '4sem'; } }
const MAX_SEMANAS = 30;
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export function renderLinha() {
  if (!temMeus()) visao = 'fabrica';
  const v = $('tl-visao');
  if (v) v.innerHTML = temMeus() ? ['fabrica', 'meus'].map(function (k) {
    return '<button type="button" role="tab" aria-selected="' + (visao === k) + '" class="' + (visao === k ? 'ativa' : '') + '" data-acao="visaoLinha" data-arg="' + k + '">' + esc(T('tl.visao.' + k)) + '</button>';
  }).join('') : '';
  $('cp-periodo').innerHTML = ['4sem', 'tudo'].map(function (k) {
    return '<button type="button" role="tab" aria-selected="' + (periodo === k) + '" class="' + (periodo === k ? 'ativa' : '') + '" data-acao="periodoCronograma" data-arg="' + k + '">' + esc(T('cp.periodo.' + k)) + '</button>';
  }).join('');
  const h = hoje();
  $('cp-atualizacao').innerHTML = '<span>' + esc(T('cp.atualizacao')) + '</span><b>' + esc(new Date(h + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '') + ', ' + br(h)) + '</b>';
  const fonte = (visao === 'meus' ? meus() : daFabrica()).filter(function (p) { return Projeto.aberto(p); });
  const lista = fonte.slice().sort(function (a, b) { return String(a.entrega).localeCompare(String(b.entrega)) || String(a.commessa).localeCompare(String(b.commessa)); });
  $('timeline-track').innerHTML = lista.length ? cronograma(lista, h)
    : '<div class="empty-state">' + esc(T(estado.carregado ? 'lista.semProjetos' : 'x.carregandoDados')) + '</div>';
  prepararFlutuantes();
}

function pctArea(ops, area) {
  const st = Producao.estatisticas(ops.filter(function (o) { return o.area === area; }));
  return st.pecas ? st.pct : null;
}
function celPct(v) { return '<td class="cp-pct' + (v == null ? '' : (v >= 100 ? ' cp-pct-ok' : (v > 0 ? ' cp-pct-meio' : ''))) + '">' + (v == null ? '—' : v + '%') + '</td>'; }
function celData(d, cls) { return '<td class="cp-data' + (cls ? ' ' + cls : '') + '">' + (d ? esc(Number(d.slice(8, 10)) + '/' + Number(d.slice(5, 7)) + '/' + d.slice(2, 4)) : '') + '</td>'; }
// Semana do ano (ISO): "Sem 48"
function semanaIso(d) {
  const t = new Date(d + 'T12:00:00Z'), dia = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dia);
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}
// Faixas do dia (uma cor por processo; etapas da caldeiraria e tipos de ensaio em tons)
function faixas(proc, d) {
  const l = [];
  Projeto.PROCESSOS.forEach(function (k) {
    const x = proc[k];
    if (!x.on) return;
    const et = Projeto.ETAPAS[k] ? Projeto.ETAPAS[k].filter(function (e) { const y = x.etapas[e]; return y.on && y.ini && y.fim; }) : [];
    if (et.length) {
      et.forEach(function (e) { const y = x.etapas[e]; if (d >= y.ini && d <= y.fim) l.push({ cls: 'cp-' + k + ' cp-' + k + '-' + e, dica: T('proc.' + k) + ' — ' + T('etapa.' + e) }); });
    } else if (x.ini && x.fim && d >= x.ini && d <= x.fim) l.push({ cls: 'cp-' + k, dica: T('proc.' + k) });
  });
  return l;
}

function cronograma(lista, h) {
  // período: da segunda desta semana até 4 semanas, ou até a semana da última entrega
  const ini = inicioSemana(h);
  let fim = addDias(ini, 27);
  if (periodo === 'tudo') {
    const ult = lista.map(function (p) { return p.entrega; }).filter(Boolean).sort().pop();
    if (ult && ult > fim) fim = addDias(inicioSemana(ult), 6);
    const max = addDias(ini, MAX_SEMANAS * 7 - 1);
    if (fim > max) fim = max;
  }
  const dias = [];
  for (let d = ini, k = 0; d <= fim && k < 400; d = addDias(d, 1), k++) dias.push(d);
  const semanas = [];
  for (let k = 0; k < dias.length; k += 7) semanas.push(dias[k]);
  const procs = lista.map(function (p) { return Projeto.processosDe(p); });
  const temMont = procs.some(function (x) { return x.mont.on; });
  const mes = function (d) { return new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''); };
  const util = function (d) { return Cal.intervalos(null, d).length > 0; };
  const tomSem = function (d) { return Math.floor(dias.indexOf(d) / 7) % 2 ? ' cp-semB' : ' cp-semA'; };
  // cabeçalho em 3 linhas: grupos / colunas · semana / dia / dia da semana
  const grupo = function (rot, n, cls) { return '<th colspan="' + n + '" class="cp-g ' + (cls || '') + '">' + esc(rot) + '</th>'; };
  const fixo = function (cls, rot) { return '<th class="cp-fixa ' + cls + '" rowspan="3">' + esc(T(rot)) + '</th>'; };
  const cab1 = '<tr>' + fixo('cp-c0', 'cp.item') + fixo('cp-c1', 'cp.commessa') + fixo('cp-c2', 'cp.cliente') + fixo('cp-c3', 'cp.descricao') +
    '<th rowspan="3">' + esc(T('cp.peso')) + '</th><th rowspan="3">' + esc(T('cp.status')) + '</th>' +
    grupo(T('cp.mp'), 5, 'cp-g-mp') + grupo(T('proc.cald'), 3, 'cp-g-cald') + grupo(T('proc.usi'), 3, 'cp-g-usi') + grupo(T('proc.ens'), 2, 'cp-g-ens') +
    grupo(T('proc.pint'), 3, 'cp-g-pint') + grupo(T('proc.dec'), 2, 'cp-g-dec') + (temMont ? grupo(T('proc.mont'), 2, 'cp-g-mont') : '') +
    '<th rowspan="3" class="cp-emb-col">' + esc(T('cp.prevEmbarque')) + '</th>' +
    semanas.map(function (d, i) { return '<th colspan="' + Math.min(7, dias.length - dias.indexOf(d)) + '" class="cp-sem' + (i % 2 ? ' cp-semB' : ' cp-semA') + '">' +
      esc(T('cp.semN', semanaIso(d))) + ' · ' + esc(Number(d.slice(8, 10)) + '-' + mes(d) + '-' + d.slice(0, 4)) + '</th>'; }).join('') + '</tr>';
  const sub = function (l) { return l.map(function (k) { return '<th class="cp-sub" rowspan="2">' + esc(T(k)) + '</th>'; }).join(''); };
  const cab2 = '<tr>' + sub(['cp.prevSc', 'cp.progSc', 'cp.pcMp', 'cp.prevMp', 'cp.statusMp']) + sub(['cp.inicio', 'cp.termino', 'cp.progresso']) + sub(['cp.inicio', 'cp.termino', 'cp.progresso']) +
    sub(['cp.inicio', 'cp.termino']) + sub(['cp.inicio', 'cp.termino', 'cp.progresso']) + sub(['cp.inicio', 'cp.termino']) + (temMont ? sub(['cp.inicio', 'cp.termino']) : '') +
    dias.map(function (d) { return '<th class="cp-dia' + tomSem(d) + (util(d) ? '' : ' cp-folga') + (d === h ? ' cp-hoje' : '') + '">' + Number(d.slice(8, 10)) + '</th>'; }).join('') + '</tr>';
  const cab3 = '<tr>' + dias.map(function (d) { return '<th class="cp-dsem' + tomSem(d) + (util(d) ? '' : ' cp-folga') + (d === h ? ' cp-hoje' : '') + '">' + DIAS_SEM[new Date(d + 'T12:00:00Z').getUTCDay()] + '</th>'; }).join('') + '</tr>';
  const corpo = lista.map(function (p, n) {
    const st = Projeto.status(p), proc = procs[n], ops = opsDoProjeto(p.id), marcos = Projeto.marcosDe(p);
    const peso = ops.reduce(function (t, o) { return t + (Number(o.pesoTotal) || 0); }, 0);
    const abre = (Auth.veProjetos() || !!Auth.areaProgramador()) && estado.projetos.some(function (x) { return x.id === p.id; });
    const pp = function (k) { const x = proc[k]; return x.on ? x : { ini: null, fim: null }; };
    const stTxt = st === 'paralisado' ? T('cp.emEspera') : (st === 'atrasado' ? T('cp.atrasado') : T('cp.emDia'));
    // progresso da SC MP: a tarefa "SC chapas" do checklist feita
    const sc = (p.checklist || []).find(function (i) { return String(i.t || '').toUpperCase().replace(/[^A-Z]/g, '') === 'SCCHAPAS'; });
    const gantt = dias.map(function (d) {
      const fx = faixas(proc, d), emb = p.entrega === d, pc = marcos.pcMp === d;
      return '<td class="cp-g-dia' + tomSem(d) + (util(d) ? '' : ' cp-folga') + (d === h ? ' cp-hoje' : '') + (emb ? ' cp-emb' : '') + '"' +
        (emb || pc || fx.length ? ' title="' + esc([emb ? T('cp.embarque') : '', pc ? T('fm.pcMp') : ''].concat(fx.map(function (f) { return f.dica; })).filter(Boolean).join(' · ') + ' — ' + br(d)) + '"' : '') + '>' +
        (fx.length ? '<div class="cp-barras">' + fx.map(function (f) { return '<span class="' + f.cls + '"></span>'; }).join('') + '</div>' : '') +
        (pc ? '<span class="cp-marco-pc">◆</span>' : '') + '</td>';
    }).join('');
    return '<tr class="cp-linha' + (abre ? ' cp-abre' : '') + '"' + (abre ? ' data-acao="abrirProjeto" data-arg="' + esc(p.id) + '" tabindex="0" role="button"' : '') + ' id="' + idElemento(p.id) + '">' +
      '<td class="cp-fixa cp-c0">' + (n + 1) + '</td><td class="cp-fixa cp-c1 mono">' + esc(nomeProjeto(p)) + '</td><td class="cp-fixa cp-c2">' + esc(p.cliente) + '</td>' +
      '<td class="cp-fixa cp-c3" title="' + esc(p.descricao) + '"><div class="cp-desc">' + esc(p.descricao) + '</div></td>' +
      '<td class="cp-num">' + (peso ? numeroBr(Math.round(peso * 10) / 10) : '0,00') + '</td>' +
      '<td class="cp-st cp-st-' + st + '">' + esc(stTxt) + '</td>' +
      celData(marcos.scMp) + celPct(marcos.scMp || (sc && sc.done) ? (sc && sc.done ? 100 : 0) : null) + celData(marcos.pcMp, 'cp-pc') + '<td></td><td></td>' +
      celData(pp('cald').ini) + celData(pp('cald').fim) + celPct(proc.cald.on ? pctArea(ops, 'caldeiraria') : null) +
      celData(pp('usi').ini) + celData(pp('usi').fim) + celPct(proc.usi.on ? pctArea(ops, 'usinagem') : null) +
      celData(pp('ens').ini) + celData(pp('ens').fim) +
      celData(pp('pint').ini) + celData(pp('pint').fim) + celPct(null) +
      celData(pp('dec').ini) + celData(pp('dec').fim) +
      (temMont ? celData(pp('mont').ini) + celData(pp('mont').fim) : '') +
      '<td class="cp-data cp-emb-col"><b>' + esc(p.entrega ? Number(p.entrega.slice(8, 10)) + '/' + Number(p.entrega.slice(5, 7)) + '/' + p.entrega.slice(2, 4) : '—') + '</b></td>' + gantt + '</tr>';
  }).join('');
  return '<table class="cp-tab" id="cp-tab"><thead>' + cab1 + cab2 + cab3 + '</thead><tbody>' + corpo + '</tbody></table>';
}

/* ---- tela: uma rolagem só (a da página). O cabeçalho "gruda" no topo e a barra
   lateral fica no pé da tela enquanto a tabela estiver à vista. */
function ajustarFlutuantes() {
  const tab = $('cp-tab'), wrap = $('timeline-track'), aba = $('tab-linha');
  const cab = $('cp-cab-flutua'), barra = $('cp-barra-flutua');
  if (!cab || !barra) return;
  if (!tab || !aba || !aba.classList.contains('active') || document.body.classList.contains('imprimindo-cp')) { cab.hidden = true; barra.hidden = true; return; }
  const r = wrap.getBoundingClientRect(), thead = tab.tHead, alturaCab = thead.getBoundingClientRect().height;
  // cabeçalho flutuante: quando o cabeçalho de verdade sai do topo e a tabela ainda está à vista
  const mostrarCab = r.top < 0 && r.bottom > alturaCab + 20;
  cab.hidden = !mostrarCab;
  if (mostrarCab) {
    cab.style.left = r.left + 'px'; cab.style.width = wrap.clientWidth + 'px';
    if (cab.dataset.v !== tab.dataset.v) {
      cab.innerHTML = '<table class="cp-tab">' + thead.outerHTML + '</table>';
      const orig = thead.querySelectorAll('th'), copia = cab.querySelectorAll('th');
      orig.forEach(function (th, i) { const w = th.getBoundingClientRect().width + 'px'; copia[i].style.width = w; copia[i].style.minWidth = w; copia[i].style.maxWidth = w; });
      cab.firstChild.style.width = tab.getBoundingClientRect().width + 'px';
      cab.dataset.v = tab.dataset.v;
    }
    cab.scrollLeft = wrap.scrollLeft;
  }
  // barra lateral no pé da tela: quando a de verdade (fim da tabela) está abaixo da tela
  const largo = tab.scrollWidth > wrap.clientWidth + 2;
  const mostrarBarra = largo && r.top < window.innerHeight - 60 && r.bottom > window.innerHeight - 30;
  barra.hidden = !mostrarBarra;
  if (mostrarBarra) {
    barra.style.left = r.left + 'px'; barra.style.width = wrap.clientWidth + 'px';
    barra.firstChild.style.width = tab.scrollWidth + 'px';
    if (Math.abs(barra.scrollLeft - wrap.scrollLeft) > 1) barra.scrollLeft = wrap.scrollLeft;
  }
}
let versaoTab = 0;
function prepararFlutuantes() {
  const tab = $('cp-tab'); if (tab) tab.dataset.v = String(++versaoTab);
  if (!$('cp-cab-flutua')) {
    document.body.insertAdjacentHTML('beforeend', '<div class="cp-cab-flutua" id="cp-cab-flutua" hidden></div><div class="cp-barra-flutua" id="cp-barra-flutua" hidden><div></div></div>');
    $('cp-barra-flutua').addEventListener('scroll', function () { const w = $('timeline-track'); if (w && Math.abs(w.scrollLeft - this.scrollLeft) > 1) w.scrollLeft = this.scrollLeft; });
    window.addEventListener('scroll', ajustarFlutuantes, { passive: true });
    window.addEventListener('resize', ajustarFlutuantes);
  }
  const w = $('timeline-track');
  if (w && !w.dataset.ouvindo) { w.dataset.ouvindo = '1'; w.addEventListener('scroll', ajustarFlutuantes, { passive: true }); }
  ajustarFlutuantes();
}

// Impressão em A1 deitado (841 × 594 mm, margem de 15 mm), como o quadro do mural:
// logo, título e data de atualização no topo; o cronograma ampliado ou reduzido
// para ocupar a folha toda.
function imprimir() {
  const tab = $('cp-tab'), card = document.querySelector('#tab-linha .cp-card');
  if (!tab || !card) return;
  document.body.classList.add('imprimindo-cp');
  $('cp-imp-data').textContent = new Date(hoje() + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '') + ', ' + br(hoje());
  card.style.zoom = '';
  const pxmm = 96 / 25.4, larg = (841 - 30) * pxmm, alt = (594 - 30) * pxmm;
  const escala = Math.min(larg / card.scrollWidth, alt / card.scrollHeight);
  card.style.zoom = String(Math.round(escala * 1000) / 1000);
  const voltar = function () { document.body.classList.remove('imprimindo-cp'); card.style.zoom = ''; window.removeEventListener('afterprint', voltar); ajustarFlutuantes(); };
  window.addEventListener('afterprint', voltar);
  setTimeout(function () { window.print(); }, 80);
}

registrarAcoes({
  periodoCronograma: function (k) {
    periodo = k === 'tudo' ? 'tudo' : '4sem';
    try { localStorage.setItem('rostag.cp.periodo', periodo); } catch (e) { /* sem armazenamento */ }
    renderLinha();
  },
  imprimirCronograma: imprimir,
  visaoLinha: function (k) {
    visao = k === 'meus' ? 'meus' : 'fabrica';
    try { localStorage.setItem('rostag.linha.visao', visao); } catch (e) { /* sem armazenamento */ }
    renderLinha();
  },
  focarNaLinha: function (id) {
    const el = $(idElemento(id));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.style.boxShadow = '0 0 0 2px ' + cor('--teal');
    setTimeout(function () { el.style.boxShadow = ''; }, 1200);
  }
});
