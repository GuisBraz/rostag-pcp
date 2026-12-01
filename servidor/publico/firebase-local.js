/* ---------------------------------------------------------------------------
   Cliente local do ROSTAG PCP — no servidor da empresa, este arquivo entra no
   lugar dos scripts do Firebase (o servidor troca as tags no index.html).

   Expõe o mesmo `firebase` (API "compat") que o site já usa — firestore()
   e auth() — mas tudo vai para o servidor do PC (/api):
     ler / consultar / gravar (lotes e transações) e eventos ao vivo (SSE).
   Assim js/dados/ continua igual nos dois lugares (GitHub Pages e PC).

   Funciona também no Node (testes): firebase.__novoFirestore({ base, cabecalhos }).
--------------------------------------------------------------------------- */
(function (G) {
  'use strict';
  if (G.firebase && G.firebase.__local) return;

  var cfg = { base: '', cabecalhos: {} };

  function erroFb(codigo, mensagem) {
    var e = new Error(mensagem || codigo);
    e.code = codigo;
    e.name = 'FirebaseError';
    return e;
  }

  function pedir(rota, corpo, cab) {
    var headers = Object.assign({ 'Content-Type': 'application/json', 'X-PCP': '1' }, cfg.cabecalhos, cab || {});
    return fetch(cfg.base + '/api/' + rota, {
      method: 'POST', headers: headers, body: JSON.stringify(corpo || {}), credentials: 'same-origin', cache: 'no-store'
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = {};
        try { j = t ? JSON.parse(t) : {}; } catch (e) { j = {}; }
        if (!r.ok || j.erro) throw erroFb(j.codigo || 'internal', j.mensagem || ('HTTP ' + r.status));
        return j;
      });
    }, function () {
      throw erroFb(rota.indexOf('auth/') === 0 ? 'auth/network-request-failed' : 'unavailable', 'sem conexão com o servidor do PCP');
    });
  }

  /* ------------------------------------------------------------- valores */
  function Timestamp(seconds, nanoseconds) { this.seconds = seconds; this.nanoseconds = nanoseconds || 0; }
  Timestamp.fromMillis = function (ms) {
    var s = Math.floor(ms / 1000);
    return new Timestamp(s, Math.round((ms - s * 1000) * 1e6));
  };
  Timestamp.fromDate = function (d) { return Timestamp.fromMillis(d.getTime()); };
  Timestamp.now = function () { return Timestamp.fromMillis(Date.now()); };
  Timestamp.prototype.toMillis = function () { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); };
  Timestamp.prototype.toDate = function () { return new Date(this.toMillis()); };
  Timestamp.prototype.isEqual = function (o) { return o instanceof Timestamp && o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; };
  Timestamp.prototype.valueOf = function () { return String(this.seconds).padStart(12, '0') + '.' + String(this.nanoseconds).padStart(9, '0'); };
  Timestamp.prototype.toString = function () { return 'Timestamp(seconds=' + this.seconds + ', nanoseconds=' + this.nanoseconds + ')'; };
  Timestamp.prototype.toJSON = function () { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; };

  function Sentinela(op) { this.op = op; }
  Sentinela.prototype.isEqual = function (o) { return o instanceof Sentinela && o.op === this.op; };
  var FieldValue = {
    delete: function () { return new Sentinela('apagar'); },
    serverTimestamp: function () { return new Sentinela('hora'); }
  };

  // JS → formato do servidor. undefined some (como ignoreUndefinedProperties).
  function cod(v) {
    if (v === undefined) return undefined;
    if (v === null || typeof v !== 'object') {
      if (typeof v === 'number' && !isFinite(v)) throw erroFb('invalid-argument', 'número inválido');
      if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') throw erroFb('invalid-argument', 'valor não suportado');
      return v;
    }
    if (v instanceof Sentinela) return { $op: v.op };
    if (v instanceof Timestamp) return { $ts: v.toMillis() };
    if (v instanceof Date) return { $ts: v.getTime() };
    if (Array.isArray(v)) return v.map(function (x) { var c = cod(x); return c === undefined ? null : c; });
    var o = {};
    Object.keys(v).forEach(function (k) { var c = cod(v[k]); if (c !== undefined) o[k] = c; });
    return o;
  }
  // servidor → JS (datas voltam como Timestamp)
  function dec(v) {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    var ks = Object.keys(v);
    if (ks.length === 1 && ks[0] === '$ts' && typeof v.$ts === 'number') return Timestamp.fromMillis(v.$ts);
    var o = {};
    ks.forEach(function (k) { o[k] = dec(v[k]); });
    return o;
  }

  var LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  function autoId() {
    var b = new Uint8Array(20);
    (G.crypto || require('crypto').webcrypto).getRandomValues(b);
    var s = '';
    for (var i = 0; i < 20; i++) s += LETRAS[b[i] % 62];
    return s;
  }
  function limpar(p) { return String(p || '').replace(/^\/+|\/+$/g, ''); }
  function nSegs(p) { return p ? p.split('/').length : 0; }

  /* ----------------------------------------------------------- snapshots */
  var META = { hasPendingWrites: false, fromCache: false, isEqual: function (o) { return !!o && !o.hasPendingWrites && !o.fromCache; } };

  function DocumentSnapshot(ref, existe, dados) {
    this.ref = ref;
    this.id = ref.id;
    this.exists = !!existe;
    this.metadata = META;
    this._dados = existe ? dados : undefined;
  }
  DocumentSnapshot.prototype.data = function () { return this.exists ? dec(this._dados) : undefined; };
  DocumentSnapshot.prototype.get = function (campo) {
    if (!this.exists) return undefined;
    var v = this._dados;
    String(campo).split('.').forEach(function (p) { v = v && typeof v === 'object' ? v[p] : undefined; });
    return dec(v);
  };

  function QuerySnapshot(query, docs, anteriores) {
    this.query = query;
    this.docs = docs;
    this.size = docs.length;
    this.empty = docs.length === 0;
    this.metadata = META;
    this._anteriores = anteriores || null;
  }
  QuerySnapshot.prototype.forEach = function (cb, thisArg) { this.docs.forEach(function (d) { cb.call(thisArg, d); }); };
  QuerySnapshot.prototype.docChanges = function () {
    var antes = this._anteriores || new Map();
    var mudancas = [];
    var agora = new Set();
    this.docs.forEach(function (d, i) {
      agora.add(d.id);
      var a = antes.get(d.id);
      if (!a) mudancas.push({ type: 'added', doc: d, oldIndex: -1, newIndex: i });
      else if (a.versao !== d._versao) mudancas.push({ type: 'modified', doc: d, oldIndex: a.i, newIndex: i });
    });
    antes.forEach(function (a, id) { if (!agora.has(id)) mudancas.push({ type: 'removed', doc: a.doc, oldIndex: a.i, newIndex: -1 }); });
    return mudancas;
  };

  /* ---------------------------------------------------------- referências */
  function DocumentReference(fs, caminho) {
    this.firestore = fs;
    this.path = caminho;
    this.id = caminho.slice(caminho.lastIndexOf('/') + 1);
  }
  Object.defineProperty(DocumentReference.prototype, 'parent', {
    get: function () { return new CollectionReference(this.firestore, this.path.slice(0, this.path.lastIndexOf('/'))); }
  });
  DocumentReference.prototype.collection = function (sub) { return this.firestore.collection(this.path + '/' + limpar(sub)); };
  DocumentReference.prototype.isEqual = function (o) { return o instanceof DocumentReference && o.path === this.path; };
  DocumentReference.prototype.get = function () {
    var self = this;
    return this.firestore._pedir('ler', { caminho: this.path }).then(function (j) {
      return new DocumentSnapshot(self, j.existe, j.dados);
    });
  };
  DocumentReference.prototype.set = function (dados, opcoes) {
    var b = this.firestore.batch();
    b.set(this, dados, opcoes);
    return b.commit();
  };
  DocumentReference.prototype.update = function (dados) {
    var b = this.firestore.batch();
    b.update.apply(b, [this].concat(Array.prototype.slice.call(arguments)));
    return b.commit();
  };
  DocumentReference.prototype.delete = function () {
    var b = this.firestore.batch();
    b.delete(this);
    return b.commit();
  };
  DocumentReference.prototype.onSnapshot = function () {
    var self = this;
    var obs = observador(arguments);
    return this.firestore._canal().ouvir({ doc: this.path }, function (doc) {
      obs.next(new DocumentSnapshot(self, doc.existe, doc.dados));
    }, obs.error);
  };

  function Query(fs, colecao, spec) {
    this.firestore = fs;
    this._colecao = colecao;
    this._spec = spec || { filtros: [], ordem: [] };
  }
  Query.prototype._com = function (mudar) {
    var s = { filtros: this._spec.filtros.slice(), ordem: this._spec.ordem.slice(), limite: this._spec.limite, limiteFim: this._spec.limiteFim };
    mudar(s);
    return new Query(this.firestore, this._colecao, s);
  };
  Query.prototype.where = function (campo, op, valor) {
    if (typeof campo !== 'string') throw erroFb('invalid-argument', 'campo do filtro precisa ser texto');
    return this._com(function (s) { s.filtros.push({ campo: campo, op: op, valor: cod(valor) }); });
  };
  Query.prototype.orderBy = function (campo, dir) {
    return this._com(function (s) { s.ordem.push({ campo: campo, dir: dir === 'desc' ? 'desc' : 'asc' }); });
  };
  Query.prototype.limit = function (n) { return this._com(function (s) { s.limite = n; s.limiteFim = undefined; }); };
  Query.prototype.limitToLast = function (n) { return this._com(function (s) { s.limiteFim = n; s.limite = undefined; }); };
  Query.prototype._consulta = function () {
    return { colecao: this._colecao, filtros: this._spec.filtros, ordem: this._spec.ordem, limite: this._spec.limite, limiteFim: this._spec.limiteFim };
  };
  Query.prototype._snapshot = function (lista, anteriores) {
    var fs = this.firestore, col = this._colecao;
    var docs = lista.map(function (d) {
      var s = new DocumentSnapshot(new DocumentReference(fs, col + '/' + d.id), true, d.dados);
      s._versao = d.versao;
      return s;
    });
    return new QuerySnapshot(this, docs, anteriores);
  };
  Query.prototype.get = function () {
    var self = this;
    return this.firestore._pedir('consultar', { consulta: this._consulta() }).then(function (j) { return self._snapshot(j.docs); });
  };
  Query.prototype.onSnapshot = function () {
    var self = this;
    var obs = observador(arguments);
    var anteriores = null;
    return this.firestore._canal().ouvir({ consulta: this._consulta() }, function (lista) {
      var snap = self._snapshot(lista, anteriores);
      anteriores = new Map();
      snap.docs.forEach(function (d, i) { anteriores.set(d.id, { versao: d._versao, i: i, doc: d }); });
      obs.next(snap);
    }, obs.error);
  };

  function CollectionReference(fs, caminho) {
    Query.call(this, fs, caminho);
    this.path = caminho;
    this.id = caminho.slice(caminho.lastIndexOf('/') + 1);
  }
  CollectionReference.prototype = Object.create(Query.prototype);
  CollectionReference.prototype.constructor = CollectionReference;
  Object.defineProperty(CollectionReference.prototype, 'parent', {
    get: function () {
      var i = this.path.lastIndexOf('/');
      return i < 0 ? null : new DocumentReference(this.firestore, this.path.slice(0, i));
    }
  });
  CollectionReference.prototype.doc = function (id) {
    return new DocumentReference(this.firestore, this.path + '/' + (id === undefined ? autoId() : limpar(id)));
  };
  CollectionReference.prototype.add = function (dados) {
    var ref = this.doc();
    return ref.set(dados).then(function () { return ref; });
  };

  // onSnapshot aceita (next, error), (observer) ou (options, next, error)
  function observador(args) {
    var a = Array.prototype.slice.call(args);
    if (a[0] && typeof a[0] === 'object' && typeof a[0].next !== 'function' && typeof a[1] === 'function') a.shift();
    if (a[0] && typeof a[0] === 'object') {
      return { next: a[0].next ? a[0].next.bind(a[0]) : function () {}, error: a[0].error ? a[0].error.bind(a[0]) : erroPadrao };
    }
    return { next: a[0] || function () {}, error: a[1] || erroPadrao };
  }
  function erroPadrao(e) { console.error('Erro na escuta ao vivo:', e); }

  /* ------------------------------------------------------ lotes e transações */
  function escrita(tipo, ref, dados, opcoes) {
    if (!(ref instanceof DocumentReference)) throw erroFb('invalid-argument', 'referência de documento inválida');
    var e = { tipo: tipo, caminho: ref.path };
    if (tipo === 'set' && opcoes && (opcoes.merge || opcoes.mergeFields)) e.tipo = 'merge';
    if (tipo !== 'delete') {
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw erroFb('invalid-argument', 'dados precisam ser um objeto');
      e.dados = cod(dados);
    }
    return e;
  }
  // update(ref, {campos}) ou update(ref, 'campo', valor, 'campo2', valor2...)
  function camposUpdate(args) {
    if (args.length === 1) return args[0];
    var o = {};
    for (var i = 0; i + 1 < args.length; i += 2) o[args[i]] = args[i + 1];
    return o;
  }

  function WriteBatch(fs) { this._fs = fs; this._escritas = []; this._feito = false; }
  WriteBatch.prototype.set = function (ref, dados, opcoes) { this._escritas.push(escrita('set', ref, dados, opcoes)); return this; };
  WriteBatch.prototype.update = function (ref) { this._escritas.push(escrita('update', ref, camposUpdate(Array.prototype.slice.call(arguments, 1)))); return this; };
  WriteBatch.prototype.delete = function (ref) { this._escritas.push(escrita('delete', ref)); return this; };
  WriteBatch.prototype.commit = function () {
    if (this._feito) return Promise.reject(erroFb('failed-precondition', 'lote já enviado'));
    this._feito = true;
    if (!this._escritas.length) return Promise.resolve();
    return this._fs._pedir('gravar', { escritas: this._escritas }).then(function () {});
  };

  function Transaction(fs) { this._fs = fs; this._escritas = []; this._condicoes = []; }
  Transaction.prototype.get = function (ref) {
    var self = this;
    if (this._escritas.length) return Promise.reject(erroFb('invalid-argument', 'na transação, leia antes de gravar'));
    return this._fs._pedir('ler', { caminho: ref.path }).then(function (j) {
      self._condicoes.push({ caminho: ref.path, versao: j.versao || 0 });
      return new DocumentSnapshot(ref, j.existe, j.dados);
    });
  };
  Transaction.prototype.set = WriteBatch.prototype.set;
  Transaction.prototype.update = WriteBatch.prototype.update;
  Transaction.prototype.delete = WriteBatch.prototype.delete;

  /* ------------------------------------------------------------ Firestore */
  var instancias = [];
  function Firestore(opcoes) {
    this._cab = (opcoes && opcoes.cabecalhos) || {};
    this._canalAtual = null;
    instancias.push(this);
  }
  Firestore.prototype._pedir = function (rota, corpo) { return pedir(rota, corpo, this._cab); };
  Firestore.prototype.collection = function (caminho) {
    var p = limpar(caminho);
    if (nSegs(p) % 2 !== 1) throw erroFb('invalid-argument', 'caminho de coleção inválido: ' + p);
    return new CollectionReference(this, p);
  };
  Firestore.prototype.doc = function (caminho) {
    var p = limpar(caminho);
    if (!p || nSegs(p) % 2 !== 0) throw erroFb('invalid-argument', 'caminho de documento inválido: ' + p);
    return new DocumentReference(this, p);
  };
  Firestore.prototype.batch = function () { return new WriteBatch(this); };
  Firestore.prototype.runTransaction = function (fn) {
    var fs = this;
    function tentar(n) {
      var tx = new Transaction(fs);
      return Promise.resolve().then(function () { return fn(tx); }).then(function (resultado) {
        if (!tx._escritas.length) return resultado;
        return fs._pedir('gravar', { escritas: tx._escritas, condicoes: tx._condicoes }).then(function () { return resultado; });
      }).catch(function (e) {
        if (e && e.code === 'aborted' && n < 5) return new Promise(function (ok) { setTimeout(ok, 50 + Math.random() * 200 * n); }).then(function () { return tentar(n + 1); });
        throw e;
      });
    }
    return tentar(1);
  };
  Firestore.prototype._canal = function () { return this._canalAtual || (this._canalAtual = new Canal(this)); };
  Firestore.prototype.enablePersistence = function () { return Promise.resolve(); };
  Firestore.prototype.clearPersistence = function () { return Promise.resolve(); };
  Firestore.prototype.settings = function () {};
  Firestore.prototype.useEmulator = function () {};
  Firestore.prototype.terminate = function () { if (this._canalAtual) this._canalAtual.fechar(); return Promise.resolve(); };
  Firestore.prototype.disableNetwork = function () { return Promise.resolve(); };
  Firestore.prototype.enableNetwork = function () { return Promise.resolve(); };

  /* ------------------------------------------- canal de eventos ao vivo (SSE) */
  // Uma conexão por aba (fetch com corpo em fluxo). Cada onSnapshot vira um
  // "alvo" registrado no servidor; se a conexão cair, reconecta e registra
  // tudo de novo (o servidor manda o estado completo outra vez).
  function Canal(fs) {
    this.fs = fs;
    this.cliente = null;
    this.alvos = new Map();
    this.ctrl = null;
    this.tentativas = 0;
    this.fecharTimer = null;
  }
  Canal.prototype.ouvir = function (spec, aoMudar, aoErro) {
    var self = this;
    var id = autoId();
    var alvo = { spec: spec, aoMudar: aoMudar, aoErro: aoErro, estado: null, ativo: true };
    this.alvos.set(id, alvo);
    if (this.fecharTimer) { clearTimeout(this.fecharTimer); this.fecharTimer = null; }
    if (this.cliente) this._registrar(id, alvo); else this._garantir();
    return function () {
      if (!alvo.ativo) return;
      alvo.ativo = false;
      self.alvos.delete(id);
      if (self.cliente) self.fs._pedir('parar', { cliente: self.cliente, alvo: id }).catch(function () {});
      if (!self.alvos.size && !self.fecharTimer) {
        self.fecharTimer = setTimeout(function () { self.fecharTimer = null; if (!self.alvos.size) self.fechar(); }, 10000);
        if (self.fecharTimer.unref) self.fecharTimer.unref();   // Node: não segura o processo aberto
      }
    };
  };
  Canal.prototype._registrar = function (id, alvo) {
    var self = this;
    var cliente = this.cliente;
    this.fs._pedir('ouvir', Object.assign({ cliente: cliente, alvo: id }, alvo.spec)).catch(function (e) {
      if (!alvo.ativo || self.cliente !== cliente) return;
      // conexão velha (servidor reiniciou ou trocou o login): reconecta e registra de novo
      if (e.code === 'not-found' || e.code === 'permission-denied' || e.code === 'unavailable') { self.reiniciar(); return; }
      alvo.ativo = false;
      self.alvos.delete(id);
      alvo.aoErro(e);
    });
  };
  Canal.prototype._garantir = function () {
    if (this.ctrl || !this.alvos.size) return;
    this._conectar();
  };
  Canal.prototype._conectar = function () {
    var self = this;
    var ctrl = new AbortController();
    this.ctrl = ctrl;
    this.cliente = null;
    fetch(cfg.base + '/api/eventos', {
      headers: Object.assign({ Accept: 'text/event-stream' }, cfg.cabecalhos, this.fs._cab),
      credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal
    }).then(function (r) {
      if (!r.ok || !r.body) throw new Error('eventos HTTP ' + r.status);
      return self._ler(r.body.getReader(), ctrl);
    }).catch(function () { /* cai na reconexão abaixo */ }).then(function () {
      if (self.ctrl !== ctrl) return;
      self.ctrl = null;
      self.cliente = null;
      if (!self.alvos.size) return;
      var espera = Math.min(15000, 500 * Math.pow(2, self.tentativas++));
      setTimeout(function () { self._garantir(); }, espera);
    });
  };
  Canal.prototype._ler = function (leitor, ctrl) {
    var self = this;
    var decod = new TextDecoder();
    var buf = '';
    function passo() {
      return leitor.read().then(function (r) {
        if (r.done || self.ctrl !== ctrl) return;
        buf += decod.decode(r.value, { stream: true });
        var i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          var bloco = buf.slice(0, i);
          buf = buf.slice(i + 2);
          self._evento(bloco);
        }
        return passo();
      });
    }
    return passo();
  };
  Canal.prototype._evento = function (bloco) {
    var tipo = 'message', dados = '';
    bloco.split('\n').forEach(function (l) {
      if (l.indexOf('event: ') === 0) tipo = l.slice(7);
      else if (l.indexOf('data: ') === 0) dados += l.slice(6);
    });
    if (!dados) return;
    var j;
    try { j = JSON.parse(dados); } catch (e) { return; }
    var self = this;
    if (tipo === 'ola') {
      this.cliente = j.cliente;
      this.tentativas = 0;
      this.alvos.forEach(function (a, id) { a.estado = null; self._registrar(id, a); });
    } else if (tipo === 'snap') {
      var a = this.alvos.get(j.alvo);
      if (a && a.ativo) this._aplicar(a, j);
    } else if (tipo === 'erro') {
      var b = this.alvos.get(j.alvo);
      if (b && b.ativo) {
        b.ativo = false;
        this.alvos.delete(j.alvo);
        try { b.aoErro(erroFb(j.codigo || 'internal', 'escuta encerrada pelo servidor')); } catch (e) { console.error(e); }
      }
    }
  };
  Canal.prototype._aplicar = function (a, j) {
    var resultado;
    if (j.doc) {
      a.estado = j.doc;
      resultado = j.doc;
    } else {
      if (j.inicial || !a.estado) a.estado = new Map();
      (j.docs || []).forEach(function (d) { a.estado.set(d.id, d); });
      (j.removidos || []).forEach(function (id) { a.estado.delete(id); });
      resultado = (j.ordem || []).map(function (id) { return a.estado.get(id); }).filter(Boolean);
    }
    try { a.aoMudar(resultado); } catch (e) { console.error('Erro ao tratar dados ao vivo:', e); }
  };
  // Trocou o login: a conexão passa a ser de outra pessoa.
  Canal.prototype.reiniciar = function () {
    if (this.ctrl) { var c = this.ctrl; this.ctrl = null; this.cliente = null; try { c.abort(); } catch (e) { /* */ } }
    this._garantir();
  };
  Canal.prototype.fechar = function () {
    if (this.ctrl) { var c = this.ctrl; this.ctrl = null; this.cliente = null; try { c.abort(); } catch (e) { /* */ } }
  };

  /* ------------------------------------------------------------------ Auth */
  function Usuario(u, auth) {
    this.uid = u.uid;
    this.email = u.email;
    this.displayName = u.displayName || null;
    this.pcpAdmin = !!u.pcpAdmin;   // administrador do servidor local (vê e muda tudo)
    this.emailVerified = false;
    this.isAnonymous = false;
    this.providerData = [{ providerId: 'password', uid: u.email, email: u.email }];
    this._auth = auth;
  }
  Usuario.prototype.updateProfile = function (p) {
    var self = this;
    if (!p || p.displayName === undefined) return Promise.resolve();
    return pedir('auth/perfil', { nome: p.displayName }).then(function (j) { self.displayName = j.usuario.displayName; });
  };
  Usuario.prototype.reauthenticateWithCredential = function (cred) {
    var self = this;
    return pedir('auth/confirmar', { senha: cred && cred.senha }).then(function () { return { user: self }; });
  };
  Usuario.prototype.delete = function () {
    var auth = this._auth;
    return pedir('auth/apagar', {}).then(function () { auth._definir(null); });
  };
  Usuario.prototype.getIdToken = function () { return Promise.resolve('sessao-local'); };
  Usuario.prototype.reload = function () { return Promise.resolve(); };
  // Troca de senha local: precisa da senha atual (não há e-mail de recuperação no servidor da empresa)
  Usuario.prototype.trocarSenhaLocal = function (atual, nova) { return pedir('auth/trocar-senha', { atual: atual, nova: nova }); };

  function Auth() {
    this.currentUser = null;
    this._ouvintes = [];
    this._pronto = false;
    this._iniciando = null;
  }
  Auth.prototype._iniciar = function () {
    var self = this;
    if (this._iniciando) return this._iniciando;
    this._iniciando = pedir('auth/eu', {}).then(function (j) {
      self._definir(j.usuario ? new Usuario(j.usuario, self) : null, true);
    }, function () { self._definir(null, true); });
    return this._iniciando;
  };
  Auth.prototype._definir = function (u, primeira) {
    var antes = this.currentUser ? this.currentUser.uid : null;
    this.currentUser = u;
    this._pronto = true;
    if (!primeira && antes === (u ? u.uid : null)) return;
    instancias.forEach(function (fs) { if (fs._canalAtual) fs._canalAtual.reiniciar(); });
    this._ouvintes.slice().forEach(function (cb) { try { cb(u); } catch (e) { console.error(e); } });
  };
  Auth.prototype.onAuthStateChanged = function (cb) {
    var self = this;
    var fn = typeof cb === 'function' ? cb : (cb && cb.next ? cb.next.bind(cb) : function () {});
    this._ouvintes.push(fn);
    if (this._pronto) Promise.resolve().then(function () { if (self._ouvintes.indexOf(fn) >= 0) fn(self.currentUser); });
    else this._iniciar();
    return function () { var i = self._ouvintes.indexOf(fn); if (i >= 0) self._ouvintes.splice(i, 1); };
  };
  Auth.prototype.onIdTokenChanged = Auth.prototype.onAuthStateChanged;
  Auth.prototype.signInWithEmailAndPassword = function (email, senha) {
    var self = this;
    return pedir('auth/entrar', { email: email, senha: senha }).then(function (j) {
      var u = new Usuario(j.usuario, self);
      self._definir(u);
      return { user: u, credential: null, additionalUserInfo: { isNewUser: false } };
    });
  };
  Auth.prototype.createUserWithEmailAndPassword = function (email, senha) {
    var self = this;
    return pedir('auth/cadastrar', { email: email, senha: senha }).then(function (j) {
      var u = new Usuario(j.usuario, self);
      self._definir(u);
      return { user: u, credential: null, additionalUserInfo: { isNewUser: true } };
    });
  };
  Auth.prototype.signOut = function () {
    var self = this;
    return pedir('auth/sair', {}).catch(function () {}).then(function () { self._definir(null); });
  };
  Auth.prototype.sendPasswordResetEmail = function (email) { return pedir('auth/recuperar', { email: email }); };
  Auth.prototype.useEmulator = function () {};
  Auth.prototype.setPersistence = function () { return Promise.resolve(); };

  /* ----------------------------------- SHA-256 e PBKDF2 (sem HTTPS na rede) */
  // Em HTTP fora do localhost o navegador desliga crypto.subtle, e o site usa
  // SHA-256 e PBKDF2 para a senha da equipe (js/dados/auth.js). Aqui vai uma
  // versão em JavaScript puro, com o mesmo resultado byte a byte (testado
  // contra o WebCrypto em tests/servidor/servidor.test.js). Só entra quando falta.
  var K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  var IV256 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var W64 = new Uint32Array(64);
  // processa um bloco de 16 palavras (w[0..15]) sobre o estado H (8 palavras), no lugar
  function bloco256(H, w) {
    var i, s0, s1, t1, t2;
    for (i = 0; i < 16; i++) W64[i] = w[i];
    for (i = 16; i < 64; i++) {
      s0 = ((W64[i - 15] >>> 7) | (W64[i - 15] << 25)) ^ ((W64[i - 15] >>> 18) | (W64[i - 15] << 14)) ^ (W64[i - 15] >>> 3);
      s1 = ((W64[i - 2] >>> 17) | (W64[i - 2] << 15)) ^ ((W64[i - 2] >>> 19) | (W64[i - 2] << 13)) ^ (W64[i - 2] >>> 10);
      W64[i] = (W64[i - 16] + s0 + W64[i - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 64; i++) {
      t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + W64[i]) | 0;
      t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  // SHA-256 de "dados", continuando de um estado que já leu "jaLidos" bytes (múltiplo de 64)
  function sha256De(estado, dados, jaLidos) {
    var H = new Int32Array(estado);
    var total = jaLidos + dados.length;
    var n = Math.ceil((dados.length + 9) / 64);
    var buf = new Uint8Array(n * 64);
    buf.set(dados);
    buf[dados.length] = 0x80;
    var bits = total * 8;
    buf[buf.length - 4] = (bits >>> 24) & 255; buf[buf.length - 3] = (bits >>> 16) & 255;
    buf[buf.length - 2] = (bits >>> 8) & 255; buf[buf.length - 1] = bits & 255;
    buf[buf.length - 5] = Math.floor(bits / 4294967296) & 255;
    var w = new Int32Array(16);
    for (var b = 0; b < n; b++) {
      for (var i = 0; i < 16; i++) { var o = b * 64 + i * 4; w[i] = (buf[o] << 24) | (buf[o + 1] << 16) | (buf[o + 2] << 8) | buf[o + 3]; }
      bloco256(H, w);
    }
    return H;
  }
  function palavrasParaBytes(H) {
    var r = new Uint8Array(32);
    for (var i = 0; i < 8; i++) { r[i * 4] = H[i] >>> 24; r[i * 4 + 1] = (H[i] >>> 16) & 255; r[i * 4 + 2] = (H[i] >>> 8) & 255; r[i * 4 + 3] = H[i] & 255; }
    return r;
  }
  function sha256(dados) { return palavrasParaBytes(sha256De(IV256, dados, 0)); }
  // PBKDF2-HMAC-SHA256 (RFC 8018)
  function pbkdf2(senha, sal, iteracoes, tamanho) {
    var chave = senha.length > 64 ? sha256(senha) : senha;
    var ipad = new Uint8Array(64), opad = new Uint8Array(64), i, j;
    for (i = 0; i < 64; i++) { var k = i < chave.length ? chave[i] : 0; ipad[i] = k ^ 0x36; opad[i] = k ^ 0x5c; }
    // estados depois do bloco ipad/opad (reaproveitados em cada iteração)
    var sIn = new Int32Array(IV256), sOut = new Int32Array(IV256);
    var w = new Int32Array(16);
    for (i = 0; i < 16; i++) w[i] = (ipad[i * 4] << 24) | (ipad[i * 4 + 1] << 16) | (ipad[i * 4 + 2] << 8) | ipad[i * 4 + 3];
    bloco256(sIn, w);
    for (i = 0; i < 16; i++) w[i] = (opad[i * 4] << 24) | (opad[i * 4 + 1] << 16) | (opad[i * 4 + 2] << 8) | opad[i * 4 + 3];
    bloco256(sOut, w);
    var saida = new Uint8Array(tamanho);
    var blocoMsg = new Int32Array(16), H = new Int32Array(8);
    for (var bl = 1, pos = 0; pos < tamanho; bl++) {
      var msg = new Uint8Array(sal.length + 4);
      msg.set(sal);
      msg[sal.length] = bl >>> 24; msg[sal.length + 1] = (bl >>> 16) & 255; msg[sal.length + 2] = (bl >>> 8) & 255; msg[sal.length + 3] = bl & 255;
      var U = sha256De(sOut, palavrasParaBytes(sha256De(sIn, msg, 64)), 64);
      var T = new Int32Array(U);
      for (j = 1; j < iteracoes; j++) {
        // HMAC de 32 bytes: um bloco só (32 bytes + 0x80 + tamanho de 96 bytes = 768 bits)
        for (i = 0; i < 8; i++) blocoMsg[i] = U[i];
        blocoMsg[8] = 0x80000000 | 0; for (i = 9; i < 15; i++) blocoMsg[i] = 0; blocoMsg[15] = 768;
        H.set(sIn); bloco256(H, blocoMsg);
        for (i = 0; i < 8; i++) blocoMsg[i] = H[i];
        H.set(sOut); bloco256(H, blocoMsg);
        for (i = 0; i < 8; i++) { U[i] = H[i]; T[i] ^= H[i]; }
      }
      var tb = palavrasParaBytes(T);
      for (i = 0; i < 32 && pos < tamanho; i++) saida[pos++] = tb[i];
    }
    return saida;
  }
  function paraBytes(d) {
    if (d instanceof Uint8Array) return d;
    if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    return new Uint8Array(d);
  }
  var subtleLocal = {
    digest: function (alg, dados) {
      return Promise.resolve().then(function () {
        if (String(alg && alg.name || alg).toUpperCase() !== 'SHA-256') throw new Error('só SHA-256');
        return sha256(paraBytes(dados)).buffer;
      });
    },
    importKey: function (_formato, dados) { return Promise.resolve({ __bytes: new Uint8Array(paraBytes(dados)) }); },
    deriveBits: function (p, chave, bits) {
      return Promise.resolve().then(function () {
        if (String(p.name).toUpperCase() !== 'PBKDF2' || String(p.hash && p.hash.name || p.hash).toUpperCase() !== 'SHA-256') throw new Error('só PBKDF2-SHA-256');
        return pbkdf2(chave.__bytes, paraBytes(p.salt), p.iterations, bits / 8).buffer;
      });
    }
  };
  if (G.crypto && !G.crypto.subtle) {
    try { Object.defineProperty(G.crypto, 'subtle', { value: subtleLocal, configurable: true }); } catch (e) { console.warn('crypto.subtle indisponível:', e); }
  }

  /* -------------------------------------------------------------- global */
  var fsPadrao = null, authPadrao = null;
  var firebase = {
    __local: true,
    SDK_VERSION: 'local',
    apps: [],
    initializeApp: function (c) { var app = { name: '[DEFAULT]', options: c || {} }; if (!firebase.apps.length) firebase.apps.push(app); return app; },
    app: function () { return firebase.apps[0] || firebase.initializeApp({}); },
    firestore: function () { return fsPadrao || (fsPadrao = new Firestore()); },
    auth: function () { return authPadrao || (authPadrao = new Auth()); },
    // Node/testes: aponta para outro servidor e cria instâncias com cabeçalhos próprios
    __configurar: function (o) { cfg.base = (o && o.base) || ''; cfg.cabecalhos = (o && o.cabecalhos) || {}; },
    __novoFirestore: function (o) { return new Firestore(o); },
    __subtleLocal: subtleLocal
  };
  firebase.firestore.FieldValue = FieldValue;
  firebase.firestore.Timestamp = Timestamp;
  firebase.firestore.setLogLevel = function () {};
  firebase.auth.EmailAuthProvider = { PROVIDER_ID: 'password', credential: function (email, senha) { return { providerId: 'password', email: email, senha: senha }; } };
  G.firebase = firebase;
})(typeof window !== 'undefined' ? window : globalThis);
