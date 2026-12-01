/* ---------------------------------------------------------------------------
   Carga — máquinas da usinagem (equipes/{id}/maquinas), capacidade da
   fábrica (equipes/{id}/config/fabrica) e o setor do PDF → máquina
   (config/setores). A fila de cada máquina fica em dados/programacao.js.
   Quem grava cada coisa é decidido nas regras do Firestore.
--------------------------------------------------------------------------- */
import { agoraIso } from '../nucleo/fmt.js';
import * as Cal from '../dominio/calendario.js';
import { db } from './firebase.js';
import * as Auth from './auth.js';

let pararMaquinas = null, pararConfig = null, pararSetores = null;
let pararCalendario = null, pararProtheus = null;

function equipe() { return db().collection('equipes').doc(Auth.equipeAtualId()); }

export function escutar(aoMaquinas, aoConfig, aoSetores, aoCalendario, aoProtheus) {
  pararEscuta();
  pararMaquinas = equipe().collection('maquinas').onSnapshot(function (qs) {
    const lista = [];
    qs.forEach(function (doc) { lista.push(Object.assign({ id: doc.id }, doc.data())); });
    lista.sort(function (a, b) { return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR', { numeric: true }); });
    aoMaquinas(lista);
  }, function (e) { console.warn('máquinas indisponíveis:', e && e.code); aoMaquinas([]); });
  pararConfig = equipe().collection('config').doc('fabrica').onSnapshot(function (snap) {
    aoConfig(snap.exists ? snap.data() : {});
  }, function (e) { console.warn('configuração da fábrica indisponível:', e && e.code); aoConfig({}); });
  // Datas e horas (turnos, semana e exceções) de cada área (config/calendario)
  if (aoCalendario) {
    pararCalendario = equipe().collection('config').doc('calendario').onSnapshot(function (snap) {
      aoCalendario(snap.exists ? snap.data() : null);
    }, function (e) { console.warn('calendário indisponível:', e && e.code); aoCalendario(null); });
  }
  // setor do PDF da OP → máquina (config/setores)
  if (aoSetores) {
    pararSetores = equipe().collection('config').doc('setores').onSnapshot(function (snap) {
      aoSetores(snap.exists ? (snap.data().mapa || {}) : {});
    }, function (e) { console.warn('setores indisponíveis:', e && e.code); aoSetores({}); });
  }
  // situação da leitura automática do Protheus (o servidor da empresa grava)
  if (aoProtheus) {
    pararProtheus = equipe().collection('config').doc('protheus').onSnapshot(function (snap) {
      aoProtheus(snap.exists ? snap.data() : null);
    }, function () { aoProtheus(null); });
  }
}
export function pararEscuta() {
  if (pararProtheus) { pararProtheus(); pararProtheus = null; }
  if (pararMaquinas) { pararMaquinas(); pararMaquinas = null; }
  if (pararConfig) { pararConfig(); pararConfig = null; }
  if (pararSetores) { pararSetores(); pararSetores = null; }
  if (pararCalendario) { pararCalendario(); pararCalendario = null; }
}
// Calendário de uma área ('usinagem' | 'caldeiraria')
export function salvarCalendario(area, cal) {
  const dados = { atualizadoEm: agoraIso(), atualizadoPorUid: Auth.uid() };
  dados[area === 'caldeiraria' ? 'caldeiraria' : 'usinagem'] = Cal.normalizar(cal, area);
  return equipe().collection('config').doc('calendario').set(dados, { merge: true });
}

export function salvarMaquina(m) {
  const dados = { nome: String(m.nome || '').trim().slice(0, 60), horasDia: Number(m.horasDia), ativa: m.ativa !== false, tipo: String(m.tipo || '').trim().slice(0, 40),
    area: m.area === 'caldeiraria' ? 'caldeiraria' : 'usinagem', atualizadoEm: agoraIso() };
  if (!(dados.horasDia > 0 && dados.horasDia <= 24)) dados.horasDia = 8;   // campo antigo (a capacidade sai do calendário)
  // recurso de pessoas (Ajustagem, Controle de Qualidade) e calendário próprio da máquina
  if (m.recurso) dados.recurso = true;
  if (Object.prototype.hasOwnProperty.call(m, 'calendario')) dados.calendario = m.calendario ? Cal.normalizar(m.calendario, dados.area) : null;
  // máquinas de corte: extensão até 22:00 (exceção) e datas avulsas ('extensao' | 'folga')
  if (dados.area === 'caldeiraria') {
    dados.extensao = !!m.extensao;
    const ex = {};
    Object.keys(m.extras || {}).filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && (m.extras[d] === 'extensao' || m.extras[d] === 'folga'); })
      .sort().slice(-120).forEach(function (d) { ex[d] = m.extras[d]; });
    dados.extras = ex;
  }
  const col = equipe().collection('maquinas');
  if (m.id) return col.doc(m.id).update(dados);
  return col.add(Object.assign({ criadoEm: agoraIso() }, dados));
}
export function excluirMaquina(id) { return equipe().collection('maquinas').doc(id).delete(); }

export function salvarCapacidade(kg) {
  return equipe().collection('config').doc('fabrica').set({
    capacidadeKgSemana: Number(kg), atualizadoEm: agoraIso(), atualizadoPorUid: Auth.uid()
  });
}

// Setor do PDF → máquina (id) ou '' = não é máquina; null tira a escolha.
export function salvarSetor(chaveSetor, maquinaId) {
  const valor = maquinaId == null ? window.firebase.firestore.FieldValue.delete() : String(maquinaId);
  return equipe().collection('config').doc('setores').set({
    mapa: { [chaveSetor]: valor }, atualizadoEm: agoraIso(), atualizadoPorUid: Auth.uid()
  }, { merge: true });
}

