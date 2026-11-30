/* ---------------------------------------------------------------------------
   Carga — quanto trabalho de produção cai em cada semana.
     carga máquina (usinagem): horas previstas de cada OP na máquina escolhida
     carga fábrica (caldeiraria): peso (kg) das OPs
   O trabalho de uma OP aberta é espalhado pelos dias úteis (seg–sex) que
   ainda restam na janela de produção do projeto (fim do PCP → fim da
   produção). Janela já vencida: tudo cai na semana atual (é atraso a tirar).
   OP aprovada, com RNC ou de projeto parado/encerrado não conta.
--------------------------------------------------------------------------- */
import { hoje, addDias, fds } from '../nucleo/fmt.js';
import { inicioSemana } from './semana.js';
import * as Projeto from './projeto.js';
import * as Producao from './producao.js';

export const SEMANAS_PADRAO = 8;
export const DIAS_UTEIS_SEMANA = 5;

// n semanas a partir da semana de h: [{ inicio (segunda), fim (domingo) }]
export function semanas(n, h) {
  const base = inicioSemana(h || hoje());
  const lista = [];
  for (let i = 0; i < n; i++) {
    const ini = addDias(base, i * 7);
    lista.push({ inicio: ini, fim: addDias(ini, 6) });
  }
  return lista;
}

function diasUteis(de, ate) {
  const lista = [];
  for (let d = de; d <= ate; d = addDias(d, 1)) if (!fds(d)) lista.push(d);
  return lista;
}

// Janela que ainda resta da produção do projeto, a partir de h.
// null quando o projeto não tem as datas (aguardando cronograma).
export function janelaRestante(p, h) {
  h = h || hoje();
  const comeco = Producao.inicio(p);
  if (!p || !comeco || !p.prodFim) return null;
  const ini = comeco > h ? comeco : h;
  if (p.prodFim < h) return { inicio: h, fim: h, vencida: true };
  return { inicio: ini, fim: p.prodFim < ini ? ini : p.prodFim, vencida: false };
}

// Distribui `valor` pelos dias úteis da janela e soma por semana.
// O que cai depois da última semana mostrada vai para `depois`.
export function distribuir(valor, janela, sems) {
  const porSemana = sems.map(function () { return 0; });
  let depois = 0;
  if (!valor || !janela) return { porSemana: porSemana, depois: depois };
  let dias = diasUteis(janela.inicio, janela.fim);
  if (!dias.length) dias = [janela.inicio];          // janela só de fim de semana: um dia só
  const cota = valor / dias.length;
  dias.forEach(function (d) {
    const i = sems.findIndex(function (s) { return d >= s.inicio && d <= s.fim; });
    if (i >= 0) porSemana[i] += cota;
    else if (d > sems[sems.length - 1].fim) depois += cota;
    else porSemana[0] += cota;                        // antes da 1ª semana: atraso, entra agora
  });
  return { porSemana: porSemana, depois: depois };
}

function opConta(o, p) {
  return o.status === 'aberta' && !o.encerradaEm && p && Projeto.aberto(p) && Projeto.status(p) !== 'paralisado';
}

/* Setor do PDF da OP → máquina cadastrada. O mapa (config/setores) guarda o
   que o programador escolheu: chave do setor → id da máquina, ou '' para
   "não é máquina" (ajustador, CQ...). Sem escolha, tenta pelo nome: o setor
   "MANDRILHADORA FOREST" acha a máquina "Mandrilhadora Forest". */
function chaveSetor(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
export { chaveSetor };
export function maquinaDoSetor(setor, maquinas, mapa) {
  const k = chaveSetor(setor);
  if (!k) return null;
  if (mapa && Object.prototype.hasOwnProperty.call(mapa, k)) {
    const id = mapa[k];
    return id && (maquinas || []).some(function (m) { return m.id === id; }) ? id : null;
  }
  const m = (maquinas || []).find(function (x) { return chaveSetor(x.nome) === k || (x.recurso && chaveSetor(x.tipo) === k); })
    || (maquinas || []).find(function (x) { const n = chaveSetor(x.nome); return n.length >= 4 && (k.indexOf(n) >= 0 || n.indexOf(k) >= 0); });
  return m ? m.id : null;
}
// Setor já decidido (máquina ou "não é máquina")?
export function setorResolvido(setor, maquinas, mapa) {
  const k = chaveSetor(setor);
  return (mapa && Object.prototype.hasOwnProperty.call(mapa, k)) || !!maquinaDoSetor(setor, maquinas, null);
}

// Horas da OP em cada máquina: pelas operações do PDF, quando houver;
// senão pela máquina e horas que o programador escolheu.
export function horasPorMaquina(o, maquinas, mapa) {
  const r = {};
  if (Array.isArray(o.operacoes) && o.operacoes.length) {
    o.operacoes.forEach(function (op) {
      const id = maquinaDoSetor(op.setor, maquinas, mapa);
      const h = Number(op.horas) || 0;
      if (id && h) r[id] = (r[id] || 0) + h;
    });
    return { porMaquina: r, doPdf: true };
  }
  if (o.maquinaId && Number(o.horasPrevistas) > 0) r[o.maquinaId] = Number(o.horasPrevistas);
  return { porMaquina: r, doPdf: false };
}

// Carga máquina: por máquina, horas por semana x capacidade (horasDia × 5).
// agendas (opcional): { maquinaId: itens de Programacao.agendar } — OP na
// fila de uma máquina conta pelas datas da fila, não pela janela do projeto.
// capacidadeDe (opcional): (máquina, semana) → horas de turno na semana (Datas e horas)
export function cargaMaquinas(ops, projetos, maquinas, sems, h, mapaSetores, agendas, capacidadeDe) {
  const porId = {};
  (projetos || []).forEach(function (p) { porId[p.id] = p; });
  const linhas = {};
  (maquinas || []).forEach(function (m) {
    const caps = sems.map(function (s) { return capacidadeDe ? capacidadeDe(m, s) : (Number(m.horasDia) || 0) * DIAS_UTEIS_SEMANA; });
    linhas[m.id] = { maquina: m, porSemana: sems.map(function () { return 0; }), depois: 0,
      capacidade: caps[0], capSemanas: caps, ops: 0, horas: 0 };
  });
  const resumo = { semMaquina: 0, semHoras: 0, semJanela: 0, horasSemJanela: 0, setoresSemMaquina: [] };
  const setoresVistos = {};
  const naFila = {};
  Object.keys(agendas || {}).forEach(function (mid) {
    const l = linhas[mid];
    if (!l) return;
    (agendas[mid] || []).forEach(function (it) {
      if (!it.op || it.concluida || it.ausente) return;
      naFila[mid + '|' + it.opId] = true;
      if (!it.porDia) return;
      l.ops++;
      Object.keys(it.porDia).forEach(function (d) {
        const v = it.porDia[d];
        l.horas += v;
        const i = sems.findIndex(function (s) { return d >= s.inicio && d <= s.fim; });
        if (i >= 0) l.porSemana[i] += v; else if (d > sems[sems.length - 1].fim) l.depois += v; else l.porSemana[0] += v;
      });
    });
  });
  (ops || []).forEach(function (o) {
    if (o.area !== 'usinagem') return;
    const p = porId[o.projetoId];
    if (!opConta(o, p)) return;
    if (Array.isArray(o.operacoes)) {
      o.operacoes.forEach(function (op) {
        const k = chaveSetor(op.setor);
        if (k && !setoresVistos[k] && !setorResolvido(op.setor, maquinas, mapaSetores)) { setoresVistos[k] = true; resumo.setoresSemMaquina.push(op.setor); }
      });
    }
    const hm = horasPorMaquina(o, maquinas, mapaSetores);
    const programada = Object.keys(naFila).some(function (k) { return k.split('|')[1] === o.id; });
    // OP já na programação (alguma operação na fila): conta só pelas datas da fila
    if (programada) return;
    const ids = Object.keys(hm.porMaquina).filter(function (id) { return linhas[id] && !naFila[id + '|' + o.id]; });
    if (!ids.length) {
      if (!hm.doPdf && o.maquinaId && linhas[o.maquinaId]) resumo.semHoras++;
      else resumo.semMaquina++;
      return;
    }
    const jan = janelaRestante(p, h);
    let semJanelaContada = false;
    ids.forEach(function (id) {
      const horas = hm.porMaquina[id];
      const l = linhas[id];
      l.ops++; l.horas += horas;
      if (!jan) { if (!semJanelaContada) { resumo.semJanela++; semJanelaContada = true; } resumo.horasSemJanela += horas; return; }
      const d = distribuir(horas, jan, sems);
      d.porSemana.forEach(function (v, i) { l.porSemana[i] += v; });
      l.depois += d.depois;
    });
  });
  return { linhas: (maquinas || []).map(function (m) { return linhas[m.id]; }), resumo: resumo };
}

// Carga fábrica: kg de caldeiraria por semana (e por projeto) x capacidade.
export function cargaFabrica(ops, projetos, capacidadeKgSemana, sems, h) {
  const porId = {};
  (projetos || []).forEach(function (p) { porId[p.id] = p; });
  const porSemana = sems.map(function () { return 0; });
  const porProjeto = {};
  let depois = 0, semJanela = 0, total = 0;
  (ops || []).forEach(function (o) {
    if (o.area !== 'caldeiraria') return;
    const p = porId[o.projetoId];
    if (!opConta(o, p)) return;
    const kg = Number(o.pesoTotal) || 0;
    if (!kg) return;
    total += kg;
    const pp = porProjeto[p.id] = porProjeto[p.id] || { projeto: p, kg: 0, ops: 0 };
    pp.kg += kg; pp.ops++;
    const jan = janelaRestante(p, h);
    if (!jan) { semJanela += kg; return; }
    const d = distribuir(kg, jan, sems);
    d.porSemana.forEach(function (v, i) { porSemana[i] += v; });
    depois += d.depois;
  });
  const projetosOrd = Object.keys(porProjeto).map(function (k) { return porProjeto[k]; })
    .sort(function (a, b) { return b.kg - a.kg; });
  return { porSemana: porSemana, depois: depois, semJanela: semJanela, total: total,
    capacidade: Number(capacidadeKgSemana) || 0, projetos: projetosOrd };
}

// Ocupação em %: 0 quando não há capacidade cadastrada.
export function ocupacao(valor, capacidade) { return capacidade > 0 ? Math.round(valor / capacidade * 100) : 0; }
// Faixa de cor: ok < 80% ≤ alta ≤ 100% < sobrecarga
export function faixa(pct) { return pct > 100 ? 'sobrecarga' : (pct >= 80 ? 'alta' : 'ok'); }

