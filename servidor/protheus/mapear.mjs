/* ---------------------------------------------------------------------------
   Protheus → OPs do PCP (puro cálculo, sem banco e sem rede).

   Entrada (o que a consulta SQL devolve):
     ops:        [{ op, produto, qtd, um, emissao, datpri, datprf, datrf, clvl, desc, especif }]
     operacoes:  [{ op, operac, recurso, tempad, lotepad, setup, tpoper }]   (só recursos da lista)
     excluidas:  ['02140501001', ...]  (OPs apagadas no Protheus)
   Configuração:
     maquinas:   { '000300': 'SAN ROCCO', ... }     recurso → máquina da Carga Máquina
     terceiros:  { '000600': 'Montagem', ... }     recurso → etapa da Carga Fábrica
   Regra (combinada com o usuário):
     - OP com algum recurso de terceiros → Carga Fábrica (caldeiraria)
     - senão, OP com algum recurso de máquina → Carga Máquina (usinagem), cada
       operação na máquina do recurso
     - o resto (traçador, CQ, caldeireiro...) é ignorado
   Horas da operação: setup + tempo padrão × quantidade ÷ lote padrão
   (tempo fixo, tipo 2: setup + tempo padrão).
--------------------------------------------------------------------------- */
import { chaveOp, commessaBase } from '../../js/dominio/planilha.js';
import { CHECKLIST_PADRAO } from '../../js/dominio/constantes.js';

export const ORIGEM = 'protheus';
const cod = (x) => String(x == null ? '' : x).trim();
const txt = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
const num = (x) => { const v = Number(String(x == null ? '' : x).replace(',', '.')); return Number.isFinite(v) ? v : 0; };
function data(s) { const v = cod(s); return /^\d{8}$/.test(v) ? v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6, 8) : null; }
export function chaveSetor(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }

export function horasOperacao(x, qtd) {
  const setup = num(x.setup), tempad = num(x.tempad), lote = num(x.lotepad) > 0 ? num(x.lotepad) : 1;
  const h = cod(x.tpoper) === '2' ? setup + tempad : setup + tempad * (num(qtd) / lote);
  return Math.round(Math.max(0, h) * 100) / 100;
}
// "DES. 545-03-01-01" → "545-03-01-01"; sem o prefixo, o próprio texto
export function desenhoDa(desc) { const t = txt(desc, 60); const m = /^DES\.?\s*(.+)$/i.exec(t); return (m ? m[1] : t).slice(0, 60); }

/**
 * Converte as linhas do Protheus em OPs do PCP.
 * Devolve { ops: [{ numero, area, commessa, operacoes, campos }], ignoradas }
 */
export function converter(entrada, cfg) {
  const maq = {}, terc = {};
  Object.keys(cfg.maquinas || {}).forEach((k) => { maq[cod(k)] = txt(cfg.maquinas[k], 60); });
  Object.keys(cfg.terceiros || {}).forEach((k) => { terc[cod(k)] = txt(cfg.terceiros[k], 40); });
  const porOp = {};
  (entrada.operacoes || []).forEach((x) => { (porOp[cod(x.op)] = porOp[cod(x.op)] || []).push(x); });
  const ops = [];
  let ignoradas = 0;
  (entrada.ops || []).forEach((o) => {
    const numero = cod(o.op);
    if (!numero) return;
    const lista = (porOp[numero] || []).slice().sort((a, b) => cod(a.operac).localeCompare(cod(b.operac)));
    const deTerc = lista.filter((x) => terc[cod(x.recurso)]);
    const deMaq = lista.filter((x) => maq[cod(x.recurso)]);
    const area = deTerc.length ? 'caldeiraria' : (deMaq.length ? 'usinagem' : null);
    if (!area) { ignoradas++; return; }
    const usadas = area === 'caldeiraria' ? deTerc : deMaq;
    const operacoes = usadas.map((x) => {
      const r = cod(x.recurso);
      const op = { n: cod(x.operac).slice(0, 6), setor: area === 'caldeiraria' ? 'TERCEIROS ' + terc[r].toUpperCase() : maq[r], horas: horasOperacao(x, o.qtd), recurso: r };
      if (area === 'caldeiraria') op.etapa = terc[r];
      return op;
    }).slice(0, 60);
    ops.push({
      numero, area, commessa: txt(o.clvl, 20), operacoes,
      campos: {
        produto: txt(o.produto, 40), descricao: txt(o.desc, 200), descricaoEspec: txt(o.especif, 200), desenho: desenhoDa(o.desc),
        qtd: num(o.qtd), um: txt(o.um, 4),
        emissao: data(o.emissao), inicioPrev: data(o.datpri), fimPrev: data(o.datprf), encerrada: data(o.datrf)
      }
    });
  });
  return { ops, ignoradas, excluidas: (entrada.excluidas || []).map(cod).filter(Boolean) };
}

// Assinatura do que veio do Protheus: grava só quando muda.
export function assinatura(o) { return JSON.stringify([o.area, o.commessa, o.operacoes, o.campos]); }

// Projeto criado pelo leitor para a commessa que ainda não existe no PCP: só o
// básico, "aguardando cronograma", sem GP nem técnico (a Gerência completa).
// Entrega estimada: o maior fim previsto das OPs dela.
export function projetoNovo(commessa, entrega, checklistItens, agora) {
  const id = 'pth-' + (commessaBase(commessa) || 'x').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
  const nomes = (Array.isArray(checklistItens) && checklistItens.length ? checklistItens.map((i) => i && i.t) : CHECKLIST_PADRAO).filter(Boolean);
  return { id, dados: {
    commessa, cliente: '—', descricao: 'Commessa ' + commessa + ' (criado pelo Protheus)', om: '', tipoServico: '',
    dataSolicitacao: agora.slice(0, 10), pcpInicio: null, pcpFim: null, prodInicio: null, prodFim: null, entrega: entrega || null,
    status: 'ativo', concluidoEm: null, canceladoEm: null, reagendamentos: [], paralisacoes: [],
    checklist: nomes.map((t) => ({ t: String(t).slice(0, 160), dias: 0, done: false, doneAt: null, obs: '', obsEm: null, prev: null })),
    gp: '—', gpUid: null, tecnico: '', responsavelUid: null, cronogramaDefinido: false,
    criadoPor: 'Protheus', origem: ORIGEM, criadoEm: agora
  } };
}

/**
 * Plano de gravação: o que criar e atualizar no banco do PCP.
 *   lidas:    resultado de converter()
 *   projetos: [{ id, commessa, cliente, descricao, gpUid, responsavelUid, status }] da equipe
 *   existentes: [{ id, ...op }] OPs da equipe
 *   agora:    ISO
 *   opcoes:   { criarProjetos: bool, checklist: itens padrão da equipe }
 * Devolve { criar, atualizar, projetosNovos: [{id, dados}], semProjeto: [{commessa, ops}], semCommessa, porArea }
 */
export function planejar(lidas, projetos, existentes, agora, opcoes) {
  opcoes = opcoes || {};
  const abertos = (projetos || []).filter((p) => !p.status || p.status === 'ativo' || p.status === 'paralisado');
  const projetoDa = {};
  abertos.forEach((p) => { const k = commessaBase(p.commessa); if (k) (projetoDa[k] = projetoDa[k] || []).push(p); });
  // commessa que existe só em projeto concluído/cancelado: não recria
  const fechadas = new Set((projetos || []).filter((p) => abertos.indexOf(p) < 0).map((p) => commessaBase(p.commessa)));
  const projetosNovos = [];
  if (opcoes.criarProjetos) {
    const fim = {};
    lidas.ops.forEach((o) => {
      const k = commessaBase(o.commessa);
      if (!k || projetoDa[k] || fechadas.has(k)) return;
      const f = o.campos.fimPrev;
      if (!(k in fim) || (f && (!fim[k].f || f > fim[k].f))) fim[k] = { c: o.commessa, f: f || (fim[k] && fim[k].f) || null };
    });
    Object.keys(fim).sort().forEach((k) => {
      const n = projetoNovo(fim[k].c, fim[k].f, opcoes.checklist, agora);
      projetosNovos.push(n);
      projetoDa[k] = [Object.assign({ id: n.id }, n.dados)];
    });
  }
  const existentesPor = {};
  (existentes || []).forEach((e) => { const k = e.projetoId + '|' + chaveOp(e.numero); (existentesPor[k] = existentesPor[k] || []).push(e); });
  const criar = [], atualizar = [], sem = {};
  let semCommessa = 0;
  const porArea = { caldeiraria: 0, usinagem: 0 };
  lidas.ops.forEach((o) => {
    if (!o.commessa) { semCommessa++; return; }
    const cands = projetoDa[commessaBase(o.commessa)] || [];
    if (cands.length !== 1) { sem[o.commessa] = (sem[o.commessa] || 0) + 1; return; }
    const p = cands[0];
    porArea[o.area]++;
    const h = assinatura(o);
    const naBase = existentesPor[p.id + '|' + chaveOp(o.numero)] || [];
    const e = naBase.find((x) => x.area === o.area) || naBase[0];
    const pth = { h, em: agora, emissao: o.campos.emissao, inicioPrev: o.campos.inicioPrev, fimPrev: o.campos.fimPrev, encerrada: o.campos.encerrada, excluida: false };
    if (!e) {
      criar.push({ id: 'pth__' + p.id + '__' + o.numero, dados: {
        projetoId: p.id, commessa: String(p.commessa || ''), cliente: String(p.cliente || ''), descricaoProjeto: String(p.descricao || '').slice(0, 160),
        gpUid: p.gpUid || null, tecnicoUid: p.responsavelUid || null,
        area: o.area, numero: o.numero, desenho: o.campos.desenho, posicao: '', rev: '',
        descricao: o.campos.descricao, descricaoEspec: o.campos.descricaoEspec, produto: o.campos.produto,
        qtd: o.campos.qtd, um: o.campos.um, pesoUnit: null, pesoTotal: null, obs: '', marcas: {},
        operacoes: o.operacoes, origem: ORIGEM, pth, status: 'aberta',
        criadoEm: agora, criadoPorUid: 'protheus', atualizadoEm: agora
      } });
      return;
    }
    if (e.pth && e.pth.h === h && !e.pth.excluida) return;   // nada mudou
    const dados = { produto: o.campos.produto, descricaoEspec: o.campos.descricaoEspec, qtd: o.campos.qtd, um: o.campos.um,
      operacoes: o.operacoes, pth, atualizadoEm: agora };
    // OP que veio da planilha/PDF: a descrição da planilha fica; a do Protheus entra nas que nasceram dele
    if (e.origem === ORIGEM || !e.descricao) { dados.descricao = o.campos.descricao; dados.desenho = e.desenho || o.campos.desenho; }
    if (e.area !== o.area && (!e.status || e.status === 'aberta')) dados.area = o.area;
    atualizar.push({ id: e.id, dados });
  });
  // apagadas no Protheus: ficam no PCP, marcadas
  const fora = new Set(lidas.excluidas.map(chaveOp));
  (existentes || []).forEach((e) => {
    if (!e.pth || e.pth.excluida || !fora.has(chaveOp(e.numero))) return;
    atualizar.push({ id: e.id, dados: { pth: Object.assign({}, e.pth, { excluida: true, em: agora }), atualizadoEm: agora } });
  });
  const semProjeto = Object.keys(sem).sort().map((c) => ({ commessa: c, ops: sem[c] }));
  return { criar, atualizar, projetosNovos, semProjeto, semCommessa, porArea };
}

// Máquinas que faltam na Carga Máquina (pelo nome): [{ id, dados }]
export function maquinasFaltando(cfg, maquinasExistentes, agora) {
  const tem = new Set((maquinasExistentes || []).map((m) => chaveSetor(m.nome)));
  const nomes = [...new Set(Object.values(cfg.maquinas || {}).map((n) => txt(n, 60)).filter(Boolean))];
  return nomes.filter((n) => !tem.has(chaveSetor(n))).map((n) => ({
    id: 'pth-maq-' + chaveSetor(n).toLowerCase().slice(0, 40),
    dados: { nome: n, tipo: n, area: 'usinagem', horasDia: 8, ativa: true, recurso: false, fila: [], criadoEm: agora, atualizadoEm: agora }
  }));
}
