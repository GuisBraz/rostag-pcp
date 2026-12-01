// Troca o @firebase/rules-unit-testing pelo servidor local: os mesmos testes
// de tests/regras/firestore.test.js passam a rodar contra servidor/regras.mjs
// (banco em memória, porta livre em 127.0.0.1). Ver redirecionar.mjs.
import { iniciarServidor } from '../../servidor/index.mjs';
import '../../servidor/publico/firebase-local.js';

const fb = globalThis.firebase;

export async function initializeTestEnvironment() {
  const srv = await iniciarServidor({ porta: 0, host: '127.0.0.1', dados: ':memory:', teste: true, silencioso: true });
  const base = 'http://127.0.0.1:' + srv.porta;
  fb.__configurar({ base });
  const contexto = (cab) => ({ firestore: () => fb.__novoFirestore({ cabecalhos: cab }) });
  return {
    servidor: srv,
    base,
    authenticatedContext: (uid) => contexto({ 'x-teste-uid': uid }),
    unauthenticatedContext: () => contexto({ 'x-teste-uid': '' }),
    withSecurityRulesDisabled: async (fn) => fn(contexto({ 'x-teste-admin': '1' })),
    clearFirestore: async () => {
      const r = await fetch(base + '/api/teste/limpar', { method: 'POST', headers: { 'X-PCP': '1', 'Content-Type': 'application/json' }, body: '{}' });
      if (!r.ok) throw new Error('não limpou o banco de teste');
    },
    cleanup: async () => { await srv.fechar(); }
  };
}

export async function assertSucceeds(p) { return await p; }

export async function assertFails(p) {
  let resultado;
  try { resultado = await p; } catch (e) {
    if (e && (e.code === 'permission-denied' || e.code === 'not-found')) return e;
    throw e;
  }
  throw new Error('esperava ser recusado, mas passou' + (resultado && resultado.docs ? ' (' + resultado.size + ' documentos)' : ''));
}
