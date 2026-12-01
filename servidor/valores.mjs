/* ---------------------------------------------------------------------------
   Valores guardados no banco local — o mesmo formato que o site mandava ao
   Firestore, em JSON. Tipos especiais viajam como objetos marcados:
     { "$ts": 1733000000000 }   data/hora (Timestamp do Firestore), em ms
     { "$op": "apagar" }        FieldValue.delete()  (só em gravação)
     { "$op": "hora" }          FieldValue.serverTimestamp() (só em gravação)
--------------------------------------------------------------------------- */

export function ehTs(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.$ts === 'number' && Object.keys(v).length === 1;
}
export function tsMs(v) { return ehTs(v) ? v.$ts : NaN; }
export function ehOp(v, nome) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.$op === 'string' && (!nome || v.$op === nome);
}
export function ehMapa(v) { return v !== null && typeof v === 'object' && !Array.isArray(v) && !ehTs(v) && !ehOp(v); }

// Igualdade profunda (ordem das chaves de um mapa não importa; da lista, sim).
export function igual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!igual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !igual(a[k], b[k])) return false;
  return true;
}

export function copia(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

// Troca a hora do servidor pelo instante da gravação; recusa "apagar" fora de update/merge.
function resolver(v, agora, permitirApagar) {
  if (ehOp(v, 'hora')) return { $ts: agora };
  if (ehOp(v, 'apagar')) {
    if (!permitirApagar) throw erroArg('FieldValue.delete() só vale em update() ou set(..., {merge: true})');
    return v;
  }
  if (ehOp(v)) throw erroArg('valor especial desconhecido');
  if (Array.isArray(v)) return v.map(function (x) { return resolver(x, agora, false); });
  if (ehMapa(v)) {
    const o = {};
    for (const k of Object.keys(v)) o[k] = resolver(v[k], agora, permitirApagar);
    return o;
  }
  return v;
}

export function erroArg(msg) { const e = new Error(msg); e.codigo = 'invalid-argument'; return e; }

function tirarApagados(v) {
  if (!ehMapa(v)) return v;
  const o = {};
  for (const k of Object.keys(v)) if (!ehOp(v[k], 'apagar')) o[k] = tirarApagados(v[k]);
  return o;
}

// set(dados): substitui o documento inteiro.
export function aplicarSet(_antes, dados, agora) {
  if (!ehMapa(dados)) throw erroArg('documento precisa ser um mapa');
  return resolver(dados, agora, false);
}

// set(dados, {merge: true}): mescla mapas em profundidade; "apagar" remove o campo.
export function aplicarMerge(antes, dados, agora) {
  if (!ehMapa(dados)) throw erroArg('documento precisa ser um mapa');
  const novo = resolver(dados, agora, true);
  function mesclar(base, extra) {
    const o = ehMapa(base) ? Object.assign({}, base) : {};
    for (const k of Object.keys(extra)) {
      const v = extra[k];
      if (ehOp(v, 'apagar')) delete o[k];
      else if (ehMapa(v) && ehMapa(o[k])) o[k] = mesclar(o[k], v);
      else o[k] = tirarApagados(v);
    }
    return o;
  }
  return mesclar(antes || {}, novo);
}

// update(dados): troca só os campos citados; "a.b" é caminho dentro de mapas.
export function aplicarUpdate(antes, dados, agora) {
  if (!ehMapa(dados)) throw erroArg('update precisa de um mapa');
  const novo = copia(antes) || {};
  for (const chave of Object.keys(dados)) {
    const valor = resolver(dados[chave], agora, true);
    const partes = chave.split('.');
    let alvo = novo;
    for (let i = 0; i < partes.length - 1; i++) {
      if (!ehMapa(alvo[partes[i]])) {
        if (ehOp(valor, 'apagar')) { alvo = null; break; }
        alvo[partes[i]] = {};
      }
      alvo = alvo[partes[i]];
    }
    if (!alvo) continue;
    const ultima = partes[partes.length - 1];
    if (ehOp(valor, 'apagar')) delete alvo[ultima];
    else alvo[ultima] = tirarApagados(valor);
  }
  return novo;
}

// Ordem de valores do Firestore (para orderBy): null < bool < número < data < texto < lista < mapa.
function rank(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'boolean') return 1;
  if (typeof v === 'number') return 2;
  if (ehTs(v)) return 3;
  if (typeof v === 'string') return 4;
  if (Array.isArray(v)) return 6;
  return 7;
}
export function comparar(a, b) {
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return 0;
  if (ra === 1 || ra === 2) return a === b ? 0 : (a < b ? -1 : 1);
  if (ra === 3) return a.$ts - b.$ts;
  if (ra === 4) return a === b ? 0 : (a < b ? -1 : 1);
  if (ra === 6) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = comparar(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  return ja === jb ? 0 : (ja < jb ? -1 : 1);
}

// Lê um campo (aceita "a.b") de um documento; undefined se não existe.
export function campo(dados, caminho) {
  let v = dados;
  for (const p of String(caminho).split('.')) {
    if (!ehMapa(v) || !Object.prototype.hasOwnProperty.call(v, p)) return undefined;
    v = v[p];
  }
  return v;
}

export function confereFiltro(dados, f) {
  const v = campo(dados, f.campo);
  switch (f.op) {
    case '==': return v !== undefined && igual(v, f.valor);
    case '!=': return v !== undefined && v !== null && !igual(v, f.valor);
    case '<': return v !== undefined && rank(v) === rank(f.valor) && comparar(v, f.valor) < 0;
    case '<=': return v !== undefined && rank(v) === rank(f.valor) && comparar(v, f.valor) <= 0;
    case '>': return v !== undefined && rank(v) === rank(f.valor) && comparar(v, f.valor) > 0;
    case '>=': return v !== undefined && rank(v) === rank(f.valor) && comparar(v, f.valor) >= 0;
    case 'in': return v !== undefined && Array.isArray(f.valor) && f.valor.some(function (x) { return igual(v, x); });
    case 'not-in': return v !== undefined && v !== null && Array.isArray(f.valor) && !f.valor.some(function (x) { return igual(v, x); });
    case 'array-contains': return Array.isArray(v) && v.some(function (x) { return igual(x, f.valor); });
    case 'array-contains-any': return Array.isArray(v) && Array.isArray(f.valor) && v.some(function (x) { return f.valor.some(function (y) { return igual(x, y); }); });
    default: throw erroArg('operador de consulta não suportado: ' + f.op);
  }
}

// Caminho de documento: segmentos não vazios, sem "/", nem "." ou "..", em número par.
export function segmentosValidos(caminho) {
  if (typeof caminho !== 'string' || !caminho || caminho.length > 6000) return null;
  const s = caminho.split('/');
  for (const p of s) {
    if (!p || p === '.' || p === '..' || p.length > 1500 || /^__.*__$/.test(p)) return null;
  }
  return s;
}
export function caminhoDoc(caminho) { const s = segmentosValidos(caminho); return s && s.length % 2 === 0 ? s : null; }
export function caminhoColecao(caminho) { const s = segmentosValidos(caminho); return s && s.length % 2 === 1 ? s : null; }
export function colecaoDe(caminho) { return caminho.slice(0, caminho.lastIndexOf('/')); }
