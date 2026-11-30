/* ---------------------------------------------------------------------------
   Datas e horas da fábrica: turnos (nome, início, fim e intervalo opcional),
   os turnos de cada dia da semana (domingo incluído) e as exceções por data
   (fechado, outros turnos, hora extra). Um calendário para a usinagem e outro
   para os cortes da caldeiraria (config/calendario); uma máquina pode ter o
   seu (m.calendario). Daqui sai em que minutos de cada dia a máquina trabalha
   — a programação, o Gantt e a capacidade da carga usam isso. Sem Firebase.
--------------------------------------------------------------------------- */
export const DIAS = [0, 1, 2, 3, 4, 5, 6];          // 0 = domingo
export const MAX_TURNOS = 8, MAX_EXCECOES = 200;

const PADRAO = {
  usinagem: {
    turnos: [
      { id: 't1', nome: '1º turno', ini: '06:00', fim: '14:30', almIni: null, almFim: null },
      { id: 't2', nome: '2º turno', ini: '14:30', fim: '23:00', almIni: null, almFim: null },
      { id: 't3', nome: '1º turno (sábado)', ini: '07:00', fim: '14:00', almIni: null, almFim: null }
    ],
    semana: { 0: [], 1: ['t1', 't2'], 2: ['t1', 't2'], 3: ['t1', 't2'], 4: ['t1', 't2'], 5: ['t1', 't2'], 6: ['t3'] },
    excecoes: []
  },
  caldeiraria: {
    turnos: [{ id: 't1', nome: '1º turno', ini: '07:00', fim: '17:00', almIni: null, almFim: null }],
    semana: { 0: [], 1: ['t1'], 2: ['t1'], 3: ['t1'], 4: ['t1'], 5: ['t1'], 6: [] },
    excecoes: []
  }
};
export const FIM_EXTENSAO = '22:00';   // extensão dos cortes (máquina ou data avulsa)

function clone(x) { return JSON.parse(JSON.stringify(x)); }
let cfg = clone(PADRAO), versao = 0;

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function horaValida(s) { return HM.test(String(s || '')); }
export function minutos(s) { return horaValida(s) ? +s.slice(0, 2) * 60 + +s.slice(3, 5) : null; }

// Calendário limpo (o que vier de fora passa por aqui)
export function normalizar(cal, area) {
  const base = PADRAO[area === 'caldeiraria' ? 'caldeiraria' : 'usinagem'];
  if (!cal || typeof cal !== 'object' || !Array.isArray(cal.turnos)) return clone(base);
  const turnos = cal.turnos.filter(function (t) { return t && horaValida(t.ini) && horaValida(t.fim) && t.ini !== t.fim; }).slice(0, MAX_TURNOS)
    .map(function (t, i) {
      const alm = horaValida(t.almIni) && horaValida(t.almFim) && t.almIni !== t.almFim;
      return { id: String(t.id || ('t' + (i + 1))).slice(0, 12), nome: String(t.nome || ((i + 1) + 'º turno')).slice(0, 40), ini: t.ini, fim: t.fim,
        almIni: alm ? t.almIni : null, almFim: alm ? t.almFim : null };
    });
  const ids = turnos.map(function (t) { return t.id; });
  const semana = {};
  DIAS.forEach(function (d) { semana[d] = ((cal.semana || {})[d] || []).filter(function (id) { return ids.indexOf(id) >= 0; }); });
  const excecoes = (cal.excecoes || []).filter(function (e) { return e && /^\d{4}-\d{2}-\d{2}$/.test(e.data); }).slice(0, MAX_EXCECOES).map(function (e) {
    return { data: e.data, turnos: (e.turnos || []).filter(function (id) { return ids.indexOf(id) >= 0; }), ate: horaValida(e.ate) ? e.ate : null };
  }).sort(function (a, b) { return a.data.localeCompare(b.data); });
  return { turnos: turnos, semana: semana, excecoes: excecoes };
}

/** config/calendario → { usinagem, caldeiraria } (sem cadastro: o padrão) */
export function definir(c) {
  cfg = { usinagem: normalizar(c && c.usinagem, 'usinagem'), caldeiraria: normalizar(c && c.caldeiraria, 'caldeiraria') };
  versao++;
}
export function doArea(area) { return clone(cfg[area === 'caldeiraria' ? 'caldeiraria' : 'usinagem']); }
export function padrao(area) { return clone(PADRAO[area === 'caldeiraria' ? 'caldeiraria' : 'usinagem']); }
function areaDe(m) { return m && m.area === 'caldeiraria' ? 'caldeiraria' : 'usinagem'; }
// A máquina com calendário próprio usa o dela; as outras, o da área
export function calDe(m) { return m && m.calendario && Array.isArray(m.calendario.turnos) ? normalizar(m.calendario, areaDe(m)) : cfg[areaDe(m)]; }

function diaDaSemana(data) { return new Date(data + 'T12:00:00Z').getUTCDay(); }
function diaAnterior(data) { const d = new Date(data + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }

// Trechos de trabalho de um dia, em minutos desde a 0h dele; o turno que vira a
// noite passa de 1440 (o resto cai no dia seguinte). Com o intervalo descontado.
function trechosDoDia(m, data) {
  const cal = calDe(m);
  const ex = cal.excecoes.find(function (e) { return e.data === data; });
  const ids = ex ? ex.turnos : (cal.semana[diaDaSemana(data)] || []);
  const r = [];
  ids.forEach(function (id) {
    const t = cal.turnos.find(function (x) { return x.id === id; });
    if (!t) return;
    const a = minutos(t.ini);
    let b = minutos(t.fim); if (b <= a) b += 1440;
    if (t.almIni) {
      let ai = minutos(t.almIni), af = minutos(t.almFim);
      if (ai < a) ai += 1440;
      if (af <= ai) af += 1440;
      if (ai >= a && af <= b) { if (ai > a) r.push([a, ai]); if (b > af) r.push([af, b]); return; }
    }
    r.push([a, b]);
  });
  r.sort(function (x, y) { return x[0] - y[0]; });
  // cortes: folga / extensão até 22:00 (na máquina ou numa data avulsa)
  if (m && areaDe(m) === 'caldeiraria') {
    const avulsa = (m.extras || {})[data];
    if (avulsa === 'folga') return [];
    if ((avulsa === 'extensao' || m.extensao) && r.length) { const fimExt = minutos(FIM_EXTENSAO); if (r[r.length - 1][1] < fimExt) r[r.length - 1][1] = fimExt; }
    else if (avulsa === 'extensao' && !r.length) r.push([minutos('07:00'), minutos(FIM_EXTENSAO)]);
  }
  // hora extra da exceção: estende o último turno do dia até "ate"
  if (ex && ex.ate && r.length) {
    const ult = r[r.length - 1];
    let ate = minutos(ex.ate); while (ate <= ult[0]) ate += 1440;
    if (ate > ult[1]) ult[1] = ate;
  }
  return r;
}

const cache = new WeakMap();
/** Minutos de trabalho da máquina no dia: [[início, fim], ...] dentro de 0–1440, em ordem. */
export function intervalos(m, data) {
  const chaveM = m || PADRAO;
  let porDia = cache.get(chaveM);
  if (!porDia || porDia.v !== versao) { porDia = { v: versao, d: {} }; cache.set(chaveM, porDia); }
  if (porDia.d[data]) return porDia.d[data];
  const l = [];
  trechosDoDia(m, diaAnterior(data)).forEach(function (t) { if (t[1] > 1440) l.push([0, Math.min(1440, t[1] - 1440)]); });
  trechosDoDia(m, data).forEach(function (t) { if (t[0] < 1440) l.push([t[0], Math.min(1440, t[1])]); });
  l.sort(function (a, b) { return a[0] - b[0]; });
  const junto = [];
  l.forEach(function (t) { const u = junto[junto.length - 1]; if (u && t[0] <= u[1]) u[1] = Math.max(u[1], t[1]); else junto.push([t[0], t[1]]); });
  porDia.d[data] = junto;
  return junto;
}
// Do primeiro ao último minuto do dia (para a régua do mapa); sem expediente: null
export function envelope(m, data) { const l = intervalos(m, data); return l.length ? [l[0][0], l[l.length - 1][1]] : null; }
/** Horas de trabalho da máquina de "de" até "ate" (datas, inclusive) */
export function horasNoPeriodo(m, de, ate) {
  let soma = 0, d = de;
  for (let k = 0; k < 400 && d <= ate; k++) {
    intervalos(m, d).forEach(function (t) { soma += t[1] - t[0]; });
    const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); d = x.toISOString().slice(0, 10);
  }
  return Math.round(soma / 60 * 10) / 10;
}
// "seg–sex 06:00–23:00 · sáb 07:00–14:00" (resumo do calendário para os rótulos)
export function resumo(m, nomesDias) {
  const cal = calDe(m), grupos = [];
  [1, 2, 3, 4, 5, 6, 0].forEach(function (d) {
    const ts = (cal.semana[d] || []).map(function (id) { return cal.turnos.find(function (t) { return t.id === id; }); }).filter(Boolean);
    const txt = ts.map(function (t) { return t.ini + '–' + t.fim; }).join(', ');
    if (!txt) return;
    const g = grupos[grupos.length - 1];
    if (g && g.txt === txt && g.ultimo === (d === 0 ? 6 : d - 1)) { g.ate = d; g.ultimo = d; } else grupos.push({ de: d, ate: d, ultimo: d, txt: txt });
  });
  return grupos.map(function (g) { return (g.de === g.ate ? nomesDias[g.de] : nomesDias[g.de] + '–' + nomesDias[g.ate]) + ' ' + g.txt; }).join(' · ');
}
