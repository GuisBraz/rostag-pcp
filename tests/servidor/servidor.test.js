// Testes do servidor local (servidor/): arquivos públicos, login, sessão,
// gravação, transação e escuta ao vivo. Banco em memória, porta livre.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { iniciarServidor, reescreverIndex } from '../../servidor/index.mjs';
import * as V from '../../servidor/valores.mjs';
import '../../servidor/publico/firebase-local.js';

const fb = globalThis.firebase;
let srv, base;

before(async () => {
  srv = await iniciarServidor({ porta: 0, host: '127.0.0.1', dados: ':memory:', teste: true, silencioso: true, administradores: ['Chefe@Teste.local'] });
  base = 'http://127.0.0.1:' + srv.porta;
  fb.__configurar({ base });
});
after(async () => { if (srv) await srv.fechar(); });

const admin = () => fb.__novoFirestore({ cabecalhos: { 'x-teste-admin': '1' } });
const como = (uid) => fb.__novoFirestore({ cabecalhos: { 'x-teste-uid': uid } });
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function ate(cond, ms = 3000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { if (cond()) return; await esperar(20); }
  throw new Error('tempo esgotado esperando a condição');
}
async function post(rota, corpo, cab) {
  const r = await fetch(base + '/api/' + rota, {
    method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json', 'X-PCP': '1' }, cab || {}), body: JSON.stringify(corpo || {})
  });
  return { status: r.status, corpo: await r.json(), cookie: r.headers.get('set-cookie') };
}

describe('valores', () => {
  test('merge mescla mapas e apaga campo com FieldValue.delete', () => {
    const r = V.aplicarMerge({ mapa: { a: 1, b: 2 }, x: 1 }, { mapa: { b: { $op: 'apagar' }, c: 3 } }, 10);
    assert.deepEqual(r, { mapa: { a: 1, c: 3 }, x: 1 });
  });
  test('update troca só os campos citados, aceita "a.b" e apaga', () => {
    const r = V.aplicarUpdate({ a: 1, m: { x: 1, y: 2 }, z: 9 }, { 'm.y': 5, z: { $op: 'apagar' } }, 10);
    assert.deepEqual(r, { a: 1, m: { x: 1, y: 5 } });
  });
  test('hora do servidor vira data; apagar fora de update é recusado', () => {
    assert.deepEqual(V.aplicarSet(null, { em: { $op: 'hora' } }, 1234), { em: { $ts: 1234 } });
    assert.throws(() => V.aplicarSet(null, { x: { $op: 'apagar' } }, 1));
  });
  test('caminhos inválidos', () => {
    assert.ok(V.caminhoDoc('a/b'));
    assert.equal(V.caminhoDoc('a'), null);
    assert.equal(V.caminhoDoc('a/../b/c'), null);
    assert.equal(V.caminhoDoc('a//b'), null);
  });
});

describe('SHA-256 e PBKDF2 do cliente local (HTTP sem crypto.subtle)', () => {
  const enc = new TextEncoder();
  const hex = (b) => Buffer.from(b).toString('hex');
  const local = fb.__subtleLocal, web = globalThis.crypto.subtle;
  test('SHA-256 igual ao WebCrypto em textos de vários tamanhos', async () => {
    for (const t of ['', 'abc', 'equipe teste', 'á'.repeat(31), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(1000)]) {
      assert.equal(hex(await local.digest('SHA-256', enc.encode(t))), hex(await web.digest('SHA-256', enc.encode(t))), JSON.stringify(t.slice(0, 10)));
    }
  });
  test('PBKDF2 igual ao WebCrypto (mesmos parâmetros do site)', async () => {
    for (const [senha, sal, it] of [['senha-equipe', '0123456789abcdef0123456789abcdef', 150000], ['', 'sal', 1], ['ç'.repeat(80), 'a'.repeat(70), 3]]) {
      const kl = await local.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveBits']);
      const kw = await web.importKey('raw', enc.encode(senha), 'PBKDF2', false, ['deriveBits']);
      const p = { name: 'PBKDF2', salt: enc.encode(sal), iterations: it, hash: 'SHA-256' };
      assert.equal(hex(await local.deriveBits(p, kl, 256)), hex(await web.deriveBits(p, kw, 256)), senha.slice(0, 5) + '/' + it);
    }
  });
});

describe('arquivos do site', () => {
  test('index.html sai sem o Firebase e com a política local', async () => {
    const r = await fetch(base + '/');
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.ok(html.includes('local/firebase-local.js'));
    assert.ok(!html.includes('gstatic.com/firebasejs'));
    assert.ok(html.includes("connect-src 'self'"));
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
  test('reescreverIndex reclama se o index.html mudar de formato', () => {
    assert.throws(() => reescreverIndex('<html></html>'));
  });
  test('código do servidor, banco, testes e configuração não são servidos', async () => {
    for (const p of ['/servidor/index.mjs', '/servidor/banco.mjs', '/package.json', '/firestore.rules', '/.git/config',
      '/tests/servidor/servidor.test.js', '/js/../servidor/regras.mjs', '/%2e%2e/servidor/regras.mjs', '/js/%2e%2e/package.json', '/docs/ESPECIFICACAO.md',
      // barra invertida (separador no Windows) não pode escapar da pasta pública
      '/js/a%5C..%5C..%5Cservidor%5Cregras.mjs', '/js/a%5C..%5C..%5Cpackage.json', '/css%5C..%5Cpackage.json', '/js//main.js', '/js/C:%5Cwindows%5Cwin.ini']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 404, p);
    }
  });
  test('arquivos do site e o cliente local são servidos', async () => {
    for (const p of ['/js/main.js', '/css/app.css', '/sw.js', '/manifest.json', '/local/firebase-local.js', '/vendor/chart.umd.min.js']) {
      const r = await fetch(base + p);
      assert.equal(r.status, 200, p);
      await r.arrayBuffer();
    }
  });
});

describe('proteção da API', () => {
  test('sem o cabeçalho X-PCP é recusado', async () => {
    const r = await fetch(base + '/api/ler', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"caminho":"a/b"}' });
    assert.equal(r.status, 403);
  });
  test('pedido vindo de outra origem é recusado', async () => {
    const r = await post('ler', { caminho: 'a/b' }, { Origin: 'http://site-malicioso.example' });
    assert.equal(r.status, 403);
  });
  test('sem login não lê nem grava', async () => {
    await admin().doc('usuarios/u1').set({ nome: 'U1', equipesCriadas: 0 });
    const r1 = await post('ler', { caminho: 'usuarios/u1' });
    assert.equal(r1.status, 403);
    const r2 = await post('gravar', { escritas: [{ tipo: 'set', caminho: 'usuarios/u1', dados: { equipesCriadas: 0 } }] });
    assert.equal(r2.status, 403);
  });
  test('documento acima de 1 MiB é recusado', async () => {
    const r = await post('gravar', { escritas: [{ tipo: 'set', caminho: 'teste/grande', dados: { x: 'a'.repeat(1100000) } }] }, { 'x-teste-admin': '1' });
    assert.equal(r.status, 400);
  });
});

describe('contas', () => {
  test('cadastrar, conferir sessão, sair', async () => {
    const r = await post('auth/cadastrar', { email: 'Pessoa@Teste.local', senha: 'senha-de-teste-1', nome: 'Pessoa' });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.usuario.email, 'pessoa@teste.local');
    assert.match(r.cookie, /pcp_sessao=[^;]+; HttpOnly; SameSite=Strict/);
    const cookie = r.cookie.split(';')[0];
    const eu = await post('auth/eu', {}, { Cookie: cookie });
    assert.equal(eu.corpo.usuario.uid, r.corpo.usuario.uid);
    // o próprio perfil: grava e lê com a sessão
    const g = await post('gravar', { escritas: [{ tipo: 'set', caminho: 'usuarios/' + r.corpo.usuario.uid, dados: { nome: 'Pessoa', equipesCriadas: 0 } }] }, { Cookie: cookie });
    assert.equal(g.status, 200);
    await post('auth/sair', {}, { Cookie: cookie });
    const depois = await post('auth/eu', {}, { Cookie: cookie });
    assert.equal(depois.corpo.usuario, null);
  });
  test('administrador: marcado no login, lê e grava o que for; os outros não', async () => {
    await admin().doc('equipes/eqX/projetos/pX').set({ commessa: 'X', gpUid: 'outro' });
    const c = await post('auth/cadastrar', { email: 'chefe@teste.local', senha: 'senha-de-teste-1', nome: 'Chefe' });
    const ck = c.cookie.split(';')[0];
    assert.equal((await post('auth/eu', {}, { Cookie: ck })).corpo.usuario.pcpAdmin, true);
    const e = await post('auth/entrar', { email: 'chefe@teste.local', senha: 'senha-de-teste-1' });
    assert.equal(e.corpo.usuario.pcpAdmin, true);
    // equipe da qual nem é membro: lê e grava
    assert.equal((await post('ler', { caminho: 'equipes/eqX/projetos/pX' }, { Cookie: ck })).status, 200);
    assert.equal((await post('gravar', { escritas: [{ tipo: 'merge', caminho: 'equipes/eqX/projetos/pX', dados: { commessa: 'Y' } }] }, { Cookie: ck })).status, 200);
    // pessoa comum: sem a marca e sem acesso
    const p = await post('auth/cadastrar', { email: 'comum@teste.local', senha: 'senha-de-teste-1' });
    const cp = p.cookie.split(';')[0];
    assert.equal((await post('auth/eu', {}, { Cookie: cp })).corpo.usuario.pcpAdmin, undefined);
    assert.equal((await post('ler', { caminho: 'equipes/eqX/projetos/pX' }, { Cookie: cp })).status, 403);
  });
  test('e-mail repetido, e-mail inválido e senha curta', async () => {
    await post('auth/cadastrar', { email: 'dup@teste.local', senha: 'senha-de-teste-1' });
    assert.equal((await post('auth/cadastrar', { email: 'dup@teste.local', senha: 'senha-de-teste-1' })).corpo.codigo, 'auth/email-already-in-use');
    assert.equal((await post('auth/cadastrar', { email: 'sem-arroba', senha: 'senha-de-teste-1' })).corpo.codigo, 'auth/invalid-email');
    assert.equal((await post('auth/cadastrar', { email: 'curta@teste.local', senha: '123' })).corpo.codigo, 'auth/weak-password');
  });
  test('senha errada e bloqueio depois de 5 tentativas', async () => {
    await post('auth/cadastrar', { email: 'bloq@teste.local', senha: 'senha-de-teste-1' });
    for (let i = 0; i < 5; i++) {
      assert.equal((await post('auth/entrar', { email: 'bloq@teste.local', senha: 'errada' })).corpo.codigo, 'auth/invalid-credential');
    }
    const r = await post('auth/entrar', { email: 'bloq@teste.local', senha: 'senha-de-teste-1' });
    assert.equal(r.corpo.codigo, 'auth/too-many-requests');
  });
  test('apagar a conta: senha errada na confirmação é recusada; login recente vale', async () => {
    const r = await post('auth/cadastrar', { email: 'apaga@teste.local', senha: 'senha-de-teste-1' });
    const cookie = r.cookie.split(';')[0];
    assert.equal((await post('auth/confirmar', { senha: 'errada' }, { Cookie: cookie })).corpo.codigo, 'auth/wrong-password');
    assert.equal((await post('auth/confirmar', { senha: 'senha-de-teste-1' }, { Cookie: cookie })).status, 200);
    assert.equal((await post('auth/apagar', {}, { Cookie: cookie })).status, 200);
    const r2 = await post('auth/entrar', { email: 'apaga@teste.local', senha: 'senha-de-teste-1' });
    assert.equal(r2.corpo.codigo, 'auth/invalid-credential');
  });
});

describe('banco', () => {
  test('lote é tudo ou nada', async () => {
    const db = admin();
    await db.doc('equipes/L1').set({ nome: 'L', coordenadorUid: 'g', criadoPorUid: 'g' });
    await db.doc('equipes/L1/membros/g').set({ nome: 'G', papel: 'gerente_pcp' });
    const g = como('g');
    const lote = g.batch();
    lote.set(g.doc('equipes/L1/projetos/p1'), { nome: 'ok', gpUid: 'x' });
    lote.set(g.doc('equipes/L1/membros/outro'), { papel: 'gp' });      // recusado
    await assert.rejects(lote.commit(), (e) => e.code === 'permission-denied');
    assert.equal((await g.doc('equipes/L1/projetos/p1').get()).exists, false);
  });
  test('transação refaz quando o documento muda no meio', async () => {
    const db = admin();
    await db.doc('cont/a').set({ n: 0 });
    let tentativas = 0;
    await db.runTransaction(async (tx) => {
      const s = await tx.get(db.doc('cont/a'));
      tentativas++;
      if (tentativas === 1) await db.doc('cont/a').set({ n: 100 });   // alguém mexeu
      tx.update(db.doc('cont/a'), { n: s.data().n + 1 });
    });
    assert.equal(tentativas, 2);
    assert.equal((await db.doc('cont/a').get()).data().n, 101);
  });
  test('consulta com where, orderBy e limitToLast', async () => {
    const db = admin();
    for (let i = 1; i <= 5; i++) await db.doc('lista/d' + i).set({ grupo: i % 2 ? 'impar' : 'par', ordem: 10 - i });
    const qs = await db.collection('lista').where('grupo', '==', 'impar').orderBy('ordem').limitToLast(2).get();
    assert.deepEqual(qs.docs.map((d) => d.id), ['d3', 'd1']);
  });
  test('data do servidor volta como Timestamp', async () => {
    const db = admin();
    await db.doc('datas/x').set({ em: fb.firestore.FieldValue.serverTimestamp() });
    const em = (await db.doc('datas/x').get()).data().em;
    assert.equal(typeof em.toMillis, 'function');
    assert.ok(Math.abs(em.toMillis() - Date.now()) < 5000);
  });
});

describe('ao vivo', () => {
  test('quem escuta recebe criação, mudança e remoção', async () => {
    const db = admin();
    await db.doc('equipes/V1').set({ nome: 'V', coordenadorUid: 'm', criadoPorUid: 'm' });
    await db.doc('equipes/V1/membros/m').set({ nome: 'M', papel: 'gerente_pcp' });
    const m = como('m');
    const vistos = [];
    const parar = m.collection('equipes/V1/projetos').onSnapshot((qs) => vistos.push(qs.docs.map((d) => d.id + ':' + d.data().nome).join(',')));
    await ate(() => vistos.length >= 1);
    await m.doc('equipes/V1/projetos/a').set({ nome: 'um' });
    await ate(() => vistos[vistos.length - 1] === 'a:um');
    await m.doc('equipes/V1/projetos/a').update({ nome: 'dois' });
    await ate(() => vistos[vistos.length - 1] === 'a:dois');
    await m.doc('equipes/V1/projetos/a').delete();
    await ate(() => vistos[vistos.length - 1] === '');
    parar();
  });
  test('quem sai da equipe recebe permission-denied na escuta', async () => {
    const db = admin();
    await db.doc('equipes/V2').set({ nome: 'V2', coordenadorUid: 'g', criadoPorUid: 'g', papeisMigrados: true });
    await db.doc('equipes/V2/membros/g').set({ nome: 'G', papel: 'gerente_pcp' });
    await db.doc('equipes/V2/membros/t').set({ nome: 'T', papel: 'tecnico' });
    const t = como('t');
    let erro = null, recebeu = 0;
    t.collection('equipes/V2/projetos').onSnapshot(() => { recebeu++; }, (e) => { erro = e; });
    await ate(() => recebeu >= 1);
    await como('g').doc('equipes/V2/membros/t').delete();
    await ate(() => erro !== null);
    assert.equal(erro.code, 'permission-denied');
  });
  test('escuta de documento', async () => {
    const db = admin();
    const vals = [];
    const parar = db.doc('cfg/x').onSnapshot((s) => vals.push(s.exists ? s.data().v : null));
    await ate(() => vals.length >= 1);
    await db.doc('cfg/x').set({ v: 1 });
    await ate(() => vals[vals.length - 1] === 1);
    parar();
    assert.equal(vals[0], null);
  });
});
