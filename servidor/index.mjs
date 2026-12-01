/* ---------------------------------------------------------------------------
   Servidor do ROSTAG PCP no PC da empresa (rede interna).

   - Entrega o site (os mesmos arquivos do GitHub Pages). No index.html, troca
     os scripts do Firebase pelo cliente local (servidor/publico/
     firebase-local.js) e ajusta a política de segurança: a página não fala
     com nenhum servidor de fora (só as fontes do Google, se houver internet).
   - API em /api: login, banco (ler, consultar, gravar) e eventos ao vivo.
   - Banco: <dados>/pcp.db (SQLite). Backup diário em <dados>/backups.
   - Registro: <dados>/logs (acessos e erros; nunca o conteúdo dos dados).

   Rodar:  node servidor/index.mjs [--porta 8090] [--dados "C:\ROSTAG PCP\dados"]
--------------------------------------------------------------------------- */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Banco } from './banco.mjs';
import { Motor, erro } from './motor.mjs';
import { Contas, COOKIE } from './contas.mjs';
import { iniciarProtheus } from './protheus/integrador.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..');
const MAX_CORPO = 24 * 1024 * 1024;
const BACKUPS_GUARDADOS = 30;

/* --------------------------------------------------------- arquivos do site */
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.gz': 'application/gzip', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};
// Só isto é público. Código do servidor, banco, testes, .git etc. nunca saem.
const PASTAS_PUBLICAS = ['css/', 'js/', 'img/', 'vendor/'];
const ARQUIVOS_PUBLICOS = ['index.html', 'manifest.json', 'sw.js', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'];

const CSP_LOCAL = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
  "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; " +
  "worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";

export function reescreverIndex(html) {
  let n = 0;
  let saida = html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, function () {
    n++;
    return '<meta http-equiv="Content-Security-Policy" content="' + CSP_LOCAL + '">';
  });
  let trocouScript = false;
  saida = saida.replace(/[ \t]*<script src="https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+"[^>]*><\/script>\r?\n?/g, function () {
    if (trocouScript) return '';
    trocouScript = true;
    n++;
    return '<script src="local/firebase-local.js" defer></script>\n';
  });
  if (n !== 2) throw new Error('index.html mudou: não achei a CSP e os scripts do Firebase para trocar');
  return saida;
}

function arquivoPublico(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath).replace(/^\/+/, ''); } catch (e) { return null; }
  if (rel === '') rel = 'index.html';
  // "\" é separador no Windows: "js/a\..\..\servidor" escaparia da pasta pública
  if (/[\0\\:]/.test(rel) || rel.split('/').some(function (p) { return p === '' || p === '..' || p.startsWith('.'); })) return null;
  if (rel === 'local/firebase-local.js') return path.join(AQUI, 'publico', 'firebase-local.js');
  if (ARQUIVOS_PUBLICOS.indexOf(rel) < 0 && !PASTAS_PUBLICAS.some(function (p) { return rel.startsWith(p); })) return null;
  const abs = path.resolve(RAIZ, rel);
  // confere de novo depois de resolver: o caminho final tem de continuar numa pasta pública
  const final = path.relative(RAIZ, abs).split(path.sep).join('/');
  if (final !== rel || !abs.startsWith(RAIZ + path.sep)) return null;
  return abs;
}

/* ------------------------------------------------------------- utilidades */
function lerCookie(req, nome) {
  const c = req.headers.cookie || '';
  for (const parte of c.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}
function cookieSessao(token) {
  return token
    ? COOKIE + '=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + (30 * 86400)
    : COOKIE + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
}
function cabecalhosSeguranca(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}
function json(res, status, corpo, extras) {
  const txt = JSON.stringify(corpo);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, extras || {}));
  res.end(txt);
}
const STATUS = {
  'permission-denied': 403, 'not-found': 404, 'aborted': 409, 'invalid-argument': 400, 'resource-exhausted': 429,
  'auth/too-many-requests': 429, 'auth/email-already-in-use': 409, 'auth/user-token-expired': 401, 'auth/requires-recent-login': 401
};
function lerCorpo(req) {
  return new Promise(function (ok, falha) {
    const partes = [];
    let total = 0;
    req.on('data', function (b) {
      total += b.length;
      if (total > MAX_CORPO) { falha(erro('invalid-argument', 'pedido grande demais')); req.destroy(); return; }
      partes.push(b);
    });
    req.on('end', function () {
      if (!total) { ok({}); return; }
      try { ok(JSON.parse(Buffer.concat(partes).toString('utf8'))); } catch (e) { falha(erro('invalid-argument', 'JSON inválido')); }
    });
    req.on('error', falha);
  });
}
function ipDe(req) { return String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''); }

/* ---------------------------------------------------------------- servidor */
export async function iniciarServidor(opcoes) {
  opcoes = Object.assign({ porta: 8090, host: '0.0.0.0', dados: path.resolve(RAIZ, '..', 'dados'), teste: false, silencioso: false }, opcoes || {});
  if (opcoes.teste && opcoes.host !== '127.0.0.1') throw new Error('modo de teste só em 127.0.0.1');
  const emMemoria = opcoes.dados === ':memory:';
  const pastaLogs = emMemoria ? null : path.join(opcoes.dados, 'logs');
  if (pastaLogs) fs.mkdirSync(pastaLogs, { recursive: true });

  function log(tipo, msg) {
    const linha = new Date().toISOString() + ' [' + tipo + '] ' + msg;
    if (!opcoes.silencioso) console.log(linha);
    if (pastaLogs) {
      try { fs.appendFileSync(path.join(pastaLogs, 'servidor-' + linha.slice(0, 7) + '.log'), linha + '\n'); } catch (e) { /* disco cheio etc. */ }
    }
  }

  const banco = new Banco(emMemoria ? ':memory:' : path.join(opcoes.dados, 'pcp.db'));
  const motor = new Motor(banco, { log });
  const contas = new Contas(banco, motor, { log });

  // Administradores: e-mails em <dados>/administradores.json ({"emails": [...]}),
  // fora do Git. O administrador passa em todas as regras (vê e muda tudo) e,
  // no site, escolhe com que cargo quer ver as telas. O arquivo é relido
  // sozinho quando muda.
  const arqAdmins = emMemoria ? null : path.join(opcoes.dados, 'administradores.json');
  let admins = new Set();
  function lerAdmins() {
    const lista = Array.isArray(opcoes.administradores) ? opcoes.administradores : (function () {
      try { const j = JSON.parse(fs.readFileSync(arqAdmins, 'utf8')); return Array.isArray(j.emails) ? j.emails : []; } catch (e) { return []; }
    })();
    admins = new Set(lista.map(function (x) { return String(x).trim().toLowerCase(); }).filter(Boolean));
  }
  lerAdmins();
  if (arqAdmins && !Array.isArray(opcoes.administradores)) {
    fs.watchFile(arqAdmins, { interval: 5000, persistent: false }, function () { lerAdmins(); log('acesso', 'lista de administradores relida (' + admins.size + ')'); });
  }
  function ehAdmin(conta) { return !!(conta && conta.email && admins.has(String(conta.email).toLowerCase())); }
  function publico(conta) {
    const u = contas.usuarioPublico(conta);
    if (u && ehAdmin(conta)) u.pcpAdmin = true;
    return u;
  }
  const iniciadoEm = new Date().toISOString();
  const versaoApp = (function () {
    try {
      const sw = fs.readFileSync(path.join(RAIZ, 'sw.js'), 'utf8');
      const m = /CACHE\s*=\s*'([^']+)'/.exec(sw);
      return m ? m[1] : 'desconhecida';
    } catch (e) { return 'desconhecida'; }
  })();

  // index.html reescrito (em cache até o arquivo mudar)
  let indexCache = null;
  function index() {
    const arq = path.join(RAIZ, 'index.html');
    const st = fs.statSync(arq);
    const chave = st.size + '-' + st.mtimeMs;
    if (!indexCache || indexCache.chave !== chave) {
      const html = reescreverIndex(fs.readFileSync(arq, 'utf8'));
      indexCache = { chave, html: Buffer.from(html, 'utf8'), etag: '"i' + crypto.createHash('sha1').update(html).digest('hex').slice(0, 16) + '"' };
    }
    return indexCache;
  }

  function servirArquivo(req, res, urlPath) {
    const abs = arquivoPublico(urlPath);
    if (!abs) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Não encontrado'); return; }
    if (abs === path.join(RAIZ, 'index.html')) {
      const ix = index();
      if (req.headers['if-none-match'] === ix.etag) { res.writeHead(304, { ETag: ix.etag }); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS['.html'], 'Cache-Control': 'no-cache', ETag: ix.etag });
      res.end(req.method === 'HEAD' ? undefined : ix.html);
      return;
    }
    fs.stat(abs, function (e, st) {
      if (e || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Não encontrado'); return; }
      const etag = '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); res.end(); return; }
      const tipo = TIPOS[path.extname(abs).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': tipo, 'Content-Length': st.size, 'Cache-Control': 'no-cache', ETag: etag });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(abs).pipe(res);
    });
  }

  function identificar(req) {
    if (opcoes.teste) {
      if (req.headers['x-teste-admin'] === '1') return { admin: true, uid: null };
      if (typeof req.headers['x-teste-uid'] === 'string') return { uid: req.headers['x-teste-uid'] || null, sessao: 'teste:' + req.headers['x-teste-uid'] };
    }
    const ident = contas.identificar(lerCookie(req, COOKIE));
    if (ehAdmin(ident.conta)) ident.admin = true;   // passa em todas as regras (continua com o próprio uid)
    return ident;
  }

  // conexões ao vivo por máquina (uma por aba aberta): limite contra abuso
  const conexoesPorIp = new Map();
  const MAX_CONEXOES_IP = 40;
  function eventos(req, res, ident) {
    const ip = ipDe(req);
    const n = conexoesPorIp.get(ip) || 0;
    if (n >= MAX_CONEXOES_IP) { json(res, 429, { erro: true, codigo: 'resource-exhausted', mensagem: 'abas abertas demais nesta máquina' }); return; }
    conexoesPorIp.set(ip, n + 1);
    const id = crypto.randomBytes(12).toString('base64url');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    function enviar(evento, dados) {
      if (res.writableEnded) return;
      res.write('event: ' + evento + '\ndata: ' + JSON.stringify(dados) + '\n\n');
      if (evento === 'fim') res.end();
    }
    motor.conectar(id, ident, enviar);
    enviar('ola', { cliente: id, uid: ident.uid || null });
    const pulso = setInterval(function () { if (!res.writableEnded) res.write(': pulso\n\n'); }, 20000);
    req.on('close', function () {
      clearInterval(pulso);
      motor.desconectar(id);
      const k = (conexoesPorIp.get(ip) || 1) - 1;
      if (k > 0) conexoesPorIp.set(ip, k); else conexoesPorIp.delete(ip);
    });
  }

  async function api(req, res, rota) {
    const ident = identificar(req);
    if (rota === 'eventos' && req.method === 'GET') { eventos(req, res, ident); return; }
    if (rota === 'situacao' && req.method === 'GET') {
      json(res, 200, { ok: true, versao: versaoApp, iniciadoEm, conectados: motor.clientesConectados(), banco: banco.info() });
      return;
    }
    if (req.method !== 'POST') throw erro('not-found', 'rota inexistente');
    // proteção contra pedido vindo de outro site: cabeçalho próprio + mesma origem
    if (req.headers['x-pcp'] !== '1') throw erro('permission-denied', 'pedido sem o cabeçalho do PCP');
    const origem = req.headers.origin;
    if (origem && origem !== 'http://' + req.headers.host && origem !== 'https://' + req.headers.host) throw erro('permission-denied', 'origem não permitida');
    const corpo = await lerCorpo(req);
    const ip = ipDe(req);

    switch (rota) {
      /* ------------------------------------------------ banco */
      case 'ler': json(res, 200, motor.ler(ident, corpo.caminho)); return;
      case 'consultar': json(res, 200, { docs: motor.consultar(ident, corpo.consulta || {}) }); return;
      case 'gravar': json(res, 200, motor.gravar(ident, corpo)); return;
      case 'ouvir': motor.ouvir(corpo.cliente, ident, corpo.alvo, corpo); json(res, 200, { ok: true }); return;
      case 'parar': motor.parar(corpo.cliente, corpo.alvo); json(res, 200, { ok: true }); return;
      /* ------------------------------------------------ contas */
      case 'auth/eu': json(res, 200, { usuario: ident.conta ? publico(ident.conta) : null }); return;
      case 'auth/entrar': {
        const r = await contas.entrar(corpo, ip);
        if (admins.has(String(r.usuario.email || '').toLowerCase())) r.usuario.pcpAdmin = true;
        log('acesso', 'entrou ' + r.usuario.uid + ' (' + ip + ')');
        json(res, 200, { usuario: r.usuario }, { 'Set-Cookie': cookieSessao(r.token) });
        return;
      }
      case 'auth/cadastrar': {
        const r = await contas.cadastrar(corpo);
        json(res, 200, { usuario: r.usuario }, { 'Set-Cookie': cookieSessao(r.token) });
        return;
      }
      case 'auth/sair': contas.sair(ident); json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao(null) }); return;
      case 'auth/perfil': json(res, 200, { usuario: contas.atualizarNome(ident, corpo.nome) }); return;
      case 'auth/confirmar': await contas.confirmarSenha(ident, corpo.senha, ip); json(res, 200, { ok: true }); return;
      case 'auth/trocar-senha': await contas.trocarSenha(ident, corpo.atual, corpo.nova, ip); json(res, 200, { ok: true }); return;
      case 'auth/apagar': contas.apagar(ident); json(res, 200, { ok: true }, { 'Set-Cookie': cookieSessao(null) }); return;
      case 'auth/recuperar': throw erro('auth/operation-not-allowed', 'sem e-mail no servidor local: peça ao administrador para redefinir a senha');
      /* ------------------------------------------------ só nos testes */
      case 'teste/limpar':
        if (!opcoes.teste) break;
        banco.gravarLote(Array.from(banco.docs.keys(), function (c) { return { caminho: c, dados: null }; }));
        json(res, 200, { ok: true });
        return;
    }
    throw erro('not-found', 'rota inexistente');
  }

  const servidor = http.createServer(function (req, res) {
    cabecalhosSeguranca(res);
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); res.end(); return; }
    if (url.pathname.startsWith('/api/')) {
      api(req, res, url.pathname.slice(5)).catch(function (e) {
        const codigo = e.codigo || 'internal';
        if (!e.codigo) log('erro', req.method + ' ' + url.pathname + ': ' + (e && e.stack || e));
        else if (codigo === 'permission-denied' && !opcoes.teste) log('negado', url.pathname + ' ' + (e.message || ''));
        if (!res.headersSent) json(res, STATUS[codigo] || (codigo.startsWith('auth/') ? 400 : 500), { erro: true, codigo, mensagem: e.codigo ? e.message : 'erro interno' });
        else res.end();
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    try { servirArquivo(req, res, url.pathname); } catch (e) {
      log('erro', 'arquivo ' + url.pathname + ': ' + (e && e.stack || e));
      if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Erro interno'); }
    }
  });
  servidor.keepAliveTimeout = 65000;
  servidor.requestTimeout = 120000;

  /* ------------------------------------------------------------- backup */
  let tarefaBackup = null;
  function backupDoDia() {
    if (emMemoria) return;
    const pasta = path.join(opcoes.dados, 'backups');
    const hoje = new Date();
    const nome = 'pcp-' + hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-' + String(hoje.getDate()).padStart(2, '0') + '.db';
    const destino = path.join(pasta, nome);
    if (fs.existsSync(destino)) return;
    try {
      banco.backup(destino);
      banco.limparSessoesVencidas();
      log('backup', 'backup feito: ' + nome);
      const antigos = fs.readdirSync(pasta).filter(function (f) { return /^pcp-\d{4}-\d{2}-\d{2}\.db$/.test(f); }).sort();
      antigos.slice(0, Math.max(0, antigos.length - BACKUPS_GUARDADOS)).forEach(function (f) { fs.unlinkSync(path.join(pasta, f)); });
    } catch (e) { log('erro', 'backup falhou: ' + (e && e.stack || e)); }
  }

  await new Promise(function (ok, falha) {
    servidor.once('error', falha);
    servidor.listen(opcoes.porta, opcoes.host, function () { servidor.off('error', falha); ok(); });
  });
  const porta = servidor.address().port;
  backupDoDia();
  tarefaBackup = setInterval(backupDoDia, 3600000);
  log('inicio', 'ROSTAG PCP ' + versaoApp + ' no ar em http://' + opcoes.host + ':' + porta + ' (dados: ' + (emMemoria ? 'memória' : opcoes.dados) + ')');
  // leitura das OPs do Protheus (só leitura), quando <dados>/protheus.json existir
  const protheus = emMemoria || opcoes.teste || opcoes.protheus === false ? null : iniciarProtheus({ motor, banco, pastaDados: opcoes.dados, log });

  async function fechar() {
    clearInterval(tarefaBackup);
    if (protheus) protheus.parar();
    for (const id of Array.from(motor.clientes.keys())) { const c = motor.clientes.get(id); try { c.enviar('fim', {}); } catch (e) { /* */ } }
    servidor.closeAllConnections && servidor.closeAllConnections();
    await new Promise(function (ok) { servidor.close(function () { ok(); }); });
    banco.fechar();
  }
  return { porta, fechar, banco, motor, contas, log };
}

/* ------------------------------------------------------- linha de comando */
function argumentos(lista) {
  const o = {};
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i];
    if (a === '--porta') o.porta = Number(lista[++i]);
    else if (a === '--host') o.host = lista[++i];
    else if (a === '--dados') o.dados = path.resolve(lista[++i]);
  }
  return o;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = argumentos(process.argv.slice(2));
  if (!o.porta && process.env.PCP_PORTA) o.porta = Number(process.env.PCP_PORTA);
  if (!o.dados && process.env.PCP_DADOS) o.dados = path.resolve(process.env.PCP_DADOS);
  iniciarServidor(o).then(function (s) {
    let saindo = false;
    function sair(sinal) {
      if (saindo) return;
      saindo = true;
      s.log('fim', 'desligando (' + sinal + ')');
      s.fechar().then(function () { process.exit(sinal === 'erro' ? 1 : 0); }, function () { process.exit(1); });
    }
    process.on('SIGINT', function () { sair('SIGINT'); });
    process.on('SIGTERM', function () { sair('SIGTERM'); });
    // erro inesperado: registra e sai; o Agendador de Tarefas sobe de novo
    process.on('uncaughtException', function (e) { s.log('erro', 'não tratado: ' + (e && e.stack || e)); sair('erro'); });
    process.on('unhandledRejection', function (e) { s.log('erro', 'promessa não tratada: ' + (e && e.stack || e)); });
  }, function (e) {
    console.error('Não foi possível iniciar o servidor:', e && e.message || e);
    process.exit(1);
  });
}
