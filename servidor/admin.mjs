/* ---------------------------------------------------------------------------
   Ferramentas do administrador do servidor (rodar no próprio PC, como admin):

     node servidor/admin.mjs contas                   lista as contas
     node servidor/admin.mjs redefinir-senha EMAIL    define uma senha nova
                                                      (digitada aqui, sem aparecer)
     node servidor/admin.mjs backup                   faz um backup agora

   Opção: --dados PASTA (padrão: a pasta "dados" ao lado do projeto, ou PCP_DADOS).
   No servidor local não há e-mail de "esqueci a senha": quem esquecer pede ao
   administrador, que roda redefinir-senha e passa a senha nova pessoalmente.
--------------------------------------------------------------------------- */
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Banco } from './banco.mjs';
import { Motor } from './motor.mjs';
import { Contas } from './contas.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let dados = process.env.PCP_DADOS ? path.resolve(process.env.PCP_DADOS) : path.resolve(RAIZ, '..', 'dados');
const i = args.indexOf('--dados');
if (i >= 0) { dados = path.resolve(args[i + 1]); args.splice(i, 2); }
const [comando, alvo] = args;

function perguntarOculto(texto) {
  return new Promise(function (ok) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = function (s) { if (s.indexOf(texto) === 0) process.stdout.write(s); };
    rl.question(texto, function (resp) { rl.close(); process.stdout.write('\n'); ok(resp); });
  });
}

const banco = new Banco(path.join(dados, 'pcp.db'));
try {
  if (comando === 'contas') {
    const lista = banco.listarContas();
    if (!lista.length) console.log('Nenhuma conta ainda.');
    lista.forEach(function (c) {
      const ult = c.ultimoLogin ? new Date(c.ultimoLogin).toLocaleString('pt-BR') : 'nunca';
      console.log(c.email.padEnd(40) + ' ' + (c.nome || '').padEnd(30) + ' último acesso: ' + ult);
    });
  } else if (comando === 'redefinir-senha' && alvo) {
    const contas = new Contas(banco, new Motor(banco));
    const s1 = await perguntarOculto('Senha nova para ' + alvo + ' (mín. 8 caracteres): ');
    const s2 = await perguntarOculto('Repita a senha nova: ');
    if (s1 !== s2) { console.error('As senhas não conferem. Nada mudou.'); process.exitCode = 1; }
    else {
      await contas.redefinirSenha(alvo, s1);
      console.log('Senha trocada. As sessões abertas dessa conta foram encerradas.');
    }
  } else if (comando === 'backup') {
    const nome = 'pcp-manual-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db';
    banco.backup(path.join(dados, 'backups', nome));
    console.log('Backup feito: ' + path.join(dados, 'backups', nome));
  } else {
    console.log('Uso: node servidor/admin.mjs contas | redefinir-senha EMAIL | backup   [--dados PASTA]');
    process.exitCode = 1;
  }
} catch (e) {
  console.error('Erro:', e.codigo || e.message);
  process.exitCode = 1;
} finally {
  banco.fechar();
}
