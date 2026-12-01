/* ---------------------------------------------------------------------------
   Cronograma de planejamento, como o quadro do mural mas na própria página
   (sem folha colada): à esquerda cada projeto (commessa · OM, cliente e
   descrição), status, matéria-prima, período e progresso de cada processo e o
   embarque; à direita o Gantt por dia, com uma forma por processo em cada dia
   trabalhado (quadrado Caldeiraria, losango Usinagem, estrela Pintura,
   hexágono Montagem), a etiqueta "MP" da previsão de entrega de MP e o bloco
   do embarque. Filtros: mês de entrega, commessa e cliente. Período: 4
   semanas ou até a última entrega. A Gerência (todos) e o GP (os seus) mudam
   as datas clicando nelas. Imprime em A1.
--------------------------------------------------------------------------- */
import { estado, nomeProjeto, opsDoProjeto, buscarProjeto } from '../estado.js';
import { esc, br, hoje, addDias, numeroBr, completarAno } from '../nucleo/fmt.js';
import { inicioSemana } from '../dominio/semana.js';
import * as Producao from '../dominio/producao.js';
import * as Cal from '../dominio/calendario.js';
import { T } from '../i18n/index.js';
import * as Projeto from '../dominio/projeto.js';
import { $, registrarAcoes } from './dom.js';
import { cor } from './graficos.js';
import * as Auth from '../dados/auth.js';
import * as Store from '../dados/store.js';
import { toast } from './toast.js';
import { persistir, redesenhar } from './app.js';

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

// Forma e cor de cada processo no Gantt
const FORMA = { cald: 'quadrado', usi: 'losango', pint: 'estrela', mont: 'hexagono' };
const COR = { cald: '#2E9E57', usi: '#2453C7', pint: '#E58A2E', mont: '#8E44AD' };
const COM_PROGRESSO = { cald: 'caldeiraria', usi: 'usinagem', pint: null };
const W = 24;   // largura do dia (px)
function pontos(l) { return l.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '); }
export function svgForma(tipo, cx, cy, r, cor) {
  if (tipo === 'quadrado') return '<rect x="' + (cx - r * 0.85).toFixed(1) + '" y="' + (cy - r * 0.85).toFixed(1) + '" width="' + (r * 1.7).toFixed(1) + '" height="' + (r * 1.7).toFixed(1) + '" rx="1.5" fill="' + cor + '"/>';
  if (tipo === 'losango') return '<polygon points="' + pontos([[cx, cy - r * 1.1], [cx + r * 1.1, cy], [cx, cy + r * 1.1], [cx - r * 1.1, cy]]) + '" fill="' + cor + '"/>';
  if (tipo === 'circulo') return '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.95).toFixed(1) + '" fill="' + cor + '"/>';
  if (tipo === 'triangulo') return '<polygon points="' + pontos([[cx, cy - r * 1.05], [cx + r * 1.1, cy + r * 0.85], [cx - r * 1.1, cy + r * 0.85]]) + '" fill="' + cor + '"/>';
  const l = [];
  if (tipo === 'hexagono') { for (let i = 0; i < 6; i++) { const t = Math.PI / 3 * i; l.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); } }
  else { for (let i = 0; i < 10; i++) { const t = -Math.PI / 2 + Math.PI / 5 * i, rr = i % 2 ? r * 0.5 : r * 1.2; l.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]); } }
  return '<polygon points="' + pontos(l) + '" fill="' + cor + '"/>';
}
function icone(k) { return '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">' + svgForma(FORMA[k], 7, 7, 5, COR[k]) + '</svg>'; }

// Filtros (mês de entrega, commessa e cliente) — valem até sair da página
const filtro = { mes: '', com: '', cli: '' };
function nomeMes(m) { const t = new Date(m + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); }
function opcoes(sel, valores, rotulo, atual) {
  if (!sel) return;
  sel.innerHTML = '<option value="">' + esc(T('cp.f.todos')) + '</option>' + valores.map(function (v) {
    return '<option value="' + esc(v) + '"' + (v === atual ? ' selected' : '') + '>' + esc(rotulo(v)) + '</option>';
  }).join('');
}
function passaFiltro(p) {
  const c = filtro.com.trim().toLowerCase();
  return (!filtro.mes || String(p.entrega || '').slice(0, 7) === filtro.mes) &&
    (!filtro.cli || p.cliente === filtro.cli) &&
    (!c || (String(p.commessa || '') + ' ' + String(p.om || '')).toLowerCase().indexOf(c) >= 0);
}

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
  $('cp-legenda').innerHTML = Projeto.PROCESSOS.map(function (k) { return '<span>' + icone(k) + esc(T('proc.' + k)) + '</span>'; }).join('') +
    '<span><span class="cp-pc-tag">MP</span>' + esc(T('fm.entregaMp')) + '</span><span><i class="cp-leg-emb"></i>' + esc(T('cp.embarque')) + '</span>' +
    '<span><i class="cp-leg-hoje"></i>' + esc(T('cp.hoje')) + '</span>';
  const fonte = (visao === 'meus' ? meus() : daFabrica()).filter(function (p) { return Projeto.aberto(p); });
  // opções dos filtros (do que existe na visão); um valor que sumiu volta para "Todos"
  const meses = Array.from(new Set(fonte.map(function (p) { return String(p.entrega || '').slice(0, 7); }).filter(Boolean))).sort();
  const clientes = Array.from(new Set(fonte.map(function (p) { return p.cliente; }).filter(Boolean))).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
  if (filtro.mes && meses.indexOf(filtro.mes) < 0) filtro.mes = '';
  if (filtro.cli && clientes.indexOf(filtro.cli) < 0) filtro.cli = '';
  opcoes($('cp-f-mes'), meses, nomeMes, filtro.mes);
  opcoes($('cp-f-cli'), clientes, function (x) { return x; }, filtro.cli);
  const busca = $('cp-f-com');
  if (busca && !busca.dataset.ouvindo) {
    busca.dataset.ouvindo = '1';
    busca.addEventListener('input', function () { filtro.com = busca.value; renderLinha(); });
  }
  const lista = fonte.filter(passaFiltro).sort(function (a, b) { return String(a.entrega).localeCompare(String(b.entrega)) || String(a.commessa).localeCompare(String(b.commessa)); });
  $('cp-contagem').textContent = T('cp.f.contagem', lista.length, fonte.length);
  $('timeline-track').innerHTML = lista.length ? cronograma(lista, h)
    : '<div class="empty-state">' + esc(T(!estado.carregado ? 'x.carregandoDados' : (fonte.length ? 'cp.f.nada' : 'lista.semProjetos'))) + '</div>';
  prepararFlutuantes();
}

function pctArea(ops, area) {
  const st = Producao.estatisticas(ops.filter(function (o) { return o.area === area; }));
  return st.pecas ? st.pct : null;
}
const VAZIO = '<span class="cp-vazio">—</span>';
function dm(d) { return d ? d.slice(8, 10) + '/' + d.slice(5, 7) : ''; }
function celProg(v) {
  if (v == null) return VAZIO;
  return '<span class="cp-prog"><i><s style="width:' + Math.max(0, Math.min(100, v)) + '%"' + (v >= 100 ? ' class="ok"' : '') + '></s></i><span>' + v + '%</span></span>';
}
function celPeriodo(x) { return x && x.ini && x.fim ? '<span class="cp-mono">' + esc(dm(x.ini) + ' → ' + dm(x.fim)) + '</span>' : VAZIO; }
// Semana do ano (ISO): "Sem 48"
function semanaIso(d) {
  const t = new Date(d + 'T12:00:00Z'), dia = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dia);
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}
// Janela de um processo (início e fim)
function janelas(k, x) {
  return x.ini && x.fim ? [{ ini: x.ini, fim: x.fim, dica: T('proc.' + k) }] : [];
}
// Gerência muda as datas de todos os projetos; o GP, as dos seus
function podeEditar(pid) {
  const p = buscarProjeto(pid);
  if (!p || !Projeto.aberto(p)) return false;
  return Auth.souGerente() || (Auth.papel() === 'gp' && p.gpUid === Auth.uid());
}
// Célula de data: clicável para quem pode editar (não abre o projeto)
function celEd(pid, campo, html, pode) {
  if (!pode) return html;
  return '<button type="button" class="cp-ed" data-acao="cpEditarData" data-arg="' + esc(pid) + '" data-arg2="' + campo + '" title="' + esc(T('cp.ed.dica')) + '">' + html + '</button>';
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
  const N = dias.length, pos = {};
  dias.forEach(function (d, i) { pos[d] = i; });
  const procs = lista.map(function (p) { return Projeto.processosDe(p); });
  const ks = Projeto.PROCESSOS.filter(function (k) { return k !== 'mont' || procs.some(function (x) { return x.mont.on; }); });
  const util = function (d) { return Cal.intervalos(null, d).length > 0; };
  // fundo do Gantt (igual em todas as linhas): fim de semana, traço do dia e da semana, hoje
  let fundo = '<div class="cp-camada" aria-hidden="true">';
  dias.forEach(function (d, i) {
    if (!util(d)) fundo += '<div class="cp-folga" style="left:' + (i * W) + 'px;width:' + W + 'px"></div>';
    fundo += '<div class="' + (i % 7 === 0 ? 'cp-tr-sem' : 'cp-tr-dia') + '" style="left:' + (i * W) + 'px"></div>';
  });
  if (pos[h] != null) fundo += '<div class="cp-tr-hoje" style="left:' + (pos[h] * W) + 'px"></div>';
  fundo += '</div>';
  // cabeçalho: grupos / colunas · semanas / dias
  const grupo = function (rot, n, cor) { return '<th class="cp-grupo" colspan="' + n + '"><b style="border-color:' + cor + '">' + esc(rot) + '</b></th>'; };
  const sub = function (rot, g) { return '<th' + (g ? ' class="cp-g"' : '') + '>' + esc(T(rot)) + '</th>'; };
  let semanas = '';
  for (let k = 0; k < N; k += 7) semanas += '<div style="width:' + (Math.min(7, N - k) * W) + 'px"><b>' + esc(T('cp.semN', semanaIso(dias[k]))) + '</b><span>' + esc(dm(dias[k])) + '</span></div>';
  const cab1 = '<tr><th class="cp-fixa cp-proj-th" rowspan="2">' + esc(T('cp.projeto')) + '</th><th class="cp-g" rowspan="2">' + esc(T('cp.status')) + '</th>' +
    grupo(T('cp.mp'), 2, '#24407F') + ks.map(function (k) { return grupo(T('proc.' + k), k in COM_PROGRESSO ? 2 : 1, COR[k]); }).join('') +
    '<th class="cp-g" rowspan="2">' + esc(T('cp.embarque')) + '</th><th class="cp-gantt-th"><div class="cp-semanas">' + semanas + '</div></th></tr>';
  const cab2 = '<tr>' + sub('cp.entregaMp') + sub('cp.statusMp', true) +
    ks.map(function (k) { return k in COM_PROGRESSO ? sub('cp.periodoCol') + sub('cp.progresso', true) : sub('cp.periodoCol', true); }).join('') +
    '<th class="cp-gantt-th"><div class="cp-dias">' + dias.map(function (d, i) {
      return '<div class="' + (util(d) ? '' : 'f ') + (d === h ? 'h ' : '') + (i % 7 === 0 ? 's' : '') + '" style="width:' + W + 'px">' +
        esc(T('cp.dsem' + new Date(d + 'T12:00:00Z').getUTCDay())) + '<br><span>' + Number(d.slice(8, 10)) + '</span></div>';
    }).join('') + '</div></th></tr>';
  const corpo = lista.map(function (p, n) {
    const st = Projeto.status(p), proc = procs[n], ops = opsDoProjeto(p.id), marcos = Projeto.marcosDe(p);
    const peso = ops.reduce(function (t, o) { return t + (Number(o.pesoTotal) || 0); }, 0);
    const abre = (Auth.veProjetos() || !!Auth.areaProgramador()) && estado.projetos.some(function (x) { return x.id === p.id; });
    const stTxt = st === 'paralisado' ? T('cp.emEspera') : (st === 'atrasado' ? T('cp.atrasado') : T('cp.emDia'));
    const stCls = st === 'paralisado' ? 'espera' : (st === 'atrasado' ? 'atrasado' : 'emdia');
    const ed = podeEditar(p.id);
    const temOm = p.om && nomeProjeto(p) !== String(p.commessa || '');
    // Gantt: uma faixa por processo ligado, uma forma em cada dia trabalhado
    const faixas = ks.filter(function (k) { return proc[k].on && janelas(k, proc[k]).length; });
    const LH = 12, H = Math.max(36, faixas.length * LH + 12), y0 = (H - faixas.length * LH) / 2 + LH / 2;
    let sv = '<svg class="cp-formas" width="' + (N * W) + '" height="' + H + '" role="img" aria-label="' + esc(T('cp.ganttDe', nomeProjeto(p))) + '">';
    faixas.forEach(function (k, j) {
      const cy = y0 + j * LH;
      janelas(k, proc[k]).forEach(function (jn) {
        const dica = '<title>' + esc(jn.dica + ': ' + dm(jn.ini) + ' → ' + dm(jn.fim)) + '</title>';
        dias.forEach(function (d, i) { if (d >= jn.ini && d <= jn.fim && util(d)) sv += '<g>' + dica + svgForma(FORMA[k], i * W + W / 2, cy, 4.2, COR[k]) + '</g>'; });
      });
    });
    if (marcos.entregaMp && pos[marcos.entregaMp] != null) {
      const x = pos[marcos.entregaMp] * W + 2;
      sv += '<g class="cp-pc"><title>' + esc(T('fm.entregaMp') + ': ' + br(marcos.entregaMp)) + '</title><rect x="' + x + '" y="' + (H / 2 - 7) + '" width="' + (W - 4) + '" height="14" rx="3"/>' +
        '<text x="' + (x + (W - 4) / 2) + '" y="' + (H / 2 + 3.5) + '" text-anchor="middle">MP</text></g>';
    }
    if (p.entrega && pos[p.entrega] != null) sv += '<g><title>' + esc(T('cp.embarque') + ': ' + br(p.entrega)) + '</title><rect class="cp-emb" x="' + (pos[p.entrega] * W + 5) + '" y="' + (H / 2 - 10) + '" width="14" height="20" rx="4"/></g>';
    sv += '</svg>';
    return '<tr class="cp-linha' + (abre ? ' cp-abre' : '') + '"' + (abre ? ' data-acao="abrirProjeto" data-arg="' + esc(p.id) + '" tabindex="0" role="button"' : '') + ' id="' + idElemento(p.id) + '">' +
      '<td class="cp-fixa cp-proj"><div><span class="cp-com">' + esc(String(p.commessa || '')) + '</span>' + (temOm ? ' <span class="cp-om">· OM ' + esc(p.om) + '</span>' : '') + '</div>' +
        '<div class="cp-desc"><b>' + esc(p.cliente) + '</b> · ' + esc(p.descricao) + (peso ? ' · ' + esc(numeroBr(Math.round(peso))) + ' kg' : '') + '</div></td>' +
      '<td class="cp-g"><span class="cp-st cp-st-' + stCls + '">' + esc(stTxt) + '</span></td>' +
      '<td>' + celEd(p.id, 'entregaMp', marcos.entregaMp ? '<span class="cp-mono cp-pc-data">' + esc(dm(marcos.entregaMp)) + '</span>' : VAZIO, ed) + '</td>' +
      '<td class="cp-g">' + VAZIO + '</td>' +
      ks.map(function (k) {
        const x = proc[k].on ? proc[k] : null;
        // processo desligado: o GP liga pelo cadastro do projeto
        const per = x ? celEd(p.id, k, celPeriodo(x), ed) : celPeriodo(x);
        if (!(k in COM_PROGRESSO)) return '<td class="cp-g">' + per + '</td>';
        const area = COM_PROGRESSO[k];
        return '<td>' + per + '</td><td class="cp-g">' + (x && area ? celProg(pctArea(ops, area)) : VAZIO) + '</td>';
      }).join('') +
      '<td class="cp-g">' + celEd(p.id, 'entrega', '<b class="cp-mono">' + esc(p.entrega ? dm(p.entrega) : '—') + '</b>', ed) + '</td>' +
      '<td class="cp-gantt">' + fundo + sv + '</td></tr>';
  }).join('');
  return '<table class="cp-tab" id="cp-tab"><thead>' + cab1 + cab2 + '</thead><tbody>' + corpo + '</tbody></table>';
}

/* ---- mudar uma data direto no cronograma (Gerência e GP do projeto):
   período de um processo, previsão de entrega de MP ou embarque. As mesmas
   conferências do cadastro; o embarque mudado entra no histórico. */
let editor = null;   // { pid, campo }
const ehProcesso = function (campo) { return Projeto.PROCESSOS.indexOf(campo) >= 0; };
function campoEd(id, rot, valor) {
  return '<label class="cp-ed-campo"><span>' + esc(rot) + '</span><input type="date" id="' + id + '" value="' + esc(valor || '') + '"></label>';
}
function abrirEditor(pid, campo, el) {
  if (!podeEditar(pid)) return;
  const p = buscarProjeto(pid);
  let rot, campos;
  if (ehProcesso(campo)) {
    const x = Projeto.processosDe(p)[campo];
    rot = T('proc.' + campo);
    campos = campoEd('cp-ed-ini', T('fm.inicio'), x.ini) + campoEd('cp-ed-fim', T('fm.fim'), x.fim);
  } else if (campo === 'entregaMp') {
    rot = T('fm.entregaMp');
    campos = campoEd('cp-ed-ini', T('fm.data'), Projeto.marcosDe(p).entregaMp);
  } else if (campo === 'entrega') {
    rot = T('cp.embarque');
    campos = campoEd('cp-ed-ini', T('fm.data'), p.entrega);
  } else return;
  editor = { pid: pid, campo: campo };
  let box = $('cp-editor');
  if (!box) {
    document.body.insertAdjacentHTML('beforeend', '<div class="cp-editor" id="cp-editor" role="dialog" hidden></div>');
    box = $('cp-editor');
    document.addEventListener('mousedown', function (e) {
      if (!box.hidden && !box.contains(e.target) && !(e.target.closest && e.target.closest('.cp-ed'))) fecharEditor();
    });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') fecharEditor();
      if (e.key === 'Enter') { e.preventDefault(); salvarEditor(); }
    });
    window.addEventListener('scroll', function () { if (!box.hidden) fecharEditor(); }, { passive: true });
  }
  box.setAttribute('aria-label', rot);
  box.innerHTML = '<div class="cp-ed-tit"><b>' + esc(nomeProjeto(p)) + '</b> · ' + esc(rot) + '</div>' +
    '<div class="cp-ed-campos">' + campos + '</div><div class="cp-ed-erro" id="cp-ed-erro" role="alert"></div>' +
    '<div class="cp-ed-botoes"><button type="button" class="btn btn-outline btn-mini" data-acao="cpFecharEditor">' + esc(T('btn.cancelar')) + '</button>' +
    '<button type="button" class="btn btn-primary btn-mini" data-acao="cpSalvarData">' + esc(T('btn.salvar')) + '</button></div>';
  box.hidden = false;
  const r = el.getBoundingClientRect(), bw = box.offsetWidth, bh = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - bw - 8)) + 'px';
  box.style.top = (r.bottom + bh + 8 < window.innerHeight ? r.bottom + 4 : Math.max(8, r.top - bh - 4)) + 'px';
  $('cp-ed-ini').focus();
}
function fecharEditor() {
  editor = null;
  const box = $('cp-editor');
  if (box) box.hidden = true;
}
function erroEditor(msg) { $('cp-ed-erro').textContent = msg; }
function salvarEditor() {
  if (!editor) return;
  const pid = editor.pid, campo = editor.campo;
  const p = buscarProjeto(pid);
  if (!p || !podeEditar(pid)) { fecharEditor(); return; }
  // Enter salva com o foco ainda no campo: o ano curto (26) também vira 2026 aqui
  const v1 = completarAno(($('cp-ed-ini') || {}).value || '') || null, v2 = completarAno(($('cp-ed-fim') || {}).value || '') || null;
  const quem = Auth.nomeExibicao();
  const antes = Projeto.CAMPOS_DATA.map(function (c) { return p[c] || null; }).join('|');
  let avisos = [];
  if (ehProcesso(campo)) {
    const proc = Projeto.processosDe(p);
    proc[campo] = { on: true, ini: v1, fim: v2 };
    // confere só o processo mudado; outro com a data pela metade não barra (fica fora da janela)
    const so = {}; so[campo] = proc[campo];
    const erro = Projeto.validarProcessos(so, null);
    if (!erro.ok) { erroEditor(erro.msg); return; }
    const conta = {};
    Object.keys(proc).forEach(function (k) { const x = proc[k]; conta[k] = !!x.ini === !!x.fim ? x : { on: x.on, ini: null, fim: null }; });
    const vp = Projeto.validarProcessos(conta, p.entrega);
    Projeto.registrarReprogramacao(p, { prodInicio: vp.prodInicio, prodFim: vp.prodFim }, quem, 'cronograma');
    p.processos = proc; p.prodInicio = vp.prodInicio; p.prodFim = vp.prodFim;
    avisos = vp.avisos;
  } else if (campo === 'entregaMp') {
    p.marcos = Object.assign({}, p.marcos || {}, { entregaMp: v1 });
  } else {
    if (!v1) { erroEditor(T('cp.ed.obrigatoria')); return; }
    Projeto.registrarReprogramacao(p, { entrega: v1 }, quem, 'cronograma');
    p.entrega = v1;
    avisos = Projeto.validarProcessos(Projeto.processosDe(p), v1).avisos || [];
  }
  fecharEditor();
  redesenhar();
  toast(T('cp.ed.ok', nomeProjeto(p)));
  avisos.forEach(function (a) { toast(a, { tipo: 'erro' }); });
  const mudouDatas = antes !== Projeto.CAMPOS_DATA.map(function (c) { return p[c] || null; }).join('|');
  persistir().then(function () {
    // o técnico fica sabendo quando muda uma data do projeto (como no cadastro)
    if (mudouDatas && p.responsavelUid && p.responsavelUid !== Auth.uid() && !Projeto.aguardandoCronograma(p)) {
      Auth.criarNotificacao(p.responsavelUid, 'datas', T('notif.datas', nomeProjeto(p)), p.id);
    }
  }).catch(function () { /* persistir já avisou e desfez */ });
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
  const estavaEscondida = barra.hidden;
  barra.hidden = !mostrarBarra;
  if (mostrarBarra) {
    // só reescreve o que mudou (cada escrita obriga o navegador a recalcular a tela)
    const pos = Math.round(r.left) + '|' + wrap.clientWidth + '|' + tab.scrollWidth;
    if (barra.dataset.pos !== pos) {
      barra.dataset.pos = pos;
      barra.style.left = Math.round(r.left) + 'px'; barra.style.width = wrap.clientWidth + 'px';
      barra.firstChild.style.width = tab.scrollWidth + 'px';
    }
    if (estavaEscondida) copiarRolagem(wrap, barra, 'barra');
  }
}
// Barra do pé da tela e tabela andam juntas. Quem manda é quem a pessoa está
// mexendo: a outra segue, e o "eco" dessa cópia (o evento de rolagem que ela
// gera um quadro depois) é ignorado — senão uma puxava a outra de volta.
const eco = { barra: null, wrap: null };
function copiarRolagem(de, para, qual) {
  if (Math.abs(para.scrollLeft - de.scrollLeft) <= 1) return;
  para.scrollLeft = de.scrollLeft;
  eco[qual] = para.scrollLeft;
}
function ehEco(el, qual) {
  const v = eco[qual];
  eco[qual] = null;
  return v != null && Math.abs(el.scrollLeft - v) <= 1;
}
function rolouBarra() {
  const barra = $('cp-barra-flutua'), wrap = $('timeline-track');
  if (!barra || !wrap || ehEco(barra, 'barra')) return;
  copiarRolagem(barra, wrap, 'wrap');
  const cab = $('cp-cab-flutua'); if (cab && !cab.hidden) cab.scrollLeft = wrap.scrollLeft;
}
function rolouTabela() {
  const barra = $('cp-barra-flutua'), wrap = $('timeline-track');
  if (!wrap) return;
  const cab = $('cp-cab-flutua'); if (cab && !cab.hidden) cab.scrollLeft = wrap.scrollLeft;
  if (ehEco(wrap, 'wrap') || !barra || barra.hidden) return;
  copiarRolagem(wrap, barra, 'barra');
}
// Posição do cabeçalho e da barra: no máximo uma vez por quadro
let agendado = false;
function agendarFlutuantes() {
  if (agendado) return;
  agendado = true;
  requestAnimationFrame(function () { agendado = false; ajustarFlutuantes(); });
}
let versaoTab = 0;
function prepararFlutuantes() {
  const tab = $('cp-tab'); if (tab) tab.dataset.v = String(++versaoTab);
  if (!$('cp-cab-flutua')) {
    document.body.insertAdjacentHTML('beforeend', '<div class="cp-cab-flutua" id="cp-cab-flutua" hidden></div><div class="cp-barra-flutua" id="cp-barra-flutua" hidden><div></div></div>');
    $('cp-barra-flutua').addEventListener('scroll', rolouBarra, { passive: true });
    window.addEventListener('scroll', agendarFlutuantes, { passive: true });
    window.addEventListener('resize', agendarFlutuantes);
    // ao trocar de página, o cabeçalho e a barra somem (só existem no Cronograma Plan.)
    window.addEventListener('hashchange', function () { setTimeout(ajustarFlutuantes, 0); });
  }
  const w = $('timeline-track');
  if (w && !w.dataset.ouvindo) { w.dataset.ouvindo = '1'; w.addEventListener('scroll', rolouTabela, { passive: true }); }
  const b = $('cp-barra-flutua'); if (b) b.dataset.pos = '';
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
  cpEditarData: function (pid, campo, el) { abrirEditor(pid, campo, el); },
  cpSalvarData: salvarEditor,
  cpFecharEditor: fecharEditor,
  visaoLinha: function (k) {
    visao = k === 'meus' ? 'meus' : 'fabrica';
    try { localStorage.setItem('rostag.linha.visao', visao); } catch (e) { /* sem armazenamento */ }
    renderLinha();
  },
  cpFiltroMes: function (v) { filtro.mes = v || ''; renderLinha(); },
  cpFiltroCli: function (v) { filtro.cli = v || ''; renderLinha(); },
  cpLimparFiltros: function () { filtro.mes = ''; filtro.cli = ''; filtro.com = ''; const c = $('cp-f-com'); if (c) c.value = ''; renderLinha(); },
  focarNaLinha: function (id) {
    const el = $(idElemento(id));
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.style.boxShadow = '0 0 0 2px ' + cor('--teal');
    setTimeout(function () { el.style.boxShadow = ''; }, 1200);
  }
});
