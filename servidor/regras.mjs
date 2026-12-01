/* ---------------------------------------------------------------------------
   Regras de acesso do banco local — tradução fiel do firestore.rules.

   Cada bloco "match" virou uma entrada de REGRAS com as mesmas condições.
   Convenção: um campo ou documento que não existe vale `undefined`, que no
   Firestore seria "erro" — e erro nunca libera nada. Por isso as
   comparações usam eq()/em(), que dão false quando um dos lados é undefined.
   Quando mudar uma regra aqui, mude também no firestore.rules (enquanto o
   site do GitHub Pages existir) e rode os testes das regras.
--------------------------------------------------------------------------- */
import { igual, ehTs, ehMapa, tsMs } from './valores.mjs';

const PAPEIS = ['gerente_pcp', 'gp', 'tecnico', 'prog_usinagem', 'prog_caldeiraria', 'cq'];
const DIA = 86400000;

/* ------------------------------------------------------------ primitivas */
const tem = (o, k) => ehMapa(o) && Object.prototype.hasOwnProperty.call(o, k);
// campo obrigatório: undefined (erro) se o mapa ou o campo não existem
const v = (o, k) => (tem(o, k) ? o[k] : undefined);
// .get(k, padrão): padrão se o campo não existe; undefined (erro) se o mapa não existe
const pega = (o, k, padrao) => (ehMapa(o) ? (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : padrao) : undefined);
const eq = (a, b) => a !== undefined && b !== undefined && igual(a, b);
const dif = (a, b) => a !== undefined && b !== undefined && !igual(a, b);
const em = (x, lista) => x !== undefined && lista.some((y) => igual(x, y));
const str = (x) => typeof x === 'string';
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const int = (x) => Number.isInteger(x);
const bool = (x) => typeof x === 'boolean';
const lista = (x) => Array.isArray(x);
const mapa = (x) => ehMapa(x);
function tam(x) {
  if (str(x)) return Array.from(x).length;
  if (lista(x)) return x.length;
  if (mapa(x)) return Object.keys(x).length;
  if (x instanceof Set) return x.size;
  return NaN;
}
const chaves = (o) => new Set(mapa(o) ? Object.keys(o) : []);
function alteradas(d, r) {
  const k = new Set();
  const a = mapa(d) ? d : {}, b = mapa(r) ? r : {};
  for (const c of new Set(Object.keys(a).concat(Object.keys(b)))) {
    if (!tem(a, c) || !tem(b, c) || !igual(a[c], b[c])) k.add(c);
  }
  return k;
}
const soTem = (conj, permitidas) => [...conj].every((c) => permitidas.includes(c));
// id válido para montar caminho (equivale ao $(var) das regras)
const idOk = (x) => typeof x === 'string' && x.length > 0 && x.indexOf('/') < 0 && x !== '.' && x !== '..';
function doc(...partes) { return partes.every(idOk) ? partes.join('/') : null; }

/* -------------------------------------------------------- ajudas por pedido */
function ajudas(c) {
  const eu = c.uid != null ? c.uid : undefined;
  const logado = eu !== undefined;
  const memo = new Map();
  const lembrar = (chave, fn) => { if (!memo.has(chave)) memo.set(chave, fn()); return memo.get(chave); };

  const membroDe = (E) => lembrar('m' + E, () => logado && c.existe(doc('equipes', E, 'membros', eu)));
  const papelEm = (E) => v(c.get(doc('equipes', E, 'membros', eu)), 'papel');
  const souCoordDe = (E) => logado && c.existe(doc('equipes', E)) && eq(v(c.get(doc('equipes', E)), 'coordenadorUid'), eu);
  const equipeMigrada = (E) => eq(pega(c.get(doc('equipes', E)), 'papeisMigrados', false), true);
  const souGerenteDe = (E) => lembrar('g' + E, () => membroDe(E) && (eq(papelEm(E), 'gerente_pcp') || (souCoordDe(E) && !equipeMigrada(E))));
  const souPapel = (E, papel) => membroDe(E) && eq(papelEm(E), papel);
  const souTecnicoDe = (E) => membroDe(E) && em(papelEm(E), ['tecnico', 'planejador']);
  const projeto = (E, P) => c.get(doc('equipes', E, 'projetos', P));
  const souGpDoProjeto = (E, P) => souPapel(E, 'gp') && c.existe(doc('equipes', E, 'projetos', P))
    && eq(pega(projeto(E, P), 'gpUid', null), eu);
  const vejoProjeto = (E, p) => souGerenteDe(E)
    || (souPapel(E, 'gp') && eq(pega(p, 'gpUid', null), eu))
    || (souTecnicoDe(E) && eq(pega(p, 'responsavelUid', null), eu));
  function convitePraMim(E, papelAlvo) {
    const d = c.d, vc = v(d, 'viaConvite');
    if (!str(vc)) return false;
    const conv = c.get(doc('convites', vc));
    return eq(v(conv, 'equipeId'), E) && eq(v(conv, 'usadoPor'), eu) && eq(v(d, 'papel'), papelAlvo) && eq(papelAlvo, v(conv, 'papel'));
  }
  function senhaConfere(E, papelAlvo) {
    const entrada = doc('equipeSegredos', E, 'entradas', eu), segredo = doc('equipeSegredos', E);
    if (!em(papelAlvo, ['tecnico', 'planejador']) || !c.existeDepois(entrada)) return false;
    const h = v(c.getDepois(entrada), 'senhaHash');
    if (!str(h)) return false;
    if (c.existe(segredo)) return eq(h, v(c.get(segredo), 'senhaHash'));
    return eq(h, pega(c.get(doc('equipes', E)), 'senhaHash', null));
  }
  return { eu, logado, membroDe, papelEm, souCoordDe, equipeMigrada, souGerenteDe, souPapel, souTecnicoDe,
    projeto, souGpDoProjeto, vejoProjeto, convitePraMim, senhaConfere };
}

/* ----------------------------------------------------------------- regras */
// Cada função recebe (c, p, h): c = contexto do pedido (c.r = documento atual,
// c.d = documento depois da gravação), p = parâmetros do caminho, h = ajudas.
const dono = (c, p, h) => h.logado && eq(h.eu, p.uid);

const REGRAS = [
  ['usuarios/{uid}', {
    get: dono,
    create: (c, p, h) => dono(c, p, h) && eq(v(c.d, 'equipesCriadas'), 0),
    update: (c, p, h) => {
      if (!dono(c, p, h)) return false;
      const k = alteradas(c.d, c.r);
      return (soTem(k, ['nome', 'tema', 'idioma', 'alerta', 'alertaTarefa', 'fimDeSemana', 'equipePrincipal'])
          && (eq(pega(c.d, 'equipePrincipal', null), null) || (str(v(c.d, 'equipePrincipal')) && tam(c.d.equipePrincipal) <= 128)))
        || (soTem(k, ['equipesCriadas']) && eq(v(c.d, 'equipesCriadas'), pega(c.r, 'equipesCriadas', 0) + 1));
    },
    delete: dono
  }],
  ['usuarios/{uid}/minhasEquipes/{equipeId}', {
    read: dono,
    create: (c, p, h) => dono(c, p, h) && indiceOk(c) && (
      (h.souCoordDe(p.equipeId) && em(v(c.d, 'papel'), ['gerente_pcp', 'gp']))
      || h.convitePraMim(p.equipeId, v(c.d, 'papel'))
      || (em(v(c.d, 'papel'), ['tecnico', 'planejador']) && h.souTecnicoDe(p.equipeId))),
    update: (c, p, h) => dono(c, p, h) && indiceOk(c),
    delete: dono
  }],
  ['usuarios/{uid}/alertas/{chave}', {
    read: dono,
    delete: dono,
    create: (c, p, h) => dono(c, p, h)
      && soTem(chaves(c.d), ['semana', 'equipeId', 'alertaId', 'criadoEm', 'lidaEm'])
      && str(v(c.d, 'semana')) && str(v(c.d, 'alertaId')) && tam(c.d.alertaId) <= 200,
    update: (c, p, h) => dono(c, p, h) && soTem(alteradas(c.d, c.r), ['lidaEm'])
  }],

  ['equipeNomes/{nomeHash}', {
    get: (c, p, h) => h.logado,
    create: (c, p, h) => h.logado
      && soTem(chaves(c.d), ['equipeId', 'sal']) && str(v(c.d, 'equipeId')) && str(v(c.d, 'sal'))
      && eq(v(c.get(doc('equipes', c.d.equipeId)), 'criadoPorUid'), h.eu),
    update: (c, p, h) => h.souGerenteDe(v(c.r, 'equipeId'))
      && soTem(alteradas(c.d, c.r), ['sal']) && str(v(c.d, 'sal')),
    delete: () => false
  }],
  ['equipeSegredos/{equipeId}', {
    read: () => false,
    create: segredoOk,
    update: segredoOk,
    delete: () => false
  }],
  ['equipeSegredos/{equipeId}/entradas/{uid}', {
    read: () => false,
    create: entradaOk,
    update: entradaOk,
    delete: dono
  }],

  ['equipes/{equipeId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => {
      const perfil = doc('usuarios', h.eu);
      const antes = pega(c.get(perfil), 'equipesCriadas', 0);
      return h.logado && eq(v(c.d, 'coordenadorUid'), h.eu) && eq(v(c.d, 'criadoPorUid'), h.eu)
        && !tem(c.d, 'senhaHash')
        && c.existeDepois(doc('equipeSegredos', p.equipeId))
        && antes < 3
        && eq(pega(c.getDepois(perfil), 'equipesCriadas', 0), antes + 1);
    },
    update: (c, p, h) => {
      if (!h.souGerenteDe(p.equipeId)) return false;
      const k = alteradas(c.d, c.r);
      return (soTem(k, ['papeisMigrados']) && eq(v(c.d, 'papeisMigrados'), true))
        || (soTem(k, ['senhaHash']) && !tem(c.d, 'senhaHash'));
    },
    delete: () => false
  }],
  ['equipes/{equipeId}/membros/{uid}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => h.logado && eq(h.eu, p.uid) && (
      (h.souCoordDe(p.equipeId) && em(v(c.d, 'papel'), ['gerente_pcp', 'gp']))
      || h.convitePraMim(p.equipeId, v(c.d, 'papel'))
      || h.senhaConfere(p.equipeId, v(c.d, 'papel'))),
    update: (c, p, h) => {
      const E = p.equipeId, k = alteradas(c.d, c.r);
      return (h.souGerenteDe(E) && soTem(k, ['papel']) && em(v(c.d, 'papel'), PAPEIS)
          && (dif(p.uid, h.eu) || (h.souCoordDe(E) && !h.equipeMigrada(E) && eq(v(c.d, 'papel'), 'gerente_pcp'))))
        || (h.logado && eq(h.eu, p.uid) && soTem(k, ['nome']) && str(v(c.d, 'nome')) && tam(c.d.nome) <= 60);
    },
    delete: (c, p, h) => (h.souGerenteDe(p.equipeId) && dif(p.uid, h.eu))
      || (h.logado && eq(h.eu, p.uid) && !h.souGerenteDe(p.equipeId))
  }],

  ['equipes/{equipeId}/projetos/{projetoId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => h.souGerenteDe(p.equipeId)
      || (h.souPapel(p.equipeId, 'gp') && eq(v(c.d, 'gpUid'), h.eu)
        && em(pega(c.d, 'status', 'ativo'), ['ativo', 'concluido'])
        && eq(pega(c.d, 'pedido', null), null)),
    update: (c, p, h) => {
      const E = p.equipeId, d = c.d, r = c.r;
      if (h.souGerenteDe(E)) return true;
      if (h.souPapel(E, 'gp') && eq(pega(r, 'gpUid', null), h.eu) && eq(pega(d, 'gpUid', null), h.eu)) {
        const statusOk = eq(pega(d, 'status', 'ativo'), pega(r, 'status', 'ativo')) || em(pega(d, 'status', 'ativo'), ['ativo', 'concluido']);
        const ped = pega(d, 'pedido', null);
        const pedidoOk = eq(ped, pega(r, 'pedido', null)) || eq(ped, null)
          || (em(v(ped, 'tipo'), ['paralisar', 'cancelar']) && eq(v(ped, 'porUid'), h.eu)
            && str(v(ped, 'motivo')) && tam(ped.motivo) > 0 && tam(ped.motivo) <= 200);
        if (statusOk && pedidoOk) return true;
      }
      if (h.souTecnicoDe(E) && eq(pega(r, 'responsavelUid', null), h.eu)) {
        const log = pega(d, 'checklistLog', []), bom = pega(d, 'bom', null);
        return soTem(alteradas(d, r), ['checklist', 'bom', 'checklistLog'])
          && lista(log) && tam(log) <= 200
          && (eq(bom, null) || (mapa(bom) && lista(pega(bom, 'linhas', [])) && tam(pega(bom, 'linhas', [])) <= 1500));
      }
      return false;
    },
    delete: (c, p, h) => h.souGerenteDe(p.equipeId)
      || (h.souPapel(p.equipeId, 'gp') && eq(pega(c.r, 'gpUid', null), h.eu))
  }],
  ['equipes/{equipeId}/projetos/{projetoId}/chat/{msgId}', {
    read: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId)),
    create: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId))
      && eq(v(c.d, 'autorUid'), h.eu)
      && soTem(chaves(c.d), ['autorUid', 'autorNome', 'texto', 'criadoEm'])
      && str(v(c.d, 'texto')) && tam(c.d.texto) > 0 && tam(c.d.texto) <= 2000,
    update: () => false,
    delete: (c, p, h) => h.souGerenteDe(p.equipeId) || h.souGpDoProjeto(p.equipeId, p.projetoId)
  }],

  ['equipes/{equipeId}/ops/{opId}', {
    read: (c, p, h) => {
      const E = p.equipeId, r = c.r;
      return h.souGerenteDe(E) || h.souPapel(E, 'cq')
        || (h.souPapel(E, 'prog_usinagem') && eq(v(r, 'area'), 'usinagem'))
        || (h.souPapel(E, 'prog_caldeiraria') && eq(v(r, 'area'), 'caldeiraria'))
        || (h.souPapel(E, 'gp') && eq(v(r, 'gpUid'), h.eu))
        || (h.souTecnicoDe(E) && eq(v(r, 'tecnicoUid'), h.eu));
    },
    create: opCriarOk,
    update: (c, p, h) => h.membroDe(p.equipeId) && opAtualizarOk(c, p, h),
    delete: (c, p, h) => {
      const E = p.equipeId, r = c.r;
      return h.souGerenteDe(E)
        || (h.souPapel(E, 'gp') && eq(pega(h.projeto(E, v(r, 'projetoId')), 'gpUid', null), h.eu))
        || (h.souTecnicoDe(E) && eq(v(r, 'tecnicoUid'), h.eu) && eq(v(r, 'status'), 'aberta'));
    }
  }],

  ['equipes/{equipeId}/rncs/{rncId}', {
    read: (c, p, h) => {
      const E = p.equipeId, r = c.r;
      return h.souGerenteDe(E) || h.souPapel(E, 'cq')
        || (h.souPapel(E, 'gp') && eq(v(r, 'gpUid'), h.eu))
        || (h.souTecnicoDe(E) && eq(v(r, 'tecnicoUid'), h.eu))
        || (h.souPapel(E, 'prog_usinagem') && eq(v(r, 'area'), 'usinagem'))
        || (h.souPapel(E, 'prog_caldeiraria') && eq(v(r, 'area'), 'caldeiraria'));
    },
    create: (c, p, h) => {
      const E = p.equipeId, d = c.d;
      if (!h.souPapel(E, 'cq')) return false;
      if (!soTem(chaves(d), CAMPOS_RNC.concat(['opId', 'projetoId', 'area', 'gpUid', 'tecnicoUid', 'criadoPorUid', 'criadoPorNome', 'criadoEm']))) return false;
      if (!rncTextosOk(d) || !eq(v(d, 'criadoPorUid'), h.eu) || !str(v(d, 'opId'))) return false;
      const op = doc('equipes', E, 'ops', d.opId);
      const antes = c.get(op);
      return em(v(antes, 'status'), ['aberta', 'retrabalho', 'rnc'])
        && eq(v(c.getDepois(op), 'rncAtualId'), p.rncId)
        && eq(v(d, 'projetoId'), v(antes, 'projetoId'))
        && eq(v(d, 'gpUid'), v(antes, 'gpUid'))
        && eq(v(d, 'tecnicoUid'), v(antes, 'tecnicoUid'));
    },
    update: (c, p, h) => {
      const E = p.equipeId, d = c.d, r = c.r, k = alteradas(d, r);
      if (h.souPapel(E, 'cq') && soTem(k, CAMPOS_RNC) && rncTextosOk(d)) return true;
      // disposição: Gerência, o GP ou o técnico do projeto — uma vez, quem der primeiro
      return (h.souGerenteDe(E)
          || (h.souPapel(E, 'gp') && eq(v(r, 'gpUid'), h.eu))
          || (h.souTecnicoDe(E) && eq(v(r, 'tecnicoUid'), h.eu)))
        && eq(v(r, 'situacao'), 'aberta')
        && eq(pega(r, 'disposicao', ''), '')
        && soTem(k, ['disposicao', 'dispResponsavel', 'dispData', 'atualizadoEm'])
        && str(v(d, 'disposicao')) && tam(d.disposicao) > 0 && tam(d.disposicao) <= 3000
        && str(v(d, 'dispResponsavel')) && tam(d.dispResponsavel) <= 60
        && str(v(d, 'dispData')) && tam(d.dispData) <= 10;
    },
    delete: (c, p, h) => (h.souGerenteDe(p.equipeId) || h.souGpDoProjeto(p.equipeId, v(c.r, 'projetoId')))
      && str(v(c.r, 'opId')) && !c.existe(doc('equipes', p.equipeId, 'ops', c.r.opId))
  }],

  ['equipes/{equipeId}/maquinas/{maquinaId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: maquinaOk,
    update: maquinaOk,
    delete: (c, p, h) => areaMaqOk(h, p.equipeId, pega(c.r, 'area', 'usinagem'))
  }],
  ['equipes/{equipeId}/terceirizadas/{tercId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: tercOk,
    update: tercOk,
    delete: (c, p, h) => h.souPapel(p.equipeId, 'prog_caldeiraria') || h.souGerenteDe(p.equipeId)
  }],
  ['equipes/{equipeId}/avanco/{projetoId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: avancoOk,
    update: avancoOk,
    delete: (c, p, h) => {
      const E = p.equipeId, pr = h.projeto(E, p.projetoId);
      return h.souGerenteDe(E)
        || (h.souPapel(E, 'gp') && eq(pega(pr, 'gpUid', null), h.eu))
        || (h.souTecnicoDe(E) && eq(pega(pr, 'responsavelUid', null), h.eu));
    }
  }],
  ['equipes/{equipeId}/pgms/{pgmId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => pgmDoTecnico(h, p.equipeId, v(c.d, 'projetoId')) && pgmDadosOk(c.d)
      && eq(v(c.d, 'situacao'), null) && eq(v(c.d, 'criadoPorUid'), h.eu),
    update: (c, p, h) => {
      const E = p.equipeId, d = c.d, r = c.r;
      return (pgmDoTecnico(h, E, v(r, 'projetoId')) && eq(pega(r, 'situacao', null), null)
          && pgmDadosOk(d) && eq(v(d, 'situacao'), null) && eq(v(d, 'projetoId'), v(r, 'projetoId')))
        || ((h.souPapel(E, 'prog_caldeiraria') || h.souGerenteDe(E))
          && soTem(alteradas(d, r), ['situacao', 'iniciadoEm', 'cortadoEm', 'porUid', 'atualizadoEm'])
          && em(pega(d, 'situacao', null), [null, 'cortando', 'cortado'])
          && eq(v(d, 'porUid'), h.eu));
    },
    delete: (c, p, h) => (pgmDoTecnico(h, p.equipeId, v(c.r, 'projetoId')) && eq(pega(c.r, 'situacao', null), null))
      || h.souGerenteDe(p.equipeId) || h.souGpDoProjeto(p.equipeId, v(c.r, 'projetoId'))
  }],
  ['equipes/{equipeId}/tarefas/{tarefaId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => (h.souGerenteDe(p.equipeId) || tarefaGp(h, p.equipeId, v(c.d, 'projetoId')))
      && tarefaOk(c.d) && eq(v(c.d, 'status'), 'aberta') && eq(v(c.d, 'criadoPorUid'), h.eu),
    update: (c, p, h) => {
      const E = p.equipeId, d = c.d, r = c.r;
      if ((h.souGerenteDe(E) || (eq(v(r, 'criadoPorUid'), h.eu) && tarefaGp(h, E, v(r, 'projetoId'))))
        && tarefaOk(d) && eq(v(d, 'projetoId'), v(r, 'projetoId')) && eq(v(d, 'criadoPorUid'), v(r, 'criadoPorUid'))) return true;
      // quem recebeu: só conclui
      return h.membroDe(E) && eq(v(r, 'paraUid'), h.eu) && eq(v(r, 'status'), 'aberta')
        && soTem(alteradas(d, r), ['status', 'concluidaEm', 'concluidaPorUid', 'concluidaPorNome', 'obsConclusao', 'atualizadoEm'])
        && eq(v(d, 'status'), 'concluida') && eq(v(d, 'concluidaPorUid'), h.eu)
        && str(v(d, 'obsConclusao')) && tam(d.obsConclusao) <= 1000;
    },
    delete: (c, p, h) => h.souGerenteDe(p.equipeId) || tarefaGp(h, p.equipeId, v(c.r, 'projetoId'))
  }],
  ['equipes/{equipeId}/comerciais/{projetoId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'commessa', 'itens', 'pedidos', 'atualizadoEm', 'porUid'], true),
    update: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'commessa', 'itens', 'pedidos', 'atualizadoEm', 'porUid'], true),
    delete: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId))
  }],
  ['equipes/{equipeId}/servicos/{projetoId}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'commessa', 'itens', 'atualizadoEm', 'porUid'], false),
    update: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'commessa', 'itens', 'atualizadoEm', 'porUid'], false),
    delete: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId))
  }],
  ['equipes/{equipeId}/comerciaisValores/{projetoId}', {
    read: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId)),
    delete: (c, p, h) => h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId)),
    create: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'itens', 'pedidos', 'atualizadoEm', 'porUid'], true),
    update: (c, p, h) => comerciaisOk(c, p, h, ['projetoId', 'itens', 'pedidos', 'atualizadoEm', 'porUid'], true)
  }],
  ['equipes/{equipeId}/config/{doc}', {
    read: (c, p, h) => h.membroDe(p.equipeId),
    create: configOk,
    update: configOk,
    delete: () => false
  }],

  ['convites/{codigo}', {
    get: (c, p, h) => h.logado,
    list: (c, p, h) => h.souGerenteDe(v(c.r, 'equipeId')),
    create: (c, p, h) => h.logado && h.souGerenteDe(v(c.d, 'equipeId'))
      && eq(v(c.d, 'usado'), false) && em(v(c.d, 'papel'), PAPEIS)
      && ehTs(v(c.d, 'emitidoEm')) && tsMs(c.d.emitidoEm) === c.agora,
    update: (c, p, h) => h.logado && eq(v(c.r, 'usado'), false)
      && c.agora < tsMs(v(c.r, 'emitidoEm')) + 7 * DIA
      && soTem(alteradas(c.d, c.r), ['usado', 'usadoPor', 'usadoEm'])
      && eq(v(c.d, 'usado'), true) && eq(v(c.d, 'usadoPor'), h.eu),
    delete: (c, p, h) => h.logado && h.souGerenteDe(v(c.r, 'equipeId'))
  }],
  ['notificacoes/{notifId}', {
    read: (c, p, h) => h.logado && eq(v(c.r, 'paraUid'), h.eu),
    create: (c, p, h) => {
      const d = c.d;
      return h.logado && h.membroDe(v(d, 'equipeId'))
        && soTem(chaves(d), ['paraUid', 'tipo', 'mensagem', 'projetoId', 'equipeId', 'deUid', 'deNome', 'lida', 'criadoEm'])
        && str(v(d, 'paraUid')) && eq(v(d, 'deUid'), h.eu)
        && str(v(d, 'deNome')) && tam(d.deNome) <= 80
        && em(v(d, 'tipo'), ['designacao', 'observacao', 'projetoCriado', 'cronograma', 'datas',
          'designacaoTrocada', 'planilhaOps', 'rnc', 'chat', 'pedido', 'pedidoAprovado', 'pedidoRecusado',
          'opAprovada', 'opFinalizada', 'tarefa', 'tarefaConcluida', 'opReagendada'])
        && str(v(d, 'mensagem')) && tam(d.mensagem) <= 500
        && (eq(v(d, 'projetoId'), null) || str(v(d, 'projetoId')))
        && eq(v(d, 'lida'), false)
        && c.existe(doc('equipes', d.equipeId, 'membros', d.paraUid));
    },
    update: (c, p, h) => h.logado && eq(v(c.r, 'paraUid'), h.eu) && soTem(alteradas(c.d, c.r), ['lida', 'lidaEm']),
    delete: (c, p, h) => h.logado && eq(v(c.r, 'paraUid'), h.eu)
  }],

  // schema antigo (legado): só leitura, só pro antigo coordenador
  ['sistema/coordenador', { read: (c, p, h) => h.logado, write: () => false }],
  ['projetos/{projetoId}', { read: coordAntigo, write: () => false }],
  ['projetos/{projetoId}/chat/{msgId}', { read: coordAntigo, write: () => false }]
];

/* ------------------------------------------------- funções dos blocos */
function indiceOk(c) {
  const nome = pega(c.d, 'nomeEquipe', '');
  return soTem(chaves(c.d), ['papel', 'nomeEquipe', 'entrouEm', 'viaConvite']) && str(nome) && tam(nome) <= 80;
}
function segredoOk(c, p, h) {
  const E = p.equipeId;
  return h.logado
    && ((eq(v(c.getDepois(doc('equipes', E)), 'coordenadorUid'), h.eu) && !c.existe(doc('equipes', E)))
      || h.souGerenteDe(E))
    && soTem(chaves(c.d), ['senhaHash']) && str(v(c.d, 'senhaHash'));
}
function entradaOk(c, p, h) {
  return dono(c, p, h) && soTem(chaves(c.d), ['senhaHash']) && str(v(c.d, 'senhaHash'));
}
function coordAntigo(c, p, h) {
  return h.logado && c.existe('sistema/coordenador') && eq(v(c.get('sistema/coordenador'), 'uid'), h.eu);
}

const CAMPOS_OP = ['projetoId', 'commessa', 'cliente', 'descricaoProjeto', 'gpUid', 'tecnicoUid', 'area', 'numero',
  'desenho', 'posicao', 'rev', 'descricao', 'qtd', 'pesoUnit', 'pesoTotal', 'status',
  'criadoEm', 'criadoPorUid', 'atualizadoEm', 'produto', 'obs', 'marcas',
  'origem', 'operacoes', 'pdfEm', 'pdfPorUid'];
const CAMPOS_DADOS_OP = ['numero', 'desenho', 'posicao', 'rev', 'descricao', 'qtd', 'pesoUnit', 'pesoTotal',
  'commessa', 'cliente', 'descricaoProjeto', 'gpUid', 'tecnicoUid', 'atualizadoEm',
  'produto', 'obs', 'marcas', 'operacoes', 'pdfEm', 'pdfPorUid'];
function opExtrasOk(d) {
  const produto = pega(d, 'produto', ''), obs = pega(d, 'obs', ''), marcas = pega(d, 'marcas', {}), ops = pega(d, 'operacoes', []);
  return str(produto) && tam(produto) <= 40 && str(obs) && tam(obs) <= 300
    && mapa(marcas) && tam(marcas) <= 8 && lista(ops) && tam(ops) <= 60
    && em(pega(d, 'origem', 'planilha'), ['planilha', 'pdf', 'manual', 'protheus']);
}
function designacaoConfere(d, pr) {
  return eq(v(d, 'gpUid'), pega(pr, 'gpUid', null)) && eq(v(d, 'tecnicoUid'), pega(pr, 'responsavelUid', null));
}
function numeroOpOk(d) { return str(v(d, 'numero')) && tam(d.numero) > 0 && tam(d.numero) <= 40; }

function opCriarOk(c, p, h) {
  const E = p.equipeId, d = c.d, pid = v(d, 'projetoId');
  if (!str(pid)) return false;
  const pr = h.projeto(E, pid);
  if (!(designacaoConfere(d, pr) && eq(v(d, 'status'), 'aberta') && numeroOpOk(d)
    && eq(v(d, 'criadoPorUid'), h.eu) && opExtrasOk(d))) return false;
  const tecDoProjeto = h.souTecnicoDe(E) && eq(pega(pr, 'responsavelUid', null), h.eu);
  if ((h.souGerenteDe(E) || tecDoProjeto) && soTem(chaves(d), CAMPOS_OP) && em(v(d, 'area'), ['caldeiraria', 'usinagem'])) return true;
  if (!h.souPapel(E, 'cq') || !soTem(chaves(d), CAMPOS_OP.concat(['origemOpId', 'origemRncId'])) || !str(v(d, 'origemOpId'))) return false;
  const orig = doc('equipes', E, 'ops', d.origemOpId);
  const antes = c.get(orig);
  return em(v(antes, 'status'), ['retrabalho', 'rnc'])
    && eq(v(c.getDepois(orig), 'status'), 'morta')
    && eq(v(antes, 'projetoId'), v(d, 'projetoId'))
    && eq(v(antes, 'area'), v(d, 'area'));
}

function opAtualizarOk(c, p, h) {
  const E = p.equipeId, d = c.d, r = c.r;
  const papel = h.papelEm(E);
  const gerente = eq(papel, 'gerente_pcp') || (h.souCoordDe(E) && !h.equipeMigrada(E));
  const k = alteradas(d, r);
  if (k.size === 0) return false;
  if (eq(papel, 'cq') && (opCqOk(c, h, k, d, r) || opCqDesfazOk(k, d, r))) return true;
  if ((gerente || em(papel, ['prog_usinagem', 'prog_caldeiraria'])) && opProgramacaoOk(h, papel, gerente, k, d, r)) return true;
  if ((gerente || em(papel, ['gp', 'tecnico', 'planejador'])) && opDadosOk(h, E, papel, gerente, k, d, r)) return true;
  return false;
}
function opDadosOk(h, E, papel, gerente, k, d, r) {
  const pr = h.projeto(E, v(r, 'projetoId'));
  const tec = em(papel, ['tecnico', 'planejador']) && eq(pega(pr, 'responsavelUid', null), h.eu);
  const gpDono = eq(papel, 'gp') && eq(pega(pr, 'gpUid', null), h.eu);
  if (!(gerente || tec || gpDono)) return false;
  return (soTem(k, gpDono && !gerente ? ['gpUid', 'tecnicoUid'] : CAMPOS_DADOS_OP)
      && designacaoConfere(d, pr) && opExtrasOk(d) && numeroOpOk(d))
    || (soTem(k, ['destino', 'destinoEm', 'destinoPorUid'])
      && em(v(d, 'destino'), ['expedicao', 'montagem', 'pintura', 'decapagem', 'servicoExterno'])
      && eq(v(d, 'destinoPorUid'), h.eu));
}
function opProgramacaoOk(h, papel, gerente, k, d, r) {
  const usi = eq(v(r, 'area'), 'usinagem') && (gerente || eq(papel, 'prog_usinagem'));
  const cald = eq(v(r, 'area'), 'caldeiraria') && (gerente || eq(papel, 'prog_caldeiraria'));
  const fechadaPeloCq = em(v(r, 'status'), ['aprovada', 'desvio']) && !tem(r, 'encerradaEm');
  if (usi && soTem(k, ['maquinaId', 'horasPrevistas', 'programadoEm', 'programadoPorUid'])
    && (eq(pega(d, 'maquinaId', null), null) || str(v(d, 'maquinaId')))
    && (eq(pega(d, 'horasPrevistas', null), null) || (num(v(d, 'horasPrevistas')) && d.horasPrevistas >= 0 && d.horasPrevistas <= 10000))
    && eq(v(d, 'programadoPorUid'), h.eu)) return true;
  if (cald && soTem(k, ['programacao', 'desprogramadaEm'])) {
    const pg = pega(d, 'programacao', null);
    if (eq(pg, null)) return true;
    if (mapa(pg)
      && soTem(chaves(pg), ['terceirizadaId', 'terceirizada', 'inicio', 'previsaoFim', 'historico', 'em', 'porUid', 'etapas', 'grupo', 'semRecurso'])
      && lista(pega(pg, 'historico', [])) && tam(pega(pg, 'historico', [])) <= 30
      && lista(pega(pg, 'etapas', [])) && tam(pega(pg, 'etapas', [])) <= 12
      && (eq(pega(pg, 'grupo', null), null) || (str(v(pg, 'grupo')) && tam(pg.grupo) <= 40))
      && bool(pega(pg, 'semRecurso', false))
      && str(v(pg, 'terceirizadaId')) && str(v(pg, 'previsaoFim'))
      && eq(v(pg, 'porUid'), h.eu)) return true;
  }
  if (usi && soTem(k, ['horasReais', 'desprogramadaEm'])
    && (eq(pega(d, 'horasReais', null), null) || (num(v(d, 'horasReais')) && d.horasReais >= 0 && d.horasReais <= 10000))) return true;
  if ((usi || cald) && fechadaPeloCq
    && soTem(k, ['encerradaEm', 'encerradaPorUid', 'encerradaPorNome', 'baixadas', 'baixadasEm', 'baixadasPorUid'])
    && str(v(d, 'encerradaEm')) && eq(v(d, 'encerradaPorUid'), h.eu)
    && (!k.has('baixadas') || (int(v(d, 'baixadas')) && d.baixadas >= 1 && eq(v(d, 'baixadasPorUid'), h.eu)))) return true;
  // baixa final do programador de usinagem (recurso Controle de Qualidade / última operação)
  if (usi && eq(v(r, 'status'), 'aberta') && soTem(k, ['status', 'finalizadoPorUid', 'finalizadoPorNome', 'finalizadoEm'])
    && eq(v(d, 'status'), 'aprovada') && eq(v(d, 'finalizadoPorUid'), h.eu) && str(v(d, 'finalizadoEm'))) return true;
  // baixa parcial: só aumenta e não passa da quantidade da OP
  if ((usi || cald) && fechadaPeloCq && soTem(k, ['baixadas', 'baixadasEm', 'baixadasPorUid'])
    && int(v(d, 'baixadas')) && d.baixadas > pega(r, 'baixadas', 0)
    && (!num(pega(r, 'qtd', null)) || r.qtd <= 0 || d.baixadas < r.qtd)
    && str(v(d, 'baixadasEm')) && eq(v(d, 'baixadasPorUid'), h.eu)) return true;
  return false;
}
function opCqOk(c, h, k, d, r) {
  const qtdNc = pega(d, 'qtdNc', 1);
  if (!(em(v(r, 'status'), ['aberta', 'retrabalho', 'rnc'])
    && soTem(k, ['status', 'finalizadoPorUid', 'finalizadoPorNome', 'finalizadoEm',
      'rncAtualId', 'rncNumero', 'retrabalhoDesde', 'mortaEm', 'opNovaId', 'opNovaNumero', 'qtdNc',
      'proximoPasso', 'proximoPassoEm'])
    && em(pega(d, 'proximoPasso', ''), ['', 'usinagem', 'caldeiraria', 'pintura', 'decapagem', 'servicoExterno', 'embarque'])
    && int(qtdNc) && qtdNc >= 1
    && (!num(pega(r, 'qtd', null)) || r.qtd <= 0 || qtdNc <= r.qtd))) return false;
  const E = c.p.equipeId, st = v(d, 'status');
  if ((eq(st, 'aprovada') || (eq(st, 'desvio') && em(v(r, 'status'), ['retrabalho', 'rnc'])))
    && eq(v(d, 'finalizadoPorUid'), h.eu) && str(v(d, 'finalizadoEm'))) return true;
  if (eq(st, 'retrabalho') && str(v(d, 'rncAtualId')) && c.existeDepois(doc('equipes', E, 'rncs', d.rncAtualId))) return true;
  if (eq(st, 'morta') && em(v(r, 'status'), ['retrabalho', 'rnc']) && str(v(d, 'opNovaId'))
    && c.existeDepois(doc('equipes', E, 'ops', d.opNovaId)) && str(v(d, 'mortaEm'))) return true;
  return false;
}
function opCqDesfazOk(k, d, r) {
  return eq(v(r, 'status'), 'aprovada') && eq(pega(r, 'rncAtualId', null), null) && !tem(r, 'encerradaEm')
    && eq(v(d, 'status'), 'aberta')
    && soTem(k, ['status', 'finalizadoPorUid', 'finalizadoPorNome', 'finalizadoEm', 'proximoPasso', 'proximoPassoEm'])
    && !tem(d, 'finalizadoEm') && !tem(d, 'finalizadoPorUid') && !tem(d, 'proximoPasso');
}

const CAMPOS_RNC = ['numero', 'produto', 'desenho', 'rev', 'commessa', 'op', 'qtd', 'tag', 'item', 'setor', 'setorOutros',
  'procedencia', 'descricao', 'inspetor', 'qtdNc', 'data', 'disposicao', 'dispResponsavel', 'dispData',
  'reOp', 'reInspetor', 'reData', 'reResultado', 'reResponsavel', 'observacoes', 'situacao', 'atualizadoEm'];
function rncTextosOk(d) {
  return str(v(d, 'numero')) && tam(d.numero) > 0 && tam(d.numero) <= 30
    && str(v(d, 'descricao')) && tam(d.descricao) > 0 && tam(d.descricao) <= 3000
    && str(v(d, 'disposicao')) && tam(d.disposicao) <= 3000
    && str(v(d, 'observacoes')) && tam(d.observacoes) <= 6000
    && em(v(d, 'situacao'), ['aberta', 'encerrada']);
}

function areaMaqOk(h, E, area) {
  return h.souGerenteDe(E)
    || (eq(area, 'usinagem') && h.souPapel(E, 'prog_usinagem'))
    || (eq(area, 'caldeiraria') && h.souPapel(E, 'prog_caldeiraria'));
}
function maquinaOk(c, p, h) {
  const d = c.d, E = p.equipeId, area = pega(d, 'area', 'usinagem');
  const extras = pega(d, 'extras', {}), tipo = pega(d, 'tipo', ''), fila = pega(d, 'fila', []);
  return areaMaqOk(h, E, area)
    && (c.r === null || areaMaqOk(h, E, pega(c.r, 'area', 'usinagem')))
    && em(area, ['usinagem', 'caldeiraria'])
    && soTem(chaves(d), ['nome', 'horasDia', 'ativa', 'tipo', 'area', 'extensao', 'extras', 'criadoEm', 'atualizadoEm', 'fila', 'recurso', 'calendario'])
    && bool(pega(d, 'recurso', false))
    && (eq(pega(d, 'calendario', null), null) || mapa(v(d, 'calendario')))
    && bool(pega(d, 'extensao', false))
    && mapa(extras) && tam(extras) <= 120
    && str(tipo) && tam(tipo) <= 40
    && lista(fila) && tam(fila) <= 300
    && str(v(d, 'nome')) && tam(d.nome) > 0 && tam(d.nome) <= 60
    && num(v(d, 'horasDia')) && d.horasDia > 0 && d.horasDia <= 24
    && bool(v(d, 'ativa'));
}
function tercOk(c, p, h) {
  const d = c.d;
  return (h.souPapel(p.equipeId, 'prog_caldeiraria') || h.souGerenteDe(p.equipeId))
    && soTem(chaves(d), ['nome', 'ativa', 'criadoEm', 'atualizadoEm'])
    && str(v(d, 'nome')) && tam(d.nome) > 0 && tam(d.nome) <= 60;
}
function avancoOk(c, p, h) {
  const d = c.d, serv = pega(d, 'servicos', []);
  return h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId))
    && soTem(chaves(d), ['projetoId', 'commessa', 'arquivo', 'aba', 'opPintura', 'linhas', 'merges',
      'larguras', 'servicos', 'enviadoEm', 'enviadoPorUid', 'enviadoPorNome'])
    && lista(serv) && tam(serv) <= 300
    && eq(v(d, 'projetoId'), p.projetoId)
    && eq(v(d, 'enviadoPorUid'), h.eu)
    && lista(v(d, 'linhas')) && tam(d.linhas) <= 1500
    && lista(v(d, 'merges')) && tam(d.merges) <= 400
    && lista(v(d, 'larguras')) && tam(d.larguras) <= 60
    && str(v(d, 'arquivo')) && tam(d.arquivo) <= 160
    && str(v(d, 'opPintura')) && tam(d.opPintura) <= 40;
}
function pgmDoTecnico(h, E, pid) {
  return h.souGerenteDe(E) || (h.souTecnicoDe(E) && eq(pega(h.projeto(E, pid), 'responsavelUid', null), h.eu));
}
function pgmDadosOk(d) {
  const chapa = pega(d, 'chapa', ''), maqTexto = pega(d, 'maquinaTexto', '');
  return soTem(chaves(d), ['numero', 'projetoId', 'commessa', 'maquinaTexto', 'maquina', 'tempoMin', 'quantidade', 'horas', 'chapa', 'dimensoes',
    'material', 'peso', 'trabalho', 'data', 'arquivo', 'situacao', 'criadoEm', 'criadoPorUid', 'atualizadoEm', 'iniciadoEm', 'cortadoEm', 'porUid'])
    && str(v(d, 'numero')) && tam(d.numero) > 0 && tam(d.numero) <= 30
    && str(v(d, 'projetoId')) && em(v(d, 'maquina'), ['plasma', 'oxicorte', ''])
    && num(v(d, 'horas')) && d.horas >= 0 && d.horas <= 1000
    && num(v(d, 'quantidade')) && d.quantidade >= 1 && d.quantidade <= 999
    && str(chapa) && tam(chapa) <= 120
    && str(maqTexto) && tam(maqTexto) <= 120;
}
function tarefaGp(h, E, pid) { return h.souPapel(E, 'gp') && eq(pega(h.projeto(E, pid), 'gpUid', null), h.eu); }
function tarefaOk(d) {
  return soTem(chaves(d), ['projetoId', 'commessa', 'titulo', 'descricao', 'paraUid', 'paraNome', 'prazo', 'status',
    'criadoPorUid', 'criadoPorNome', 'criadoEm', 'atualizadoEm',
    'concluidaEm', 'concluidaPorUid', 'concluidaPorNome', 'obsConclusao'])
    && str(v(d, 'titulo')) && tam(d.titulo) > 0 && tam(d.titulo) <= 120
    && str(v(d, 'descricao')) && tam(d.descricao) <= 2000
    && str(v(d, 'paraUid')) && tam(d.paraUid) > 0
    && str(v(d, 'prazo')) && tam(d.prazo) <= 10
    && em(v(d, 'status'), ['aberta', 'concluida'])
    && str(v(d, 'obsConclusao')) && tam(d.obsConclusao) <= 1000;
}
function comerciaisOk(c, p, h, campos, comPedidos) {
  const d = c.d;
  return h.vejoProjeto(p.equipeId, h.projeto(p.equipeId, p.projetoId))
    && soTem(chaves(d), campos)
    && eq(v(d, 'projetoId'), p.projetoId)
    && eq(v(d, 'porUid'), h.eu)
    && mapa(v(d, 'itens')) && tam(d.itens) <= 800
    && (!comPedidos || (mapa(v(d, 'pedidos')) && tam(d.pedidos) <= 200));
}
function configOk(c, p, h) {
  const E = p.equipeId, d = c.d, nome = p.doc;
  const gerente = h.souGerenteDe(E);
  if (nome === 'checklist') {
    return (gerente || h.souPapel(E, 'gp'))
      && soTem(chaves(d), ['itens', 'atualizadoEm', 'porUid', 'porNome'])
      && lista(v(d, 'itens')) && tam(d.itens) > 0 && tam(d.itens) <= 60
      && eq(v(d, 'porUid'), h.eu) && str(v(d, 'atualizadoEm'));
  }
  if (nome === 'recursosCald') {
    return (h.souPapel(E, 'prog_caldeiraria') || gerente)
      && soTem(chaves(d), ['tipos', 'empresas', 'dias', 'extras', 'atualizadoEm', 'atualizadoPorUid'])
      && lista(v(d, 'tipos')) && tam(d.tipos) <= 12
      && lista(v(d, 'empresas')) && tam(d.empresas) <= 20
      && lista(v(d, 'dias')) && tam(d.dias) === 7
      && mapa(v(d, 'extras')) && tam(d.extras) <= 120
      && eq(v(d, 'atualizadoPorUid'), h.eu);
  }
  if (nome === 'calendario') {
    const antesCald = c.r === null ? null : pega(c.r, 'caldeiraria', null);
    const antesUsi = c.r === null ? null : pega(c.r, 'usinagem', null);
    return soTem(chaves(d), ['usinagem', 'caldeiraria', 'atualizadoEm', 'atualizadoPorUid'])
      && eq(v(d, 'atualizadoPorUid'), h.eu)
      && (gerente
        || (h.souPapel(E, 'prog_usinagem') && eq(pega(d, 'caldeiraria', null), antesCald))
        || (h.souPapel(E, 'prog_caldeiraria') && eq(pega(d, 'usinagem', null), antesUsi)));
  }
  if (nome === 'setores') {
    return (h.souPapel(E, 'prog_usinagem') || h.souPapel(E, 'prog_caldeiraria') || gerente)
      && soTem(chaves(d), ['mapa', 'atualizadoEm', 'atualizadoPorUid'])
      && mapa(v(d, 'mapa')) && tam(d.mapa) <= 200
      && eq(v(d, 'atualizadoPorUid'), h.eu);
  }
  if (nome === 'contratos') {
    return gerente
      && soTem(chaves(d), ['lista', 'atualizadoEm', 'atualizadoPorUid'])
      && lista(v(d, 'lista')) && tam(d.lista) <= 60
      && eq(v(d, 'atualizadoPorUid'), h.eu);
  }
  if (nome === 'fabrica') {
    return (h.souPapel(E, 'prog_caldeiraria') || gerente)
      && soTem(chaves(d), ['capacidadeKgSemana', 'atualizadoEm', 'atualizadoPorUid'])
      && num(v(d, 'capacidadeKgSemana')) && d.capacidadeKgSemana > 0 && d.capacidadeKgSemana <= 10000000
      && eq(v(d, 'atualizadoPorUid'), h.eu);
  }
  return false;
}

/* -------------------------------------------------------------- avaliação */
const COMPILADAS = REGRAS.map(function ([padrao, regras]) {
  return { segs: padrao.split('/'), regras };
});

function casar(segs) {
  for (const r of COMPILADAS) {
    if (r.segs.length !== segs.length) continue;
    const p = {};
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      const s = r.segs[i];
      if (s[0] === '{') p[s.slice(1, -1)] = segs[i];
      else if (s !== segs[i]) { ok = false; break; }
    }
    if (ok) return { regras: r.regras, p };
  }
  return null;
}

const GRUPO = { get: 'read', list: 'read', create: 'write', update: 'write', delete: 'write' };

/**
 * Permite a operação? op: get | list | create | update | delete.
 * ctx: { uid, agora, r (doc atual ou null), d (doc depois ou null),
 *        get(caminho), existe(caminho), getDepois(caminho), existeDepois(caminho) }
 */
export function permitido(op, caminho, ctx) {
  const m = casar(caminho.split('/'));
  if (!m) return false;
  const fns = [m.regras[op], m.regras[GRUPO[op]]].filter(Boolean);
  if (!fns.length) return false;
  const c = Object.assign({}, ctx, { p: m.p });
  const h = ajudas(c);
  for (const fn of fns) {
    try { if (fn(c, m.p, h) === true) return true; } catch (e) { /* erro na regra = negado */ }
  }
  return false;
}
