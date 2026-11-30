/* ---------------------------------------------------------------------------
   Carga Fábrica (programadora de caldeiraria), no modelo da Carga Máquina:
   abas (Programação por empresa · Mapa de fabricação · Recursos), seletor de
   empresas com as etapas de cada uma, quadro Aguardando / Programadas /
   Finalizadas (arrastar de Aguardando para Programadas abre a programação) e o
   mapa por empresa × etapa, com setas ligando as etapas da mesma OP; clicar
   mostra o caminho da OP (Esc volta).

   Como funciona. O técnico cria a OP → ela
   aparece em "Aguardando programação" (por commessa) → a programadora escolhe
   a empresa (ex.: YANI) e, por etapa (Montagem = caldeireiros, Solda =
   soldadores, Acabamento = ajudantes...), quantas pessoas, o início e o fim
   (datas). O site não deixa passar do que a empresa tem em cada dia; a pessoa
   fica livre no fim da etapa (ou na baixa). Reprogramar segura o recurso até
   a nova data; recurso deslocado (0 pessoas) deixa a OP "programada sem
   recurso" e avisa no sino. Cadastros (empresas, pessoas, dias de trabalho)
   na aba Recursos. Depois da baixa do CQ, ela finaliza a OP.
--------------------------------------------------------------------------- */
import { estado, buscarProjeto, opVisivel, nomeDaOp } from '../estado.js';
import { esc, br, hoje, numeroBr, compararNatural, dataValida } from '../nucleo/fmt.js';
import { T, meses } from '../i18n/index.js';
import * as Prog from '../dominio/programacao.js';
import * as R from '../dominio/recursos.js';
import * as Auth from '../dados/auth.js';
import * as DadosProg from '../dados/programacao.js';
import { $, registrarAcoes, comBotaoOcupado } from './dom.js';
import { abrirModal, fecharModal, confirmar } from './modal.js';
import { toast } from './toast.js';
import { avisoErro } from './app.js';
import { opPorId } from './opDetalhe.js';

const ABAS = ['plan', 'mapa', 'recursos'];
const COR = { atraso: 'var(--rust)', vence: 'var(--amber)', prazo: 'var(--violet)' };
const PALETA = ['var(--teal)', 'var(--terracotta)', 'var(--violet)', 'var(--green)', 'var(--amber)', 'var(--rust)'];
const DIAS_MAPA = 35, SEMANAS = 6, DIAS_GANTT = 28, W_DIA = 40, DIAS_FINALIZADAS = 7;
const COR_TIPO = ['#2E9E57', '#E58A2E', '#8E44AD', '#2453C7', '#159AA6', '#B5A22E'];
const ui = { aba: 'plan', emp: '', tipo: '', sel: {}, mapa: 'geral', desloc: 0, selMapa: null };

function podeEditar() { return Auth.souGerente() || Auth.areaProgramador() === 'caldeiraria'; }
function cfg() { return R.normalizar(estado.recursosCald); }
function opsCald() { return estado.ops.filter(function (o) { return o.area === 'caldeiraria' && opVisivel(o); }); }
function kg(n) { return numeroBr(Math.round(Number(n) || 0)) + ' kg'; }
function brAno(s) { return s ? br(s) : '—'; }
function nomeMes(m) { return meses()[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4); }
function corEmpresa(id) {
  const i = cfg().empresas.findIndex(function (e) { return e.id === id; });
  return i < 0 ? 'var(--ink-faint)' : PALETA[i % PALETA.length];
}
function tipoDe(c, id) { return c.tipos.find(function (t) { return t.id === id; }) || { id: id, nome: id, etapa: id }; }
function situ(o, h) {
  const p = Prog.prazoCald(o, h);
  if (!p) return null;
  const txt = p.k === 'atraso' ? T('cf.atrasada', -p.dias) : (p.k === 'vence' ? (p.dias === 0 ? T('cf.venceHoje') : T('cf.venceEm', p.dias)) : T('cf.noPrazo'));
  return { k: p.k, txt: txt, cor: COR[p.k] };
}
function corTipo(c, id) { const i = c.tipos.findIndex(function (t) { return t.id === id; }); return COR_TIPO[(i < 0 ? 0 : i) % COR_TIPO.length]; }
function dm(d) { return d ? String(d).slice(8, 10) + '/' + String(d).slice(5, 7) : ''; }
function opCurta(n) { const x = String(n || ''); return /^\d{6}01001$/.test(x) ? x.slice(0, 6) : x; }
// OPs que andam juntas (mesmo grupo = mesma equipe)
function doGrupo(o) {
  const g = o.programacao && o.programacao.grupo;
  return g ? opsCald().filter(function (x) { return x.programacao && x.programacao.grupo === g; }) : [o];
}
// empresas do cadastro + as que ainda aparecem em programações antigas
function empresasVistas(ops) {
  const r = cfg().empresas.map(function (e) { return { id: e.id, nome: e.nome }; });
  (ops || []).forEach(function (o) {
    const pr = o.programacao;
    if (pr && pr.terceirizadaId && !r.some(function (e) { return e.id === pr.terceirizadaId; })) r.push({ id: pr.terceirizadaId, nome: pr.terceirizada || pr.terceirizadaId, antiga: true });
  });
  return r;
}

export function renderCargaFabrica(alvoId) {
  const alvo = $(alvoId);
  if (!alvo) return;
  if (ABAS.indexOf(ui.aba) < 0) ui.aba = 'plan';
  const h = hoje(), todas = opsCald(), c = cfg();
  const por = { emAberto: [], programada: [], fim: [] };
  todas.forEach(function (o) { const s = Prog.situacao(o); if (por[s]) por[s].push(o); else if (s === 'baixaCq' || s === 'encerrada') por.fim.push(o); });
  const soma = function (l) { return l.reduce(function (t, o) { return t + (Number(o.pesoTotal) || 0); }, 0); };
  const atr = por.programada.filter(function (o) { return Prog.prazoCald(o, h).k === 'atraso'; });
  const semRec = R.semRecurso(c, por.programada, h);
  const nSem = por.programada.filter(function (o) { return semRec[o.id]; }).length;
  if (!c.empresas.some(function (e) { return e.id === ui.emp; })) { ui.emp = c.empresas.length ? c.empresas[0].id : ''; ui.tipo = ''; }
  const nAba = { plan: por.programada.length, mapa: c.empresas.length, recursos: c.tipos.length };
  const kpis = '<span class="cm-kpi"><b>' + por.emAberto.length + '</b>' + esc(T('cf.kAguardandoTxt', kg(soma(por.emAberto)))) + '</span>' +
    '<span class="cm-kpi"><b>' + por.programada.length + '</b>' + esc(T('cf.kFabricacaoTxt')) + '</span>' +
    '<span class="cm-kpi"><b style="color:var(' + (atr.length ? '--rust' : '--green') + ')">' + atr.length + '</b>' + esc(T('cf.kAtrasadasTxt')) + '</span>' +
    '<span class="cm-kpi"><b style="color:var(' + (nSem ? '--rust' : '--green') + ')">' + nSem + '</b>' + esc(T('cf.kSemRecursoTxt')) + '</span>';
  alvo.innerHTML =
    '<div class="cm-topo"><div class="fab-visoes cm-abas" role="tablist">' + ABAS.map(function (a) {
      return '<button type="button" role="tab" aria-selected="' + (ui.aba === a) + '" class="' + (ui.aba === a ? 'ativa' : '') + '" data-acao="abaCargaFab" data-arg="' + a + '">' + esc(T('cf.aba2.' + a)) + '<b>' + nAba[a] + '</b></button>';
    }).join('') + '</div><div class="cm-kpis">' + kpis + '</div></div>' +
    '<div id="cf-conteudo">' + (ui.aba === 'plan' ? seletorEmp(por) + quadroHtml(por, h, semRec) : ui.aba === 'mapa' ? seletorEmp(por) + mapaFabHtml(por, h) : recursosHtml(por, h)) + '</div>';
  if (ui.aba === 'mapa') { const r = $('cfm-rola'); if (r && ui.rolagem != null) r.scrollLeft = ui.rolagem; if (r) r.addEventListener('scroll', function () { ui.rolagem = r.scrollLeft; }, { passive: true }); }
}

/* --------------------------------------------------- seletor de empresas */
// Cada empresa é um grupo: "Empresa toda" e as etapas que ela tem (com as pessoas)
function seletorEmp(por) {
  const c = cfg();
  if (!c.empresas.length) return '<div class="card cm-maqs"><div class="hint-txt">' + esc(T('cf.semEmpresas')) + '</div></div>';
  return '<div class="card cm-maqs">' + c.empresas.map(function (e) {
    const ops = R.opsDaEmpresa(por.programada, e.id).length;
    const pessoas = c.tipos.reduce(function (t, x) { return t + (e.qtd[x.id] || 0); }, 0);
    const chip = function (tipo, nome, det) {
      const ativo = ui.emp === e.id && ui.tipo === tipo;
      return '<button type="button" class="cm-chip' + (ativo ? ' ativo' : '') + '" data-acao="empCargaFab" data-arg="' + esc(e.id) + '" data-arg2="' + esc(tipo) + '" aria-pressed="' + ativo + '">' + esc(nome) + '<small>' + esc(det) + '</small></button>';
    };
    return '<div class="cm-grupo"><div class="cm-grupo-rot"><span class="cf-bola" style="background:' + corEmpresa(e.id) + '"></span>' + esc(e.nome.toUpperCase()) + '</div><div class="cm-chips">' +
      chip('', T('cf.empresaToda'), T('cf.chipEmp', ops, pessoas)) +
      c.tipos.filter(function (t) { return (e.qtd[t.id] || 0) > 0; }).map(function (t) { return chip(t.id, t.etapa, T('cf.capRec', e.qtd[t.id], t.nome)); }).join('') +
      '</div></div>';
  }).join('') + '</div>';
}

/* --------------------------------------------------- quadro de programação */
function etapaAtual(o, h) {
  const l = (o.programacao && o.programacao.etapas) || [];
  return l.find(function (e) { return !e.b && e.i <= h; }) || l.find(function (e) { return !e.b; }) || null;
}
function barraEtapas(o, h) {
  const c = cfg();
  return '<div class="cfk-et">' + ((o.programacao && o.programacao.etapas) || []).map(function (e) {
    const t = tipoDe(c, e.t), k = e.b ? 'feita' : (!(e.q > 0) ? 'sem' : (e.i <= h ? 'andando' : 'futura'));
    return '<span class="cfk-et-' + k + '" style="--cor:' + corTipo(c, e.t) + '" title="' + esc(t.etapa + ' · ' + T('cf.pessoas', e.q, t.nome) + ' · ' + br(e.i) + ' → ' + br(e.f) + (e.b ? ' · ' + T('cf.baixaEm', br(e.b)) : '')) + '"></span>';
  }).join('') + '</div>';
}
function cartaoAg(o, editar) {
  const d = String(o.desprogramadaEm || o.criadoEm || '').slice(0, 10), p = Prog.prazoCald(o, hoje());
  return '<div class="cfk-card cfk-ag"' + (editar ? ' draggable="true"' : '') + ' data-op="' + esc(o.id) + '">' +
    '<div class="cfk-topo">' + (editar ? '<input type="checkbox" class="cfk-sel" data-change="selCargaFab" data-arg2="' + esc(o.id) + '"' + (ui.sel[o.id] ? ' checked' : '') + ' aria-label="' + esc(T('cf.selOp', o.numero)) + '">' : '') +
      '<span class="mono cfk-com">' + esc(nomeDaOp(o)) + '</span><span class="mono cfk-op">' + esc(opCurta(o.numero)) + '</span></div>' +
    '<div class="cfk-desc">' + esc(o.descricao || o.desenho || '') + '</div>' +
    '<div class="cfk-sinal"><span>' + kg(o.pesoTotal) + '</span>' + (o.qtd != null ? '<span>' + esc(T('cg.qtd', numeroBr(o.qtd))) + '</span>' : '') +
      (d ? '<span>' + esc(T('cf.desde', br(d))) + '</span>' : '') + (p && p.k !== 'prazo' ? '<span class="cfk-tag cf-' + p.k + '">' + esc(situ(o, hoje()).txt) + '</span>' : '') + '</div></div>';
}
function cartaoPr(o, h, semRec) {
  const c = cfg(), s = situ(o, h), e = etapaAtual(o, h), t = e ? tipoDe(c, e.t) : null;
  const sinais = [];
  if (e) sinais.push('<span>' + esc(t.etapa + ' · ' + (e.q > 0 ? T('cf.pessoas', e.q, t.nome) : T('cf.semPessoas'))) + '</span><span>' + esc(T('cf.ateDia', dm(e.f))) + '</span>');
  else sinais.push('<span>' + esc(T('cf.aguardaCq')) + '</span>');
  if (s && s.k !== 'prazo') sinais.push('<span class="cfk-tag cf-' + s.k + '">' + esc(s.txt) + '</span>');
  if (semRec[o.id]) sinais.push('<span class="cfk-tag cf-semrec-pill">' + esc(T('cf.semRecurso')) + '</span>');
  if (Prog.reagendada(o)) sinais.push('<span class="cfk-tag cf-reag">' + esc(T('cf.reagendada')) + '</span>');
  return '<div class="cfk-card cfk-pr' + (s && s.k === 'atraso' ? ' cfk-atraso' : '') + '" data-acao="verOpCargaFab" data-arg="' + esc(o.id) + '" tabindex="0" role="button">' +
    '<div class="cfk-topo"><span class="mono cfk-com">' + esc(nomeDaOp(o)) + '</span><span class="mono cfk-op">' + esc(opCurta(o.numero)) + '</span></div>' +
    '<div class="cfk-desc">' + esc(o.descricao || o.desenho || '') + '</div>' + barraEtapas(o, h) + '<div class="cfk-sinal">' + sinais.join('') + '</div></div>';
}
function quandoFim(o) { return String(o.encerradaEm || o.finalizadoEm || o.aprovadaEm || o.cqEm || '').slice(0, 16); }
function cartaoFim(o) {
  const q = quandoFim(o), enc = Prog.situacao(o) === 'encerrada';
  return '<div class="cfk-card cfk-fim" data-acao="abrirOpDetalhe" data-arg="' + esc(o.id) + '" tabindex="0" role="button">' +
    '<div class="cfk-topo"><span class="mono cfk-com">' + esc(nomeDaOp(o)) + '</span><span class="mono cfk-op">' + esc(opCurta(o.numero)) + '</span></div>' +
    '<div class="cfk-desc">' + esc(o.descricao || o.desenho || '') + '</div>' +
    '<div class="cfk-sinal cfk-ok"><span>✓ ' + esc(T(enc ? 'cf.encerrada' : 'cf.baixaCq')) + (q ? ' ' + esc(br(q.slice(0, 10))) : '') + '</span></div></div>';
}
function quadroHtml(por, h, semRec) {
  const c = cfg(), editar = podeEditar();
  const emp = c.empresas.find(function (e) { return e.id === ui.emp; });
  const t = ui.tipo ? tipoDe(c, ui.tipo) : null;
  const ag = por.emAberto.slice().sort(function (a, b) {
    const pa = Prog.prazoCald(a, h), pb = Prog.prazoCald(b, h);
    return String((pa && pa.data) || '9').localeCompare(String((pb && pb.data) || '9')) || compararNatural(a.commessa, b.commessa) || compararNatural(a.numero, b.numero);
  });
  const daEmp = function (o) { return emp && o.programacao && o.programacao.terceirizadaId === emp.id; };
  const naEtapa = function (o) { return !t || ((o.programacao && o.programacao.etapas) || []).some(function (e) { return e.t === t.id && !e.b; }); };
  const pr = por.programada.filter(function (o) { return daEmp(o) && naEtapa(o); })
    .sort(function (a, b) { return String(a.programacao.previsaoFim).localeCompare(String(b.programacao.previsaoFim)) || compararNatural(a.numero, b.numero); });
  const limite = R.somarDias(h, -DIAS_FINALIZADAS);
  const fim = por.fim.filter(function (o) { return daEmp(o) && (!quandoFim(o) || quandoFim(o).slice(0, 10) >= limite); })
    .sort(function (a, b) { return quandoFim(b).localeCompare(quandoFim(a)); });
  const nSel = ag.filter(function (o) { return ui.sel[o.id]; }).length;
  const pessoas = emp ? c.tipos.filter(function (x) { return (emp.qtd[x.id] || 0) > 0; }).map(function (x) { return x.etapa + ' ' + emp.qtd[x.id]; }).join(' · ') : '';
  const SEMS = T('cm.semana').split(',');
  const diasTxt = [1, 2, 3, 4, 5, 6, 0].filter(function (i) { return c.dias[i]; }).map(function (i) { return SEMS[i]; }).join(', ');
  const col = function (chave, titulo, n, corpo, vazio, extra) {
    return '<div class="cfk-col" data-drop="' + chave + '"><div class="cmk-col-tit cfk-col-tit">' + esc(titulo) + ' <span class="cmk-n">' + n + '</span>' + (extra || '') + '</div>' +
      '<div class="cmk-lista">' + (corpo || '<div class="cmk-vazio">' + esc(vazio) + '</div>') + '</div></div>';
  };
  return '<div class="card cm-plan"><div class="cm-plan-topo"><div><div class="panel-title" style="margin:0">' + esc(emp ? emp.nome + (t ? ' · ' + t.etapa : '') : T('cf.semEmpresas')) + '</div>' +
      '<div class="hint-txt">' + esc(pessoas ? pessoas + ' · ' + T('cf.nOps', pr.length) : T('cf.nOps', pr.length)) + '</div></div>' +
      '<div class="hint-txt cm-cal">' + esc(diasTxt) + (editar ? ' · ' + esc(T('cf.dicaArrastar')) : '') + '</div></div>' +
    '<div class="cmk-cols cfk-cols">' +
      col('ag', T('cm.colAguardando'), ag.length, ag.map(function (o) { return cartaoAg(o, editar); }).join(''), T('cf.semAguardando'),
        editar && nSel ? '<button type="button" class="btn btn-primary btn-mini cfk-prog" data-acao="programarSelCargaFab">' + esc(T('cf.programarN', nSel)) + '</button>' : '') +
      col('pr', T('cm.colProgramadas'), pr.length, pr.map(function (o) { return cartaoPr(o, h, semRec); }).join(''), T('cf.semProgEmp')) +
      col('fin', T('cm.colFinalizadas'), fim.length, fim.map(cartaoFim).join(''), T('cf.semFinalizadas'), '<span class="cfk-dica">' + esc(T('cf.ultimosDias', DIAS_FINALIZADAS)) + '</span>') +
    '</div></div>';
}

/* --------------------------------------------------- mapa de fabricação */
// Empresa × etapa nas linhas, dias nas colunas; cada bloco é uma etapa de uma OP
// (ou grupo de OPs) com as pessoas. Setas ligam as etapas da mesma OP.
function mapaFabHtml(por, h) {
  const c = cfg();
  if (!c.empresas.length) return '<div class="card panel-pad empty-state">' + esc(T('cf.semEmpresas')) + '</div>';
  const ini = R.somarDias(R.semanas(h, 1)[0].inicio, ui.desloc * 7), fimJ = R.somarDias(ini, DIAS_GANTT - 1);
  const dias = []; for (let i = 0; i < DIAS_GANTT; i++) dias.push(R.somarDias(ini, i));
  const pos = {}; dias.forEach(function (d, i) { pos[d] = i; });
  const alocs = R.alocacoes(por.programada);
  const emps = ui.mapa === 'geral' ? c.empresas : c.empresas.filter(function (e) { return e.id === ui.emp; });
  const SEM = T('cm.semana').split(',');
  const LH = 46, CAB = 46;
  const lanes = [];
  emps.forEach(function (e) {
    c.tipos.forEach(function (t) {
      const blocos = [];
      alocs.forEach(function (a) {
        if (a.empresa !== e.id) return;
        a.etapas.forEach(function (et, k) {
          if (et.t !== t.id || !et.i || !et.f || et.f < ini || et.i > fimJ) return;
          blocos.push({ a: a, et: et, k: k });
        });
      });
      if (!(e.qtd[t.id] > 0) && !blocos.length) return;
      // empilha os blocos que se sobrepõem na mesma faixa
      blocos.sort(function (x, y) { return x.et.i.localeCompare(y.et.i); });
      const fins = [];
      blocos.forEach(function (b) { let r = fins.findIndex(function (f) { return f < b.et.i; }); if (r < 0) { r = fins.length; fins.push(''); } fins[r] = b.et.f; b.r = r; });
      lanes.push({ e: e, t: t, blocos: blocos, linhas: Math.max(1, fins.length) });
    });
  });
  let y = CAB;
  lanes.forEach(function (l) { l.y = y; l.h = l.linhas * LH + 8; y += l.h; });
  const alt = y, larg = DIAS_GANTT * W_DIA;
  const sel = ui.selMapa;
  const pontos = {};
  let rot = '<div class="cfm-rot-cab">' + esc(T('cf.empresaEtapa')) + '</div>';
  let area = '<div class="cfm-dias">' + dias.map(function (d) {
    const util = R.diaUtil(c, d);
    return '<div class="' + (util ? '' : 'f ') + (d === h ? 'h' : '') + '" style="width:' + W_DIA + 'px">' + esc(SEM[new Date(d + 'T12:00:00').getDay()]) + '<b>' + d.slice(8) + '</b></div>';
  }).join('') + '</div>';
  lanes.forEach(function (l) {
    const dest = ui.mapa !== 'geral' && ui.tipo === l.t.id;
    rot += '<div class="cfm-rot' + (dest ? ' dest' : '') + '" style="height:' + l.h + 'px"><b><i style="background:' + corTipo(c, l.t.id) + '"></i>' + esc(l.t.etapa) + '</b><small>' + esc(l.e.nome + ' · ' + T('cf.capRec', l.e.qtd[l.t.id] || 0, l.t.nome)) + '</small></div>';
    area += '<div class="cfm-faixa' + (dest ? ' dest' : '') + '" style="height:' + l.h + 'px;width:' + larg + 'px">';
    dias.forEach(function (d, i) {
      if (!R.diaUtil(c, d)) area += '<div class="cfm-fd" style="left:' + (i * W_DIA) + 'px;width:' + W_DIA + 'px"></div>';
      area += '<div class="cfm-tr" style="left:' + (i * W_DIA) + 'px"></div>';
    });
    l.blocos.forEach(function (b) {
      const i0 = pos[b.et.i < ini ? ini : b.et.i], i1 = pos[b.et.f > fimJ ? fimJ : b.et.f];
      const x = i0 * W_DIA + 3, w = (i1 - i0 + 1) * W_DIA - 6, top = 6 + b.r * LH;
      const nums = b.a.ops.map(function (o) { return opCurta(o.numero); });
      const cls = sel ? (b.a.chave === sel ? ' sel' : ' apagado') : '';
      pontos[b.a.chave + '|' + b.k] = { x1: x, x2: x + w, y: l.y + top + (LH - 8) / 2 };
      area += '<div class="cfm-blk' + cls + (b.et.b ? ' feita' : '') + '" style="left:' + x + 'px;width:' + w + 'px;top:' + top + 'px;--cor:' + corTipo(c, l.t.id) + '" data-acao="selMapaCargaFab" data-arg="' + esc(b.a.chave) + '" tabindex="0" role="button" title="' +
        esc(nums.join(', ') + ' · ' + l.t.etapa + ' · ' + T('cf.pessoas', b.et.q, l.t.nome) + ' · ' + br(b.et.i) + ' → ' + br(b.et.f)) + '">' +
        'OP ' + esc(nums[0] + (nums.length > 1 ? ' +' + (nums.length - 1) : '')) + '<small>' + esc(b.et.q > 0 ? T('cf.pessoas', b.et.q, l.t.nome) : T('cf.semPessoas')) + (b.et.b ? ' ✓' : '') + '</small></div>';
    });
    area += '</div>';
  });
  // setas: de uma etapa para a próxima da mesma OP
  let setas = '';
  alocs.forEach(function (a) {
    const l = a.etapas.map(function (et, k) { return { et: et, p: pontos[a.chave + '|' + k] }; }).filter(function (x) { return x.p; })
      .sort(function (x, y2) { return x.et.i.localeCompare(y2.et.i); });
    for (let k = 0; k + 1 < l.length; k++) {
      const p1 = l[k].p, p2 = l[k + 1].p, mx = Math.max(p1.x2 + 4, Math.min(p2.x1 - 4, (p1.x2 + p2.x1) / 2));
      setas += '<path class="' + (sel ? (a.chave === sel ? 'sel' : 'apagada') : '') + '" d="M' + p1.x2 + ' ' + p1.y + ' H' + mx + ' V' + p2.y + ' H' + (p2.x1 - 2) + '"/>';
    }
  });
  const hi = pos[h];
  const agora = hi == null ? '' : '<div class="cfm-agora" style="left:' + (hi * W_DIA) + 'px;top:0;height:' + alt + 'px"></div>';
  const barra = '<div class="cm-tl-barra"><div class="cm-tl-tit"><b>' + esc(T('cm.mapaTit')) + ' — ' + esc(ui.mapa === 'geral' ? T('cf.todasEmpresas') : ((c.empresas.find(function (e) { return e.id === ui.emp; }) || {}).nome || '')) + '</b>' +
    '<span class="hint-txt">' + esc(T('cf.mapaNota2')) + '</span></div><div class="cm-tl-ctrl">' +
    '<div class="fab-visoes cm-tl-zoom">' + ['geral', 'empresa'].map(function (v) { return '<button type="button" class="' + (ui.mapa === v ? 'ativa' : '') + '" data-acao="visaoMapaCargaFab" data-arg="' + v + '">' + esc(T('cf.mapaV.' + v)) + '</button>'; }).join('') + '</div>' +
    '<div class="cm-tl-nav"><button type="button" class="cm-ic" data-acao="navMapaCargaFab" data-arg="-1" aria-label="' + esc(T('cm.ant')) + '">◀</button>' +
    '<button type="button" class="btn btn-outline btn-mini" data-acao="navMapaCargaFab" data-arg="0">' + esc(T('cm.hoje')) + '</button>' +
    '<button type="button" class="cm-ic" data-acao="navMapaCargaFab" data-arg="1" aria-label="' + esc(T('cm.prox')) + '">▶</button></div></div></div>';
  return '<div class="card cm-tl-card">' + barra + caminhoHtml(alocs) +
    (lanes.length ? '<div class="cfm-rola" id="cfm-rola"><div class="cfm-grade"><div class="cfm-rotulos">' + rot + '</div>' +
      '<div class="cfm-area" style="width:' + larg + 'px;height:' + alt + 'px">' + area + agora +
      '<svg class="cfm-setas" width="' + larg + '" height="' + alt + '" aria-hidden="true">' + setas + '</svg></div></div></div>'
      : '<div class="empty-state panel-pad">' + esc(T('cf.mapaVazio2')) + '</div>') + '</div>';
}
// Caminho da OP escolhida no mapa: as etapas com empresa, pessoas e datas
function caminhoHtml(alocs) {
  if (!ui.selMapa) return '';
  const a = alocs.find(function (x) { return x.chave === ui.selMapa; });
  if (!a) { ui.selMapa = null; return ''; }
  const c = cfg(), o = a.ops[0], emp = c.empresas.find(function (e) { return e.id === a.empresa; });
  const etapas = a.etapas.slice().sort(function (x, y) { return String(x.i).localeCompare(String(y.i)); });
  return '<div class="cm-caminho cf-caminho"><div class="cm-caminho-topo"><b class="mono">OP ' + esc(a.ops.map(function (x) { return x.numero; }).join(', ')) + '</b>' +
    '<span class="mono cf-com">' + esc(nomeDaOp(o)) + '</span><span class="hint-txt">' + esc(o.descricao || '') + (o.programacao && o.programacao.previsaoFim ? ' · ' + esc(T('cf.termino')) + ' ' + esc(br(o.programacao.previsaoFim)) : '') + '</span>' +
    '<button type="button" class="link-btn" data-acao="verOpCargaFab" data-arg="' + esc(o.id) + '">' + esc(T('cm.abrirOp')) + '</button>' +
    '<button type="button" class="cm-ic cm-ic-mini" data-acao="selMapaCargaFab" data-arg="" aria-label="' + esc(T('btn.fechar')) + '">✕</button></div><ol class="cm-caminho-lista">' +
    etapas.map(function (e) {
      const t = tipoDe(c, e.t);
      return '<li><b>' + esc(t.etapa) + '</b> ' + esc((emp ? emp.nome : '—') + ' · ' + (e.q > 0 ? T('cf.pessoas', e.q, t.nome) : T('cf.semPessoas'))) +
        ' <span class="mono">' + esc(br(e.i) + ' → ' + br(e.f)) + '</span>' + (e.b ? ' <span class="cf-ok">✓ ' + esc(T('cf.baixaEm', br(e.b))) + '</span>' : '') + '</li>';
    }).join('') + '</ol></div>';
}

// Carga por semana (peças e kg) de cada empresa
function cargaSemanalHtml(programadas, h) {
  const sems = R.semanas(h, SEMANAS), carga = R.cargaSemanas(programadas, sems);
  const emps = empresasVistas(programadas).filter(function (e) { return carga[e.id] || !e.antiga; });
  if (!emps.length) return '';
  return '<div class="card cf-carga"><div class="table-wrap"><table class="cf-carga-tab"><thead><tr><th>' + esc(T('cf.cargaTit')) + '</th>' +
    sems.map(function (s, i) { return '<th>' + esc(i === 0 ? T('cg.estaSemana') : T('cf.semDe', br(s.inicio).slice(0, 5))) + '</th>'; }).join('') + '</tr></thead><tbody>' +
    emps.map(function (e) {
      const l = carga[e.id] || [];
      return '<tr><td><span class="cf-empresa"><span class="cf-bola" style="background:' + corEmpresa(e.id) + '"></span>' + esc(e.nome) + '</span></td>' +
        sems.map(function (s, i) {
          const x = l[i];
          return '<td class="num">' + (x && x.ops ? '<b>' + esc(T('cf.pecas', numeroBr(x.pecas))) + '</b><span>' + kg(x.kg) + '</span>' : '<span class="hint-txt">—</span>') + '</td>';
        }).join('') + '</tr>';
    }).join('') + '</tbody></table></div></div>';
}

// Etapas da OP (janela da OP): pessoas, datas e a baixa de cada uma
function etapasHtml(o, h, editar) {
  const c = cfg(), pr = o.programacao;
  if (R.antiga(o)) return '<span class="pill-cf cf-antiga">' + esc(T('cf.antiga')) + '</span>';
  return '<div class="cf-etapas">' + pr.etapas.map(function (e, i) {
    const t = tipoDe(c, e.t);
    const estado_ = e.b ? 'feita' : (!(e.q > 0) ? 'sem' : (e.i <= h ? 'andando' : 'futura'));
    const baixa = editar && !e.b && e.i <= h ? '<button type="button" class="link-btn cf-et-baixa" data-acao="baixaEtapaCargaFab" data-arg="' + esc(o.id) + '" data-arg2="' + i + '">' + esc(T('cf.darBaixa')) + '</button>' : '';
    return '<span class="cf-et cf-et-' + estado_ + '" title="' + esc(t.etapa + ' · ' + T('cf.pessoas', e.q, t.nome) + ' · ' + br(e.i) + ' → ' + br(e.f) + (e.b ? ' · ' + T('cf.baixaEm', br(e.b)) : '')) + '">' +
      '<b>' + esc(t.etapa) + '</b> ' + (e.q > 0 ? esc(T('cf.pessoasCurto', e.q)) : '<i>' + esc(T('cf.semPessoas')) + '</i>') + ' · ' + esc(br(e.i).slice(0, 5) + '→' + br(e.f).slice(0, 5)) +
      (e.b ? ' ✓' : '') + baixa + '</span>';
  }).join('') + '</div>';
}

/* ------------------------------------------------------------- ocupação */
// Dias × recursos de cada empresa: pessoas em uso / pessoas que a empresa tem.
function ocupacaoHtml(por, h) {
  const c = cfg(), alocs = R.alocacoes(por.programada), ocup = R.ocupacao(c, alocs);
  const ini = R.semanas(h, 1)[0].inicio, dias = [];
  for (let i = 0; i < DIAS_MAPA; i++) dias.push(R.somarDias(ini, i));
  const SEM = T('cm.semana').split(',');
  if (!c.empresas.length) return '<div class="card panel-pad empty-state">' + esc(T('cf.semEmpresas')) + '</div>';
  // quem está em cada dia (para a dica da célula)
  const quem = {};
  alocs.forEach(function (a) {
    a.etapas.forEach(function (e) {
      if (!(e.q > 0)) return;
      R.diasDaEtapa(c, e).forEach(function (d) {
        const k = a.empresa + '|' + e.t + '|' + d;
        (quem[k] = quem[k] || []).push(a.ops.map(function (o) { return o.numero; }).join(', ') + ' (' + e.q + ')');
      });
    });
  });
  const cab = '<tr><th class="cf-mapa-rot">' + esc(T('cf.recursoDia')) + '</th>' + dias.map(function (d) {
    const util = R.diaUtil(c, d);
    return '<th class="' + (util ? '' : 'cf-folga-h') + (d === h ? ' cf-hoje-h' : '') + '">' + d.slice(8) + '<small>' + esc(SEM[new Date(d + 'T12:00:00').getDay()]) + '</small></th>';
  }).join('') + '</tr>';
  let corpo = '';
  c.empresas.forEach(function (emp) {
    corpo += '<tr class="cf-mapa-emp"><td colspan="' + (dias.length + 1) + '"><span class="cf-bola" style="background:' + corEmpresa(emp.id) + '"></span>' + esc(emp.nome) + '</td></tr>';
    c.tipos.forEach(function (t) {
      const cap = emp.qtd[t.id] || 0, uso = (ocup[emp.id] || {})[t.id] || {};
      corpo += '<tr><td class="cf-mapa-rot"><b>' + esc(t.etapa) + '</b><small>' + esc(T('cf.capRec', cap, t.nome)) + '</small></td>' + dias.map(function (d) {
        if (!R.diaUtil(c, d)) return '<td class="cf-cel cf-folga"></td>';
        const u = uso[d] || 0;
        const k = !u ? 'livre' : (u > cap ? 'estouro' : (u === cap ? 'cheio' : 'parcial'));
        const dica = br(d) + ' · ' + t.etapa + ': ' + u + '/' + cap + (quem[emp.id + '|' + t.id + '|' + d] ? '\n' + quem[emp.id + '|' + t.id + '|' + d].join('\n') : '');
        return '<td class="cf-cel cf-cel-' + k + '" title="' + esc(dica) + '">' + (cap || u ? u + '/' + cap : '') + '</td>';
      }).join('') + '</tr>';
    });
  });
  return '<div class="card"><div class="cf-mapa-topo"><div class="panel-title" style="margin:0">' + esc(T('cf.ocupacaoTit')) + '</div><div class="hint-txt">' + esc(T('cf.mapaNota')) + '</div></div>' +
    '<div class="table-wrap cf-mapa-wrap"><table class="cf-mapa">' + cab + corpo + '</table></div></div>';
}

/* ------------------------------------------------- recursos (cadastros) */
function recursosHtml(por, h) {
  const c = cfg(), editar = podeEditar(), dis = editar ? '' : ' disabled';
  const SEMS = T('cm.semana').split(',');
  const empresas = '<div class="card panel-pad"><div class="panel-title">' + esc(T('cf.empresas')) + '</div><div class="panel-note">' + esc(T('cf.empresasNota2')) + '</div>' +
    c.empresas.map(function (e) {
      const n = R.opsDaEmpresa(por.programada, e.id).length;
      return '<div class="carga-maq-linha prog-terc"><span class="cf-bola" style="background:' + corEmpresa(e.id) + '"></span><b>' + esc(e.nome) + '</b><span class="hint-txt">' + esc(T('cf.nOps', n)) + '</span>' +
        (editar ? '<button type="button" class="rm" data-acao="excluirEmpresaCargaFab" data-arg="' + esc(e.id) + '" aria-label="' + esc(T('btn.excluir') + ' — ' + e.nome) + '">✕</button>' : '') + '</div>';
    }).join('') +
    (editar ? '<div class="carga-maq-form prog-terc-form"><input id="cf-nova-empresa" maxlength="60" placeholder="' + esc(T('cf.empresaPh')) + '" data-enter="novaEmpresaCargaFab">' +
      '<button type="button" class="btn btn-outline" data-acao="novaEmpresaCargaFab">' + esc(T('cg.adicionar')) + '</button></div>' : '') + '</div>';
  const pessoas = '<div class="card panel-pad"><div class="panel-title">' + esc(T('cf.pessoasTit')) + '</div><div class="panel-note">' + esc(T('cf.pessoasNota')) + '</div>' +
    (c.empresas.length ? '<div class="table-wrap"><table class="ord-tab cf-rec-tab"><thead><tr><th>' + esc(T('cf.etapaRecurso')) + '</th>' + c.empresas.map(function (e) { return '<th class="num">' + esc(e.nome) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
      c.tipos.map(function (t) {
        const padrao = R.TIPOS_PADRAO.some(function (x) { return x.id === t.id; });
        return '<tr><td><b>' + esc(t.etapa) + '</b> <span class="hint-txt">' + esc(t.nome) + '</span></td>' + c.empresas.map(function (e) {
          return '<td class="num"><input type="number" min="0" max="999" step="1" class="cf-qtd" value="' + (e.qtd[t.id] || 0) + '" data-change="qtdRecCargaFab" data-arg="' + esc(e.id) + '" data-arg2="' + esc(t.id) + '" aria-label="' + esc(e.nome + ' — ' + t.nome) + '"' + dis + '></td>';
        }).join('') + '<td>' + (editar && !padrao ? '<button type="button" class="rm" data-acao="excluirTipoCargaFab" data-arg="' + esc(t.id) + '" aria-label="' + esc(T('btn.excluir') + ' — ' + t.nome) + '">✕</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="hint-txt">' + esc(T('cf.semEmpresas')) + '</div>') +
    (editar ? '<div class="carga-maq-form prog-terc-form"><input id="cf-novo-etapa" maxlength="40" placeholder="' + esc(T('cf.etapaPh')) + '"><input id="cf-novo-recurso" maxlength="40" placeholder="' + esc(T('cf.recursoPh')) + '" data-enter="novoTipoCargaFab">' +
      '<button type="button" class="btn btn-outline" data-acao="novoTipoCargaFab">' + esc(T('cg.adicionar')) + '</button></div>' : '') + '</div>';
  const extras = Object.keys(c.extras).sort();
  const dias = '<div class="card panel-pad"><div class="panel-title">' + esc(T('cf.diasTit')) + '</div><div class="panel-note">' + esc(T('cf.diasNota')) + '</div>' +
    '<div class="cf-dias">' + [1, 2, 3, 4, 5, 6, 0].map(function (i) {
      return '<label class="cf-dia' + (c.dias[i] ? ' on' : '') + '"><input type="checkbox" data-change="diaCargaFab" data-arg="' + i + '"' + (c.dias[i] ? ' checked' : '') + dis + '>' + esc(SEMS[i]) + '</label>';
    }).join('') + '</div>' +
    '<div class="sub-titulo">' + esc(T('cf.extrasTit')) + '</div>' +
    (extras.length ? extras.map(function (d) {
      return '<div class="carga-maq-linha"><b class="mono">' + esc(br(d)) + '</b><span class="pill-cf ' + (c.extras[d] ? 'cf-prazo' : 'cf-atraso') + '">' + esc(T(c.extras[d] ? 'cf.extraTrabalha' : 'cf.extraFolga')) + '</span>' +
        (editar ? '<button type="button" class="rm" data-acao="excluirExtraCargaFab" data-arg="' + esc(d) + '" aria-label="' + esc(T('btn.excluir') + ' — ' + br(d)) + '">✕</button>' : '') + '</div>';
    }).join('') : '<div class="hint-txt">' + esc(T('cf.semExtras')) + '</div>') +
    (editar ? '<div class="carga-maq-form prog-terc-form"><input type="date" id="cf-extra-dia" aria-label="' + esc(T('cf.extraDia')) + '"><select id="cf-extra-tipo" aria-label="' + esc(T('cf.extraTipo')) + '">' +
      '<option value="0">' + esc(T('cf.extraFolga')) + '</option><option value="1">' + esc(T('cf.extraTrabalha')) + '</option></select>' +
      '<button type="button" class="btn btn-outline" data-acao="novoExtraCargaFab">' + esc(T('cg.adicionar')) + '</button></div>' : '') + '</div>';
  return cargaSemanalHtml(por.programada, h) + ocupacaoHtml(por, h) + '<div class="cf-recursos">' + empresas + pessoas + dias + '</div>';
}
// As gravações dos cadastros vão em fila, cada uma partindo da anterior: mudar
// vários números seguidos (antes de o banco responder) não perde nenhum.
let cfgPendente = null, filaCfg = Promise.resolve();
function salvarCfg(mudar, msg) {
  if (!podeEditar()) return;
  const c = JSON.parse(JSON.stringify(cfgPendente || cfg()));
  if (mudar(c) === false) return;
  cfgPendente = c;
  filaCfg = filaCfg.then(function () { return DadosProg.salvarRecursos(c); }).then(function () {
    if (cfgPendente === c) cfgPendente = null;
    if (msg) toast(msg);
  }).catch(function (e) {
    if (cfgPendente === c) cfgPendente = null;
    avisoErro(e);
  });
}
function novoId(nome, lista) {
  const base = String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'item';
  let id = base, n = 2;
  while (lista.some(function (x) { return x.id === id; })) id = base + '-' + n++;
  return id;
}

/* ------------------------------------------------- programar / reprogramar */
let prog = null;   // { ops, grupo }
// Programar as OPs marcadas (ou a OP arrastada); OPs de commessas diferentes vão separadas
function programarOps(ops) {
  if (!podeEditar() || !ops.length) return;
  const pids = Array.from(new Set(ops.map(function (o) { return o.projetoId; })));
  if (pids.length > 1) { toast(T('cf.mesmaCommessa'), { tipo: 'erro' }); return; }
  abrirJanela(ops, null);
}
function programarSelecionadas() {
  programarOps(opsCald().filter(function (o) { return Prog.situacao(o) === 'emAberto' && ui.sel[o.id]; }));
}
function abrirReprogramar(id) {
  const o = opPorId(id);
  if (!o || !podeEditar()) return;
  const l = doGrupo(o);
  abrirJanela(l, o.programacao && o.programacao.grupo || null);
}
function abrirJanela(ops, grupo) {
  const c = cfg(), h = hoje(), o0 = ops[0], pr = R.temEtapas(o0) ? o0.programacao : null;
  prog = { ops: ops, grupo: grupo || (ops.length > 1 ? 'g' + Date.now().toString(36) : null), fora: grupo || (ops.length === 1 ? o0.id : null) };
  $('cfp-titulo').textContent = T(pr || o0.programacao ? 'cf.reprogramarTit' : 'cf.programarTit');
  $('cfp-sub').textContent = T('cf.programarSub', nomeDaOp(o0), ops.length, ops.map(function (o) { return o.numero; }).join(', '));
  const empAtual = (o0.programacao && o0.programacao.terceirizadaId) || ui.emp;
  $('cfp-empresa').innerHTML = c.empresas.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === empAtual ? ' selected' : '') + '>' + esc(e.nome) + '</option>'; }).join('');
  $('cfp-etapas').innerHTML = '<div class="cf-et-cab"><span>' + esc(T('cf.etapa')) + '</span><span>' + esc(T('cf.pessoasCol')) + '</span><span>' + esc(T('cf.inicio')) + '</span><span>' + esc(T('cf.fim')) + '</span><span></span></div>' +
    c.tipos.map(function (t, k) {
      const e = pr ? pr.etapas.find(function (x) { return x.t === t.id; }) : null;
      const novo = !pr && (ui.tipo ? t.id === ui.tipo : k === 0);
      const q = e ? e.q : (novo ? 1 : 0), i = e ? e.i : (novo ? h : ''), f = e ? e.f : (novo ? R.aposDiasUteis(c, h, 5) : '');
      return '<div class="cf-et-linha" data-tipo="' + esc(t.id) + '"' + (e && e.b ? ' data-baixa="' + esc(e.b) + '"' : '') + '><span><b>' + esc(t.etapa) + '</b><small>' + esc(t.nome) + (e && e.b ? ' · ' + esc(T('cf.baixaEm', br(e.b))) : '') + '</small></span>' +
        '<input type="number" min="0" max="999" step="1" class="cf-q" value="' + q + '" aria-label="' + esc(T('cf.pessoasCol') + ' — ' + t.etapa) + '">' +
        '<input type="date" class="cf-i" value="' + esc(i) + '" aria-label="' + esc(T('cf.inicio') + ' — ' + t.etapa) + '">' +
        '<input type="date" class="cf-f" value="' + esc(f) + '" aria-label="' + esc(T('cf.fim') + ' — ' + t.etapa) + '">' +
        '<span class="cf-livres"></span></div>';
    }).join('');
  $('cfp-erro').textContent = '';
  atualizarLivres();
  abrirModal('modal-cf-prog', { foco: 'cfp-empresa', aoFechar: function () { prog = null; } });
}
function linhasJanela() {
  return Array.prototype.map.call(document.querySelectorAll('#cfp-etapas .cf-et-linha'), function (el) {
    return { el: el, t: el.dataset.tipo, q: el.querySelector('.cf-q').value, i: el.querySelector('.cf-i').value, f: el.querySelector('.cf-f').value, b: el.dataset.baixa || null };
  });
}
function atualizarLivres() {
  if (!prog) return;
  const c = cfg(), emp = $('cfp-empresa').value;
  const ocup = R.ocupacao(c, R.alocacoes(opsCald(), prog.fora));
  linhasJanela().forEach(function (l) {
    const alvo = l.el.querySelector('.cf-livres');
    if (!dataValida(l.i) || !dataValida(l.f)) { alvo.textContent = ''; alvo.className = 'cf-livres'; return; }
    const cap = R.capacidade(c, emp, l.t), liv = R.livres(c, ocup, emp, l.t, l.i, l.f < l.i ? l.i : l.f);
    alvo.textContent = T('cf.livresDe', Math.max(0, liv), cap);
    alvo.className = 'cf-livres' + (Number(l.q) > liv ? ' falta' : '');
  });
}
document.addEventListener('input', function (e) { if (prog && e.target && e.target.closest && e.target.closest('#modal-cf-prog')) atualizarLivres(); });
document.addEventListener('change', function (e) { if (prog && e.target && e.target.closest && e.target.closest('#modal-cf-prog')) atualizarLivres(); });

function salvarProgramar(_a, _b, btn) {
  if (!prog) return;
  const c = cfg(), emp = c.empresas.find(function (x) { return x.id === $('cfp-empresa').value; });
  if (!emp) { $('cfp-erro').textContent = T('cf.erroSemEmpresa'); return; }
  const linhas = linhasJanela();
  if (linhas.some(function (l) { return (l.i && !dataValida(l.i)) || (l.f && !dataValida(l.f)) || (!!l.i !== !!l.f); })) { $('cfp-erro').textContent = T('cf.erroDatas'); return; }
  if (linhas.some(function (l) { return l.i && l.f && l.f < l.i; })) { $('cfp-erro').textContent = T('cf.erroFimAntes'); return; }
  const etapas = R.etapasValidas(linhas);
  if (!etapas.length) { $('cfp-erro').textContent = T('cf.erroSemEtapa'); return; }
  const ocup = R.ocupacao(c, R.alocacoes(opsCald(), prog.fora));
  const faltas = R.conferir(c, ocup, emp.id, etapas);
  if (faltas.length) {
    $('cfp-erro').textContent = faltas.map(function (f) {
      const t = tipoDe(c, f.tipo);
      return T('cf.erroFalta', t.nome, f.dias.slice(0, 6).map(function (d) { return br(d).slice(0, 5); }).join(', ') + (f.dias.length > 6 ? '…' : ''), f.cap);
    }).join(' ');
    return;
  }
  const p = prog, ops = p.ops;
  comBotaoOcupado(btn, DadosProg.programarEtapas(ops, emp, etapas, p.grupo, false).then(function () {
    ops.forEach(function (o) { delete ui.sel[o.id]; });
    fecharModal('modal-cf-prog');
    toast(T('cf.programadas', ops.length, emp.nome, br(R.periodo(etapas).fim)));
  }).catch(function (x) { avisoErro(x); }));
}

/* ---------------------------------------------------------------- janela da OP */
let opAberta = null;
function verOp(id) {
  const o = opPorId(id);
  if (!o || !o.programacao) return;
  opAberta = id;
  renderOp();
  abrirModal('modal-cf-op', { aoFechar: function () { opAberta = null; } });
}
function renderOp() {
  const o = opAberta && opPorId(opAberta);
  if (!o || !o.programacao) return;
  const pr = o.programacao, h = hoje(), s = situ(o, h), reag = Prog.reagendada(o), sem = R.semRecurso(cfg(), opsCald(), h)[o.id];
  $('cfo-titulo').textContent = 'OP ' + o.numero;
  $('cfo-sub').innerHTML = esc(o.descricao || o.desenho) + ' · <span class="pill-cf cf-' + s.k + '">' + esc(s.txt) + '</span>' + (reag ? ' <span class="pill-cf cf-reag">' + esc(T('cf.reagendada')) + '</span>' : '') +
    (sem ? ' <span class="pill-cf cf-semrec-pill">' + esc(T('cf.semRecurso')) + '</span>' : '');
  const item = function (rot, val, cls) { return '<div' + (cls ? ' class="' + cls + '"' : '') + '><span>' + esc(rot) + '</span><b>' + val + '</b></div>'; };
  const p = buscarProjeto(o.projetoId);
  $('cfo-corpo').innerHTML = '<div class="rnc-resumo cf-info">' +
    item('OP', esc(o.numero), 'mono') + item(T('fab.cCommessa'), '<span class="cf-com">' + esc(nomeDaOp(o)) + '</span>', 'mono') + item(T('fab.cQtd'), esc(T('cg.qtd', numeroBr(o.qtd)))) +
    item(T('fab.cPeso'), kg(o.pesoTotal)) + item(T('cf.inicio'), brAno(pr.inicio)) + item(T('cf.termino'), brAno(pr.previsaoFim)) +
    '<div class="rnc-resumo-peca"><span>' + esc(T('cf.empresa')) + '</span><b class="cf-empresa"><span class="cf-bola" style="background:' + corEmpresa(pr.terceirizadaId) + '"></span>' + esc(pr.terceirizada || '—') + '</b></div></div>' +
    '<div class="sub-titulo">' + esc(T('cf.etapas')) + '</div>' + etapasHtml(o, h, podeEditar()) +
    '<div class="hint-txt">' + esc((p && p.descricao) || o.descricaoProjeto || '') + (o.desenho ? ' · ' + esc(T('rnc.peca', o.desenho, o.posicao || '—')) : '') +
    (reag ? ' · ' + esc(T('cf.antes', pr.historico.map(br).join(' → '))) : '') + (doGrupo(o).length > 1 ? ' · ' + esc(T('cf.grupo', doGrupo(o).map(function (x) { return x.numero; }).join(', '))) : '') + '</div>';
  $('cfo-reagendar').hidden = !podeEditar();
}
export function renderJanelaCargaFab() { if (opAberta && $('modal-cf-op').classList.contains('open')) renderOp(); }

function baixaEtapa(id, idx) {
  const o = opPorId(id), i = Number(idx);
  if (!o || !R.temEtapas(o) || !podeEditar() || !o.programacao.etapas[i]) return;
  const t = tipoDe(cfg(), o.programacao.etapas[i].t);
  DadosProg.baixaEtapa(doGrupo(o), i, hoje()).then(function () { toast(T('cf.baixaOk', t.etapa, o.numero)); }).catch(function (e) { avisoErro(e); });
}

function redesenhar() { renderCargaFabrica('fab-quadro'); }

// Arrastar: de "Aguardando" para "Programadas" abre a janela de programação
let arrastando = null;
document.addEventListener('dragstart', function (e) {
  const c = e.target && e.target.closest && e.target.closest('.cfk-card[draggable="true"]');
  if (!c) return;
  arrastando = c.dataset.op;
  c.classList.add('cmk-arrastando');
  try { e.dataTransfer.setData('text/plain', arrastando); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* navegador antigo */ }
});
document.addEventListener('dragend', function () {
  arrastando = null;
  document.querySelectorAll('.cfk-card.cmk-arrastando, .cfk-col.cmk-alvo').forEach(function (el) { el.classList.remove('cmk-arrastando', 'cmk-alvo'); });
});
document.addEventListener('dragover', function (e) {
  if (!arrastando) return;
  const col = e.target && e.target.closest && e.target.closest('.cfk-col[data-drop="pr"]');
  document.querySelectorAll('.cfk-col.cmk-alvo').forEach(function (el) { if (el !== col) el.classList.remove('cmk-alvo'); });
  if (!col) return;
  e.preventDefault();
  col.classList.add('cmk-alvo');
});
document.addEventListener('drop', function (e) {
  if (!arrastando) return;
  const col = e.target && e.target.closest && e.target.closest('.cfk-col[data-drop="pr"]');
  const id = arrastando;
  arrastando = null;
  if (!col) return;
  e.preventDefault();
  col.classList.remove('cmk-alvo');
  const o = opPorId(id);
  if (!o) return;
  // arrastou uma OP marcada: vão todas as marcadas da mesma commessa
  const marcadas = ui.sel[id] ? opsCald().filter(function (x) { return ui.sel[x.id] && x.projetoId === o.projetoId && Prog.situacao(x) === 'emAberto'; }) : [];
  programarOps(marcadas.length ? marcadas : [o]);
});
registrarAcoes({
  abaCargaFab: function (a) { if (ABAS.indexOf(a) >= 0) { ui.aba = a; redesenhar(); } },
  empCargaFab: function (emp, tipo) { ui.emp = emp; ui.tipo = tipo || ''; redesenhar(); },
  selCargaFab: function (_v, id, el) { ui.sel[id] = !!el.checked; redesenhar(); },
  programarSelCargaFab: programarSelecionadas,
  visaoMapaCargaFab: function (v) { ui.mapa = v === 'empresa' ? 'empresa' : 'geral'; redesenhar(); },
  navMapaCargaFab: function (n) { ui.desloc = Number(n) === 0 ? 0 : ui.desloc + Number(n); ui.rolagem = 0; redesenhar(); },
  selMapaCargaFab: function (chave) { ui.selMapa = chave && ui.selMapa !== chave ? chave : null; redesenhar(); },
  salvarProgramarCargaFab: salvarProgramar,
  verOpCargaFab: verOp,
  reprogramarCargaFab: function (id) { abrirReprogramar(id); },
  reagendarOpAberta: function () { const id = opAberta; fecharModal('modal-cf-op'); abrirReprogramar(id); },
  baixaEtapaCargaFab: baixaEtapa,
  // cadastros
  novaEmpresaCargaFab: function () {
    const nome = ($('cf-nova-empresa').value || '').trim();
    if (!nome) return;
    salvarCfg(function (c) {
      if (c.empresas.length >= R.MAX_EMPRESAS) { toast(T('cf.limite'), { tipo: 'erro' }); return false; }
      c.empresas.push({ id: novoId(nome, c.empresas), nome: nome.slice(0, 60), qtd: {} });
    }, T('cf.empresaOk', nome));
  },
  excluirEmpresaCargaFab: function (id) {
    const c = cfg(), e = c.empresas.find(function (x) { return x.id === id; });
    if (!e) return;
    const l = R.opsDaEmpresa(opsCald(), id);
    if (l.length) { toast(T('cf.empresaComOps', e.nome, l.slice(0, 8).map(function (o) { return o.numero; }).join(', ')), { tipo: 'erro' }); return; }
    confirmar(T('cf.excluirEmpresaQ', e.nome), { perigo: true }).then(function (ok) {
      if (ok) salvarCfg(function (x) { x.empresas = x.empresas.filter(function (y) { return y.id !== id; }); });
    });
  },
  qtdRecCargaFab: function (v, tipo, el) {
    const emp = el.dataset.arg, n = Math.max(0, Math.min(999, Math.floor(Number(v) || 0)));
    salvarCfg(function (c) { const e = c.empresas.find(function (x) { return x.id === emp; }); if (!e) return false; e.qtd[tipo] = n; });
  },
  novoTipoCargaFab: function () {
    const etapa = ($('cf-novo-etapa').value || '').trim(), nome = ($('cf-novo-recurso').value || '').trim();
    if (!etapa || !nome) { toast(T('cf.tipoIncompleto'), { tipo: 'erro' }); return; }
    salvarCfg(function (c) {
      if (c.tipos.length >= R.MAX_TIPOS) { toast(T('cf.limite'), { tipo: 'erro' }); return false; }
      c.tipos.push({ id: novoId(etapa, c.tipos), nome: nome.slice(0, 40), etapa: etapa.slice(0, 40) });
    }, T('cf.tipoOk', etapa));
  },
  excluirTipoCargaFab: function (id) {
    const usado = opsCald().some(function (o) { return R.temEtapas(o) && !o.encerradaEm && o.programacao.etapas.some(function (e) { return e.t === id; }); });
    if (usado) { toast(T('cf.tipoEmUso'), { tipo: 'erro' }); return; }
    salvarCfg(function (c) { c.tipos = c.tipos.filter(function (t) { return t.id !== id; }); c.empresas.forEach(function (e) { delete e.qtd[id]; }); });
  },
  diaCargaFab: function (_v, _b, el) { const i = Number(el.dataset.arg); salvarCfg(function (c) { c.dias[i] = !!el.checked; }); },
  novoExtraCargaFab: function () {
    const d = $('cf-extra-dia').value, trabalha = $('cf-extra-tipo').value === '1';
    if (!dataValida(d)) { toast(T('com.erroData'), { tipo: 'erro' }); return; }
    salvarCfg(function (c) {
      if (Object.keys(c.extras).length >= R.MAX_EXTRAS) { toast(T('cf.limite'), { tipo: 'erro' }); return false; }
      c.extras[d] = trabalha;
    }, T('cf.extraOk', br(d)));
  },
  excluirExtraCargaFab: function (d) { salvarCfg(function (c) { delete c.extras[d]; }); }
});
