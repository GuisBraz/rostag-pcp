// No lugar de 'firebase/compat/app' nos testes das regras: o cliente local.
import '../../servidor/publico/firebase-local.js';
export default globalThis.firebase;
