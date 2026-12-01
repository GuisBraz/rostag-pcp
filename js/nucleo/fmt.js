/* ---------------------------------------------------------------------------
   Fmt — datas, dias úteis e escape.
   Datas são strings 'AAAA-MM-DD' sempre montadas em horário LOCAL:
   toISOString() converte para UTC e pode deslocar o dia.
--------------------------------------------------------------------------- */
import { prefs } from './prefs.js';

const MAPA_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Escapa texto para HTML (conteúdo e valores de atributo entre aspas).
export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return MAPA_ESC[c]; });
}

export function iso(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function parse(s) { const p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
export function hoje() { return iso(new Date()); }
export function addDias(s, n) { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); }
export function difDias(a, b) { return Math.round((parse(b) - parse(a)) / 86400000); }
export function dataValida(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return iso(parse(s)) === s;
}
// Ano digitado com 1 ou 2 números num campo de data ("0026-12-02") vira 20xx
// ("2026-12-02"); o resto volta como veio.
export function completarAno(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
  if (!m) return s;
  const a = Number(m[1]);
  return a >= 1 && a <= 99 ? (2000 + a) + '-' + m[2] + '-' + m[3] : s;
}

// Formato de data segue o idioma: dd/mm/aaaa no português, mm/dd/aaaa no inglês.
export function br(s) {
  if (!s) return '—';
  const a = s.slice(0, 4), m = s.slice(5, 7), d = s.slice(8, 10);
  return prefs.idioma === 'en' ? (m + '/' + d + '/' + a) : (d + '/' + m + '/' + a);
}
export function brCurto(s) {
  if (!s) return '—';
  const m = s.slice(5, 7), d = s.slice(8, 10);
  return prefs.idioma === 'en' ? (m + '/' + d) : (d + '/' + m);
}
// Instantes gravados com toISOString() (notificações, chat) estão em UTC:
// à noite no Brasil já caem no dia seguinte. Estes convertem para o local.
export function dataDoInstante(ts) { const d = new Date(ts); return isNaN(d) ? '' : iso(d); }
export function horaDoInstante(ts) {
  const d = new Date(ts);
  return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
// Instante ISO de agora (é o formato gravado no Firestore).
export function agoraIso() { return new Date().toISOString(); }
// "dd/mm/aaaa hh:mm" de um instante ISO ("—" quando vazio).
export function dataHora(isoTs) { return isoTs ? br(dataDoInstante(isoTs)) + ' ' + horaDoInstante(isoTs) : '—'; }
// Ordena texto com números do jeito humano ("OP 2" antes de "OP 10").
export function compararNatural(a, b) { return String(a || '').localeCompare(String(b || ''), 'pt-BR', { numeric: true }); }
// Número com até 2 casas no formato brasileiro ("—" quando vazio).
export function numeroBr(n) { return n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 }); }
export function fds(s) { const d = parse(s).getDay(); return d === 0 || d === 6; }
export function bytes(n) {
  const sep = prefs.idioma === 'en' ? '.' : ',';
  return n < 1024 ? n + ' B' : (n / 1024).toFixed(1).replace('.', sep) + ' KB';
}

// Célula de CSV (separador ;). Prefixa ' em texto que o Excel interpretaria
// como fórmula (=, +, -, @) — evita injeção de fórmula ao abrir a planilha.
export function csvCampo(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function iniciais(nome) {
  const p = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}


// Nome de pessoa para as telas: conta sem nome cadastrado vem como e-mail → só a parte antes do @
export function nomeCurto(n) {
  const s = String(n == null ? '' : n).trim();
  return s.indexOf('@') > 0 ? s.slice(0, s.indexOf('@')) : s;
}
