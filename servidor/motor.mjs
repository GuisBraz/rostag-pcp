/* ---------------------------------------------------------------------------
   Motor do banco local — faz o papel do Firestore:
     ler        um documento (confere a regra "get")
     consultar  uma coleção com filtros/ordem/limite (regra "list")
     gravar     um lote atômico (set, set merge, update, delete), com as
                condições de uma transação (versão de cada documento lido)
     ouvir      leitura ao vivo: quem está com a tela aberta recebe as
                mudanças pela conexão de eventos (SSE)

   Toda leitura e gravação passa por regras.mjs. "ident" é quem pede:
   { uid } logado, { uid: null } sem login, { admin: true } só para
   ferramentas do próprio servidor (backup, testes).
--------------------------------------------------------------------------- */
import { permitido } from './regras.mjs';
import * as V from './valores.mjs';

const MAX_ESCRITAS = 500;
const MAX_DOC_BYTES = 1048576;      // mesmo limite do Firestore (1 MiB)
const ID_FANTASMA = 'x-consulta-x';

export function erro(codigo, mensagem) { const e = new Error(mensagem || codigo); e.codigo = codigo; return e; }

export class Motor {
  constructor(banco, opcoes) {
    this.banco = banco;
    this.log = (opcoes && opcoes.log) || function () {};
    this.clientes = new Map();   // id -> { id, ident, enviar(evento, dados), alvos: Map }
  }

  /* -------------------------------------------------------- permissões */
  _dados(caminho) { const r = this.banco.ler(caminho); return r ? r.dados : null; }
  _ctx(ident, r, d, depois) {
    const self = this;
    const get = (c) => (c ? self._dados(c) : null);
    const getDepois = depois ? (c) => (c && depois.has(c) ? depois.get(c) : get(c)) : get;
    return {
      uid: ident.uid || null, agora: depois && depois.agora ? depois.agora : Date.now(), r, d,
      get, existe: (c) => get(c) !== null,
      getDepois, existeDepois: (c) => getDepois(c) !== null
    };
  }
  _pode(ident, op, caminho, r, d, depois) {
    if (ident.admin) return true;
    return permitido(op, caminho, this._ctx(ident, r, d, depois));
  }

  /* ----------------------------------------------------------- leitura */
  ler(ident, caminho) {
    if (!V.caminhoDoc(caminho)) throw erro('invalid-argument', 'caminho de documento inválido');
    const reg = this.banco.ler(caminho);
    if (!this._pode(ident, 'get', caminho, reg ? reg.dados : null, null)) throw erro('permission-denied', 'sem permissão para ler ' + caminho);
    return reg ? { existe: true, dados: reg.dados, versao: reg.versao } : { existe: false, dados: null, versao: 0 };
  }

  consultar(ident, q) {
    const colecao = q && q.colecao;
    if (!V.caminhoColecao(colecao)) throw erro('invalid-argument', 'caminho de coleção inválido');
    const filtros = Array.isArray(q.filtros) ? q.filtros : [];
    const ordem = Array.isArray(q.ordem) ? q.ordem : [];
    if (filtros.length > 30 || ordem.length > 10) throw erro('invalid-argument', 'consulta grande demais');

    // A consulta só passa se a regra liberar qualquer documento que ela
    // possa trazer (como no Firestore): primeiro um documento "fantasma"
    // com só os campos fixados pelos filtros de igualdade...
    if (!ident.admin) {
      const fantasma = {};
      filtros.forEach(function (f) {
        if (f.op !== '==') return;
        const partes = String(f.campo).split('.');
        let alvo = fantasma;
        for (let i = 0; i < partes.length - 1; i++) { alvo[partes[i]] = alvo[partes[i]] || {}; alvo = alvo[partes[i]]; }
        alvo[partes[partes.length - 1]] = f.valor;
      });
      if (!this._pode(ident, 'list', colecao + '/' + ID_FANTASMA, fantasma, null)) throw erro('permission-denied', 'sem permissão para consultar ' + colecao);
    }
    let docs = this.banco.listar(colecao).map(function ([caminho, reg]) {
      return { id: caminho.slice(colecao.length + 1), caminho, dados: reg.dados, versao: reg.versao };
    }).filter(function (d) { return filtros.every(function (f) { return V.confereFiltro(d.dados, f); }); });
    // ...e depois cada documento de verdade.
    if (!ident.admin) {
      for (const d of docs) {
        if (!this._pode(ident, 'list', d.caminho, d.dados, null)) throw erro('permission-denied', 'sem permissão para consultar ' + colecao);
      }
    }
    // orderBy deixa de fora quem não tem o campo; desempate pelo id
    ordem.forEach(function (o) { docs = docs.filter(function (d) { return V.campo(d.dados, o.campo) !== undefined; }); });
    docs.sort(function (a, b) {
      for (const o of ordem) {
        const c = V.comparar(V.campo(a.dados, o.campo), V.campo(b.dados, o.campo));
        if (c) return o.dir === 'desc' ? -c : c;
      }
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    if (Number.isInteger(q.limite) && q.limite >= 0) docs = docs.slice(0, q.limite);
    if (Number.isInteger(q.limiteFim) && q.limiteFim >= 0) docs = docs.slice(Math.max(0, docs.length - q.limiteFim));
    return docs.map(function (d) { return { id: d.id, dados: d.dados, versao: d.versao }; });
  }

  /* ---------------------------------------------------------- gravação */
  gravar(ident, pedido) {
    const escritas = (pedido && pedido.escritas) || [];
    const condicoes = (pedido && pedido.condicoes) || [];
    if (!Array.isArray(escritas) || escritas.length > MAX_ESCRITAS) throw erro('invalid-argument', 'lote inválido ou com mais de ' + MAX_ESCRITAS + ' operações');
    if (!ident.admin && !ident.uid && escritas.length) throw erro('permission-denied', 'é preciso entrar');
    // transação: o que foi lido não pode ter mudado
    for (const c of condicoes) {
      if (!V.caminhoDoc(c.caminho)) throw erro('invalid-argument', 'caminho inválido');
      const atual = this.banco.ler(c.caminho);
      if ((atual ? atual.versao : 0) !== c.versao) throw erro('aborted', 'o documento mudou durante a transação');
    }
    const agora = Date.now();
    const depois = new Map();
    depois.agora = agora;
    const faltando = [];   // update em documento que não existe: a regra decide antes (como no Firestore)
    for (const e of escritas) {
      if (!e || !V.caminhoDoc(e.caminho)) throw erro('invalid-argument', 'caminho de documento inválido');
      const antes = depois.has(e.caminho) ? depois.get(e.caminho) : this._dados(e.caminho);
      let novo;
      if (e.tipo === 'set') novo = V.aplicarSet(antes, e.dados, agora);
      else if (e.tipo === 'merge') novo = V.aplicarMerge(antes, e.dados, agora);
      else if (e.tipo === 'update') {
        if (antes === null) faltando.push(e.caminho);
        novo = V.aplicarUpdate(antes || {}, e.dados, agora);
      } else if (e.tipo === 'delete') novo = null;
      else throw erro('invalid-argument', 'operação desconhecida');
      if (novo !== null && Buffer.byteLength(JSON.stringify(novo)) > MAX_DOC_BYTES) throw erro('invalid-argument', 'documento maior que 1 MiB: ' + e.caminho);
      depois.set(e.caminho, novo);
    }
    // regra de cada documento com o estado final do lote (getAfter enxerga o lote inteiro)
    for (const [caminho, d] of depois) {
      const r = this._dados(caminho);
      const op = d === null ? 'delete' : (r === null && faltando.indexOf(caminho) < 0 ? 'create' : 'update');
      if (!this._pode(ident, op, caminho, r, d, depois)) throw erro('permission-denied', 'sem permissão: ' + op + ' ' + caminho);
    }
    if (faltando.length) throw erro('not-found', 'documento não existe: ' + faltando[0]);
    const mudancas = [];
    for (const [caminho, dados] of depois) {
      if (dados === null && this._dados(caminho) === null) continue;
      mudancas.push({ caminho, dados });
    }
    if (!mudancas.length) return { versao: this.banco.versao };
    const versao = this.banco.gravarLote(mudancas);
    this._avisar(mudancas.map(function (m) { return m.caminho; }));
    return { versao };
  }

  /* --------------------------------------------------------- ao vivo */
  conectar(id, ident, enviar) {
    const cli = { id, ident, enviar, alvos: new Map() };
    this.clientes.set(id, cli);
    return cli;
  }
  desconectar(id) { this.clientes.delete(id); }
  // sessão encerrada (sair, trocar senha, apagar conta): derruba quem usava
  derrubarSessao(sessaoHash) {
    for (const [id, cli] of this.clientes) {
      if (cli.ident.sessao === sessaoHash) { try { cli.enviar('fim', {}); } catch (e) { /* já fechou */ } this.clientes.delete(id); }
    }
  }
  clientesConectados() { return this.clientes.size; }

  ouvir(clienteId, ident, alvoId, spec) {
    const cli = this.clientes.get(clienteId);
    if (!cli) throw erro('not-found', 'conexão de eventos não encontrada');
    if ((cli.ident.uid || null) !== (ident.uid || null)) throw erro('permission-denied', 'conexão de outra sessão');
    if (typeof alvoId !== 'string' || !alvoId || alvoId.length > 64) throw erro('invalid-argument', 'id de escuta inválido');
    if (cli.alvos.size >= 200 && !cli.alvos.has(alvoId)) throw erro('resource-exhausted', 'escutas demais nesta aba');
    let alvo;
    if (spec && spec.doc) {
      if (!V.caminhoDoc(spec.doc)) throw erro('invalid-argument', 'caminho inválido');
      alvo = { tipo: 'doc', caminho: spec.doc, versao: -1 };
    } else if (spec && spec.consulta) {
      if (!V.caminhoColecao(spec.consulta.colecao)) throw erro('invalid-argument', 'caminho inválido');
      alvo = { tipo: 'consulta', consulta: spec.consulta, caminho: spec.consulta.colecao, enviados: new Map(), ordem: '' };
    } else throw erro('invalid-argument', 'escuta sem alvo');
    cli.alvos.set(alvoId, alvo);
    this._avaliar(cli, alvoId, alvo, true);
  }
  parar(clienteId, alvoId) {
    const cli = this.clientes.get(clienteId);
    if (cli) cli.alvos.delete(alvoId);
  }

  _avaliar(cli, alvoId, alvo, inicial) {
    try {
      if (alvo.tipo === 'doc') {
        const r = this.ler(cli.ident, alvo.caminho);
        if (!inicial && r.versao === alvo.versao) return;
        alvo.versao = r.versao;
        cli.enviar('snap', { alvo: alvoId, doc: r });
        return;
      }
      const docs = this.consultar(cli.ident, alvo.consulta);
      const vistos = new Set();
      const mudaram = [];
      for (const d of docs) {
        vistos.add(d.id);
        if (alvo.enviados.get(d.id) !== d.versao) mudaram.push(d);
      }
      const removidos = [];
      for (const id of alvo.enviados.keys()) if (!vistos.has(id)) removidos.push(id);
      const ordem = docs.map(function (d) { return d.id; }).join('\u0000');
      if (!inicial && !mudaram.length && !removidos.length && ordem === alvo.ordem) return;
      alvo.ordem = ordem;
      mudaram.forEach(function (d) { alvo.enviados.set(d.id, d.versao); });
      removidos.forEach(function (id) { alvo.enviados.delete(id); });
      cli.enviar('snap', { alvo: alvoId, docs: mudaram, removidos, ordem: docs.map(function (d) { return d.id; }), inicial: !!inicial });
    } catch (e) {
      cli.alvos.delete(alvoId);
      cli.enviar('erro', { alvo: alvoId, codigo: e.codigo || 'internal' });
      if (!e.codigo) this.log('erro', 'escuta falhou: ' + (e && e.stack || e));
    }
  }

  // Quem precisa ser reavaliado depois de uma gravação: o próprio documento,
  // as consultas da coleção dele e, quando muda permissão (equipe, membros,
  // projeto), as escutas que dependem disso.
  _avisar(caminhos) {
    const gatilhos = caminhos.map(function (c) {
      const g = { caminho: c, colecao: V.colecaoDe(c), prefixos: [], exatos: [], colecoes: [] };
      let m = /^equipes\/([^/]+)(\/membros\/[^/]+)?$/.exec(c);
      if (m) g.prefixos.push('equipes/' + m[1] + '/');
      m = /^equipes\/([^/]+)\/projetos\/([^/]+)$/.exec(c);
      if (m) {
        g.prefixos.push(c + '/');
        g.exatos.push('equipes/' + m[1] + '/comerciaisValores/' + m[2]);
        g.colecoes.push('equipes/' + m[1] + '/comerciaisValores');
      }
      return g;
    });
    for (const cli of this.clientes.values()) {
      for (const [alvoId, alvo] of Array.from(cli.alvos)) {
        const afetado = gatilhos.some(function (g) {
          if (alvo.tipo === 'doc' ? alvo.caminho === g.caminho : alvo.caminho === g.colecao) return true;
          if (g.prefixos.some(function (p) { return (alvo.caminho + '/').startsWith(p); })) return true;
          if (alvo.tipo === 'doc' && g.exatos.indexOf(alvo.caminho) >= 0) return true;
          return alvo.tipo === 'consulta' && g.colecoes.indexOf(alvo.caminho) >= 0;
        });
        if (afetado && cli.alvos.has(alvoId)) this._avaliar(cli, alvoId, alvo, false);
      }
    }
  }
}
