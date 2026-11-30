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
const PROC = ['cald', 'usi', 'pint', 'mont'];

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
}

function pctArea(ops, area) {
  const st = Producao.estatisticas(ops.filter(function (o) { return o.area === area; }));
  return st.pecas ? st.pct : null;
}
function celPct(v) { return '<td class="cp-pct' + (v == null ? '' : (v >= 100 ? ' cp-pct-ok' : (v > 0 ? ' cp-pct-meio' : ''))) + '">' + (v == null ? '—' : v + '%') + '</td>'; }
function celData(d) { return '<td class="cp-data">' + (d ? esc(br(d).slice(0, 5) + '/' + d.slice(2, 4)) : '') + '</td>'; }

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
  const temMont = lista.some(function (p) { const x = Projeto.processosDe(p); return x.mont.on; });
  const semanas = [];
  for (let k = 0; k < dias.length; k += 7) semanas.push(dias[k]);
  const mes = function (d) { return new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'short' }).replace('.', ''); };
  const util = function (d) { return Cal.intervalos(null, d).length > 0; };
  // cabeçalho (2 linhas: grupos + colunas; semanas + dias)
  const grupo = function (rot, n, cls) { return '<th colspan="' + n + '" class="cp-g ' + (cls || '') + '">' + esc(rot) + '</th>'; };
  const cab1 = '<tr><th class="cp-fixa cp-c0" rowspan="2">' + esc(T('cp.item')) + '</th><th class="cp-fixa cp-c1" rowspan="2">' + esc(T('cp.commessa')) + '</th>' +
    '<th class="cp-fixa cp-c2" rowspan="2">' + esc(T('cp.cliente')) + '</th><th class="cp-fixa cp-c3" rowspan="2">' + esc(T('cp.descricao')) + '</th>' +
    '<th rowspan="2">' + esc(T('cp.peso')) + '</th><th rowspan="2">' + esc(T('cp.status')) + '</th>' +
    grupo(T('cp.mp'), 4, 'cp-g-mp') + grupo(T('proc.cald'), 3, 'cp-g-cald') + grupo(T('proc.usi'), 3, 'cp-g-usi') + grupo(T('proc.pint'), 3, 'cp-g-pint') +
    (temMont ? grupo(T('proc.mont'), 2, 'cp-g-mont') : '') + '<th rowspan="2" class="cp-emb-col">' + esc(T('cp.prevEmbarque')) + '</th>' +
    semanas.map(function (d) { return '<th colspan="' + Math.min(7, dias.length - dias.indexOf(d)) + '" class="cp-sem">' + esc(Number(d.slice(8, 10)) + '-' + mes(d) + '-' + d.slice(0, 4)) + '</th>'; }).join('') + '</tr>';
  const sub = function (l) { return l.map(function (k) { return '<th class="cp-sub">' + esc(T(k)) + '</th>'; }).join(''); };
  const cab2 = '<tr>' + sub(['cp.prevSc', 'cp.progSc', 'cp.prevMp', 'cp.statusMp']) + sub(['cp.inicio', 'cp.termino', 'cp.progresso']) + sub(['cp.inicio', 'cp.termino', 'cp.progresso']) +
    sub(['cp.inicio', 'cp.termino', 'cp.progresso']) + (temMont ? sub(['cp.inicio', 'cp.termino']) : '') +
    dias.map(function (d) { return '<th class="cp-dia' + (util(d) ? '' : ' cp-folga') + (d === h ? ' cp-hoje' : '') + '">' + Number(d.slice(8, 10)) + '</th>'; }).join('') + '</tr>';
  const corpo = lista.map(function (p, n) {
    const st = Projeto.status(p), proc = Projeto.processosDe(p), ops = opsDoProjeto(p.id);
    const peso = ops.reduce(function (t, o) { return t + (Number(o.pesoTotal) || 0); }, 0);
    const abre = (Auth.veProjetos() || !!Auth.areaProgramador()) && estado.projetos.some(function (x) { return x.id === p.id; });
    const pp = function (k) { const x = proc[k]; return x.on ? x : { ini: null, fim: null }; };
    const stTxt = st === 'paralisado' ? T('cp.emEspera') : (st === 'atrasado' ? T('cp.atrasado') : T('cp.emDia'));
    const gantt = dias.map(function (d) {
      const ativos = PROC.filter(function (k) { const x = proc[k]; return x.on && x.ini && x.fim && d >= x.ini && d <= x.fim; });
      const emb = p.entrega === d;
      return '<td class="cp-g-dia' + (util(d) ? '' : ' cp-folga') + (d === h ? ' cp-hoje' : '') + (emb ? ' cp-emb' : '') + '">' +
        (ativos.length ? '<div class="cp-barras">' + ativos.map(function (k) { return '<span class="cp-' + k + '"></span>'; }).join('') + '</div>' : '') + '</td>';
    }).join('');
    return '<tr class="cp-linha' + (abre ? ' cp-abre' : '') + '"' + (abre ? ' data-acao="abrirProjeto" data-arg="' + esc(p.id) + '" tabindex="0" role="button"' : '') + ' id="' + idElemento(p.id) + '">' +
      '<td class="cp-fixa cp-c0">' + (n + 1) + '</td><td class="cp-fixa cp-c1 mono">' + esc(nomeProjeto(p)) + '</td><td class="cp-fixa cp-c2">' + esc(p.cliente) + '</td>' +
      '<td class="cp-fixa cp-c3" title="' + esc(p.descricao) + '">' + esc(p.descricao) + '</td>' +
      '<td class="cp-num">' + (peso ? numeroBr(Math.round(peso * 10) / 10) : '0,00') + '</td>' +
      '<td><span class="cp-st cp-st-' + st + '">' + esc(stTxt) + '</span></td>' +
      '<td></td><td class="cp-pct"></td><td></td><td></td>' +   // matéria-prima (liga depois com dados reais)
      celData(pp('cald').ini) + celData(pp('cald').fim) + celPct(proc.cald.on ? pctArea(ops, 'caldeiraria') : null) +
      celData(pp('usi').ini) + celData(pp('usi').fim) + celPct(proc.usi.on ? pctArea(ops, 'usinagem') : null) +
      celData(pp('pint').ini) + celData(pp('pint').fim) + celPct(null) +
      (temMont ? celData(pp('mont').ini) + celData(pp('mont').fim) : '') +
      '<td class="cp-data cp-emb-col"><b>' + esc(p.entrega ? br(p.entrega).slice(0, 5) + '/' + p.entrega.slice(2, 4) : '—') + '</b></td>' + gantt + '</tr>';
  }).join('');
  return '<table class="cp-tab" id="cp-tab"><thead>' + cab1 + cab2 + '</thead><tbody>' + corpo + '</tbody></table>';
}

// Impressão em A1 deitado (841 × 594 mm): só o cronograma, reduzido para caber na folha
function imprimir() {
  const tab = $('cp-tab');
  if (!tab) return;
  document.body.classList.add('imprimindo-cp');
  const largura = 841 / 25.4 * 96 - 2 * 30;   // A1 deitado em px (96 dpi) menos as margens
  const escala = Math.min(1, largura / tab.scrollWidth);
  tab.style.zoom = String(escala);
  $('cp-titulo-impressao') || document.querySelector('#tab-linha .cp-card').insertAdjacentHTML('afterbegin', '<div id="cp-titulo-impressao" class="cp-titulo-impressao"></div>');
  $('cp-titulo-impressao').textContent = T('cp.tituloImpressao', br(hoje()));
  const voltar = function () { document.body.classList.remove('imprimindo-cp'); tab.style.zoom = ''; window.removeEventListener('afterprint', voltar); };
  window.addEventListener('afterprint', voltar);
  setTimeout(function () { window.print(); }, 50);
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
