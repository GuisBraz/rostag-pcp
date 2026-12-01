/* ---------------------------------------------------------------------------
   Contas locais — substitui o Firebase Authentication.

   - Senha guardada só como hash scrypt (sal aleatório por conta).
   - Sessão: token aleatório num cookie HttpOnly (o JavaScript da página não
     lê); no banco fica só o SHA-256 do token.
   - Limite de tentativas: 5 senhas erradas seguidas na mesma conta (ou 30
     vindas da mesma máquina) bloqueiam novas tentativas por 15 minutos.
   - Encerrar a conta exige ter confirmado a senha nos últimos 5 minutos
     (como o "login recente" que o Firebase pedia).
--------------------------------------------------------------------------- */
import crypto from 'node:crypto';
import { erro } from './motor.mjs';

const SCRYPT = { N: 16384, r: 8, p: 1, tamanho: 64 };
const SESSAO_MS = 30 * 86400000;          // 30 dias sem uso → expira
const CONFIRMACAO_MS = 5 * 60000;
const BLOQUEIO_MS = 15 * 60000;
const MAX_ERROS = 5;            // por conta (e-mail)
const MAX_ERROS_MAQUINA = 30;   // por máquina: PC compartilhado não trava todo mundo por erro de um
export const COOKIE = 'pcp_sessao';

function scrypt(senha, sal, p) {
  return new Promise(function (ok, falha) {
    crypto.scrypt(senha, sal, p.tamanho, { N: p.N, r: p.r, p: p.p, maxmem: 64 * 1024 * 1024 }, function (e, chave) {
      if (e) falha(e); else ok(chave);
    });
  });
}
export async function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const h = await scrypt(String(senha), sal, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, sal.toString('base64'), h.toString('base64')].join('$');
}
export async function conferirSenha(senha, guardado) {
  const partes = String(guardado || '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const p = { N: Number(partes[1]), r: Number(partes[2]), p: Number(partes[3]), tamanho: Buffer.from(partes[5], 'base64').length };
  const h = await scrypt(String(senha), Buffer.from(partes[4], 'base64'), p);
  const esperado = Buffer.from(partes[5], 'base64');
  return h.length === esperado.length && crypto.timingSafeEqual(h, esperado);
}
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// uid no estilo do Firebase (28 letras/números)
function novoUid() {
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const b = crypto.randomBytes(28);
  let s = '';
  for (let i = 0; i < 28; i++) s += letras[b[i] % letras.length];
  return s;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{1,63}$/;
function normalizarEmail(email) { return String(email || '').trim().toLowerCase(); }

export class Contas {
  constructor(banco, motor, opcoes) {
    this.banco = banco;
    this.motor = motor;
    this.log = (opcoes && opcoes.log) || function () {};
    this.erros = new Map();   // chave -> { n, ate }
  }

  _bloqueado(chaves) {
    const agora = Date.now();
    return chaves.some((k) => { const e = this.erros.get(k); return e && e.ate > agora; });
  }
  _errou(chaves) {
    const agora = Date.now();
    chaves.forEach((k) => {
      const e = this.erros.get(k) || { n: 0, ate: 0 };
      if (e.ate && e.ate <= agora) { e.n = 0; e.ate = 0; }
      e.n++;
      if (e.n >= (k.startsWith('i:') ? MAX_ERROS_MAQUINA : MAX_ERROS)) e.ate = agora + BLOQUEIO_MS;
      this.erros.set(k, e);
    });
    if (this.erros.size > 5000) {
      for (const [k, e] of this.erros) if (!e.ate || e.ate <= agora) this.erros.delete(k);
    }
  }

  usuarioPublico(conta) { return conta ? { uid: conta.uid, email: conta.email, displayName: conta.nome || null } : null; }

  /** Lê o cookie e devolve { uid, sessao (hash), conta } ou { uid: null }. */
  identificar(token) {
    if (!token) return { uid: null };
    const h = hashToken(token);
    const s = this.banco.sessao(h);
    if (!s) return { uid: null };
    const conta = this.banco.contaPorUid(s.uid);
    if (!conta) { this.banco.apagarSessao(h); return { uid: null }; }
    // renova devagar (no máximo uma vez por hora) para não gravar a cada pedido
    if (s.expiraEm - Date.now() < SESSAO_MS - 3600000) this.banco.renovarSessao(h, SESSAO_MS);
    return { uid: conta.uid, sessao: h, conta, confirmadaEm: s.confirmadaEm };
  }

  _abrirSessao(uid) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.banco.criarSessao(hashToken(token), uid, SESSAO_MS);
    this.banco.registrarLogin(uid);
    return token;
  }

  async cadastrar(dados) {
    const email = normalizarEmail(dados.email);
    const senha = String(dados.senha || '');
    const nome = String(dados.nome || '').trim().slice(0, 80);
    if (!EMAIL.test(email)) throw erro('auth/invalid-email');
    if (senha.length < 6) throw erro('auth/weak-password');
    if (senha.length > 200) throw erro('auth/invalid-password');
    if (this.banco.contaPorEmail(email)) throw erro('auth/email-already-in-use');
    const conta = { uid: novoUid(), email, nome, senha: await hashSenha(senha), criadaEm: Date.now() };
    this.banco.criarConta(conta);
    this.log('conta', 'conta criada ' + conta.uid);
    return { token: this._abrirSessao(conta.uid), usuario: this.usuarioPublico(conta) };
  }

  async entrar(dados, ip) {
    const email = normalizarEmail(dados.email);
    const chaves = ['e:' + email, 'i:' + ip];
    if (this._bloqueado(chaves)) throw erro('auth/too-many-requests');
    if (!EMAIL.test(email)) throw erro('auth/invalid-email');
    const conta = this.banco.contaPorEmail(email);
    // confere mesmo sem conta, para o tempo de resposta não revelar quem existe
    const ok = await conferirSenha(String(dados.senha || ''), conta ? conta.senha : 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
    if (!conta || !ok) { this._errou(chaves); this.log('acesso', 'senha recusada (' + chaves[1] + ')'); throw erro('auth/invalid-credential'); }
    chaves.forEach((k) => this.erros.delete(k));
    return { token: this._abrirSessao(conta.uid), usuario: this.usuarioPublico(conta) };
  }

  sair(ident) {
    if (ident.sessao) { this.banco.apagarSessao(ident.sessao); this.motor.derrubarSessao(ident.sessao); }
  }

  atualizarNome(ident, nome) {
    if (!ident.uid) throw erro('auth/user-token-expired');
    this.banco.atualizarNomeConta(ident.uid, String(nome || '').trim().slice(0, 80));
    return this.usuarioPublico(this.banco.contaPorUid(ident.uid));
  }

  async confirmarSenha(ident, senha, ip) {
    if (!ident.uid) throw erro('auth/user-token-expired');
    const chaves = ['u:' + ident.uid, 'i:' + ip];
    if (this._bloqueado(chaves)) throw erro('auth/too-many-requests');
    if (!(await conferirSenha(String(senha || ''), ident.conta.senha))) { this._errou(chaves); throw erro('auth/wrong-password'); }
    this.banco.confirmarSessao(ident.sessao);
  }

  async trocarSenha(ident, atual, nova, ip) {
    await this.confirmarSenha(ident, atual, ip);
    if (String(nova || '').length < 6) throw erro('auth/weak-password');
    this.banco.trocarSenhaConta(ident.uid, await hashSenha(nova));
    // as outras sessões dessa conta saem
    this.banco.apagarSessoesDe(ident.uid, ident.sessao);
    this.log('conta', 'senha trocada ' + ident.uid);
  }

  apagar(ident) {
    if (!ident.uid) throw erro('auth/user-token-expired');
    if (!ident.confirmadaEm || Date.now() - ident.confirmadaEm > CONFIRMACAO_MS) throw erro('auth/requires-recent-login');
    this.banco.apagarConta(ident.uid);   // as sessões vão junto (ON DELETE CASCADE)
    this.motor.derrubarSessao(ident.sessao);
    this.log('conta', 'conta encerrada ' + ident.uid);
  }

  // Ferramenta do administrador (servidor/admin.mjs): define uma senha nova.
  async redefinirSenha(email, nova) {
    const conta = this.banco.contaPorEmail(normalizarEmail(email));
    if (!conta) throw erro('auth/user-not-found');
    if (String(nova || '').length < 8) throw erro('auth/weak-password');
    this.banco.trocarSenhaConta(conta.uid, await hashSenha(nova));
    this.banco.apagarSessoesDe(conta.uid);
    return conta.uid;
  }
}
