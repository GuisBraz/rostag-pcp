/* ===========================================================================
   ROSTAG PCP — Planejamento e Controle de Produção
   Ponto de entrada: liga a interface, o login e os dados da equipe.

   Camadas (js/):
     nucleo/   preferências e formatação (datas, escape)
     i18n/     textos em português e inglês
     dominio/  regras de negócio puras: cronograma, status, alertas, séries
     dados/    Firebase: conta/equipes (auth.js) e projetos (store.js)
     ui/       telas e componentes
   =========================================================================== */
import { prefs, carregarPrefsDoUsuario, aplicarPerfil, resetarPrefs, temaInicial } from './nucleo/prefs.js';
import { FIREBASE_PRONTO, iniciarFirebase } from './dados/firebase.js';
import * as Auth from './dados/auth.js';
import * as Store from './dados/store.js';
import * as DadosCarga from './dados/carga.js';
import * as Ops from './dados/ops.js';
import * as DadosRncs from './dados/rncs.js';
import * as DadosChecklist from './dados/checklist.js';
import './ui/vigiaLargura.js';
import * as Calendario from './dominio/calendario.js';
import * as BomResumo from './ui/bomResumo.js';
import * as UiContratos from './ui/contratos.js';
import * as Despertador from './ui/despertador.js';
import * as DadosPgms from './dados/pgms.js';
import * as DadosProg from './dados/programacao.js';
import * as DadosComerciais from './dados/comerciais.js';
import * as DadosTarefas from './dados/tarefas.js';
import * as Cronograma from './dominio/cronograma.js';
import * as Projeto from './dominio/projeto.js';
import * as Papeis from './dominio/papeis.js';
import { T } from './i18n/index.js';
import { estado, buscarProjeto, limparFiltros } from './estado.js';
import { $, iniciarDespachante } from './ui/dom.js';
import { iniciarModais, fecharTodos } from './ui/modal.js';
import { toast } from './ui/toast.js';
import { redesenhar, atualizarChip, renderTudo, persistir } from './ui/app.js';
import { CHECKLIST_PADRAO, CHECKLIST_PADRAO_DESDE } from './dominio/constantes.js';
import { aplicarRota, irPara, abaInicial } from './ui/rota.js';
import { aplicarTema, aplicarIdioma, aplicarPrefs, renderChecklistInfo } from './ui/preferencias.js';
import { renderAtalhos, iniciarAtalhos } from './ui/atalhos.js';
import { escutarNotificacoes, pararNotificacoes } from './ui/notificacoes.js';
import { pararInscricaoChat } from './ui/detalhe.js';
import { iniciarSidebar } from './ui/sidebar.js';
import { registrarServiceWorker } from './ui/atualizacao.js';
import { atualizarBadge } from './ui/filtros.js';
import { mostrarViewAcesso, mostrarTelaAcesso, convitePendente, consumirConviteSeHouver } from './ui/acesso.js';
import { atualizarSeletorEquipe, atualizarSemEquipe } from './ui/minhasEquipes.js';
import { renderEquipe } from './ui/equipe.js';
import './ui/formulario.js';
import './ui/ano.js';
import './ui/dados.js';
import './ui/checklistPadrao.js';

let uidCarregado = null;       // de quem são as preferências aplicadas
let equipeCarregada = null;    // de qual equipe são os projetos escutados
let papelCarregado = null;     // a consulta muda conforme o cargo

/* ------------------------------------------------------------ dados */
function aoReceberProjetos(lista) {
  const primeira = !estado.carregado;
  // o técnico também vê os projetos que ainda aguardam o cronograma do GP (bloco cinza na
  // lista, só consulta); as tarefas e o aviso só chegam quando o cronograma é definido
  estado.projetos = lista;
  estado.carregado = true;
  Cronograma.invalidar();
  migrarChecklistsUmaVez();
  // Gerência: projetos com a planilha subida antes do resumo da BOM ganham o resumo
  if (primeira) setTimeout(BomResumo.conferirTodos, 4000);
  if (primeira) {
    aplicarRota();
    if (estado.rotaPendente) {
      const alvo = estado.rotaPendente;
      estado.rotaPendente = null;
      if (buscarProjeto(alvo)) irPara('projetos', alvo);
    }
  }
  redesenhar();
}

// Checklist padrão novo (CHECKLIST_PADRAO): troca nos projetos com o PCP em
// andamento que a pessoa pode editar, uma vez por sessão. Projeto com PCP
// concluído fica como está (Projeto.migrarChecklist decide).
let checklistMigrado = false;
function migrarChecklistsUmaVez() {
  if (checklistMigrado) return;
  const papel = Auth.papel();
  if (['gerente_pcp', 'gp', 'tecnico'].indexOf(papel) < 0) return;
  checklistMigrado = true;
  const meus = estado.projetos.filter(function (p) {
    if (!Projeto.aberto(p)) return false;
    if (papel === 'gerente_pcp') return true;
    return Auth.ehMeu(papel === 'gp' ? p.gpUid : p.responsavelUid);
  });
  const mudaram = meus.filter(function (p) { return Projeto.migrarChecklist(p, CHECKLIST_PADRAO.slice()); });
  if (mudaram.length) { Cronograma.invalidar(); persistir().catch(function () {}); }
}
function migrarChecklistPadraoDaEquipe(c) {
  if (!c || !Papeis.gereProjetos(Auth.papel())) return;
  if (String(c.atualizadoEm || '') >= CHECKLIST_PADRAO_DESDE) return;   // já salva depois da troca: é escolha da equipe
  DadosChecklist.salvar(CHECKLIST_PADRAO.map(function (t) { return { t: t, dias: 0 }; }), c.atualizadoEm || null).catch(function (e) { console.warn('checklist padrão não atualizado:', e); });
}

function aoFalharProjetos(e) {
  if (e && e.code === 'permission-denied') return;   // perdeu o acesso: o Auth já cuida de voltar ao hub
  atualizarChip('erro');
  toast(T('t.erroCarregar'), { tipo: 'erro' });
}

function aoReceberOps(lista) {
  estado.ops = lista;
  estado.opsCarregadas = true;
  redesenhar();
}

function escutarEquipe() {
  equipeCarregada = Auth.equipeAtualId();
  papelCarregado = Auth.papel();
  checklistMigrado = false;
  estado.projetos = [];
  estado.carregado = false;
  estado.ops = [];
  estado.opsCarregadas = false;
  estado.rncs = [];
  estado.idDetalhe = null;
  limparFiltros();
  atualizarBadge('dash', estado.filtroDash);
  atualizarBadge('proj', estado.filtroProj);
  pararInscricaoChat();
  atualizarChip(navigator.onLine === false ? 'offline' : undefined);
  redesenhar();
  aplicarRota();
  // Programadores e CQ só leem os projetos (aba Projetos em modo consulta).
  if (Papeis.leProjetos(papelCarregado) || Papeis.ehCQ(papelCarregado)) {
    Store.escutar(aoReceberProjetos, aoFalharProjetos);
  } else {
    Store.pararEscuta();
    estado.carregado = true;
    aplicarRota();
  }
  Ops.escutar(aoReceberOps, function () { estado.opsCarregadas = true; redesenhar(); });
  if (Papeis.veRnc(papelCarregado) || Papeis.ehCQ(papelCarregado) || Papeis.ehProgramador(papelCarregado)) DadosRncs.escutar(function (l) { estado.rncs = l; redesenhar(); });
  else DadosRncs.pararEscuta();
  // checklist padrão: só quem cria projeto (Gerência e GP) precisa
  estado.checklistPadrao = null;
  if (Papeis.gereProjetos(papelCarregado)) DadosChecklist.escutar(function (c) { estado.checklistPadrao = c; renderChecklistInfo(); migrarChecklistPadraoDaEquipe(c); });
  else DadosChecklist.pararEscuta();
  estado.maquinas = []; estado.cfgFabrica = {}; estado.setores = {};
  // PGMs (programas de corte): o técnico inclui, a programadora de caldeiraria programa
  estado.pgms = [];
  // contratos com OM (Configurações): toda a equipe lê, para agrupar e nomear as OMs
  UiContratos.iniciar();
  // planilha "Controle de Commesse": a Gerência traz os projetos novos a cada 5 min
  Despertador.iniciar();
  if (papelCarregado === 'tecnico' || papelCarregado === 'planejador' || papelCarregado === 'prog_caldeiraria' || Papeis.ehGerente(papelCarregado)) DadosPgms.escutar(function (l) { estado.pgms = l; redesenhar(); });
  else DadosPgms.pararEscuta();
  // recursos da caldeiraria (empresas, pessoas, dias de trabalho): Carga Fábrica
  estado.recursosCald = {};
  if (papelCarregado === 'prog_caldeiraria' || Papeis.ehGerente(papelCarregado)) DadosProg.escutarRecursos(function (c) { estado.recursosCald = c; redesenhar(); });
  else DadosProg.pararRecursos();
  if (Papeis.veCarga(papelCarregado)) {
    DadosCarga.escutar(function (m) { estado.maquinas = m; redesenhar(); }, function (c) { estado.cfgFabrica = c; redesenhar(); }, function (s) { estado.setores = s; redesenhar(); },
      function (cal) { Calendario.definir(cal); redesenhar(); }, function (s) { estado.protheus = s; redesenhar(); });
  } else {
    DadosCarga.pararEscuta();
  }
  // tarefas avulsas: toda a equipe (cada um vê as suas em "Minhas tarefas")
  estado.tarefas = [];
  DadosTarefas.escutar(function (l) { estado.tarefas = l; redesenhar(); });
  // serviços externos: o técnico é avisado para cobrar o fornecedor
  estado.servicosDocs = [];
  if (papelCarregado === 'tecnico' || papelCarregado === 'planejador') DadosComerciais.escutarServicos(function (l) { estado.servicosDocs = l; redesenhar(); });
  else DadosComerciais.pararServicos();
  // equipe de antes dos cargos novos: o gerente converte os papéis uma vez
  Auth.migrarPapeisEquipe().then(function (n) { if (n) toast(T('cfg.papeisMigrados', n)); });
}

/* ------------------------------------------------------------ sessão */
function aplicarRestricoesPapel() {
  const papel = Auth.papel();
  estado.leProjetos = Papeis.leProjetos(papel);
  const gestor = Papeis.gereProjetos(papel);
  const veProjetos = Papeis.veProjetos(papel);
  document.body.classList.toggle('visao-planejador', !gestor);
  document.body.classList.toggle('visao-fabrica', !veProjetos);
  document.body.classList.toggle('visao-gerente', Papeis.ehGerente(papel));
  document.body.classList.toggle('detalhe-areas', Papeis.ehGerente(papel) || papel === 'gp');
  document.body.classList.toggle('painel-novo', Papeis.ehGerente(papel) || papel === 'gp' || papel === 'tecnico' || Papeis.ehProgramador(papel) || Papeis.ehCQ(papel));
  document.body.classList.toggle('visao-cq', Papeis.ehCQ(papel));
  document.body.classList.toggle('sem-atencao', Papeis.ehGerente(papel) || papel === 'gp');
  document.body.classList.toggle('visao-programador', Papeis.ehProgramador(papel));
  // programadores e CQ abrem o projeto só para consultar (sem cronograma, checklist e chat)
  document.body.classList.toggle('visao-consulta', Papeis.ehProgramador(papel) || Papeis.ehCQ(papel));
  $('btn-novo-projeto').style.display = gestor ? '' : 'none';
  $('dados-acoes-escrita').style.display = gestor ? 'contents' : 'none';
  // programadores: painel e linha do tempo (só leitura), sem a lista de projetos
  const leProjetos = Papeis.leProjetos(papel);
  const area = Papeis.areaDoProgramador(papel);
  // Gerência e GP: as OPs ficam em Ordens de Produção (sem Carga, Fábrica e Todas as OPs)
  const gerOuGp = Papeis.ehGerente(papel) || papel === 'gp';
  // programadores: Projetos (só leitura), sem "Todas as OPs"; a caldeiraria tem a
  // Carga Fábrica e a Carga Máquina (cortes); Linha do Tempo para todos os cargos
  [['painel', leProjetos || Papeis.ehCQ(papel) || !Auth.membro()], ['projetos', veProjetos || !!area || Papeis.ehCQ(papel)], ['linha', Auth.membro()],
    ['carga', Papeis.veCarga(papel) && !gerOuGp], ['fabrica', area !== 'usinagem' && papel !== 'tecnico' && !gerOuGp],
    ['ordens', !!area || gerOuGp || papel === 'tecnico'], ['finalizadas', Auth.membro() && !gerOuGp && !area]].forEach(function (x) {
    const b = document.querySelector('.side-item[data-tab="' + x[0] + '"]');
    if (b) b.style.display = x[1] ? '' : 'none';
  });
  // ordem do menu dos programadores
  const ORDEM = area === 'usinagem' ? ['painel', 'carga', 'projetos', 'linha', 'ordens', 'rnc', 'tarefas', 'notificacoes']
    : area === 'caldeiraria' ? ['painel', 'fabrica', 'carga', 'projetos', 'linha', 'ordens', 'rnc', 'tarefas', 'notificacoes'] : null;
  document.querySelectorAll('.sidebar-nav .side-item').forEach(function (b) {
    const k = b.dataset.tab || (b.dataset.acao === 'abrirMinhasTarefas' ? 'tarefas' : '');
    const i = ORDEM ? ORDEM.indexOf(k) : -1;
    b.style.order = ORDEM ? String(i < 0 ? 99 : i) : '';
  });
  // a usinagem programa na "Carga Máquina"
  // a caldeiraria programa na "Carga Fábrica"
  const rotFab = document.querySelector('.side-item[data-tab="fabrica"] .label');
  if (rotFab) rotFab.textContent = T(area === 'caldeiraria' ? 'nav.cargaFabrica' : 'nav.fabrica');
  const rotCarga = document.querySelector('.side-item[data-tab="carga"] .label');
  if (rotCarga) rotCarga.textContent = T(area === 'usinagem' ? 'nav.cargaMaquina' : area === 'caldeiraria' ? 'nav.cargaCortes' : 'nav.carga');
  const bRnc = document.querySelector('.side-item[data-tab="rnc"]');
  if (bRnc) bRnc.style.display = Papeis.veRnc(papel) || Papeis.ehCQ(papel) || !!area ? '' : 'none';
}

function aplicarUsuario() {
  const u = Auth.usuarioAtual();
  carregarPrefsDoUsuario(u.uid);
  aplicarPerfil(Auth.perfilAtual());
  if (!prefs.nome) prefs.nome = Auth.nomeExibicao();
  aplicarTema();
  aplicarIdioma();
  aplicarPrefs();
  renderAtalhos();
  escutarNotificacoes();
}

// Deixa a equipe (ou a conta). As notificações são da pessoa, não da equipe:
// continuam escutadas no hub, e só param quando a conta sai (ver atualizarSessao).
function sairDoApp() {
  Store.pararEscuta();
  Store.pararTodos();
  estado.projetosFabrica = null;
  Despertador.parar();
  UiContratos.parar();
  DadosPgms.pararEscuta();
  DadosProg.pararRecursos();
  Ops.pararEscuta();
  DadosRncs.pararEscuta();
  DadosChecklist.pararEscuta();
  DadosComerciais.pararServicos();
  DadosTarefas.pararEscuta();
  pararInscricaoChat();
  fecharTodos();
  equipeCarregada = null;
  papelCarregado = null;
  estado.projetos = [];
  estado.carregado = false;
  estado.ops = [];
  estado.opsCarregadas = false;
  estado.rncs = [];
  estado.idDetalhe = null;
}

function atualizarSessao() {
  $('tela-carregando').style.display = 'none';
  const u = Auth.usuarioAtual();

  if (!u) {
    if (uidCarregado) { uidCarregado = null; sairDoApp(); pararNotificacoes(); resetarPrefs(); prefs.tema = temaInicial(); aplicarTema(); aplicarIdioma(); }
    $('app-shell').style.display = 'none';
    mostrarTelaAcesso(true);
    mostrarViewAcesso(convitePendente ? 'cadastro' : 'entrar');
    return;
  }

  if (u.uid !== uidCarregado) { sairDoApp(); uidCarregado = u.uid; aplicarUsuario(); }

  // logado: o app abre sempre (sem equipe, só Painel, Notificações e
  // Configurações, com o botão "Entrar em uma equipe" no topo)
  mostrarTelaAcesso(false);
  $('app-shell').style.display = '';
  atualizarSemEquipe();
  atualizarSeletorEquipe();
  if (!Auth.podeEntrar()) {
    if (equipeCarregada) sairDoApp();
    aplicarRestricoesPapel();
    aplicarRota();
    // um convite pendente (link aberto antes do login) é usado direto
    if (convitePendente) consumirConviteSeHouver();
    return;
  }

  aplicarRestricoesPapel();
  atualizarSeletorEquipe();
  if (Auth.equipeAtualId() !== equipeCarregada || Auth.papel() !== papelCarregado) {
    const trocouEquipe = equipeCarregada && Auth.equipeAtualId() !== equipeCarregada;
    escutarEquipe();
    if (trocouEquipe) { irPara(abaInicial()); toast(T('hub.equipeCarregada', Auth.equipeAtualNome())); }
  } else if (estado.idDetalhe) {
    redesenhar();
  }
  if ($('stab-equipe').classList.contains('active')) renderEquipe();
}

/* -------------------------------------------------------------- boot */
function bootar() {
  prefs.tema = temaInicial();
  aplicarTema();
  aplicarIdioma();
  iniciarDespachante();
  iniciarModais();
  iniciarAtalhos();
  iniciarSidebar();
  renderAtalhos();
  registrarServiceWorker();

  if (!FIREBASE_PRONTO) {
    $('tela-carregando').style.display = 'none';
    mostrarTelaAcesso(true);
    mostrarViewAcesso('entrar');
    $('login-erro').textContent = T('x.semFirebase');
    return;
  }
  iniciarFirebase();
  Auth.aoMudar(atualizarSessao);
  Auth.inicializar();

  // o dia vira com a página aberta: revalida as datas a cada 10 minutos
  setInterval(function () {
    if (estado.carregado && !document.querySelector('.modal-overlay.open')) { Cronograma.invalidar(); renderTudo(); }
  }, 600000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && estado.carregado) { Cronograma.invalidar(); renderTudo(); }
  });
}

bootar();
