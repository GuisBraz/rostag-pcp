/* ---------------------------------------------------------------------------
   Banco do PCP — um arquivo SQLite (node:sqlite, sem dependências).

   Tabelas:
     docs     um registro por documento (caminho estilo Firestore → JSON)
     contas   login local (e-mail + hash scrypt da senha)
     sessoes  sessões abertas (só o hash do token fica guardado)
     meta     contador de versões e informações do banco

   Todos os documentos ficam também numa cópia em memória (o banco do PCP é
   pequeno): as consultas e as regras leem da memória; o SQLite é o que
   garante que nada se perde (gravação em transação, modo WAL).
--------------------------------------------------------------------------- */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { colecaoDe } from './valores.mjs';

const ESQUEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS docs (
    caminho TEXT PRIMARY KEY,
    colecao TEXT NOT NULL,
    dados   TEXT NOT NULL,
    versao  INTEGER NOT NULL,
    atualizadoEm INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS docs_colecao ON docs(colecao);
  CREATE TABLE IF NOT EXISTS contas (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    nome TEXT NOT NULL DEFAULT '',
    senha TEXT NOT NULL,
    criadaEm INTEGER NOT NULL,
    senhaTrocadaEm INTEGER NOT NULL,
    ultimoLogin INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY,
    uid TEXT NOT NULL REFERENCES contas(uid) ON DELETE CASCADE,
    criadaEm INTEGER NOT NULL,
    expiraEm INTEGER NOT NULL,
    confirmadaEm INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessoes_uid ON sessoes(uid);
  CREATE TABLE IF NOT EXISTS meta (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
`;

export class Banco {
  constructor(arquivo) {
    if (arquivo !== ':memory:') fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    this.arquivo = arquivo;
    this.db = new DatabaseSync(arquivo);
    this.db.exec(ESQUEMA);
    this.st = {
      gravar: this.db.prepare('INSERT INTO docs (caminho, colecao, dados, versao, atualizadoEm) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(caminho) DO UPDATE SET dados = excluded.dados, versao = excluded.versao, atualizadoEm = excluded.atualizadoEm'),
      apagar: this.db.prepare('DELETE FROM docs WHERE caminho = ?'),
      metaGet: this.db.prepare('SELECT valor FROM meta WHERE chave = ?'),
      metaSet: this.db.prepare('INSERT INTO meta (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor')
    };
    // cópia em memória
    this.docs = new Map();        // caminho -> { dados, versao }
    this.porColecao = new Map();  // colecao -> Set(caminho)
    for (const linha of this.db.prepare('SELECT caminho, colecao, dados, versao FROM docs').iterate()) {
      this._guardar(linha.caminho, JSON.parse(linha.dados), linha.versao);
    }
    const v = this.st.metaGet.get('versao');
    this.versao = v ? Number(v.valor) : 0;
    if (!this.st.metaGet.get('criadoEm')) this.st.metaSet.run('criadoEm', new Date().toISOString());
  }

  _guardar(caminho, dados, versao) {
    this.docs.set(caminho, { dados, versao });
    const col = colecaoDe(caminho);
    let s = this.porColecao.get(col);
    if (!s) { s = new Set(); this.porColecao.set(col, s); }
    s.add(caminho);
  }
  _esquecer(caminho) {
    this.docs.delete(caminho);
    const s = this.porColecao.get(colecaoDe(caminho));
    if (s) { s.delete(caminho); if (!s.size) this.porColecao.delete(colecaoDe(caminho)); }
  }

  ler(caminho) { return this.docs.get(caminho) || null; }
  listar(colecao) {
    const s = this.porColecao.get(colecao);
    return s ? Array.from(s, (c) => [c, this.docs.get(c)]) : [];
  }

  /** Grava um lote: [{ caminho, dados | null }]. Tudo ou nada. Devolve a versão nova. */
  gravarLote(mudancas) {
    const versao = this.versao + 1;
    const agora = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const m of mudancas) {
        if (m.dados === null) this.st.apagar.run(m.caminho);
        else this.st.gravar.run(m.caminho, colecaoDe(m.caminho), JSON.stringify(m.dados), versao, agora);
      }
      this.st.metaSet.run('versao', String(versao));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.versao = versao;
    for (const m of mudancas) {
      if (m.dados === null) this._esquecer(m.caminho);
      else this._guardar(m.caminho, m.dados, versao);
    }
    return versao;
  }

  /* ------------------------------------------------------------- contas */
  contaPorEmail(email) { return this.db.prepare('SELECT * FROM contas WHERE email = ?').get(email) || null; }
  contaPorUid(uid) { return this.db.prepare('SELECT * FROM contas WHERE uid = ?').get(uid) || null; }
  criarConta(c) {
    this.db.prepare('INSERT INTO contas (uid, email, nome, senha, criadaEm, senhaTrocadaEm) VALUES (?, ?, ?, ?, ?, ?)')
      .run(c.uid, c.email, c.nome || '', c.senha, c.criadaEm, c.criadaEm);
  }
  atualizarNomeConta(uid, nome) { this.db.prepare('UPDATE contas SET nome = ? WHERE uid = ?').run(nome, uid); }
  trocarSenhaConta(uid, hash) {
    this.db.prepare('UPDATE contas SET senha = ?, senhaTrocadaEm = ? WHERE uid = ?').run(hash, Date.now(), uid);
  }
  registrarLogin(uid) { this.db.prepare('UPDATE contas SET ultimoLogin = ? WHERE uid = ?').run(Date.now(), uid); }
  apagarConta(uid) { this.db.prepare('DELETE FROM contas WHERE uid = ?').run(uid); }
  listarContas() { return this.db.prepare('SELECT uid, email, nome, criadaEm, ultimoLogin FROM contas ORDER BY email').all(); }

  /* ------------------------------------------------------------ sessões */
  criarSessao(tokenHash, uid, validadeMs) {
    const agora = Date.now();
    this.db.prepare('INSERT INTO sessoes (token, uid, criadaEm, expiraEm, confirmadaEm) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, uid, agora, agora + validadeMs, agora);
  }
  sessao(tokenHash) {
    const s = this.db.prepare('SELECT * FROM sessoes WHERE token = ?').get(tokenHash);
    if (!s) return null;
    if (s.expiraEm < Date.now()) { this.apagarSessao(tokenHash); return null; }
    return s;
  }
  renovarSessao(tokenHash, validadeMs) {
    this.db.prepare('UPDATE sessoes SET expiraEm = ? WHERE token = ?').run(Date.now() + validadeMs, tokenHash);
  }
  confirmarSessao(tokenHash) { this.db.prepare('UPDATE sessoes SET confirmadaEm = ? WHERE token = ?').run(Date.now(), tokenHash); }
  apagarSessao(tokenHash) { this.db.prepare('DELETE FROM sessoes WHERE token = ?').run(tokenHash); }
  apagarSessoesDe(uid, excetoHash) {
    if (excetoHash) this.db.prepare('DELETE FROM sessoes WHERE uid = ? AND token <> ?').run(uid, excetoHash);
    else this.db.prepare('DELETE FROM sessoes WHERE uid = ?').run(uid);
  }
  limparSessoesVencidas() { this.db.prepare('DELETE FROM sessoes WHERE expiraEm < ?').run(Date.now()); }

  /* ------------------------------------------------------------- backup */
  // Cópia consistente do banco num arquivo novo (pode rodar com o servidor no ar).
  backup(destino) {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    if (fs.existsSync(destino)) fs.unlinkSync(destino);
    this.db.prepare('VACUUM INTO ?').run(destino);
  }

  info() {
    return { documentos: this.docs.size, versao: this.versao, criadoEm: (this.st.metaGet.get('criadoEm') || {}).valor || null };
  }

  fechar() { try { this.db.close(); } catch (e) { /* já fechado */ } }
}
