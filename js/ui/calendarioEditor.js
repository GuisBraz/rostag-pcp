/* ---------------------------------------------------------------------------
   Editor de "Datas e horas": turnos (nome, início, fim e intervalo opcional —
   "Indefinido" não desconta), os turnos de cada dia da semana (domingo
   incluído) e as exceções por data (fechado, outros turnos, hora extra).
   alvo: 'usinagem' | 'caldeiraria' (calendário da área) ou 'maq:<id>' (o
   calendário próprio de uma máquina). Cada mudança grava na hora.
--------------------------------------------------------------------------- */
import { estado } from '../estado.js';
import { esc, br } from '../nucleo/fmt.js';
import { T } from '../i18n/index.js';
import * as Cal from '../dominio/calendario.js';
import * as DadosCarga from '../dados/carga.js';
import { $, registrarAcoes } from './dom.js';
import { toast } from './toast.js';
import { avisoErro } from './app.js';

const ORDEM = [1, 2, 3, 4, 5, 6, 0];
function maquina(alvo) { const id = String(alvo).slice(4); return (estado.maquinas || []).find(function (m) { return m.id === id; }); }
function calDoAlvo(alvo) {
  if (String(alvo).indexOf('maq:') === 0) { const m = maquina(alvo); return m ? Cal.calDe(m) : null; }
  return Cal.doArea(alvo);
}
function gravar(alvo, cal) {
  const limpo = Cal.normalizar(cal, String(alvo).indexOf('maq:') === 0 ? (maquina(alvo) || {}).area : alvo);
  const p = String(alvo).indexOf('maq:') === 0
    ? DadosCarga.salvarMaquina(Object.assign({}, maquina(alvo), { calendario: limpo }))
    : DadosCarga.salvarCalendario(alvo, limpo);
  return p.catch(function (e) { avisoErro(e); });
}
function mudar(alvo, fn) {
  const cal = JSON.parse(JSON.stringify(calDoAlvo(alvo) || {}));
  if (!cal.turnos) return;
  if (fn(cal) === false) return;
  gravar(alvo, cal);
}
function nomeDia(d) { return T('cal.dia' + d); }
function chaveId(alvo) { return String(alvo).replace(/[^\w-]/g, '_'); }

export function htmlEditor(alvo, editar) {
  const cal = calDoAlvo(alvo);
  if (!cal) return '';
  const a = esc(alvo), k = chaveId(alvo), dis = editar ? '' : ' disabled';
  // 1. turnos
  const turnos = '<div class="cal-sec"><div class="cal-sec-tit">' + esc(T('cal.turnos')) + '</div>' +
    '<div class="cal-turnos">' + cal.turnos.map(function (t, i) {
      const alm = !!t.almIni;
      const arg = '" data-arg="' + a + '" data-arg2="' + i;
      return '<div class="cal-turno">' +
        '<input class="cal-nome" value="' + esc(t.nome) + '" maxlength="40" aria-label="' + esc(T('cal.nomeTurno')) + '" data-change="calCampo' + arg + '|nome"' + dis + '>' +
        '<label>' + esc(T('fm.inicio')) + ' <input type="time" value="' + esc(t.ini) + '" data-change="calCampo' + arg + '|ini"' + dis + '></label>' +
        '<label>' + esc(T('fm.fim')) + ' <input type="time" value="' + esc(t.fim) + '" data-change="calCampo' + arg + '|fim"' + dis + '></label>' +
        '<label>' + esc(T('cal.intervalo')) + ' <select data-change="calAlmoco' + arg + '"' + dis + '><option value=""' + (alm ? '' : ' selected') + '>' + esc(T('cal.indefinido')) + '</option>' +
          '<option value="1"' + (alm ? ' selected' : '') + '>' + esc(T('cal.definido')) + '</option></select></label>' +
        (alm ? '<span class="cal-alm"><input type="time" value="' + esc(t.almIni) + '" aria-label="' + esc(T('cal.almIni')) + '" data-change="calCampo' + arg + '|almIni"' + dis + '> – ' +
          '<input type="time" value="' + esc(t.almFim) + '" aria-label="' + esc(T('cal.almFim')) + '" data-change="calCampo' + arg + '|almFim"' + dis + '></span>' : '') +
        (editar ? '<button type="button" class="rm" data-acao="calTirarTurno' + arg + '" title="' + esc(T('btn.excluir')) + '" aria-label="' + esc(T('btn.excluir') + ' — ' + t.nome) + '">✕</button>' : '') + '</div>';
    }).join('') + '</div>' +
    (editar && cal.turnos.length < Cal.MAX_TURNOS ? '<button type="button" class="btn btn-outline btn-mini" data-acao="calAddTurno" data-arg="' + a + '">' + esc(T('cal.addTurno')) + '</button>' : '') + '</div>';
  // 2. semana
  const semana = '<div class="cal-sec"><div class="cal-sec-tit">' + esc(T('cal.semana')) + '</div><div class="table-wrap"><table class="cal-grade"><thead><tr><th></th>' +
    cal.turnos.map(function (t) { return '<th>' + esc(t.nome) + '<div class="hint-txt">' + esc(t.ini + '–' + t.fim) + '</div></th>'; }).join('') + '</tr></thead><tbody>' +
    ORDEM.map(function (d) {
      return '<tr><th>' + esc(nomeDia(d)) + '</th>' + cal.turnos.map(function (t) {
        const on = (cal.semana[d] || []).indexOf(t.id) >= 0;
        return '<td><input type="checkbox"' + (on ? ' checked' : '') + ' data-change="calDia" data-arg="' + a + '" data-arg2="' + d + '|' + esc(t.id) + '" aria-label="' + esc(nomeDia(d) + ' — ' + t.nome) + '"' + dis + '></td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table></div>' +
    (editar ? '<button type="button" class="btn btn-outline btn-mini" data-acao="calCopiarSeg" data-arg="' + a + '">' + esc(T('cal.copiarSeg')) + '</button>' : '') + '</div>';
  // 3. exceções por data
  const nomeT = function (id) { const t = cal.turnos.find(function (x) { return x.id === id; }); return t ? t.nome : id; };
  const lista = cal.excecoes.length ? cal.excecoes.map(function (e) {
    const txt = e.turnos.length ? e.turnos.map(nomeT).join(' + ') + (e.ate ? ' · ' + T('cal.ateH', e.ate) : '') : T('cal.fechado');
    return '<div class="cal-ex"><b class="mono">' + esc(br(e.data)) + ' · ' + esc(nomeDia(new Date(e.data + 'T12:00:00Z').getUTCDay())) + '</b><span class="' + (e.turnos.length ? '' : 'cal-fechado') + '">' + esc(txt) + '</span>' +
      (editar ? '<button type="button" class="rm" data-acao="calTirarExcecao" data-arg="' + a + '" data-arg2="' + esc(e.data) + '" aria-label="' + esc(T('btn.excluir')) + '">✕</button>' : '') + '</div>';
  }).join('') : '<div class="hint-txt">' + esc(T('cal.semExcecoes')) + '</div>';
  const form = editar ? '<div class="cal-ex-form"><input type="date" id="calx-data-' + k + '" aria-label="' + esc(T('cal.data')) + '">' +
    '<span class="cal-ex-turnos">' + cal.turnos.map(function (t) { return '<label><input type="checkbox" class="calx-t-' + k + '" value="' + esc(t.id) + '"> ' + esc(t.nome) + '</label>'; }).join('') + '</span>' +
    '<label>' + esc(T('cal.horaExtra')) + ' <input type="time" id="calx-ate-' + k + '"></label>' +
    '<button type="button" class="btn btn-outline btn-mini" data-acao="calAddExcecao" data-arg="' + a + '">' + esc(T('cal.addExcecao')) + '</button></div>' +
    '<div class="hint-txt">' + esc(T('cal.exNota')) + '</div>' : '';
  const excecoes = '<div class="cal-sec"><div class="cal-sec-tit">' + esc(T('cal.excecoes')) + '</div>' + lista + form + '</div>';
  return '<div class="cal-editor">' + turnos + semana + excecoes + '</div>';
}

registrarAcoes({
  calCampo: function (v, arg2, el) {
    const alvo = el.dataset.arg, p = String(arg2).split('|'), i = Number(p[0]), campo = p[1];
    mudar(alvo, function (cal) {
      const t = cal.turnos[i]; if (!t) return false;
      if (campo !== 'nome' && !Cal.horaValida(v)) { toast(T('cal.horaInvalida'), { tipo: 'erro' }); return false; }
      t[campo] = campo === 'nome' ? String(v).trim().slice(0, 40) || t.nome : v;
    });
  },
  calAlmoco: function (v, arg2, el) {
    mudar(el.dataset.arg, function (cal) {
      const t = cal.turnos[Number(arg2)]; if (!t) return false;
      if (v) { t.almIni = '11:30'; t.almFim = '12:30'; } else { t.almIni = null; t.almFim = null; }
    });
  },
  calAddTurno: function (alvo) {
    mudar(alvo, function (cal) {
      let n = cal.turnos.length + 1, id = 't' + n;
      while (cal.turnos.some(function (t) { return t.id === id; })) id = 't' + (++n);
      cal.turnos.push({ id: id, nome: T('cal.nTurno', cal.turnos.length + 1), ini: '23:00', fim: '05:00', almIni: null, almFim: null });
    });
  },
  calTirarTurno: function (alvo, arg2) {
    mudar(alvo, function (cal) {
      const t = cal.turnos[Number(arg2)]; if (!t) return false;
      cal.turnos.splice(Number(arg2), 1);
      Object.keys(cal.semana).forEach(function (d) { cal.semana[d] = (cal.semana[d] || []).filter(function (id) { return id !== t.id; }); });
    });
  },
  calDia: function (_v, arg2, el) {
    const p = String(arg2).split('|'), d = p[0], id = p[1], on = el.checked;
    mudar(el.dataset.arg, function (cal) {
      const l = (cal.semana[d] || []).filter(function (x) { return x !== id; });
      if (on) l.push(id);
      cal.semana[d] = l;
    });
  },
  calCopiarSeg: function (alvo) { mudar(alvo, function (cal) { [2, 3, 4, 5].forEach(function (d) { cal.semana[d] = (cal.semana[1] || []).slice(); }); }); },
  calAddExcecao: function (alvo) {
    const k = chaveId(alvo), data = $('calx-data-' + k).value, ate = $('calx-ate-' + k).value || null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { toast(T('com.erroData'), { tipo: 'erro' }); return; }
    const turnos = Array.prototype.slice.call(document.querySelectorAll('.calx-t-' + k + ':checked')).map(function (x) { return x.value; });
    mudar(alvo, function (cal) {
      cal.excecoes = cal.excecoes.filter(function (e) { return e.data !== data; }).concat([{ data: data, turnos: turnos, ate: turnos.length ? ate : null }]);
    });
  },
  calTirarExcecao: function (alvo, data) { mudar(alvo, function (cal) { cal.excecoes = cal.excecoes.filter(function (e) { return e.data !== data; }); }); }
});
