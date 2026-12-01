/* ---------------------------------------------------------------------------
   Carga Máquina (programador de usinagem), por operação do roteiro:
     📋 Programação por máquina — escolhe a máquina (agrupadas por tipo) e
        vê a "planilha" da fila: inclui operações (só as do tipo da máquina),
        muda a ordem, as horas e o "não antes de"; início e fim são
        calculados (a próxima operação da OP espera a anterior terminar).
     🗓 Mapa de fabricação — máquinas × dias, cada OP com a sua cor.
     ✔ Baixa do CQ — finalizar · ⚙ Máquinas e setores.
--------------------------------------------------------------------------- */
import { avisoReprogramar, avisarOcupadas } from './cargaEspecial.js';
import * as Pgm from '../dominio/pgm.js';
import * as DadosPgms from '../dados/pgms.js';
import * as Cascata from '../dados/cascata.js';
import { estado, buscarProjeto, opVisivel, nomeDaOp } from '../estado.js';
import { esc, br, hoje, addDias, fds, difDias, numeroBr, compararNatural } from '../nucleo/fmt.js';
import { T } from '../i18n/index.js';
import * as Prog from '../dominio/programacao.js';
import * as Producao from '../dominio/producao.js';
import * as Ops from '../dados/ops.js';
import * as Cal from '../dominio/calendario.js';
import * as Auth from '../dados/auth.js';
import * as DadosProg from '../dados/programacao.js';
import { $, registrarAcoes } from './dom.js';
import { toast } from './toast.js';
import { confirmar, abrirModal, fecharModal, modalAberto } from './modal.js';
import { avisoErro } from './app.js';
import { agendasAtuais } from './programacao.js';
import { abrirOpDetalhe } from './opDetalhe.js';

const ABAS = ['plan', 'mapa', 'config'];
const ui = { mapaVisao: lerVisaoMapa(), geralSel: null, aba: 'plan', maq: null, recolhido: lerRecolhido(), listaRecolhida: lerLista(), busca: '', zoom: lerZoom(), tlChave: null, tlScroll: null, tlScrollY: 0, tlDias: [], tlHoje: 0 };
// cabeçalho (abas e números) recolhido ou não: lembrado neste navegador
function lerRecolhido() { try { return localStorage.getItem('rostag.cm.recolhido') === '1'; } catch (e) { return false; } }
function lerVisaoMapa() { try { return localStorage.getItem('rostag.cm.mapaVisao') === 'geral' ? 'geral' : 'maq'; } catch (e) { return 'maq'; } }
function lerLista() { try { return localStorage.getItem('rostag.cm.listaRecolhida') === '1'; } catch (e) { return false; } }
function gravarRecolhido(v) { try { localStorage.setItem('rostag.cm.recolhido', v ? '1' : '0'); } catch (e) { /* sem armazenamento */ } }
const PALETA = ['#A7E3E6', '#9FC5F8', '#B5A6F2', '#F2A0C1', '#F6A99A', '#F9C9A5', '#EEE79A', '#B9E3BE', '#D7C3F0', '#FFD38A', '#A9D8F5', '#C8E6A0', '#F5B8D2'];
const DIAS_MAPA = 28;
// ícones dos botões da fila (SVG simples, herdam a cor do botão)
const SVG = function (d) { return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; };
const LIXEIRA = SVG('<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>');

// área das máquinas mostradas: 'usinagem' ou 'caldeiraria' (Carga Máquina de cortes)
let AREA = 'usinagem';
export function areaMaquina(m) { return m && m.area === 'caldeiraria' ? 'caldeiraria' : 'usinagem'; }
function podeEditar() { return Auth.souGerente() || Auth.areaProgramador() === AREA; }
function ativas() { return (estado.maquinas || []).filter(function (m) { return m.ativa !== false && areaMaquina(m) === AREA; }); }
// a baixa do CQ da caldeiraria fica na Carga Fábrica
function abas() { return ABAS; }
function tipoDe(m) { return String(m.tipo || '').trim() || T('cm.semTipo'); }
function corOp(id) { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return PALETA[h % PALETA.length]; }
function grupos() {
  const g = {};
  ativas().forEach(function (m) { (g[tipoDe(m)] = g[tipoDe(m)] || []).push(m); });
  return Object.keys(g).sort(compararNatural).map(function (k) { return { tipo: k, maquinas: g[k].sort(function (a, b) { return compararNatural(a.nome, b.nome); }) }; });
}
// Horas em hh:mm (0,1 h → 0:06) e o contrário (aceita 1:30, 1h30, 2, 1,5).
export function horasHM(h) {
  const min = Math.round((Number(h) || 0) * 60);
  return Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0');
}
export function lerHoras(txt) {
  const t = String(txt || '').trim().toLowerCase().replace(/\s/g, '');
  if (!t) return null;
  let m = t.match(/^(\d{1,5})(?::|h)(\d{1,2})?$/);
  if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
  m = t.match(/^(\d{1,5})(?:[.,](\d+))?h?$/);
  if (m) return Number(m[1] + (m[2] ? '.' + m[2] : ''));
  return null;
}
function brDt(dt) { return dt ? br(dt.slice(0, 10)) + ' ' + dt.slice(11, 16) : '—'; }

/* Campo de hora e data com máscara: "hh:mm dd/mm/aa", só números, pulando
   sozinho de um pedaço para o outro; ano com 2 dígitos vira 20aa. */
export function paraMascara(dt) {
  const m = String(dt || '').match(/^\d{2}(\d{2})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? m[4] + ':' + m[5] + ' ' + m[3] + '/' + m[2] + '/' + m[1] : '';
}
// "14:30 13/11/26" → "2026-11-13T14:30" (null se incompleto ou inválido)
export function daMascara(txt) {
  const d = String(txt || '').replace(/\D/g, '');
  if (d.length !== 10) return null;
  const hh = +d.slice(0, 2), mi = +d.slice(2, 4), dd = +d.slice(4, 6), mm = +d.slice(6, 8), aa = 2000 + +d.slice(8, 10);
  if (hh > 23 || mi > 59 || mm < 1 || mm > 12 || dd < 1) return null;
  const ultimo = new Date(Date.UTC(aa, mm, 0)).getUTCDate();
  if (dd > ultimo) return null;
  const p = function (n) { return String(n).padStart(2, '0'); };
  return aa + '-' + p(mm) + '-' + p(dd) + 'T' + p(hh) + ':' + p(mi);
}
function campoDt(dt, acao, arg, rotulo, dica, classe) {
  return '<input type="text" class="cm-dt cm-dtm' + (classe || '') + '" inputmode="numeric" autocomplete="off" placeholder="hh:mm dd/mm/aa" value="' + esc(paraMascara(dt)) + '"' +
    ' data-change="' + acao + '" data-arg="' + arg + '" aria-label="' + esc(rotulo) + '"' + (dica ? ' title="' + esc(dica) + '"' : '') + '>';
}
/* Digitação por pedaços (hora, minuto, dia, mês, ano), como o campo de data
   do Windows: clicou num pedaço, ele fica selecionado; 2 números trocam só ele
   e pulam para o próximo; ⌫ apaga só o pedaço (vazio: volta e apaga o
   anterior); ← → andam; ↑ ↓ somam/tiram 1; Enter confirma; Esc desfaz. */
const MOLDE = ['hh', 'mm', 'dd', 'mm', 'aa'], SEPS = [':', ' ', '/', '/', ''];
const MAX1 = [2, 5, 3, 1, 9], MAXP = [23, 59, 31, 12, 99], MINP = [0, 0, 1, 1, 0];
const MOLDE_TXT = 'hh:mm dd/mm/aa';
export function pedacosDt(v) {
  const s = String(v || '');
  return MOLDE.map(function (_, i) { return s.slice(i * 3, i * 3 + 2).replace(/\D/g, ''); });
}
export function montarDt(p) {
  if (p.every(function (x) { return !x; })) return '';
  return p.map(function (x, i) { return (x.length === 2 ? x : x.length === 1 ? x + '_' : MOLDE[i]) + SEPS[i]; }).join('');
}
function ehDtm(el) { return !!(el && el.classList && el.classList.contains('cm-dtm')); }
function selPedaco(el, i) {
  el.dataset.seg = i; el.dataset.novo = '1';
  if (!el.value) el.value = MOLDE_TXT;
  el.setSelectionRange(i * 3, i * 3 + 2);
}
function gravarDt(el, p, i) {
  el.value = montarDt(p) || MOLDE_TXT;
  el.classList.remove('invalid');
  el.dataset.seg = i;
  el.setSelectionRange(i * 3, i * 3 + 2);
}
function digitoDt(el, d) {
  const p = pedacosDt(el.value), i = +el.dataset.seg || 0;
  if (el.dataset.novo !== '0') {
    if (+d > MAX1[i]) { p[i] = '0' + d; gravarDt(el, p, i); selPedaco(el, Math.min(4, i + 1)); return; }
    p[i] = d; gravarDt(el, p, i); el.dataset.novo = '0'; return;
  }
  p[i] = (p[i] || '') + d;
  gravarDt(el, p, i); selPedaco(el, Math.min(4, i + 1));
}
function apagarDt(el, frente) {
  const p = pedacosDt(el.value); let i = +el.dataset.seg || 0;
  if (!p[i] && !frente && i > 0) i--;
  p[i] = ''; gravarDt(el, p, i); el.dataset.novo = '1';
}
function somarDt(el, n) {
  const p = pedacosDt(el.value), i = +el.dataset.seg || 0;
  let v = p[i] ? +p[i] + n : MINP[i];
  if (v > MAXP[i]) v = MINP[i];
  if (v < MINP[i]) v = MAXP[i];
  p[i] = String(v).padStart(2, '0'); gravarDt(el, p, i); el.dataset.novo = '1';
}
function colarDt(el, txt) {
  const d = String(txt || '').replace(/\D/g, '').slice(0, 10), p = [];
  for (let i = 0; i < 5; i++) p.push(d.slice(i * 2, i * 2 + 2));
  gravarDt(el, p, Math.min(4, Math.floor(d.length / 2))); el.dataset.novo = '1';
}
document.addEventListener('focusin', function (e) {
  const el = e.target; if (!ehDtm(el)) return;
  el.dataset.antes = el.value;
  setTimeout(function () {
    if (document.activeElement !== el) return;
    // entrou pelo Tab: vai para o primeiro pedaço incompleto (ou a hora)
    if (el.dataset.clicou !== '1') { const v = pedacosDt(el.value).findIndex(function (x) { return x.length < 2; }); selPedaco(el, v < 0 ? 0 : v); }
    el.dataset.clicou = '0';
  });
});
document.addEventListener('mousedown', function (e) { if (ehDtm(e.target)) e.target.dataset.clicou = '1'; });
document.addEventListener('mouseup', function (e) {
  const el = e.target; if (!ehDtm(el)) return;
  setTimeout(function () { selPedaco(el, el.value ? Math.min(4, Math.floor((el.selectionStart || 0) / 3)) : 0); });
});
document.addEventListener('keydown', function (e) {
  const el = e.target; if (!ehDtm(el) || e.ctrlKey || e.metaKey || e.altKey) return;
  const i = +el.dataset.seg || 0, k = e.key;
  if (k === 'ArrowLeft') { e.preventDefault(); selPedaco(el, Math.max(0, i - 1)); }
  else if (k === 'ArrowRight') { e.preventDefault(); selPedaco(el, Math.min(4, i + 1)); }
  else if (k === 'Home') { e.preventDefault(); selPedaco(el, 0); }
  else if (k === 'End') { e.preventDefault(); selPedaco(el, 4); }
  else if (k === 'ArrowUp') { e.preventDefault(); somarDt(el, 1); }
  else if (k === 'ArrowDown') { e.preventDefault(); somarDt(el, -1); }
  else if (k === 'Enter') { e.preventDefault(); el.blur(); }
  else if (k === 'Escape') { e.preventDefault(); el.value = el.dataset.antes || ''; el.classList.remove('invalid'); el.blur(); }
});
// digitar / apagar / colar (o beforeinput também pega o teclado do celular)
document.addEventListener('beforeinput', function (e) {
  const el = e.target; if (!ehDtm(el)) return;
  e.preventDefault();
  const t = e.inputType;
  if (t === 'insertText' && /^\d+$/.test(e.data || '')) { for (const d of e.data) digitoDt(el, d); }
  else if (t === 'insertFromPaste' || t === 'insertFromDrop') colarDt(el, e.data || (e.dataTransfer && e.dataTransfer.getData('text')));
  else if (t === 'deleteContentBackward' || t === 'deleteWordBackward') apagarDt(el, false);
  else if (t === 'deleteContentForward' || t === 'deleteWordForward' || t === 'deleteByCut') apagarDt(el, true);
});
document.addEventListener('paste', function (e) {
  const el = e.target; if (!ehDtm(el)) return;
  e.preventDefault(); colarDt(el, (e.clipboardData || window.clipboardData).getData('text'));
});
// saiu do campo: tudo vazio = limpa; mudou = dispara o "change" (salva)
document.addEventListener('focusout', function (e) {
  const el = e.target; if (!ehDtm(el)) return;
  if (pedacosDt(el.value).every(function (x) { return !x; })) el.value = '';
  if (el.value !== (el.dataset.antes || '')) { el.dataset.antes = el.value; el.dispatchEvent(new Event('change', { bubbles: true })); }
});
function opsPorId() {
  const r = {};
  estado.ops.forEach(function (o) { r[o.id] = o; });
  (estado.pgms || []).forEach(function (p) { const o = Pgm.comoOp(p); r[o.id] = o; });
  return r;
}
// máquinas de corte da caldeiraria: a fila é de PGMs (programas de corte)
function corte() { return AREA === 'caldeiraria'; }
function pgmsNaFila() {
  const s = new Set();
  (estado.maquinas || []).forEach(function (m) { (m.fila || []).forEach(function (f) { if (f && Pgm.ehPgm(f.opId)) s.add(f.opId.slice(Pgm.PREFIXO.length)); }); });
  return s;
}
function pgmsAguardando(m) {
  const f = pgmsNaFila();
  return (estado.pgms || []).filter(function (p) { return Pgm.situacao(p, f.has(p.id)) === 'aguardando' && (!m || Pgm.daMaquina(p, m)); })
    .sort(function (a, b) { return compararNatural(a.commessa, b.commessa) || compararNatural(a.numero, b.numero); });
}
function textoTurno(m) {
  const dias = [0, 1, 2, 3, 4, 5, 6].map(function (d) { return T('cal.dia' + d).toLowerCase(); });
  return (Cal.resumo(m, dias) || T('cal.fechado')) + (m && areaMaquina(m) === 'caldeiraria' && m.extensao ? ' · ' + T('cm.extLigada') : '');
}
function nomeOperacao(it) {
  if (it.op && it.op.ehPgm) {
    const p = it.op.pgm;
    return T('cm.pgmDet', p.peso ? numeroBr(Math.round(p.peso * 10) / 10) : '—', p.quantidade || 1);
  }
  const x = it.operacao;
  const extra = (it.parte ? ' · ' + T('cm.parteDe', it.parte.pecas, it.parte.total) + (it.com ? ' ' + T('cm.divCom', it.com) : '') : '') +
    (it.feitas ? ' · ' + T('cm.feitas', horasHM(it.horas), horasHM(it.feitas)) : '');
  if (!x || x.n == null) return T('cm.opInteira') + extra;
  const tot = (it.op.operacoes || []).length;
  return (x.n + 1) + '/' + tot + ' ' + (x.setor || '') + extra;
}

export function renderCargaMaquina(alvoId, area) {
  if (area) AREA = area === 'caldeiraria' ? 'caldeiraria' : 'usinagem';
  if (abas().indexOf(ui.aba) < 0) ui.aba = 'plan';
  const alvo = $(alvoId);
  if (!alvo) return;
  const h = hoje();
  const ag = agendasAtuais(h);
  const maqs = ativas();
  limparOrfas(ag);
  if (!ui.maq || !maqs.some(function (m) { return m.id === ui.maq; })) ui.maq = maqs.length ? grupos()[0].maquinas[0].id : null;
  // números do topo
  let aguard = 0;
  const vistos = {};
  if (corte()) aguard = pgmsAguardando(null).length;
  else maqs.forEach(function (m) { Prog.aguardandoNaMaquina(m, estado.ops.filter(opVisivel), estado.maquinas, estado.setores, AREA).forEach(function (x) { if (!vistos[x.chave]) { vistos[x.chave] = 1; aguard++; } }); });
  let prog = 0, reprog = 0;
  const atrasadas = {};
  Object.keys(ag).forEach(function (k) {
    if (!maqs.some(function (x) { return x.id === k; })) return;
    ag[k].forEach(function (it) { if (it.op && !it.concluida && !it.ausente) { prog++; if (it.atraso) atrasadas[it.opId] = 1; if (it.reprogramar) reprog++; } });
  });
  const atraso = Object.keys(atrasadas).length;
  const nAba = { plan: prog, mapa: maqs.length, config: (estado.maquinas || []).filter(function (m) { return areaMaquina(m) === AREA; }).length };
  const kpis = '<span class="cm-kpi"><b>' + aguard + '</b> ' + esc(T(corte() ? 'cm.kAguardandoPgm' : 'cm.kAguardando')) + '</span><span class="cm-kpi"><b>' + prog + '</b> ' + esc(T('cm.kProgramadas')) + '</span>' +
    '<span class="cm-kpi"><b style="color:var(' + (atraso ? '--rust' : '--green') + ')">' + atraso + '</b> ' + esc(T('cm.kAtraso')) + '</span>' +
    (reprog ? '<span class="cm-kpi cm-kpi-reprog"><b>⟳ ' + reprog + '</b> ' + esc(T('cm.kReprog')) + '</span>' : '');
  const botao = '<button type="button" class="cm-recolher" data-acao="recolherCargaMaq" aria-expanded="' + !ui.recolhido + '" title="' + esc(T(ui.recolhido ? 'cm.mostrar' : 'cm.recolher')) + '">' + (ui.recolhido ? '▾' : '▴') + '</button>';
  if (ui.recolhido) {
    // recolhido: uma linha só com a aba atual e os números
    alvo.innerHTML = '<div class="card cm-topo-mini">' + botao + '<b>' + esc(T('cm.aba.' + ui.aba)) + '</b><span class="cm-mini-kpis">' + kpis + '</span></div>' +
      avisoSemPercurso() + '<div id="cm-conteudo">' + (ui.aba === 'plan' ? planilha(ag, h) : ui.aba === 'mapa' ? mapa(ag, h) : '') + '</div>';
    const cfg0 = $('cu-config');
    if (cfg0) cfg0.hidden = ui.aba !== 'config';
    if (ui.aba === 'mapa' || (ui.aba === 'plan' && !corte())) ajustarMapa();
    return;
  }
  alvo.innerHTML =
    '<div class="cm-topo">' + botao + '<div class="fab-visoes cm-abas" role="tablist">' + abas().map(function (a) {
      return '<button type="button" role="tab" aria-selected="' + (ui.aba === a) + '" class="' + (ui.aba === a ? 'ativa' : '') + '" data-acao="abaCargaMaq" data-arg="' + a + '" title="' + esc(T('cm.dicaAtalho')) + '">' + esc(T('cm.aba.' + a)) + '<b>' + nAba[a] + '</b></button>';
    }).join('') + '</div>' +
    '<div class="cm-kpis">' + kpis + '</div></div>' +
    avisoSemPercurso() + '<div id="cm-conteudo">' + (ui.aba === 'plan' ? planilha(ag, h) : ui.aba === 'mapa' ? mapa(ag, h) : '') + '</div>';
  // a aba "Máquinas e setores" mostra o bloco que já existe na página
  const cfg = $('cu-config');
  if (cfg) cfg.hidden = ui.aba !== 'config';
  if (ui.aba === 'mapa' || (ui.aba === 'plan' && !corte())) ajustarMapa();
}


/* ------------------------------------------ quadro da máquina (usinagem)
   Aguardando programação | Programadas | Finalizadas, com o Gantt da máquina
   ao lado. Cartão pequeno (commessa, OP, descrição); clicar abre o detalhe.
   Arrastar: Aguardando → Programadas (na posição que soltar; as de baixo se
   reprogramam), dentro de Programadas (muda a ordem), Programadas →
   Finalizadas (finaliza só esta operação), Programadas → Aguardando (tira). */
const DIAS_FINALIZADAS = 7;
// OPs sem recurso de máquina no percurso: não entram em nenhuma fila; ficam aqui como erro
function avisoSemPercurso() {
  if (corte()) return '';
  const l = Prog.semPercurso(estado.ops.filter(opVisivel), estado.maquinas, estado.setores, AREA);
  if (!l.length) return '';
  return '<details class="cm-semperc"' + (ui.semPercAberto ? ' open' : '') + '><summary data-acao="semPercCargaMaq">⚠ ' + esc(T('cm.semPercursoN', l.length)) + '</summary><ul>' +
    l.slice(0, 200).map(function (x) {
      const o = x.op;
      return '<li><button type="button" class="link-btn mono" data-acao="abrirOpDetalhe" data-arg="' + esc(o.id) + '">OP ' + esc(o.numero) + '</button> <span class="mono cf-com">' + esc(nomeDaOp(o)) + '</span> ' +
        esc(o.descricao || o.desenho || '') + ' — <b>' + esc(x.setores.length ? T('cm.semPercursoSetores', x.setores.join(', ')) : T('cm.semPercursoVazio')) + '</b></li>';
    }).join('') + '</ul></details>';
}
// Nome do recurso anterior do percurso (para o aviso de espera)
function recursoAnterior(it) { const ops = it.op ? Prog.operacoesDaOp(it.op) : []; const x = it.anterior ? ops[it.anterior.n] : null; return x ? x.setor : ''; }
function cartaoK(o, origem, mid, chave, extra) {
  extra = extra || {};
  const cls = ['cmk-card'];
  if (extra.vermelho) cls.push('cmk-vermelho');
  if (extra.gelo) cls.push('cmk-gelo');
  if (extra.maquina) cls.push('cmk-em-maquina');
  const arrasta = podeEditar() && origem !== 'fin';
  return '<div class="' + cls.join(' ') + '" style="--cor:' + corOp(o.id) + '"' + (arrasta ? ' draggable="true"' : '') + ' data-origem="' + origem + '" data-mid="' + esc(mid) + '" data-chave="' + esc(chave) + '"' +
    ' data-acao="cartaoCargaMaq" data-arg="' + esc(mid) + '" data-arg2="' + esc(origem + '|' + chave) + '" role="button" tabindex="0"' + (extra.dica ? ' title="' + esc(extra.dica) + '"' : '') + '>' +
    '<div class="cmk-topo"><span class="mono cmk-com">' + esc(nomeDaOp(o)) + '</span><span class="mono cmk-op">' + esc(opCurta(o.numero)) + '</span></div>' +
    '<div class="cmk-desc">' + esc(o.descricao || o.desenho || '') + '</div>' +
    (o.produto || o.descricaoEspec ? '<div class="cmk-espec">' + (o.produto ? '<span class="mono">' + esc(o.produto) + '</span>' : '') +
      (o.descricaoEspec ? (o.produto ? ' · ' : '') + esc(o.descricaoEspec) : '') + '</div>' : '') +
    (extra.sinal ? '<div class="cmk-sinal">' + extra.sinal + '</div>' : '') + '</div>';
}
function colunaK(chave, titulo, n, corpo, vazio) {
  return '<div class="cmk-col" data-drop="' + chave + '"><div class="cmk-col-tit">' + esc(titulo) + ' <span class="cmk-n">' + n + '</span></div>' +
    '<div class="cmk-lista">' + (corpo || '<div class="cmk-vazio">' + esc(vazio) + '</div>') + '</div></div>';
}
function quadro(ag, h) {
  const m = ativas().find(function (x) { return x.id === ui.maq; });
  const editar = podeEditar(), agora = agoraLocal();
  const vivos = (ag[m.id] || []).filter(function (it) { return !it.ausente && it.op; });
  const pend = vivos.filter(function (it) { return !it.concluida; });
  const limite = addDias(h, -DIAS_FINALIZADAS);
  const fins = vivos.filter(function (it) { return it.concluida; }).map(function (it) {
    return { it: it, quando: String(it.feita || it.op.finalizadoEm || it.op.encerradaEm || '').slice(0, 16) };
  }).sort(function (a, b) { return b.quando.localeCompare(a.quando); });
  const finVis = ui.finTodas ? fins : fins.filter(function (x) { return !x.quando || x.quando.slice(0, 10) >= limite; });
  const esp = editar || true ? Prog.aguardandoNaMaquina(m, estado.ops.filter(opVisivel), estado.maquinas, estado.setores, AREA).sort(function (a, b) {
    const pa = buscarProjeto(a.op.projetoId), pb = buscarProjeto(b.op.projetoId);
    return String((pa && pa.prodFim) || '9').localeCompare(String((pb && pb.prodFim) || '9')) || compararNatural(a.op.numero, b.op.numero);
  }) : [];
  const primeira = pend[0] ? Prog.chaveItem(pend[0].opId, pend[0].n) : null;
  const cAg = esp.map(function (x) {
    return cartaoK(x.op, 'ag', m.id, x.chave, { dica: x.operacao.n == null ? T('cm.opInteira') : (x.operacao.n + 1) + '/' + (x.op.operacoes || []).length + ' ' + (x.operacao.setor || '') });
  }).join('');
  const cPr = pend.map(function (it) {
    const chave = Prog.chaveItem(it.opId, it.n);
    const semH = !(it.horas > 0), passou = !!(it.fimDt && (it.fimAjustado || it.fimDt) < agora);
    const sinais = [];
    if (semH) sinais.push('<span class="cmk-alerta">⚠ ' + esc(T('cm.semHorasCurto')) + '</span>');
    else sinais.push('<span class="mono">' + esc(brDt(it.inicioDt)) + ' → ' + esc(brDt(it.fimAjustado || it.fimDt)) + '</span>');
    if (passou && !semH) sinais.push('<span class="cmk-alerta">⚠ ' + esc(T('cm.passouFim')) + '</span>');
    if (it.espera && it.anterior) sinais.push('<span class="cmk-espera">⏳ ' + esc(T('cm.esperaDe', recursoAnterior(it), brDt(it.anterior.fimDt))) + '</span>');
    if (it.congelada) sinais.push('❄');
    if (it.reprogramar) sinais.push('⟳');
    return cartaoK(it.op, 'pr', m.id, chave, { vermelho: semH || passou, gelo: !!it.congelada, maquina: chave === primeira,
      sinal: sinais.join(' '), dica: nomeOperacao(it) + (it.atraso ? ' · ' + T('cm.passaPrazo', br(it.prazo)) : '') });
  }).join('');
  const cFi = finVis.map(function (x) {
    const it = x.it;
    return cartaoK(it.op, 'fin', m.id, Prog.chaveItem(it.opId, it.n), { sinal: '<span class="mono">✔ ' + esc(x.quando ? brDt(x.quando.length > 10 ? x.quando : x.quando + 'T00:00') : '') + '</span>', dica: nomeOperacao(it) });
  }).join('');
  const mais = fins.length > finVis.length ? '<button type="button" class="link-btn cmk-mais" data-acao="finTodasCargaMaq">' + esc(T('cm.verMais', fins.length - finVis.length)) + '</button>'
    : (ui.finTodas && fins.length ? '<button type="button" class="link-btn cmk-mais" data-acao="finTodasCargaMaq">' + esc(T('cm.verMenos')) + '</button>' : '');
  const horas = pend.reduce(function (t, it) { return t + (it.horas || 0); }, 0);
  const livre = pend.map(function (it) { return it.fimDt; }).filter(Boolean).sort().pop();
  return seletor(ag) + '<div class="card cm-plan cmk"><div class="cm-plan-topo"><div><div class="panel-title" style="margin:0">' + esc(m.nome) + '</div><div class="hint-txt">' +
    esc(T('cm.maqDet', tipoDe(m), pend.length, horasHM(horas), livre ? brDt(livre) : '—')) + '</div></div>' +
    '<div class="hint-txt cm-cal">' + esc(textoTurno(m)) + (editar ? ' · ' + esc(T('cm.dicaArrastar')) : '') + '</div></div>' +
    '<div class="cmk-grade"><div class="cmk-cols">' +
      colunaK('ag', T('cm.colAguardando'), esp.length, cAg, T('cm.nadaAguardando', tipoDe(m))) +
      colunaK('pr', T('cm.colProgramadas'), pend.length, cPr, T('cm.filaVazia')) +
      colunaK('fin', T('cm.colFinalizadas'), fins.length, cFi + mais, T('cm.nadaFinalizado')) +
    '</div><div class="cmk-gantt">' + mapa(ag, h, true) + '</div></div></div>';
}

// Arrastar e soltar os cartões
let arrastando = null;
document.addEventListener('dragstart', function (e) {
  const c = e.target && e.target.closest && e.target.closest('.cmk-card[draggable="true"]');
  if (!c) return;
  arrastando = { origem: c.dataset.origem, mid: c.dataset.mid, chave: c.dataset.chave };
  c.classList.add('cmk-arrastando');
  try { e.dataTransfer.setData('text/plain', c.dataset.chave); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* navegador antigo */ }
});
document.addEventListener('dragend', function () {
  arrastando = null;
  document.querySelectorAll('.cmk-arrastando, .cmk-alvo, .cmk-antes').forEach(function (el) { el.classList.remove('cmk-arrastando', 'cmk-alvo', 'cmk-antes'); });
});
function cartaoAbaixo(col, y) {
  const cards = Array.prototype.slice.call(col.querySelectorAll('.cmk-card:not(.cmk-arrastando)'));
  return cards.find(function (c) { const r = c.getBoundingClientRect(); return y < r.top + r.height / 2; }) || null;
}
// arrastando perto da borda de cima/baixo da tela: a página rola sozinha
function rolarPerto(y) {
  const borda = 70, h = window.innerHeight;
  if (y < borda) window.scrollBy(0, -Math.ceil((borda - y) / 3));
  else if (y > h - borda) window.scrollBy(0, Math.ceil((y - (h - borda)) / 3));
}
document.addEventListener('dragover', function (e) {
  if (!arrastando) return;
  rolarPerto(e.clientY);
  const col = e.target && e.target.closest && e.target.closest('.cmk-col');
  if (!col) return;
  const destino = col.dataset.drop;
  if (destino === arrastando.origem && destino !== 'pr') return;
  if (arrastando.origem === 'ag' && destino === 'fin') return;
  e.preventDefault();
  document.querySelectorAll('.cmk-alvo, .cmk-antes').forEach(function (el) { el.classList.remove('cmk-alvo', 'cmk-antes'); });
  col.classList.add('cmk-alvo');
  if (destino === 'pr') { const ab = cartaoAbaixo(col, e.clientY); if (ab) ab.classList.add('cmk-antes'); }
});
document.addEventListener('drop', function (e) {
  if (!arrastando) return;
  const col = e.target && e.target.closest && e.target.closest('.cmk-col');
  if (!col) return;
  e.preventDefault();
  const a = arrastando, destino = col.dataset.drop;
  const ab = destino === 'pr' ? cartaoAbaixo(col, e.clientY) : null;
  arrastando = null;
  const m = maquina(a.mid);
  if (!m || !podeEditar()) return;
  if (destino === 'pr' && (a.origem === 'ag' || a.origem === 'pr')) soltarNaFila(m, a, ab ? ab.dataset.chave : null);
  else if (destino === 'fin' && a.origem === 'pr') finalizarOperacao(m, a.chave);
  else if (destino === 'ag' && a.origem === 'pr') tirarDaFila(m.id, a.chave);
  else redesenhar();
});

// Põe (ou move) o cartão na fila antes do cartão "antesDe" (null = no fim). Sem início
// fixo: a máquina reprograma tudo dali para baixo.
function soltarNaFila(m, a, antesDe) {
  if (a.chave === antesDe) { redesenhar(); return; }
  const novo = a.origem === 'ag';
  if (novo && (m.fila || []).length >= Prog.MAX_FILA) { toast(T('prog.erro.filaCheia'), { tipo: 'erro' }); return; }
  let fila = (m.fila || []).map(function (f) { return Object.assign({}, f); });
  let item;
  if (novo) {
    const p = String(a.chave).split('#');
    item = { opId: p[0], n: p[1] === '*' || p[1] == null ? null : Number(p[1]), horas: null, inicio: null, fimAjustado: null };
  } else {
    const i = idx(fila, a.chave);
    if (i < 0) { redesenhar(); return; }
    item = fila.splice(i, 1)[0];
    item.inicio = null;                     // a posição manda: o início recalcula
  }
  const j = antesDe ? idx(fila, antesDe) : -1;
  if (j >= 0) fila.splice(j, 0, item); else fila.push(item);
  // quem estava fixado no horário depois da posição nova volta a seguir a fila
  const pos = fila.indexOf(item);
  fila = fila.map(function (f, k) { return k > pos && f.inicio && !f.feita ? Object.assign({}, f, { inicio: null }) : f; });
  const seguir = function () { gravarFila(m, fila, novo ? item : null, T(novo ? 'cm.incluida' : 'cm.reordenada', m.nome)); };
  // o recurso anterior do percurso ainda não terminou nesse horário: avisa antes de gravar
  if (item.n != null) {
    const proj = {};
    estado.projetos.forEach(function (p) { proj[p.id] = p; });
    const ms = (estado.maquinas || []).map(function (x) { return x.id === m.id ? Object.assign({}, m, { fila: fila }) : x; });
    const chaveIt = Prog.chaveItem(item.opId, item.n);
    const it = ((Prog.agendarTudo(ms, opsPorId(), proj, estado.setores, agoraLocal())[m.id]) || []).find(function (x) { return Prog.chaveItem(x.opId, x.n) === chaveIt; });
    if (it && it.espera && it.anterior) {
      const ops = Prog.operacoesDaOp(it.op), ant = recursoAnterior(it), atual = (ops[item.n] || {}).setor || m.nome;
      confirmar(T('cm.seqAviso', opCurta(it.op.numero), ops.map(function (x) { return x.setor; }).join(' → '), ant, brDt(it.anterior.fimDt), atual),
        { titulo: T('cm.seqTit'), textoOk: T('cm.seqOk', ant) }).then(function (ok) { if (ok) seguir(); else redesenhar(); });
      return;
    }
  }
  seguir();
}
// Grava a fila; inclusão de operação de roteiro encadeia as seguintes da OP nas máquinas delas.
function gravarFila(m, nova, itemNovo, texto) {
  const opsId = opsPorId(), proj = {};
  estado.projetos.forEach(function (p) { proj[p.id] = p; });
  nova = Prog.enxugarFila(nova, opsId, addDias(hoje(), -30));
  if (!itemNovo || itemNovo.n == null) { salvar(m, nova, texto); return; }
  let ms = (estado.maquinas || []).map(function (x) { return x.id === m.id ? Object.assign({}, m, { fila: nova }) : x; });
  const lib = Prog.liberarReprogramar(ms, itemNovo.opId);
  const enc = Prog.encadear(lib.maquinas, opsId, proj, estado.setores, agoraLocal(), itemNovo.opId, itemNovo.n);
  ms = enc.maquinas;
  const ids = [m.id].concat(lib.mudadas, enc.mudadas).filter(function (x, i, l) { return l.indexOf(x) === i; });
  const o = opsId[itemNovo.opId];
  DadosProg.salvarFilas(ms.filter(function (x) { return ids.indexOf(x.id) >= 0; }).map(function (x) { return { id: x.id, fila: x.fila }; }))
    .then(function () { if (texto) toast(texto); avisarOcupadas(o ? o.numero : '', enc.avisos); }).catch(function (e) { avisoErro(e); });
}
// Recurso Controle de Qualidade: finalizar a operação nele é a baixa final da OP
function ehRecursoCq(m) { return !!(m && m.recurso && /QUALIDADE|INSPE/.test(String((m.nome || '') + ' ' + (m.tipo || '')).toUpperCase())); }
// ✔ finaliza só esta operação nesta máquina. No recurso Controle de Qualidade (ou na
// última operação de uma OP sem CQ no roteiro) é a baixa final: a OP fica concluída.
function finalizarOperacao(m, chave) {
  const fila = (m.fila || []).map(function (f) { return Object.assign({}, f); }), i = idx(fila, chave);
  if (i < 0) { redesenhar(); return; }
  const o = opsPorId()[fila[i].opId];
  const n = fila[i].n == null ? null : Number(fila[i].n), ops = o ? Prog.operacoesDaOp(o) : [];
  const final = !!o && !o.ehPgm && Producao.statusOp(o) === 'aberta' && (ehRecursoCq(m) || n == null || n >= ops.length - 1);
  fila[i].feita = agoraLocal();
  fila[i].congelada = null; fila[i].reprogramar = null;
  DadosProg.salvarFila(m.id, Prog.enxugarFila(fila, opsPorId(), addDias(hoje(), -30))).then(function () {
    if (final) return Ops.aprovar(o.id).then(function () { toast(T('cm.opConcluida', opCurta(o.numero))); });
    toast(T('cm.opFinalizada', o ? opCurta(o.numero) : '', m.nome), { acao: { label: T('btn.desfazer'), fn: function () {
      const atual = maquina(m.id); if (!atual) return;
      const f2 = (atual.fila || []).map(function (f) { return Object.assign({}, f); }), k = idx(f2, chave);
      if (k < 0) return;
      delete f2[k].feita;
      salvar(atual, f2);
    } } });
  }).catch(function (e) { avisoErro(e); });
}
function tirarDaFila(mid, chave) { tirarItem(mid, chave); }

/* ---------------------------------------------- 1. programação por máquina */
function seletor(ag) {
  return '<div class="card cm-maqs">' + grupos().map(function (g) {
    return '<div class="cm-grupo"><div class="cm-grupo-rot">' + esc(g.tipo.toUpperCase()) + '</div><div class="cm-chips">' + g.maquinas.map(function (m) {
      const itens = (ag[m.id] || []).filter(function (it) { return it.op && !it.concluida && !it.ausente; });
      const horas = itens.reduce(function (t, it) { return t + (it.horas || 0); }, 0);
      return '<button type="button" class="cm-chip' + (m.id === ui.maq ? ' ativo' : '') + '" data-acao="maqCargaMaq" data-arg="' + esc(m.id) + '" title="' + esc(T('cm.dicaAtalho')) + '">' + esc(m.nome) +
        '<small>' + esc(T('cm.chipDet', itens.length, horasHM(horas))) + '</small></button>';
    }).join('') + '</div></div>';
  }).join('') + '</div>';
}
function planilha(ag, h) {
  const maqs = ativas();
  if (!maqs.length) return semMaquinas();
  if (!corte()) return quadro(ag, h);
  const m = maqs.find(function (x) { return x.id === ui.maq; });
  const editar = podeEditar();
  const vivos = (ag[m.id] || []).filter(function (it) { return !it.ausente; });
  const pendentes = vivos.filter(function (it) { return !it.concluida; });
  const horas = pendentes.reduce(function (t, it) { return t + (it.horas || 0); }, 0);
  const livre = pendentes.map(function (it) { return it.fimDt; }).filter(Boolean).sort().pop();
  // a primeira da fila (que não foi para o CQ) é a que está em máquina; as outras aguardam
  const primeira = pendentes[0] ? Prog.chaveItem(pendentes[0].opId, pendentes[0].n) : null;
  vivos.forEach(function (it) {
    if (!it.parte) return;
    const outras = [];
    (estado.maquinas || []).forEach(function (x) { if (x.id !== m.id && (x.fila || []).some(function (f) { return f.opId === it.opId && Number(f.n) === it.n; })) outras.push(x.nome); });
    it.com = outras.join(', ');
  });
  const linhas = vivos.map(function (it, i) {
    const o = it.op;
    const semHoras = !it.concluida && !(it.horas > 0);
    const naMaquina = !it.concluida && Prog.chaveItem(it.opId, it.n) === primeira;
    const ehPgm = !!(o && o.ehPgm), cortando = ehPgm && o.pgm.situacao === 'cortando';
    const gelo = !it.concluida && it.congelada, rep = !it.concluida && !gelo && it.reprogramar;
    const sit = it.concluida ? 'feita' : (gelo ? 'congelada' : (rep ? 'reprog' : (cortando ? 'cortando' : (semHoras ? 'semhoras' : (ehPgm ? 'aguardando' : (naMaquina ? 'maquina' : 'aguardando'))))));
    const sitTxt = it.concluida ? T('prog.sit.baixaCq') : (gelo ? T('cm.congeladaAte', brDt(it.congelada.ate)) : (rep ? T('cm.reprogSit') : (cortando ? T('pgm.s.cortando') : (semHoras ? T('cm.semHorasCurto') : (ehPgm ? T('pgm.s.fila') : T(naMaquina ? 'cm.emMaquina' : 'cm.aguardandoSit'))))));
    const sitDica = gelo ? (it.congelada.motivo || '') : (rep ? T('cm.reprogDica.' + it.reprogramar) : '');
    const atrasada = !it.concluida && it.atraso;
    // as informações de apoio ficam na dica (passar o mouse), sem texto embaixo dos campos
    const dicaIni = [it.inicioFixo ? '' : T('cm.inicioAuto'), it.empurrada ? T('cm.empurrada', brDt(it.inicioFixo)) : '', it.depoisDe ? T('cm.depoisDe', br(it.depoisDe)) : ''].filter(Boolean).join(' · ');
    const dicaFim = it.fimAjustado ? T('cm.ajustado', brDt(it.fimDt)) : T('cm.fimCalc');
    const arg = esc(m.id) + '" data-arg2="' + esc(Prog.chaveItem(it.opId, it.n));
    const vivo = editar && !it.concluida;
    const inicioCel = vivo ? campoDt(it.inicioDt, 'inicioCargaMaq', arg, T('prog.inicio'), dicaIni, it.empurrada ? ' cm-empurrada' : '') : esc(brDt(it.inicioDt));
    const fimCel = vivo
      ? '<span class="cm-fim-cel">' + campoDt(it.fimAjustado || it.fimDt, 'fimCargaMaq', arg, T('prog.fim'), dicaFim, it.fimAjustado ? ' cm-ajustado' : '') +
        (it.fimAjustado ? '<button type="button" class="cm-ic cm-ic-mini" data-acao="fimCalcCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.voltarCalc')) + '" aria-label="' + esc(T('cm.voltarCalc')) + '">↺</button>' : '') + '</span>'
      : esc(brDt(it.fimAjustado || it.fimDt));
    return '<tr class="cm-' + sit + (atrasada ? ' cm-atraso' : '') + '"' + (atrasada ? ' title="' + esc(T('cm.passaPrazo', br(it.prazo))) + '"' : '') + '><td class="c"><b>' + (i + 1) + '</b></td>' +
      '<td class="mono"><span class="cm-cor" style="background:' + corOp(o.id) + '"></span><button type="button" class="link-btn mono" ' +
        (ehPgm ? 'data-acao="mapaOpCargaMaq" data-arg="' + arg + '"' : 'data-acao="abrirOpDetalhe" data-arg="' + esc(o.id) + '"') + '>' + esc(o.numero) + '</button></td>' +
      '<td class="mono cf-com">' + esc(nomeDaOp(o)) + '</td>' + (corte() ? '<td class="cm-txt">' + esc(o.descricao || o.desenho) + '</td>' : celulasPeca(o)) +
      '<td class="cm-txt"' + (semHoras ? ' title="' + esc(T('cm.semHoras')) + '"' : '') + '>' + esc(nomeOperacao(it)) + '</td>' +
      '<td class="num">' + (vivo ? '<input type="text" inputmode="numeric" class="cm-horas' + (semHoras ? ' cm-horas-falta' : '') + '" value="' + esc(it.horas > 0 ? horasHM(it.horas) : '') + '" placeholder="hh:mm" data-change="horasCargaMaq" data-arg="' + arg + '" aria-label="' + esc(T('cm.horas')) + '"' + (semHoras ? ' title="' + esc(T('cm.semHoras')) + '"' : '') + '>' : horasHM(it.horas)) + '</td>' +
      '<td>' + inicioCel + '</td><td>' + fimCel + '</td><td class="num">' + (it.prazo ? br(it.prazo) : '—') + '</td>' +
      '<td><span class="pill-cm cm-p-' + sit + '"' + (sitDica ? ' title="' + esc(sitDica) + '"' : '') + '>' + esc(sitTxt) + '</span></td>' +
      (editar ? '<td class="c cm-acoes">' + (ehPgm && !it.concluida ? (cortando
          ? '<button type="button" class="cm-ic cm-ic-ok" data-acao="cortadoCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.cortado')) + '" aria-label="' + esc(T('cm.cortado')) + '">✓</button>' +
            '<button type="button" class="cm-ic" data-acao="voltarFilaCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.voltarFila')) + '" aria-label="' + esc(T('cm.voltarFila')) + '">↩</button>'
          : '<button type="button" class="cm-ic cm-ic-ini" data-acao="iniciarCorteCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.iniciarCorte')) + '" aria-label="' + esc(T('cm.iniciarCorte')) + '">▶</button>') : '') +
        (!ehPgm && !it.concluida ? (gelo
          ? '<button type="button" class="cm-ic cm-ic-ini" data-acao="retomarCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.retomar')) + '" aria-label="' + esc(T('cm.retomar')) + '">▶</button>'
          : '<button type="button" class="cm-ic cm-ic-gelo" data-acao="congelarCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.congelar')) + '" aria-label="' + esc(T('cm.congelar')) + '">❄</button>') +
          (naMaquina ? '' : '<button type="button" class="cm-ic cm-ic-urg" data-acao="urgenciaCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.urgente')) + '" aria-label="' + esc(T('cm.urgente')) + '">🚨</button>') : '') +
        '<button type="button" class="cm-ic cm-ic-tirar" data-acao="tirarCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.tirar')) + '" aria-label="' + esc(T('cm.tirar')) + '">' + LIXEIRA + '</button></td>' : '') + '</tr>';
  }).join('');
  const esp = editar ? Prog.aguardandoNaMaquina(m, estado.ops.filter(opVisivel), estado.maquinas, estado.setores, AREA).sort(function (a, b) {
    const pa = buscarProjeto(a.op.projetoId), pb = buscarProjeto(b.op.projetoId);
    return String((pa && pa.prodFim) || '9').localeCompare(String((pb && pb.prodFim) || '9')) || compararNatural(a.op.numero, b.op.numero);
  }) : [];
  const incluir = editar ? (corte() ? listaPgms(m) : listaProgramar(m, esp)) : '';
  return seletor(ag) + '<div class="card cm-plan"><div class="cm-plan-topo"><div><div class="panel-title" style="margin:0">' + esc(m.nome) + '</div><div class="hint-txt">' +
    esc(T('cm.maqDet', tipoDe(m), pendentes.length, horasHM(horas), livre ? brDt(livre) : '—')) + '</div></div>' +
    '<div class="hint-txt cm-cal">' + esc(textoTurno(m)) + '</div></div>' +
    '<div class="table-wrap"><table class="cm-tab"><thead><tr><th>#</th><th>' + (corte() ? 'PGM' : 'OP') + '</th><th>' + esc(T('fab.cCommessa')) + '</th>' +
    (corte() ? '<th>' + esc(T('pgm.chapa')) + '</th>' : cabPeca()) + '<th>' + esc(T(corte() ? 'cm.pesoChapas' : 'cm.operacao')) +
    '</th><th class="num">' + esc(T('cm.horas')) + '</th><th>' + esc(T('prog.inicio')) + '</th><th>' + esc(T('cm.fimPrev')) + '</th><th class="num">' +
    esc(T('cm.prazo')) + '</th><th>' + esc(T('prog.situacao')) + '</th>' + (editar ? '<th></th>' : '') + '</tr></thead><tbody>' +
    (linhas || '<tr><td colspan="13" class="hint-txt" style="padding:16px">' + esc(T(corte() ? 'cm.filaVaziaPgm' : 'cm.filaVazia')) + '</td></tr>') + '</tbody></table></div>' + incluir + '</div>';
}

// PGMs aguardando programação desta máquina (Plasma / Oxicorte): incluir na linha.
function listaPgms(m) {
  const esp = pgmsAguardando(m), aberta = !ui.listaRecolhida;
  const topo = '<div class="cm-prog-topo"><button type="button" class="cm-prog-tit" data-acao="recolherListaCargaMaq" aria-expanded="' + aberta + '">' +
    '<span class="cm-prog-seta">' + (aberta ? '▾' : '▸') + '</span>' + esc(T('cm.pgmsProgramar')) + ' <span class="cm-prog-n">' + esp.length + '</span></button>' +
    '<span class="hint-txt">' + esc(T('cm.pgmsNota', m.nome)) + '</span></div>';
  if (!aberta) return '<div class="cm-prog cm-prog-fechada">' + topo + '</div>';
  if (!esp.length) return '<div class="cm-prog">' + topo + '<div class="hint-txt cm-prog-vazio">' + esc(T('cm.semPgms', m.nome)) + '</div></div>';
  return '<div class="cm-prog">' + topo + '<div class="table-wrap"><table class="cm-tab cm-prog-tab"><thead><tr><th>PGM</th><th>' + esc(T('fab.cCommessa')) + '</th><th>' + esc(T('pgm.chapa')) +
    '</th><th class="num">' + esc(T('cm.pesoChapas')) + '</th><th class="num">' + esc(T('cm.horas')) + '</th><th>' + esc(T('cm.inicioOpc')) + '</th><th></th></tr></thead><tbody>' +
    esp.map(function (p) {
      const arg = esc(m.id) + '" data-arg2="' + esc(Pgm.PREFIXO + p.id + '#*');
      return '<tr><td class="mono"><span class="cm-cor" style="background:' + corOp(Pgm.PREFIXO + p.id) + '"></span><b>' + esc(p.numero) + '</b></td><td class="mono cf-com">' + esc(nomeDaOp(p)) + '</td>' +
        '<td class="cm-txt">' + esc([p.chapa, p.dimensoes].filter(Boolean).join(' · ')) + '</td><td class="num">' + esc(T('cm.pgmDet', p.peso ? numeroBr(Math.round(p.peso * 10) / 10) : '—', p.quantidade || 1)) + '</td>' +
        '<td class="num">' + esc(horasHM(p.horas)) + '</td>' +
        '<td><input type="text" class="cm-dt cm-dtm" inputmode="numeric" autocomplete="off" placeholder="' + MOLDE_TXT + '" aria-label="' + esc(T('cm.inicioOpc')) + '" title="' + esc(T('cm.inicioDica')) + '"></td>' +
        '<td class="c"><button type="button" class="btn btn-primary btn-mini" data-acao="incluirCargaMaq" data-arg="' + arg + '">' + esc(T('cm.incluirBtn')) + '</button></td></tr>';
    }).join('') + '</tbody></table></div></div>';
}

// Peça da OP: código do produto, descrição e descrição específica (do Protheus)
function cabPeca() { return '<th>' + esc(T('cm.codProd')) + '</th><th>' + esc(T('fab.cDescricao')) + '</th><th>' + esc(T('cm.descEspec')) + '</th>'; }
function celulasPeca(o) {
  return '<td class="mono">' + esc(o.produto || '—') + '</td><td class="cm-txt">' + esc(o.descricao || o.desenho || '') + '</td>' +
    '<td class="cm-txt cm-espec" title="' + esc(o.descricaoEspec || '') + '">' + esc(o.descricaoEspec || '—') + '</td>';
}
// Lista das operações que esperam esta máquina: incluir direto da linha.
function listaProgramar(m, esp) {
  const hj = hoje(), aberta = !ui.listaRecolhida;
  const topo = '<div class="cm-prog-topo"><button type="button" class="cm-prog-tit" data-acao="recolherListaCargaMaq" aria-expanded="' + aberta + '">' +
    '<span class="cm-prog-seta">' + (aberta ? '▾' : '▸') + '</span>' + esc(T('cm.paraProgramar')) + ' <span class="cm-prog-n">' + esp.length + '</span></button>' +
    (aberta && esp.length ? '<input type="search" id="cm-prog-busca" class="cm-prog-busca" placeholder="' + esc(T('cm.buscarProg')) + '" value="' + esc(ui.busca || '') + '" autocomplete="off">' : '') +
    '<span class="hint-txt">' + esc(T('cm.incluirNota', tipoDe(m))) + '</span></div>';
  if (!aberta) return '<div class="cm-prog cm-prog-fechada">' + topo + '</div>';
  if (!esp.length) return '<div class="cm-prog">' + topo + '<div class="hint-txt cm-prog-vazio">' + esc(T('cm.nadaAguardando', tipoDe(m))) + '</div></div>';
  const busca = String(ui.busca || '').trim().toLowerCase();
  const linhas = esp.map(function (x) {
    const o = x.op, p = buscarProjeto(o.projetoId), prazo = p && p.prodFim, tot = (o.operacoes || []).length;
    const oper = x.operacao.n == null ? T('cm.opInteira') : (x.operacao.n + 1) + '/' + tot + ' ' + x.operacao.setor;
    const chave = String(o.numero + ' ' + o.commessa + ' ' + (o.descricao || o.desenho || '')).toLowerCase();
    const vencido = prazo && prazo < hj;
    const arg = esc(m.id) + '" data-arg2="' + esc(x.chave);
    return '<tr data-busca="' + esc(chave) + '"' + (busca && chave.indexOf(busca) < 0 ? ' hidden' : '') + '>' +
      '<td class="mono"><span class="cm-cor" style="background:' + corOp(o.id) + '"></span><button type="button" class="link-btn mono" data-acao="abrirOpDetalhe" data-arg="' + esc(o.id) + '">' + esc(o.numero) + '</button></td>' +
      '<td class="mono cf-com">' + esc(nomeDaOp(o)) + '</td>' + celulasPeca(o) + '<td class="cm-txt">' + esc(oper) + '</td>' +
      '<td class="num">' + (x.operacao.horas > 0 ? horasHM(x.operacao.horas) : '<span class="cm-prog-sem">' + esc(T('cm.semHorasCurto')) + '</span>') + '</td>' +
      '<td class="num' + (vencido ? ' cm-prog-vencido' : '') + '"' + (vencido ? ' title="' + esc(T('cm.prazoVencido')) + '"' : '') + '>' + (prazo ? br(prazo) : '—') + '</td>' +
      '<td><input type="text" class="cm-dt cm-dtm" inputmode="numeric" autocomplete="off" placeholder="' + MOLDE_TXT + '" aria-label="' + esc(T('cm.inicioOpc')) + '" title="' + esc(T('cm.inicioDica')) + '"></td>' +
      '<td class="c"><button type="button" class="btn btn-primary btn-mini" data-acao="incluirCargaMaq" data-arg="' + arg + '">' + esc(T('cm.incluirBtn')) + '</button>' +
        ' <button type="button" class="cm-ic cm-ic-urg" data-acao="urgenciaCargaMaq" data-arg="' + arg + '" title="' + esc(T('cm.urgente')) + '" aria-label="' + esc(T('cm.urgente')) + '">🚨</button></td></tr>';
  }).join('');
  return '<div class="cm-prog">' + topo + '<div class="table-wrap"><table class="cm-tab cm-prog-tab"><thead><tr><th>OP</th><th>' + esc(T('fab.cCommessa')) + '</th>' +
    cabPeca() + '<th>' + esc(T('cm.operacao')) + '</th><th class="num">' + esc(T('cm.horas')) + '</th><th class="num">' + esc(T('cm.prazo')) +
    '</th><th>' + esc(T('cm.inicioOpc')) + '</th><th></th></tr></thead><tbody>' + linhas + '</tbody></table></div></div>';
}
// busca da lista: filtra na hora, sem redesenhar
document.addEventListener('input', function (e) {
  const el = e.target; if (!el || el.id !== 'cm-prog-busca') return;
  ui.busca = el.value; const b = el.value.trim().toLowerCase();
  document.querySelectorAll('.cm-prog-tab tbody tr').forEach(function (tr) { tr.hidden = !!b && tr.dataset.busca.indexOf(b) < 0; });
});

// Ainda sem máquinas: o cadastro fica na aba "Máquinas e setores".
function semMaquinas() {
  return '<div class="card panel-pad empty-state">' + esc(T(podeEditar() ? 'cm.semMaquinasEdit' : 'cg.semMaquinas')) +
    (podeEditar() ? '<div style="margin-top:12px"><button type="button" class="btn btn-primary" data-acao="abaCargaMaq" data-arg="config">' + esc(T('cm.cadastrar')) + '</button></div>' : '') + '</div>';
}

/* --------------------------------------------------- 2. mapa de fabricação */
// dia sem turno no calendário (hoje: só domingo)
function semTurno(dia, m) { return !Prog.janelaMaquina(m, dia); }

/* -------------------------------------------- 2. mapa de fabricação
   Uma máquina por vez. Cada OP é um cartão na hora em que começa; a régua
   mostra só os horários de início e fim (não é um relógio), todos com o
   mesmo espaço. Uma OP por linha, em escada, e a seta liga o fim de uma ao
   começo da próxima. Rola para o lado para ver os próximos dias. */
const ZOOM = { dia: { w: 156, h: 70, card: 120, ch: 48 }, semana: { w: 104, h: 62, card: 86, ch: 44 }, mes: { w: 74, h: 54, card: 62, ch: 40 } };
const PULO = { dia: 1, semana: 7, mes: 30 };
function lerZoom() { try { const z = localStorage.getItem('rostag.cm.zoom'); return ZOOM[z] ? z : 'semana'; } catch (e) { return 'semana'; } }
// "02052501001" → "020525" (o final 01001 é padrão); outro final mostra o número todo
export function opCurta(numero) { const s = String(numero || ''); return /^\d{6}01001$/.test(s) ? s.slice(0, 6) : s; }
function minDe(dt) { return +dt.slice(11, 13) * 60 + +dt.slice(14, 16); }
function hm(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }
function turno(dia, m) { return Prog.janelaMaquina(m, dia); }

// pedaços de cada OP por dia (uma OP que passa do turno continua no dia seguinte)
export function segmentos(itens, m) {
  const segs = [];
  itens.forEach(function (it, r) {
    const ini = it.inicioDt, fim = it.fimDt && it.fimDt >= ini ? it.fimDt : ini;
    const d0 = ini.slice(0, 10), d1 = fim.slice(0, 10);
    let d = d0;
    for (let k = 0; k < 400 && d <= d1; k++, d = addDias(d, 1)) {
      const cal = turno(d, m);
      if (!cal) continue;
      const a = d === d0 ? minDe(ini) : cal[0], b = d === d1 ? minDe(fim) : cal[1];
      if (b < a || (b === a && d !== d0)) continue;
      segs.push({ r: r, it: it, dia: d, a: a, b: b, cont: d !== d0, segue: d !== d1 });
    }
  });
  return segs;
}

function visaoMapa() {
  if (corte()) return '';
  return '<div class="fab-visoes cm-tl-visao">' + ['maq', 'geral'].map(function (v) {
    return '<button type="button" class="' + (ui.mapaVisao === v ? 'ativa' : '') + '" data-acao="visaoMapaCargaMaq" data-arg="' + v + '">' + esc(T('cm.visao.' + v)) + '</button>';
  }).join('') + '</div>';
}
function mapa(ag, h, semSeletor) {
  const maqs = ativas();
  if (!maqs.length) return semMaquinas();
  if (ui.mapaVisao === 'geral' && !corte() && !semSeletor) return mapaGeral(ag, h);
  const m = maqs.find(function (x) { return x.id === ui.maq; });
  const itens = (ag[m.id] || []).filter(function (it) { return it.op && !it.ausente && !it.concluida && it.inicioDt; })
    .sort(function (a, b) { return String(a.inicioDt).localeCompare(String(b.inicioDt)); });
  const Z = ZOOM[ui.zoom], SEM = T('cm.semana').split(',');
  const zoomBt = Object.keys(ZOOM).map(function (z) {
    return '<button type="button" class="' + (ui.zoom === z ? 'ativa' : '') + '" data-acao="zoomCargaMaq" data-arg="' + z + '">' + esc(T('cm.z.' + z)) + '</button>';
  }).join('');
  const barra = '<div class="cm-tl-barra"><div class="cm-tl-tit"><b>' + esc(T('cm.mapaTit')) + ' — ' + esc(m.nome) + '</b><span class="hint-txt">' + esc(T('cm.mapaNota')) + '</span></div>' +
    '<div class="cm-tl-ctrl">' + (semSeletor ? '' : visaoMapa()) + '<div class="fab-visoes cm-tl-zoom">' + zoomBt + '</div>' +
    '<div class="cm-tl-nav"><button type="button" class="cm-ic" data-acao="navMapaCargaMaq" data-arg="-1" title="' + esc(T('cm.ant')) + '" aria-label="' + esc(T('cm.ant')) + '">◀</button>' +
    '<button type="button" class="btn btn-outline btn-mini" data-acao="navMapaCargaMaq" data-arg="0">' + esc(T('cm.hoje')) + '</button>' +
    '<button type="button" class="cm-ic" data-acao="navMapaCargaMaq" data-arg="1" title="' + esc(T('cm.prox')) + '" aria-label="' + esc(T('cm.prox')) + '">▶</button></div></div></div>';
  if (!itens.length) return (semSeletor ? '' : seletor(ag)) + '<div class="card cm-tl-card">' + barra + '<div class="empty-state panel-pad">' + esc(T('cm.mapaVazio', m.nome)) + '</div></div>';

  const segs = segmentos(itens, m);
  const primeira = Prog.chaveItem(itens[0].opId, itens[0].n);
  // dias mostrados: uma semana para trás até o fim da fila (no mínimo 2 semanas à frente)
  let d0 = addDias(h, -7), d1 = addDias(h, 14);
  segs.forEach(function (sg) { if (sg.dia > d1) d1 = sg.dia; if (sg.dia < d0 && sg.dia >= addDias(h, -30)) d0 = sg.dia; });
  d1 = addDias(d1, 1);
  const PAD = 14, CAB = 52, TOPO = 12;
  const dias = [];
  let x = 0;
  for (let d = d0, k = 0; d <= d1 && k < 420; d = addDias(d, 1), k++) {
    const cal = turno(d, m);
    const marcas = [];
    segs.forEach(function (sg) { if (sg.dia === d) { if (marcas.indexOf(sg.a) < 0) marcas.push(sg.a); if (marcas.indexOf(sg.b) < 0) marcas.push(sg.b); } });
    marcas.sort(function (a, b) { return a - b; });
    const larg = !cal ? 40 : (marcas.length ? PAD * 2 + (marcas.length - 1) * Z.w + Z.card : Math.round(Z.w * 0.9));
    dias.push({ dia: d, x: x, larg: larg, cal: cal, marcas: marcas });
    x += larg;
  }
  const total = x, porDia = {};
  dias.forEach(function (dd) { porDia[dd.dia] = dd; });
  const colX = function (dd, min) { return dd.x + PAD + dd.marcas.indexOf(min) * Z.w; };
  const rowY = function (r) { return TOPO + r * Z.h; };
  const altura = TOPO * 2 + itens.length * Z.h;

  // cabeçalho: dia + régua só com os horários de início e fim
  let cab = '', fundo = '';
  dias.forEach(function (dd, k) {
    const sem = SEM[new Date(dd.dia + 'T12:00:00').getDay()];
    // um dia branco, o seguinte gelo, alternando (só para separar os dias)
    const cls = (dd.dia === h ? ' hoje' : '') + (!dd.cal ? ' folga' : '') + (k % 2 ? ' alt' : '');
    fundo += '<div class="cm-tl-dfundo' + cls + '" style="left:' + dd.x + 'px;width:' + dd.larg + 'px"></div>';
    if (!dd.cal) { cab += '<div class="cm-tl-dia folga" style="left:' + dd.x + 'px;width:' + dd.larg + 'px" title="' + esc(br(dd.dia) + ' · ' + T('cm.semTurno')) + '"><b>' + esc(sem) + '</b></div>'; return; }
    let reg = '';
    dd.marcas.forEach(function (mn, k) {
      const ocupado = segs.some(function (sg) { return sg.dia === dd.dia && sg.a <= mn && sg.b > mn; });
      const prox = dd.marcas[k + 1];
      const livre = prox != null && !ocupado ? '<i>' + esc(T('cm.livre', hm(prox - mn))) + '</i>' : '';
      reg += '<span class="cm-tl-hora" style="left:' + (PAD + k * Z.w) + 'px">' + hm(mn) + livre + '</span>';
    });
    const ext = dd.cal && dd.cal[1] > 1020 && areaMaquina(m) === 'caldeiraria' ? ' <i class="cm-tl-ext">' + esc(T('cm.ateExt')) + '</i>' : '';
    cab += '<div class="cm-tl-dia' + cls + '" style="left:' + dd.x + 'px;width:' + dd.larg + 'px"><b>' + esc(sem + ' ' + br(dd.dia).slice(0, 5)) + ext + '</b><div class="cm-tl-regua">' + reg + '</div></div>';
  });

  // cartões
  const pos = {};
  let cards = '';
  segs.forEach(function (sg) {
    const dd = porDia[sg.dia]; if (!dd) return;
    const it = sg.it, o = it.op, chave = Prog.chaveItem(it.opId, it.n);
    const cx = colX(dd, sg.a), cy = rowY(sg.r);
    (pos[sg.r] = pos[sg.r] || []).push({ x: cx, y: cy });
    const fim = it.fimAjustado || it.fimDt;
    const dica = o.numero + ' · ' + (o.descricao || o.desenho) + '\n' + nomeOperacao(it) + '\n' + brDt(it.inicioDt) + ' → ' + brDt(fim) + ' · ' + (it.horas > 0 ? horasHM(it.horas) : T('cm.semHorasCurto'));
    const cls = (chave === primeira ? ' maq' : '') + (it.atraso ? ' atraso' : '') + (!(it.horas > 0) ? ' semh' : '') + (sg.cont ? ' cont' : '') + (it.congelada ? ' gelo' : '') + (it.reprogramar ? ' reprog' : '');
    cards += '<button type="button" class="cm-tl-card-op' + cls + '" style="left:' + cx + 'px;top:' + cy + 'px;width:' + Z.card + 'px;height:' + Z.ch + 'px;--cor:' + corOp(o.id) + '"' +
      ' data-acao="mapaOpCargaMaq" data-arg="' + esc(m.id) + '" data-arg2="' + esc(chave) + '" title="' + esc(dica) + '">' +
      '<b>' + (it.congelada ? '❄ ' : '') + (sg.cont ? '↪ ' : '') + esc(opCurta(o.numero)) + '</b><small>' + esc(nomeDaOp(o)) + (it.parte ? ' · ' + esc(T('pe.pc', it.parte.pecas)) : '') + '</small></button>';
  });
  // setas: do fim de uma OP ao começo da próxima
  let setas = '';
  for (let r = 0; r + 1 < itens.length; r++) {
    const A = pos[r], B = pos[r + 1];
    if (!A || !B) continue;
    const a = A[A.length - 1], b = B[0];
    const ax = a.x + Math.min(22, Z.card / 3), ay = a.y + Z.ch, by = b.y + Z.ch / 2;
    setas += b.x > ax + 8 ? '<path d="M' + ax + ' ' + ay + ' V' + by + ' H' + (b.x - 3) + '"/>' : '<path d="M' + ax + ' ' + ay + ' V' + (b.y - 3) + '"/>';
  }
  // agora
  let agoraX = null;
  const dh = porDia[h];
  if (dh && dh.cal) {
    const ag0 = agoraLocal(), nm = minDe(ag0), mk = dh.marcas;
    if (!mk.length) agoraX = dh.x + dh.larg / 2;
    else if (nm <= mk[0]) agoraX = dh.x + PAD - 6;
    else if (nm >= mk[mk.length - 1]) agoraX = colX(dh, mk[mk.length - 1]) + 10;
    else for (let k = 0; k + 1 < mk.length; k++) if (nm >= mk[k] && nm < mk[k + 1]) agoraX = colX(dh, mk[k]) + (nm - mk[k]) / (mk[k + 1] - mk[k]) * Z.w;
  }
  ui.tlDias = dias.map(function (dd) { return { dia: dd.dia, x: dd.x }; });
  ui.tlHoje = dh ? dh.x : 0;
  const agoraEl = agoraX == null ? '' : '<div class="cm-tl-agora" style="left:' + Math.round(agoraX) + 'px" title="' + esc(T('cm.agora')) + '"></div>';
  return (semSeletor ? '' : seletor(ag)) + '<div class="card cm-tl-card">' + barra +
    '<div class="cm-tl" id="cm-tl" data-chave="' + esc(m.id + '|' + ui.zoom) + '"><div class="cm-tl-in" style="width:' + total + 'px">' +
    '<div class="cm-tl-cab" style="height:' + CAB + 'px">' + cab + '</div>' +
    '<div class="cm-tl-corpo" style="height:' + altura + 'px">' + fundo + agoraEl +
    '<svg class="cm-tl-setas" width="' + total + '" height="' + altura + '" aria-hidden="true"><defs><marker id="cm-seta" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs>' + setas + '</svg>' +
    cards + '</div></div></div></div>';
}

/* Mapa geral: as máquinas no eixo Y, os dias (régua de horários) no X; cada
   operação é um cartão na linha da máquina dela, e as operações da mesma OP
   ficam ligadas por setas. Clicar destaca o caminho da OP e mostra o roteiro. */
function mapaGeral(ag, h) {
  const Z = ZOOM[ui.zoom], SEM = T('cm.semana').split(','), linhasM = [];
  grupos().forEach(function (g) { g.maquinas.forEach(function (m) { linhasM.push(m); }); });
  const zoomBt = Object.keys(ZOOM).map(function (z) {
    return '<button type="button" class="' + (ui.zoom === z ? 'ativa' : '') + '" data-acao="zoomCargaMaq" data-arg="' + z + '">' + esc(T('cm.z.' + z)) + '</button>';
  }).join('');
  const barra = '<div class="cm-tl-barra"><div class="cm-tl-tit"><b>' + esc(T('cm.mapaGeralTit')) + '</b><span class="hint-txt">' + esc(T('cm.mapaGeralNota')) + '</span></div>' +
    '<div class="cm-tl-ctrl">' + visaoMapa() + '<div class="fab-visoes cm-tl-zoom">' + zoomBt + '</div>' +
    '<div class="cm-tl-nav"><button type="button" class="cm-ic" data-acao="navMapaCargaMaq" data-arg="-1" aria-label="' + esc(T('cm.ant')) + '">◀</button>' +
    '<button type="button" class="btn btn-outline btn-mini" data-acao="navMapaCargaMaq" data-arg="0">' + esc(T('cm.hoje')) + '</button>' +
    '<button type="button" class="cm-ic" data-acao="navMapaCargaMaq" data-arg="1" aria-label="' + esc(T('cm.prox')) + '">▶</button></div></div></div>';
  const segs = [];
  linhasM.forEach(function (m, r) {
    const itens = (ag[m.id] || []).filter(function (it) { return it.op && !it.ausente && !it.concluida && it.inicioDt; });
    segmentos(itens, m).forEach(function (sg) { sg.r = r; sg.m = m; segs.push(sg); });
  });
  if (!segs.length) return '<div class="card cm-tl-card">' + barra + '<div class="empty-state panel-pad">' + esc(T('cm.mapaGeralVazio')) + '</div></div>';
  let d0 = addDias(h, -7), d1 = addDias(h, 14);
  segs.forEach(function (sg) { if (sg.dia > d1) d1 = sg.dia; if (sg.dia < d0 && sg.dia >= addDias(h, -30)) d0 = sg.dia; });
  d1 = addDias(d1, 1);
  const PAD = 14, CAB = 52, ROT = 0, LH = Math.max(Z.h, Z.ch + 16);
  const dias = [];
  let x = ROT;
  for (let d = d0, k = 0; d <= d1 && k < 420; d = addDias(d, 1), k++) {
    const cal = linhasM.map(function (m) { return turno(d, m); }).filter(Boolean)[0] || null;
    const marcas = [];
    segs.forEach(function (sg) { if (sg.dia === d) { if (marcas.indexOf(sg.a) < 0) marcas.push(sg.a); if (marcas.indexOf(sg.b) < 0) marcas.push(sg.b); } });
    marcas.sort(function (a, b) { return a - b; });
    const larg = !cal ? 40 : (marcas.length ? PAD * 2 + (marcas.length - 1) * Z.w + Z.card : Math.round(Z.w * 0.9));
    dias.push({ dia: d, x: x, larg: larg, cal: cal, marcas: marcas });
    x += larg;
  }
  const total = x, porDia = {};
  dias.forEach(function (dd) { porDia[dd.dia] = dd; });
  const colX = function (dd, min) { return dd.x + PAD + dd.marcas.indexOf(min) * Z.w; };
  const rowY = function (r) { return 8 + r * LH + (LH - Z.ch) / 2; };
  const altura = 16 + linhasM.length * LH;
  let cab = '', fundo = '', rotulos = '<div class="cm-tl-rot-cab" style="height:' + CAB + 'px">' + esc(T('cm.maqDiaGeral')) + '</div>';
  linhasM.forEach(function (m, r) {
    fundo += '<div class="cm-tl-linha' + (r % 2 ? ' alt' : '') + '" style="top:' + (8 + r * LH) + 'px;height:' + LH + 'px"></div>';
    rotulos += '<div class="cm-tl-maq" style="top:' + (CAB + 8 + r * LH) + 'px;height:' + LH + 'px"><b>' + esc(m.nome) + '</b><small>' + esc(tipoDe(m)) + '</small></div>';
  });
  dias.forEach(function (dd, k) {
    const sem = SEM[new Date(dd.dia + 'T12:00:00').getDay()];
    const cls = (dd.dia === h ? ' hoje' : '') + (!dd.cal ? ' folga' : '') + (k % 2 ? ' alt' : '');
    fundo += '<div class="cm-tl-dfundo' + cls + '" style="left:' + dd.x + 'px;width:' + dd.larg + 'px"></div>';
    if (!dd.cal) { cab += '<div class="cm-tl-dia folga" style="left:' + dd.x + 'px;width:' + dd.larg + 'px"><b>' + esc(sem) + '</b></div>'; return; }
    let reg = '';
    dd.marcas.forEach(function (mn, j) { reg += '<span class="cm-tl-hora" style="left:' + (PAD + j * Z.w) + 'px">' + hm(mn) + '</span>'; });
    cab += '<div class="cm-tl-dia' + cls + '" style="left:' + dd.x + 'px;width:' + dd.larg + 'px"><b>' + esc(sem + ' ' + br(dd.dia).slice(0, 5)) + '</b><div class="cm-tl-regua">' + reg + '</div></div>';
  });
  const sel = ui.geralSel, primeiroDe = {}, ultimoDe = {};
  let cards = '';
  segs.forEach(function (sg) {
    const dd = porDia[sg.dia]; if (!dd) return;
    const it = sg.it, o = it.op, cx = colX(dd, sg.a), cy = rowY(sg.r), k = it.opId + '|' + it.n + '|' + sg.m.id;
    if (!primeiroDe[k]) primeiroDe[k] = { x: cx, y: cy, n: it.n, opId: it.opId, fim: it.fimDt };
    ultimoDe[k] = { x: cx, y: cy, n: it.n, opId: it.opId, fim: it.fimDt };
    const apagado = sel && sel !== it.opId;
    const cls = (apagado ? ' apagado' : '') + (sel === it.opId ? ' sel' : '') + (it.atraso ? ' atraso' : '') + (it.congelada ? ' gelo' : '') + (it.reprogramar ? ' reprog' : '');
    const dica = o.numero + ' · ' + nomeOperacao(it) + '\n' + sg.m.nome + ' · ' + brDt(it.inicioDt) + ' → ' + brDt(it.fimAjustado || it.fimDt);
    cards += '<button type="button" class="cm-tl-card-op' + cls + '" style="left:' + cx + 'px;top:' + cy + 'px;width:' + Z.card + 'px;height:' + Z.ch + 'px;--cor:' + corOp(o.id) + '"' +
      ' data-acao="geralSelCargaMaq" data-arg="' + esc(it.opId) + '" title="' + esc(dica) + '"><b>' + (it.congelada ? '❄ ' : '') + esc(opCurta(o.numero)) + '</b><small>' +
      esc(it.n == null ? (o.commessa || '') : T('cm.opN', it.n + 1)) + '</small></button>';
  });
  // setas entre as operações da mesma OP (fim de uma → começo da seguinte)
  const porOp = {};
  Object.keys(primeiroDe).forEach(function (k) { const a = primeiroDe[k]; (porOp[a.opId] = porOp[a.opId] || []).push(k); });
  let setas = '';
  Object.keys(porOp).forEach(function (opId) {
    // agrupa por operação (as partes de uma operação dividida ficam juntas)
    const grupos = {};
    porOp[opId].forEach(function (k) { const n = primeiroDe[k].n == null ? -1 : primeiroDe[k].n; (grupos[n] = grupos[n] || []).push(k); });
    const ns = Object.keys(grupos).map(Number).sort(function (a, b) { return a - b; });
    for (let i = 0; i + 1 < ns.length; i++) {
      // de cada parte da operação anterior para cada parte da seguinte
      grupos[ns[i]].forEach(function (ka) {
        grupos[ns[i + 1]].forEach(function (kb) {
          const a = ultimoDe[ka], b = primeiroDe[kb];
          const ax = a.x + Z.card, ay = a.y + Z.ch / 2, bx = b.x, by = b.y + Z.ch / 2, mx = Math.max(ax + 6, (ax + bx) / 2);
          setas += '<path class="' + (sel === opId ? 'sel' : (sel ? 'apagada' : '')) + '" d="M' + ax + ' ' + ay + ' H' + mx + ' V' + by + ' H' + (bx - 3) + '"/>';
        });
      });
    }
  });
  let agoraX = null;
  const dh = porDia[h];
  if (dh && dh.cal) {
    const nm = minDe(agoraLocal()), mk = dh.marcas;
    if (!mk.length) agoraX = dh.x + dh.larg / 2;
    else if (nm <= mk[0]) agoraX = dh.x + PAD - 6;
    else if (nm >= mk[mk.length - 1]) agoraX = colX(dh, mk[mk.length - 1]) + 10;
    else for (let k = 0; k + 1 < mk.length; k++) if (nm >= mk[k] && nm < mk[k + 1]) agoraX = colX(dh, mk[k]) + (nm - mk[k]) / (mk[k + 1] - mk[k]) * Z.w;
  }
  ui.tlDias = dias.map(function (dd) { return { dia: dd.dia, x: dd.x - ROT }; });
  ui.tlHoje = dh ? dh.x - ROT : 0;
  return '<div class="card cm-tl-card">' + barra + painelCaminho(ag) +
    '<div class="cm-tl-geral-wrap"><div class="cm-tl-rotulos" style="height:' + (CAB + altura) + 'px">' + rotulos + '</div>' +
    '<div class="cm-tl cm-tl-geral" id="cm-tl" data-chave="geral|' + esc(ui.zoom) + '"><div class="cm-tl-in" style="width:' + total + 'px">' +
    '<div class="cm-tl-cab" style="height:' + CAB + 'px">' + cab + '</div>' +
    '<div class="cm-tl-corpo" style="height:' + altura + 'px">' + fundo + (agoraX == null ? '' : '<div class="cm-tl-agora" style="left:' + Math.round(agoraX) + 'px"></div>') +
    '<svg class="cm-tl-setas cm-tl-setas-geral" width="' + total + '" height="' + altura + '" aria-hidden="true"><defs><marker id="cm-seta-g" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs>' + setas + '</svg>' +
    cards + '</div></div></div></div></div>';
}
// Roteiro da OP escolhida no mapa geral
function painelCaminho(ag) {
  const sel = ui.geralSel;
  if (!sel) return '';
  const itens = [];
  Object.keys(ag).forEach(function (mid) { (ag[mid] || []).forEach(function (it) { if (it.opId === sel && !it.ausente) itens.push(Object.assign({ maq: maquina(mid) }, it)); }); });
  if (!itens.length) { ui.geralSel = null; return ''; }
  itens.sort(function (a, b) { return (a.n || 0) - (b.n || 0) || String(a.inicioDt).localeCompare(String(b.inicioDt)); });
  const o = itens[0].op, p = buscarProjeto(o.projetoId);
  return '<div class="cm-caminho"><div class="cm-caminho-topo"><b class="mono">OP ' + esc(o.numero) + '</b><span class="mono cf-com">' + esc(nomeDaOp(o)) + '</span>' +
    (p && p.prodFim ? '<span class="hint-txt">' + esc(T('prog.prazo', br(p.prodFim))) + '</span>' : '') +
    '<button type="button" class="link-btn" data-acao="abrirOpDetalhe" data-arg="' + esc(o.id) + '">' + esc(T('cm.abrirOp')) + '</button>' +
    '<button type="button" class="cm-ic cm-ic-mini" data-acao="geralSelCargaMaq" data-arg="" aria-label="' + esc(T('btn.fechar')) + '">✕</button></div><ol class="cm-caminho-lista">' +
    itens.map(function (it) {
      const s = it.concluida ? T('prog.sit.baixaCq') : (it.congelada ? T('cm.congeladaAte', brDt(it.congelada.ate)) : (it.reprogramar ? T('cm.reprogSit') : ''));
      return '<li class="' + (it.atraso ? 'atraso' : '') + '"><b>' + esc(it.n == null ? T('cm.opInteira') : T('cm.opN', it.n + 1)) + '</b> ' + esc(it.maq ? it.maq.nome : '') +
        (it.parte ? ' <small>(' + esc(T('pe.pc', it.parte.pecas)) + ')</small>' : '') + ' <span class="mono">' + esc(brDt(it.inicioDt)) + ' → ' + esc(brDt(it.fimAjustado || it.fimDt)) + '</span>' +
        (s ? ' <span class="pill-cm cm-p-' + (it.congelada ? 'congelada' : 'reprog') + '">' + esc(s) + '</span>' : '') + (it.ultima ? ' <small class="hint-txt">' + esc(T('cm.ultimaOp')) + '</small>' : '') +
        ' <button type="button" class="link-btn" data-acao="verProgCargaMaq" data-arg="' + esc(it.maq ? it.maq.id : '') + '">' + esc(T('cm.verProg')) + '</button></li>';
    }).join('') + '</ol></div>';
}

// depois de desenhar: altura até o fim da tela e rolagem no lugar (ou no hoje)
function ajustarMapa() {
  const el = $('cm-tl'); if (!el) return;
  // a altura acompanha as OPs (sem rolagem vertical própria): quem rola para baixo é a página
  const chave = el.dataset.chave;
  if (ui.tlChave === chave && ui.tlScroll != null) el.scrollLeft = ui.tlScroll;
  else { el.scrollLeft = Math.max(0, ui.tlHoje - 40); ui.tlChave = chave; ui.tlScroll = el.scrollLeft; }
  el.addEventListener('scroll', function () { ui.tlScroll = el.scrollLeft; }, { passive: true });
  // arrastar o fundo para rolar
  el.addEventListener('mousedown', function (e) {
    if (e.button !== 0 || e.target.closest('button')) return;
    const x0 = e.clientX, y0 = e.clientY, l0 = el.scrollLeft, t0 = window.scrollY;
    el.classList.add('arrastando');
    const mover = function (ev) { el.scrollLeft = l0 - (ev.clientX - x0); window.scrollTo(window.scrollX, t0 - (ev.clientY - y0)); };
    const soltar = function () { el.classList.remove('arrastando'); document.removeEventListener('mousemove', mover); document.removeEventListener('mouseup', soltar); };
    document.addEventListener('mousemove', mover); document.addEventListener('mouseup', soltar);
    e.preventDefault();
  });
}

// Pop-up do cartão: tudo da OP + a programação nesta máquina.
function popupPgm(m, it) {
  const p = it.op.pgm, f = pgmsNaFila();
  const dado = function (r, v, cls) { return v == null || v === '' ? '' : '<div><dt>' + esc(r) + '</dt><dd' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</dd></div>'; };
  $('cm-dia-titulo').textContent = 'PGM ' + p.numero;
  $('cm-dia-sub').textContent = m.nome + ' · ' + T('pgm.s.' + Pgm.situacao(p, f.has(p.id)));
  $('cm-dia-lista').innerHTML = '<div class="cm-dia-op" style="--cor:' + corOp(it.op.id) + '"><div class="cm-dia-topo"><b class="mono">' + esc(p.numero) + '</b><span class="mono cf-com">' + esc(nomeDaOp(p)) + '</span></div>' +
    '<div class="cm-dia-desc">' + esc([p.chapa, p.dimensoes].filter(Boolean).join(' · ')) + '</div><dl class="cm-dia-dados">' +
    dado(T('prog.inicio'), esc(brDt(it.inicioDt)), 'mono') + dado(T('cm.fimPrev'), esc(brDt(it.fimAjustado || it.fimDt)), 'mono') +
    dado(T('cm.horas'), esc(horasHM(it.horas)), 'mono') + dado(T('pgm.tempo'), esc(T('pgm.tempoDet', p.tempoMin, p.quantidade || 1))) +
    dado(T('pgm.peso'), p.peso ? esc(numeroBr(Math.round(p.peso * 10) / 10)) + ' kg' : '', 'mono') + dado(T('pgm.material'), esc(p.material || '')) +
    dado(T('pgm.trabalho'), esc(p.trabalho || '')) + dado(T('pgm.maquinaPdf'), esc(p.maquinaTexto || '')) + dado(T('cm.prazo'), it.prazo ? esc(br(it.prazo)) : '') +
    '</dl></div>';
  $('cm-dia-ver').dataset.arg = m.id;
  $('cm-dia-abrir').hidden = true;
  $('cm-dia-ver').hidden = false;
  $('modal-cm-dia').classList.remove('cm-op-tela');
  abrirModal('modal-cm-dia');
}
// O que o programador muda na OP: início, horas, congelar, urgência e programação especial.
// (Finalizar e tirar da máquina: arrastando o cartão para "Finalizadas" ou "Aguardando".)
function ajustesPopup(m, it) {
  if (!podeEditar() || corte()) return '';
  const arg = esc(m.id) + '" data-arg2="' + esc(Prog.chaveItem(it.opId, it.n));
  const gelo = !!it.congelada;
  const dicaIni = [it.inicioFixo ? '' : T('cm.inicioAuto'), it.empurrada ? T('cm.empurrada', brDt(it.inicioFixo)) : ''].filter(Boolean).join(' · ');
  return '<section class="cmo-card cmo-ajustes"><div class="cmo-tit">' + esc(T('cm.secAjustes')) + '</div>' +
    '<div class="cmo-campos">' +
      '<label>' + esc(T('prog.inicio')) + campoDt(it.inicioDt, 'inicioCargaMaq', arg, T('prog.inicio'), dicaIni, it.empurrada ? ' cm-empurrada' : '') + '</label>' +
      '<label>' + esc(T('cm.horas')) + '<input type="text" inputmode="numeric" class="cm-horas' + (it.horas > 0 ? '' : ' cm-horas-falta') + '" value="' + esc(it.horas > 0 ? horasHM(it.horas) : '') + '" placeholder="hh:mm" data-change="horasCargaMaq" data-arg="' + arg + '" aria-label="' + esc(T('cm.horas')) + '"></label>' +
    '</div><div class="cmo-botoes">' +
    (gelo ? '<button type="button" class="btn btn-outline btn-mini" data-acao="retomarCargaMaq" data-arg="' + arg + '">▶ ' + esc(T('cm.retomar')) + '</button>'
      : '<button type="button" class="btn btn-outline btn-mini" data-acao="congelarCargaMaq" data-arg="' + arg + '">❄ ' + esc(T('cm.congelar')) + '</button>') +
    '<button type="button" class="btn btn-outline btn-mini" data-acao="urgenciaCargaMaq" data-arg="' + arg + '">🚨 ' + esc(T('cm.urgente')) + '</button>' +
    ((it.op.operacoes || []).length ? '<button type="button" class="btn btn-outline btn-mini" data-acao="abrirProgEspecial" data-arg="' + esc(it.op.id) + '">' + esc(T('pe.botao')) + '</button>' : '') +
    '</div><div class="hint-txt">' + esc(T('cm.dicaArrastarOp')) + '</div></section>';
}
// Percurso da OP: os recursos na ordem, com as horas; a máquina atual marcada e as já feitas com ✓
function percursoHtml(o, it) {
  const ops = Prog.operacoesDaOp(o).filter(function (x) { return x.n != null; });
  if (!ops.length) return '<div class="cmo-vazio">' + esc(T('lops.badge.semRoteiro')) + '</div>';
  const ag = agendasAtuais(), feitas = {}, onde = {};
  Object.keys(ag).forEach(function (mid) {
    (ag[mid] || []).forEach(function (x) {
      if (x.opId !== o.id || x.n == null) return;
      if (x.concluida) feitas[x.n] = true; else if (!onde[x.n]) onde[x.n] = (maquina(mid) || {}).nome || '';
    });
  });
  return '<ol class="cmo-percurso">' + ops.map(function (x, i) {
    const aqui = x.n === it.n, cls = aqui ? 'aqui' : (feitas[x.n] ? 'feita' : '');
    return (i ? '<li class="cmo-seta" aria-hidden="true">↓</li>' : '') + '<li class="' + cls + '"><b>' + esc(x.setor || '—') + '</b> <span class="mono">' + esc(horasHM(x.horas)) + '</span>' +
      (feitas[x.n] ? ' ✓' : '') + (onde[x.n] && !aqui && onde[x.n].toUpperCase() !== String(x.setor).toUpperCase() ? '<small>' + esc(onde[x.n]) + '</small>' : '') + '</li>';
  }).join('') + '</ol>';
}
// A OP em tela cheia: equipamento e peça no topo; dados, previsto e percurso; ajustes do programador
function popupOp(mid, chave) {
  const m = maquina(mid); if (!m) return;
  const itP = (agendasAtuais()[m.id] || []).find(function (x) { return Prog.chaveItem(x.opId, x.n) === chave; });
  if (itP && itP.op && itP.op.ehPgm) { popupPgm(m, itP); return; }
  const fila = (agendasAtuais()[m.id] || []).filter(function (it) { return it.op && !it.ausente && !it.concluida; })
    .sort(function (a, b) { return String(a.inicioDt).localeCompare(String(b.inicioDt)); });
  const it = fila.find(function (x) { return Prog.chaveItem(x.opId, x.n) === chave; });
  if (!it) return;
  const o = it.op, p = buscarProjeto(o.projetoId);
  const naMaq = fila[0] && Prog.chaveItem(fila[0].opId, fila[0].n) === chave, semH = !(it.horas > 0);
  const sit = semH ? 'semhoras' : (naMaq ? 'maquina' : 'aguardando');
  const fim = it.fimAjustado || it.fimDt;
  const dado = function (r, v, cls) { return '<div class="cmo-dado"><span>' + esc(r) + '</span><b' + (cls ? ' class="' + cls + '"' : '') + '>' + (v == null || v === '' ? '—' : v) + '</b></div>'; };
  $('cm-dia-titulo').textContent = T('cm.opTit', o.numero);
  $('cm-dia-sub').textContent = m.nome + ' · ' + tipoDe(m);
  $('cm-dia-lista').innerHTML = '<div class="cmo">' +
    '<div class="cmo-topo"><div class="cmo-eq">' + esc((p && p.descricao) || '—') + '</div>' +
      (o.descricao ? '<div class="cmo-peca">' + esc(o.descricao) + '</div>' : '') +
      '<span class="pill-cm cm-p-' + sit + '">' + esc(semH ? T('cm.semHorasCurto') : T(naMaq ? 'cm.emMaquina' : 'cm.aguardandoSit')) + '</span>' +
      (it.atraso ? '<div class="cm-dia-aviso">⚠ ' + esc(T('cm.passaPrazo', br(it.prazo))) + '</div>' : '') +
      (semH ? '<div class="cm-dia-aviso">⚠ ' + esc(T('cm.semHoras')) + '</div>' : '') +
      (it.espera && it.anterior ? '<div class="cmo-espera">⏳ ' + esc(T('cm.esperaDe', recursoAnterior(it), brDt(it.anterior.fimDt))) + '</div>' : '') + '</div>' +
    '<div class="cmo-cards">' +
      '<section class="cmo-card"><div class="cmo-tit">' + esc(T('cm.secDadosOp')) + '</div>' +
        dado(T('fab.cCommessa'), esc(nomeDaOp(o)), 'mono') + dado(T('cm.nOp'), esc(o.numero), 'mono') +
        dado(T('fab.cDesenho'), o.desenho ? esc(o.desenho) + (o.posicao ? ' · ' + esc(T('pdf.pos', o.posicao)) : '') : '', 'mono') +
        dado(T('cm.nProduto'), o.produto ? esc(o.produto) : '', 'mono') + '</section>' +
      '<section class="cmo-card"><div class="cmo-tit">' + esc(T('cm.secPrevisto')) + '</div>' +
        dado(T('cm.inicioPrev'), esc(brDt(it.inicioDt)), 'mono cmo-grande') +
        dado(T('cm.fimPrevisto'), esc(brDt(fim)) + (it.fimAjustado ? ' <small>(' + esc(T('cm.aMao')) + ')</small>' : ''), 'mono cmo-grande') +
        dado(T('cm.horasPrev'), it.horas > 0 ? esc(horasHM(it.horas)) : '', 'mono cmo-grande') + '</section>' +
      '<section class="cmo-card"><div class="cmo-tit">' + esc(T('cm.secPercurso')) + '</div>' + percursoHtml(o, it) + '</section>' +
    '</div>' + ajustesPopup(m, it) + '</div>';
  // tela cheia e só com "Fechar"
  $('modal-cm-dia').classList.add('cm-op-tela');
  $('cm-dia-abrir').hidden = true;
  $('cm-dia-ver').hidden = true;
  abrirModal('modal-cm-dia', { aoFechar: function () { $('modal-cm-dia').classList.remove('cm-op-tela'); } });
}

// Atalhos da tela: Ctrl ← → troca a máquina; Shift ← → programação ↔ mapa
document.addEventListener('keydown', function (e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.altKey || e.metaKey || e.ctrlKey === e.shiftKey) return;
  const alvo = $('cu-programacao');
  if (!alvo || !alvo.offsetParent || modalAberto()) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const passo = e.key === 'ArrowRight' ? 1 : -1;
  e.preventDefault();
  if (e.ctrlKey) {
    const lista = [];
    grupos().forEach(function (g) { g.maquinas.forEach(function (m) { lista.push(m); }); });
    if (!lista.length) return;
    const i = Math.max(0, lista.findIndex(function (m) { return m.id === ui.maq; }));
    const m = lista[(i + passo + lista.length) % lista.length];
    ui.maq = m.id;
    if (ui.aba !== 'plan' && ui.aba !== 'mapa') ui.aba = 'plan';
    redesenhar();
    toast(m.nome + ' · ' + tipoDe(m));
  } else {
    ui.aba = ui.aba === 'plan' ? 'mapa' : 'plan';
    redesenhar();
    toast(T('cm.aba.' + ui.aba));
  }
});

/* --------------------------------------------------------------- ações */
function maquina(id) { return (estado.maquinas || []).find(function (m) { return m.id === id; }); }
// OP ou PGM apagado (ex.: projeto excluído) que ficou na fila: confere no servidor e tira.
const orfasVistas = new Set();
function limparOrfas(ag) {
  if (!podeEditar() || !estado.opsCarregadas) return;
  const ids = [];
  Object.keys(ag).forEach(function (mid) { (ag[mid] || []).forEach(function (it) { if (it.ausente && !orfasVistas.has(it.opId)) { orfasVistas.add(it.opId); ids.push(it.opId); } }); });
  if (!ids.length) return;
  Promise.all(ids.map(function (id) {
    return (Pgm.ehPgm(id) ? Cascata.existe('pgms', id.slice(Pgm.PREFIXO.length)) : Cascata.existe('ops', id)).then(function (sim) { return sim ? null : id; }).catch(function () { return null; });
  })).then(function (r) {
    const fora = new Set(r.filter(Boolean));
    if (!fora.size) return;
    const lista = (estado.maquinas || []).filter(function (m) { return (m.fila || []).some(function (f) { return fora.has(f.opId); }); })
      .map(function (m) { return { id: m.id, fila: m.fila.filter(function (f) { return !fora.has(f.opId); }) }; });
    if (lista.length) DadosProg.salvarFilas(lista).catch(function (e) { console.warn('fila não limpa:', e && e.code); });
  });
}
function projPorId() { const p = {}; estado.projetos.forEach(function (x) { p[x.id] = x; }); return p; }
export function ctxCarga() { return { opsId: opsPorId(), proj: projPorId(), agora: agoraLocal() }; }
export function maquinaPorId(id) { return maquina(id); }
export function redesenharCarga() { redesenhar(); }
export function brDtCarga(dt) { return brDt(dt); }
function semChave(fila, chave) { return fila.filter(function (f) { return Prog.chaveItem(f.opId, f.n == null ? null : Number(f.n)) !== chave; }); }
function salvar(m, fila, msg) { return DadosProg.salvarFila(m.id, fila).then(function () { if (msg) toast(msg); }).catch(function (e) { avisoErro(e); }); }
function idx(fila, chave) { return fila.findIndex(function (f) { return Prog.chaveItem(f.opId, f.n == null ? null : Number(f.n)) === chave; }); }
function redesenhar() { renderCargaMaquina('cu-programacao'); }

// Põe o item na fila: com início, na posição pelo horário (se cair em cima de
// outra, pergunta; as outras são empurradas para frente); sem início, no fim.
function colocar(m, item, msg, chaveAntiga, encadear) {
  const resto = chaveAntiga ? semChave(m.fila || [], chaveAntiga) : (m.fila || []).slice();
  const opsId = opsPorId(), proj = {};
  estado.projetos.forEach(function (p) { proj[p.id] = p; });
  const so = Object.assign({}, m, { fila: resto });
  const ag = Prog.agendarTudo((estado.maquinas || []).map(function (x) { return x.id === m.id ? so : x; }), opsId, proj, estado.setores, agoraLocal())[m.id] || [];
  const o = opsId[item.opId], op = o ? Prog.operacoesDaOp(o)[item.n == null ? 0 : item.n] : null;
  const horasCalc = Number(item.horas) > 0 ? Number(item.horas) : (op ? op.horas : 0);
  const r = Prog.encaixar(resto, ag, Object.assign({}, item, { horasCalc: horasCalc }), m);
  const seguir = r.conflitos.length
    ? confirmar(T('cm.conflitoQ', r.conflitos.map(function (c) { return c.op.numero + ' (' + brDt(c.inicioDt) + ' → ' + brDt(c.fimDt) + ')'; }).join(', ')), { titulo: T('cm.conflitoTit'), textoOk: T('cm.conflitoOk') })
    : Promise.resolve(true);
  seguir.then(function (ok) {
    if (!ok) { redesenhar(); return; }
    // as empurradas guardam o início novo (a ordem fica valendo)
    const nova = r.fila.map(function (f) { return Object.assign({}, f); });
    const ag2 = Prog.agendarTudo((estado.maquinas || []).map(function (x) { return x.id === m.id ? Object.assign({}, m, { fila: nova }) : x; }), opsId, proj, estado.setores, agoraLocal())[m.id] || [];
    nova.forEach(function (f, i) { const a = ag2[i]; if (f.inicio && a && a.inicioDt && a.inicioDt !== f.inicio) f.inicio = a.inicioDt; });
    const texto = r.conflitos.length ? T('cm.empurradasOk', r.conflitos.length) : msg;
    // usinagem com roteiro: as operações seguintes da OP entram nas máquinas delas, em ordem
    if (!encadear || item.n == null || corte()) { salvar(m, nova, texto); return; }
    let ms = (estado.maquinas || []).map(function (x) { return x.id === m.id ? Object.assign({}, m, { fila: nova }) : x; });
    const lib = Prog.liberarReprogramar(ms, item.opId);
    const enc = Prog.encadear(lib.maquinas, opsId, proj, estado.setores, agoraLocal(), item.opId, item.n);
    ms = enc.maquinas;
    const ids = [m.id].concat(lib.mudadas, enc.mudadas).filter(function (x, i, a) { return a.indexOf(x) === i; });
    DadosProg.salvarFilas(ms.filter(function (x) { return ids.indexOf(x.id) >= 0; }).map(function (x) { return { id: x.id, fila: x.fila }; }))
      .then(function () { if (texto) toast(texto); avisarOcupadas(o ? o.numero : '', enc.avisos); }).catch(function (e) { avisoErro(e); });
  });
}
function agoraLocal() {
  const d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function tirarItem(mid, chave) {
    const m = maquina(mid); if (!m) return;
    const o = opsPorId()[String(chave).split('#')[0]];
    confirmar(T('cm.tirarQ', o ? o.numero : '', m.nome), { titulo: T('cm.tirar'), textoOk: T('cm.tirarOk'), perigo: true }).then(function (ok) {
      if (!ok) return;
      if (Pgm.ehPgm(String(chave).split('#')[0]) && o && o.pgm && o.pgm.situacao === 'cortando') DadosPgms.mudarSituacao(o.pgmId, null).catch(function () {});
      const item = (m.fila || []).find(function (f) { return Prog.chaveItem(f.opId, f.n == null ? null : Number(f.n)) === chave; });
      const n = item && item.n != null ? Number(item.n) : null;
      let ms = (estado.maquinas || []).map(function (x) { return x.id === m.id ? Object.assign({}, x, { fila: semChave(x.fila || [], chave) }) : x; });
      let ids = [m.id], itens = [];
      const outras = n == null ? [] : ms.filter(function (x) { return x.id !== m.id && (x.fila || []).some(function (f) { return f.opId === item.opId && Number(f.n) === n; }); });
      if (item && item.parte && outras.length) {
        // operação dividida: as peças e horas desta parte voltam para outra parte
        const alvo = outras[0];
        alvo.fila = alvo.fila.map(function (f) {
          if (f.opId !== item.opId || Number(f.n) !== n) return f;
          const g = Object.assign({}, f, { parte: { pecas: (f.parte ? f.parte.pecas : 0) + item.parte.pecas, total: item.parte.total } });
          if (Number(f.horas) > 0 && Number(item.horas) > 0) g.horas = Math.round((Number(f.horas) + Number(item.horas)) * 100) / 100;
          if (outras.length === 1 && g.parte.pecas >= g.parte.total) delete g.parte;
          return g;
        });
        ids.push(alvo.id);
      } else if (n != null && !corte()) {
        const rep = Prog.mandarReprogramar(ms, item.opId, n, 'tirada');
        ms = rep.maquinas; ids = ids.concat(rep.mudadas); itens = rep.itens;
      }
      DadosProg.salvarFilas(ms.filter(function (x) { return ids.indexOf(x.id) >= 0; }).map(function (x) { return { id: x.id, fila: x.fila }; }))
        .then(function () { toast(T('cm.tirada')); avisoReprogramar(o ? o.numero : '', itens); }).catch(function (e) { avisoErro(e); });
    });
  }

registrarAcoes({
  cartaoCargaMaq: function (mid, v) {
    const p = String(v).split('|'), origem = p[0], chave = p.slice(1).join('|');
    if (origem === 'pr') { popupOp(mid, chave); return; }
    const o = opsPorId()[chave.split('#')[0]];
    if (o) abrirOpDetalhe(o.id);
  },
  finalizarOpCargaMaq: function (mid, chave) { const m = maquina(mid); if (!m) return; fecharModal('modal-cm-dia'); finalizarOperacao(m, chave); },
  finTodasCargaMaq: function () { ui.finTodas = !ui.finTodas; redesenhar(); },
  abaCargaMaq: function (a) { if (abas().indexOf(a) >= 0) { ui.aba = a; redesenhar(); } },
  maqCargaMaq: function (id) { ui.maq = id; redesenhar(); },
  mapaOpCargaMaq: function (mid, chave) { popupOp(mid, chave); },
  visaoMapaCargaMaq: function (v) {
    ui.mapaVisao = v === 'geral' ? 'geral' : 'maq'; ui.geralSel = null; ui.tlChave = null;
    try { localStorage.setItem('rostag.cm.mapaVisao', ui.mapaVisao); } catch (e) { /* sem armazenamento */ }
    redesenhar();
  },
  geralSelCargaMaq: function (opId) { ui.geralSel = opId && ui.geralSel !== opId ? opId : null; redesenhar(); },
  zoomCargaMaq: function (z) {
    if (!ZOOM[z]) return;
    ui.zoom = z; ui.tlChave = null;
    try { localStorage.setItem('rostag.cm.zoom', z); } catch (e) { /* sem armazenamento */ }
    redesenhar();
  },
  // ◀ ▶ pulam 1 dia / 1 semana / 1 mês (conforme o zoom); 0 = hoje
  navMapaCargaMaq: function (dir) {
    const el = $('cm-tl'); if (!el) return;
    const n = Number(dir);
    if (!n) { el.scrollTo({ left: Math.max(0, ui.tlHoje - 40), behavior: 'smooth' }); return; }
    const ds = ui.tlDias; if (!ds.length) return;
    let i = 0;
    for (let k = 0; k < ds.length; k++) if (ds[k].x <= el.scrollLeft + 41) i = k;
    const alvo = ds[Math.max(0, Math.min(ds.length - 1, i + n * PULO[ui.zoom]))];
    el.scrollTo({ left: Math.max(0, alvo.x - 40), behavior: 'smooth' });
  },
  semPercCargaMaq: function () { ui.semPercAberto = !ui.semPercAberto; },
  verProgCargaMaq: function (mid) { fecharModal('modal-cm-dia'); ui.aba = 'plan'; ui.maq = mid; redesenhar(); window.scrollTo(0, 0); },
  recolherCargaMaq: function () { ui.recolhido = !ui.recolhido; gravarRecolhido(ui.recolhido); redesenhar(); },
  recolherListaCargaMaq: function () {
    ui.listaRecolhida = !ui.listaRecolhida;
    try { localStorage.setItem('rostag.cm.listaRecolhida', ui.listaRecolhida ? '1' : '0'); } catch (e) { /* sem armazenamento */ }
    redesenhar();
  },
  incluirCargaMaq: function (mid, v, el) {
    const m = maquina(mid);
    if (!m || !v || !podeEditar()) return;
    if ((m.fila || []).length >= Prog.MAX_FILA) { toast(T('prog.erro.filaCheia'), { tipo: 'erro' }); return; }
    const p = String(v).split('#'), n = p[1] === '*' ? null : Number(p[1]);
    const campo = el && el.closest('tr') ? el.closest('tr').querySelector('.cm-dtm') : null;
    const txt = campo ? campo.value.trim() : '', ini = txt ? daMascara(txt) : null;
    if (txt && !ini) { campo.classList.add('invalid'); toast(T('cm.dtInvalida'), { tipo: 'erro' }); return; }
    colocar(m, { opId: p[0], n: n, horas: null, inicio: ini, fimAjustado: null }, T('cm.incluida', m.nome), null, true);
  },
  iniciarCorteCargaMaq: function (mid, chave) {
    const id = String(chave).split('#')[0].slice(Pgm.PREFIXO.length);
    DadosPgms.mudarSituacao(id, 'cortando').then(function () { toast(T('cm.cortandoOk')); }).catch(function (e) { avisoErro(e); });
  },
  voltarFilaCargaMaq: function (mid, chave) {
    const id = String(chave).split('#')[0].slice(Pgm.PREFIXO.length);
    DadosPgms.mudarSituacao(id, null).catch(function (e) { avisoErro(e); });
  },
  // cortado: o PGM sai da Carga Máquina (e a fila anda)
  cortadoCargaMaq: function (mid, chave) {
    const m = maquina(mid); if (!m) return;
    const id = String(chave).split('#')[0].slice(Pgm.PREFIXO.length);
    const p = (estado.pgms || []).find(function (x) { return x.id === id; });
    confirmar(T('cm.cortadoQ', p ? p.numero : ''), { titulo: T('cm.cortado'), textoOk: T('cm.cortadoOk') }).then(function (ok) {
      if (!ok) return;
      DadosPgms.mudarSituacao(id, 'cortado').then(function () { return salvar(m, semChave(m.fila || [], chave), T('cm.cortadoFeito', p ? p.numero : '')); }).catch(function (e) { avisoErro(e); });
    });
  },
  tirarCargaMaq: tirarItem,
  horasCargaMaq: function (v, chave, el) {
    const m = maquina(el.dataset.arg); if (!m) return;
    const fila = (m.fila || []).map(function (f) { return Object.assign({}, f); }), i = idx(fila, chave);
    if (i < 0) return;
    const hNum = lerHoras(v);
    if (v && hNum == null) { toast(T('cm.horasInvalidas'), { tipo: 'erro' }); redesenhar(); return; }
    fila[i].horas = hNum > 0 ? Math.min(10000, hNum) : null;
    fila[i].reprogramar = null;
    salvar(m, fila);
  },
  // mudar o início: a operação vai para a posição pelo início (pergunta se cair em cima de outra)
  inicioCargaMaq: function (v, chave, el) {
    const m = maquina(el.dataset.arg); if (!m) return;
    const atual = (m.fila || []).find(function (f) { return Prog.chaveItem(f.opId, f.n == null ? null : Number(f.n)) === chave; });
    if (!atual) return;
    const ini = v ? daMascara(v) : null;
    if (v && !ini) { el.classList.add('invalid'); toast(T('cm.dtInvalida'), { tipo: 'erro' }); return; }
    const n = atual.n == null ? null : Number(atual.n);
    if (ini && n != null) {
      let antes = null, nAntes = null;
      const ag = agendasAtuais();
      Object.keys(ag).forEach(function (mid) { ag[mid].forEach(function (it) { if (it.opId === atual.opId && it.n != null && it.n < n && it.fimDt && (!antes || it.fimDt > antes)) { antes = it.fimDt; nAntes = it.n; } }); });
      if (antes && ini < antes) { toast(T('cm.ordemErro', n + 1, nAntes + 1, brDt(antes)), { tipo: 'erro' }); redesenhar(); return; }
    }
    colocar(m, Object.assign({}, atual, { inicio: ini, reprogramar: null }), null, chave);
  },
  // fim à mão: só registro (estimado × feito); igual ao calculado = volta ao cálculo
  fimCargaMaq: function (v, chave, el) {
    const m = maquina(el.dataset.arg); if (!m) return;
    const fila = (m.fila || []).map(function (f) { return Object.assign({}, f); }), i = idx(fila, chave);
    if (i < 0) return;
    const it = (agendasAtuais()[m.id] || []).find(function (x) { return Prog.chaveItem(x.opId, x.n) === chave; });
    const fim = v ? daMascara(v) : null;
    if (v && !fim) { el.classList.add('invalid'); toast(T('cm.dtInvalida'), { tipo: 'erro' }); return; }
    fila[i].fimAjustado = fim && (!it || fim !== it.fimDt) ? fim : null;
    salvar(m, fila, fila[i].fimAjustado ? T('cm.fimAjustadoOk') : null);
  },
  fimCalcCargaMaq: function (mid, chave) {
    const m = maquina(mid); if (!m) return;
    const fila = (m.fila || []).map(function (f) { return Object.assign({}, f); }), i = idx(fila, chave);
    if (i < 0) return;
    fila[i].fimAjustado = null;
    salvar(m, fila);
  }
});
