// node --import ./tests/servidor/redirecionar.mjs ...
// Faz os testes das regras (tests/regras) usarem o servidor local em vez do
// emulador do Firebase, sem mudar uma linha deles.
import { registerHooks } from 'node:module';

const MAPA = {
  '@firebase/rules-unit-testing': new URL('./ambiente-local.mjs', import.meta.url).href,
  'firebase/compat/app': new URL('./firebase-compat-local.mjs', import.meta.url).href,
  'firebase/compat/firestore': new URL('./vazio.mjs', import.meta.url).href
};

registerHooks({
  resolve(especificador, contexto, proximo) {
    if (MAPA[especificador]) return { url: MAPA[especificador], shortCircuit: true };
    return proximo(especificador, contexto);
  }
});
