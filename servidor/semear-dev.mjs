/* ---------------------------------------------------------------------------
   Popula um banco de DESENVOLVIMENTO com a "Equipe Teste" (uma conta de cada
   cargo, projeto, OPs, RNC, máquina, terceirizada). Mesmos dados do
   scripts/semear-emulador.mjs, agora no banco local.

     node servidor/semear-dev.mjs --dados ../dados-dev

   Recusa qualquer pasta cujo nome não tenha "dev" ou "teste" — nunca mexe no
   banco de produção. Contas: <apelido>@teste.local com a senha de teste do projeto.
--------------------------------------------------------------------------- */
import path from 'node:path';
import fs from 'node:fs';
import { Banco } from './banco.mjs';
import { Motor } from './motor.mjs';
import { hashSenha } from './contas.mjs';

const i = process.argv.indexOf('--dados');
if (i < 0) { console.error('Informe --dados PASTA (de desenvolvimento).'); process.exit(1); }
const dados = path.resolve(process.argv[i + 1]);
if (!/(dev|teste)/i.test(path.basename(dados))) { console.error('Por segurança, só em pasta com "dev" ou "teste" no nome.'); process.exit(1); }
if (fs.existsSync(path.join(dados, 'pcp.db')) && process.argv.indexOf('--recriar') < 0) {
  console.error('Já existe um banco em ' + dados + '. Use --recriar para apagar e semear de novo.');
  process.exit(1);
}
for (const f of ['pcp.db', 'pcp.db-wal', 'pcp.db-shm']) { try { fs.unlinkSync(path.join(dados, f)); } catch (e) { /* não existia */ } }

const SENHA = 'teste-' + 'local-123';
const PESSOAS = [
  ['gerente', 'Gerência Teste', 'gerente_pcp'], ['gerente2', 'Gerente Dois', 'gerente_pcp'], ['gp', 'GP Teste', 'gp'], ['tecnico', 'Técnico Teste', 'tecnico'],
  ['cq', 'Qualidade Teste', 'cq'], ['progu', 'Programador Usinagem', 'prog_usinagem'], ['progk', 'Programadora Caldeiraria', 'prog_caldeiraria']
];

const banco = new Banco(path.join(dados, 'pcp.db'));
const motor = new Motor(banco);
const ADMIN = { admin: true };
const set = (caminho, d) => motor.gravar(ADMIN, { escritas: [{ tipo: 'set', caminho, dados: d }] });
const upd = (caminho, d) => motor.gravar(ADMIN, { escritas: [{ tipo: 'update', caminho, dados: d }] });

const uids = {};
const hash = await hashSenha(SENHA);
for (const [ap, nome] of PESSOAS) {
  const uid = 'dev' + ap.padEnd(25, '0').slice(0, 25);
  banco.criarConta({ uid, email: ap + '@teste.local', nome, senha: hash, criadaEm: Date.now() });
  uids[ap] = uid;
}

const agora = new Date();
const iso = (dias) => new Date(agora.getTime() + dias * 86400000).toISOString();
const dia = (dias) => iso(dias).slice(0, 10);
const E = 'EQT';
set('equipes/' + E, { nome: 'Equipe Teste', coordenadorUid: uids.gerente, criadoPorUid: uids.gerente, criadoEm: iso(-200), papeisMigrados: true });
set('equipeSegredos/' + E, { senhaHash: 'x' });
for (const [ap, nome, papel] of PESSOAS) {
  set('usuarios/' + uids[ap], { nome, email: ap + '@teste.local', criadoEm: iso(-200), equipesCriadas: ap === 'gerente' ? 1 : 0,
    tema: 'claro', idioma: 'pt', alerta: 10, alertaTarefa: 2, fimDeSemana: 'nao' });
  set('usuarios/' + uids[ap] + '/minhasEquipes/' + E, { papel, nomeEquipe: 'Equipe Teste', entrouEm: iso(-200) });
  set('equipes/' + E + '/membros/' + uids[ap], { nome, email: ap + '@teste.local', papel, entrouEm: iso(-200) });
}
const proj = { commessa: '2026-101', descricao: 'Skid de bombeamento', cliente: 'Petro Teste', tipo: 'fabricacao', status: 'ativo',
  gpUid: uids.gp, responsavelUid: uids.tecnico, solicitacao: dia(-120), pcpInicio: dia(-100), pcpFim: dia(-40), prodFim: dia(40),
  entrega: dia(60), paralisacoes: [], checklist: [], criadoEm: iso(-120), criadoPorUid: uids.gp };
set('equipes/' + E + '/projetos/p1', proj);
set('equipes/' + E + '/projetos/p2', Object.assign({}, proj, { commessa: '2026-102', descricao: 'Estrutura metálica', cliente: 'Cliente Dois',
  solicitacao: dia(-20), pcpInicio: dia(-10), pcpFim: dia(15), prodFim: dia(70), entrega: dia(90), criadoEm: iso(-20) }));
const base = { projetoId: 'p1', commessa: '2026-101', cliente: 'Petro Teste', descricaoProjeto: 'Skid de bombeamento',
  gpUid: uids.gp, tecnicoUid: uids.tecnico, rev: '0', pesoUnit: 120, criadoPorUid: uids.tecnico, atualizadoEm: iso(-150) };
const fin = (d) => ({ finalizadoPorUid: uids.cq, finalizadoPorNome: 'Qualidade Teste', finalizadoEm: iso(d) });
for (let n = 1; n <= 24; n++) {
  const area = n % 3 ? 'caldeiraria' : 'usinagem';
  const o = Object.assign({}, base, { area, numero: '0205' + String(2500 + n), desenho: '16095' + (60 + n), posicao: String(n), descricao: ['SUPORTE', 'CHAPA BASE', 'EIXO', 'FLANGE', 'TAMPA'][n % 5],
    qtd: 1 + (n % 4), pesoTotal: 120 * (1 + (n % 4)), status: 'aberta', criadoEm: iso(-170 + n * 3) });
  if (n <= 12) Object.assign(o, { status: 'aprovada' }, fin(-160 + n * 12));
  if (n === 6) Object.assign(o, { status: 'desvio', retrabalhoDesde: iso(-95) }, fin(-80));
  set('equipes/' + E + '/ops/op' + n, o);
}
set('equipes/' + E + '/rncs/rOld', {
  numero: '014', produto: 'SUPORTE', desenho: '1609566', rev: '0', commessa: '2026-101', op: '02052506', qtd: '3', tag: '', item: '6',
  setor: { usinagem: true, caldeiraria: false, pintura: false, fornecedor: false, outros: false }, setorOutros: '', procedencia: 'interno',
  descricao: 'Furo de fixação deslocado 3 mm.', inspetor: 'Qualidade Teste', qtdNc: '1', data: dia(-95),
  disposicao: 'Aceitar com desvio após consulta à engenharia.', dispResponsavel: 'Engenharia', dispData: dia(-90),
  reOp: '', reInspetor: 'Qualidade Teste', reData: dia(-80), reResultado: 'desvio', reResponsavel: 'Gerência', observacoes: '',
  situacao: 'encerrada', atualizadoEm: iso(-80), opId: 'op6', projetoId: 'p1', area: 'usinagem', gpUid: uids.gp, tecnicoUid: uids.tecnico,
  criadoPorUid: uids.cq, criadoPorNome: 'Qualidade Teste', criadoEm: iso(-95) });
upd('equipes/' + E + '/ops/op6', { rncAtualId: 'rOld', rncNumero: '014' });
set('equipes/' + E + '/maquinas/mForest', { nome: 'Mandrilhadora Forest', horasDia: 8, ativa: true, criadoEm: iso(-30), atualizadoEm: iso(-30) });
set('equipes/' + E + '/terceirizadas/tMetal', { nome: 'Metalúrgica Teste', ativa: true, criadoEm: iso(-30), atualizadoEm: iso(-30) });
banco.fechar();
console.log('Banco de desenvolvimento semeado em ' + dados);
console.log('Contas: ' + PESSOAS.map((p) => p[0] + '@teste.local').join(', ') + ' (senha de teste do projeto)');
