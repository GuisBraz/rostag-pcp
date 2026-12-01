/* ---------------------------------------------------------------------------
   Todas as OPs (todos os cargos), em três cartões:
     - Em andamento: as OPs a programar e as programadas (lista em tela cheia)
     - Finalizadas: as commessas não finalizadas com peças prontas; cada uma
       abre a lista das peças, com o destino (filtro por destino) e o romaneio
       do que está à vista. Gerência, GP e técnico do projeto dão o destino.
     - RNC: as OPs não conformes
--------------------------------------------------------------------------- */
import { estado, buscarProjeto, opVisivel } from '../estado.js';
import * as Prog from '../dominio/programacao.js';
import './listaOps.js';
import { esc, br, hoje, numeroBr } from '../nucleo/fmt.js';
import { T } from '../i18n/index.js';
import * as Fin from '../dominio/finalizadas.js';
import * as Projeto from '../dominio/projeto.js';
import * as Auth from '../dados/auth.js';
import * as DadosProg from '../dados/programacao.js';
import { $, registrarAcoes, comBotaoOcupado } from './dom.js';
import { abrirModal } from './modal.js';
import { toast } from './toast.js';
import { avisoErro } from './app.js';
import { garantirXlsx } from './bibliotecas.js';

const ICONE = { expedicao: '🚚', montagem: '🔧', pintura: '🎨', servicoExterno: '🏭', semDestino: '❔', todas: '✅' };
let aberto = { grupo: null, projetoId: null, destino: '' };

// Só projetos em andamento (concluído, cancelado ou excluído some).
function projetoAberto(pid) { const p = buscarProjeto(pid); return p ? Projeto.aberto(p) : !estado.leProjetos; }
function pecasAtuais() { return Fin.pecas(estado.ops); }

function podeDestinar(projetoId) {
  if (Auth.souGerente()) return true;
  const p = buscarProjeto(projetoId);
  if (!p) return false;
  const papel = Auth.papel(), uid = Auth.uid();
  return (papel === 'gp' && p.gpUid === uid) || (papel === 'tecnico' && p.responsavelUid === uid);
}

export function renderFinalizadas() {
  const lista = pecasAtuais();
  const c = Fin.contagem(lista, projetoAberto);
  // OPs em andamento e em RNC (dos projetos em andamento)
  const fila = Prog.opsNaFila(estado.maquinas);
  const vivas = estado.ops.filter(opVisivel).map(function (o) { return Prog.situacao(o, o.area === 'usinagem' && fila.has(o.id)); });
  const nAProgramar = vivas.filter(function (s) { return s === 'emAberto'; }).length;
  const nProgramadas = vivas.filter(function (s) { return s === 'programada' || s === 'baixaCq'; }).length;
  const nRnc = vivas.filter(function (s) { return s === 'rnc'; }).length;
  const cartao = function (classe, acao, arg, icone, rotulo, n, dica) {
    return '<button type="button" class="card fin-botao fin-' + classe + '" data-acao="' + acao + '" data-arg="' + arg + '">' +
      '<span class="fin-icone" aria-hidden="true">' + icone + '</span><span class="fin-rot">' + esc(rotulo) + '</span>' +
      '<span class="fin-n">' + n + '</span><span class="hint-txt">' + esc(dica) + '</span></button>';
  };
  $('fin-botoes').innerHTML =
    cartao('andamento', 'abrirListaOpsGrupo', 'andamento', '⚙', T('fin.g.andamento'), nAProgramar + nProgramadas, T('fin.andamentoDica', nAProgramar, nProgramadas)) +
    cartao('todas', 'abrirFinGrupo', Fin.TODAS, ICONE.todas, T('fin.g.todas'), c.todas, T('fin.pecasProntas')) +
    cartao('rnc', 'abrirListaOpsGrupo', 'rnc', '⚠', T('fin.g.rnc'), nRnc, T('fin.ops'));
  renderJanelas();
}

/* --------------------------------------------------------- tela cheia 1 */
function abrirGrupo(g) {
  if (g !== Fin.TODAS && Fin.GRUPOS.indexOf(g) < 0) return;
  aberto = { grupo: g, projetoId: null, destino: '' };
  renderCommessas();
  abrirModal('modal-fin-commessas', { aoFechar: function () { aberto.grupo = null; } });
}
function renderCommessas() {
  const g = aberto.grupo;
  if (!g) return;
  const lista = Fin.commessas(pecasAtuais(), g, projetoAberto);
  $('finc-titulo').textContent = ICONE[g] + ' ' + T('fin.g.' + g);
  $('finc-sub').textContent = T('fin.commessasSub', lista.length);
  $('finc-lista').innerHTML = lista.length ? lista.map(function (c) {
    const p = buscarProjeto(c.projetoId);
    return '<button type="button" class="card fin-commessa" data-acao="abrirFinCommessa" data-arg="' + esc(c.projetoId) + '">' +
      '<b class="mono">' + esc(c.commessa) + '</b><span>' + esc((p && p.descricao) || c.descricaoProjeto || '') + '</span>' +
      '<span class="hint-txt">' + esc(c.cliente || '') + '</span>' +
      '<span class="fin-commessa-n">' + esc(T('fin.prontasDe', c.prontas, c.total)) + '</span></button>';
  }).join('') : '<div class="empty-state">' + esc(T('fin.semCommessas')) + '</div>';
}

/* --------------------------------------------------------- tela cheia 2 */
function abrirCommessa(pid) {
  aberto.projetoId = pid;
  aberto.destino = '';
  renderItens();
  abrirModal('modal-fin-itens', { aoFechar: function () { aberto.projetoId = null; } });
}
// Nome do que está à vista: o destino escolhido ou "Finalizadas"
function nomeAtual() {
  const g = aberto.grupo === Fin.TODAS ? (aberto.destino || Fin.TODAS) : aberto.grupo;
  return T('fin.g.' + g);
}
// Peças da commessa; na tela Finalizadas, o filtro de destino ('' = todas as peças)
function itensAtuais() {
  const l = Fin.itensDaCommessa(pecasAtuais(), aberto.projetoId, aberto.grupo);
  if (aberto.grupo !== Fin.TODAS || !aberto.destino) return l;
  return l.filter(function (i) { return i.pronta && Fin.grupo(i) === aberto.destino; });
}
function renderItens() {
  const g = aberto.grupo, pid = aberto.projetoId;
  if (!g || !pid) return;
  const todas = g === Fin.TODAS;
  const itens = itensAtuais();
  const p = buscarProjeto(pid), i0 = itens[0] || {};
  const destinar = podeDestinar(pid);
  const disp = itens.filter(function (i) { return i.situacao === 'disponivel'; });
  // filtro por destino (só na tela Finalizadas), com quantas peças prontas há em cada um
  const doProjeto = Fin.itensDaCommessa(pecasAtuais(), pid, g).filter(function (i) { return i.pronta; });
  $('fini-destinos').hidden = !todas;
  if (todas) {
    $('fini-destinos').innerHTML = [''].concat(Fin.GRUPOS).map(function (d) {
      const n = d ? doProjeto.filter(function (i) { return Fin.grupo(i) === d; }).length : doProjeto.length;
      const ativo = aberto.destino === d;
      return '<button type="button" role="tab" aria-selected="' + ativo + '" class="' + (ativo ? 'ativa' : '') + '" data-acao="filtroFinDestino" data-arg="' + d + '">' +
        (d ? ICONE[d] + ' ' : '') + esc(d ? T('fin.g.' + d) : T('ord.todas')) + '<b>' + n + '</b></button>';
    }).join('');
  }
  const nomeGrupo = nomeAtual();
  $('fini-titulo').textContent = T('fin.itensTit', (p && p.commessa) || i0.commessa || '', nomeGrupo);
  $('fini-sub').textContent = [(p && p.descricao) || i0.descricaoProjeto, (p && p.cliente) || i0.cliente].filter(Boolean).join(' · ');
  $('fini-resumo').textContent = T(g === 'semDestino' || aberto.destino === 'semDestino' ? 'fin.resumoSem' : 'fin.resumo', disp.length, itens.length);
  $('fini-romaneio').hidden = g === 'semDestino' || aberto.destino === 'semDestino';
  $('fini-romaneio').disabled = !disp.length;
  const colDestino = destinar || todas;
  $('fini-lista').innerHTML = '<div class="table-wrap"><table class="ord-tab fin-tab"><thead><tr><th>' + esc(T('fab.cDesenho')) + '</th><th>' + esc(T('fab.cPos')) + '</th><th>' +
    esc(T('fab.cDescricao')) + '</th><th>OP</th><th class="num">' + esc(T('fab.cQtd')) + '</th><th class="num">' + esc(T('fab.cPeso')) + '</th><th>' + esc(T('fab.cSituacao')) + '</th>' +
    (colDestino ? '<th>' + esc(T('fin.destino')) + '</th>' : '') + '</tr></thead><tbody>' +
    itens.map(function (i) {
      const sitTxt = todas ? T(i.pronta ? 'fin.sit.pronta' : 'fin.sit.emProducao')
        : i.situacao === 'outroDestino' ? T('fin.sit.outroDestino', T('fin.g.' + Fin.grupo(i))) : T('fin.sit.' + (g === 'semDestino' && i.situacao === 'disponivel' ? 'semDestino' : i.situacao));
      const nums = i.ops.filter(function (o) { return o.status !== 'morta'; }).map(function (o) { return o.numero; }).join(' / ');
      let acao = '';
      if (destinar && i.pronta) {
        acao = '<td class="fin-destinos">' + Fin.DESTINOS.map(function (d) {
          const atual = i.destino === d;
          return '<button type="button" class="btn btn-mini ' + (atual ? 'btn-primary' : 'btn-outline') + '" data-acao="destinarPeca" data-arg="' + esc(i.id) + '" data-arg2="' + d + '"' + (atual && i.destinoGravado ? ' disabled' : '') + '>' +
            ICONE[d] + ' ' + esc(T('fin.g.' + d)) + '</button>';
        }).join('') + '</td>';
      } else if (colDestino) acao = '<td>' + (i.pronta ? ICONE[Fin.grupo(i)] + ' ' + esc(T('fin.g.' + Fin.grupo(i))) : '') + '</td>';
      return '<tr class="fin-' + i.situacao + '"><td class="mono">' + esc(i.desenho) + '</td><td>' + esc(i.posicao || '—') + '</td><td>' + esc(i.descricao || '—') + '</td>' +
        '<td class="mono">' + esc(nums) + '</td><td class="num">' + numeroBr(i.qtd) + '</td><td class="num">' + numeroBr(i.pesoTotal) + '</td>' +
        '<td><span class="pill-fin fin-sit-' + esc(i.situacao) + '">' + esc(sitTxt) + '</span></td>' + acao + '</tr>';
    }).join('') + '</tbody></table></div>';
}

export function renderJanelas() {
  if (aberto.grupo && $('modal-fin-commessas').classList.contains('open')) renderCommessas();
  if (aberto.projetoId && $('modal-fin-itens').classList.contains('open')) renderItens();
}

/* --------------------------------------------------------------- romaneio */
// Planilha simples (o modelo da empresa entra depois): cabeçalho do projeto
// e as peças disponíveis, com totais.
function exportarRomaneio(_a, _b, btn) {
  const g = aberto.grupo, pid = aberto.projetoId;
  if (!g || !pid) return;
  const r = Fin.romaneio(itensAtuais());
  if (!r.linhas.length) return;
  const p = buscarProjeto(pid), i0 = itensAtuais()[0] || {};
  const commessa = (p && p.commessa) || i0.commessa || '';
  comBotaoOcupado(btn, garantirXlsx().then(function (XLSX) {
    const aoa = [
      [T('fin.romTitulo', nomeAtual().toUpperCase())],
      [T('fab.cCommessa'), commessa],
      [T('fin.romCliente'), (p && p.cliente) || i0.cliente || ''],
      [T('fin.romProjeto'), (p && p.descricao) || i0.descricaoProjeto || ''],
      [T('fin.romData'), br(hoje())],
      [],
      ['Item', T('fab.cDesenho'), T('fab.cPos'), T('fab.cDescricao'), T('pdf.campo.produto'), 'OP', T('fab.cQtd'), T('fin.romPesoUnit'), T('fin.romPesoTotal')]
    ];
    r.linhas.forEach(function (l) { aoa.push([l.item, l.desenho, l.posicao, l.descricao, l.produto, l.ops, l.qtd, l.pesoUnit, l.pesoTotal]); });
    aoa.push([]);
    aoa.push(['', '', '', T('fin.romTotal'), '', '', r.totais.qtd, '', r.totais.peso]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 6 }, { wch: 16 }, { wch: 9 }, { wch: 40 }, { wch: 14 }, { wch: 26 }, { wch: 8 }, { wch: 14 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'ROMANEIO');
    XLSX.writeFile(wb, ('ROMANEIO - ' + commessa + ' - ' + nomeAtual()).replace(/[\\/:*?"<>|]+/g, '-') + '.xlsx');
    toast(T('fin.romaneioOk', r.linhas.length));
  }).catch(function (e) { console.warn(e); toast(T('av.erroBaixar'), { tipo: 'erro' }); }));
}

function destinar(pecaId, destino, btn) {
  const peca = pecasAtuais().find(function (x) { return x.id === pecaId; });
  if (!peca || Fin.DESTINOS.indexOf(destino) < 0 || !podeDestinar(peca.projetoId)) return;
  comBotaoOcupado(btn, DadosProg.definirDestino(peca.ops, destino).then(function () {
    toast(T('fin.destinoOk', peca.descricao || peca.desenho, T('fin.g.' + destino)));
  }).catch(function (e) { avisoErro(e); }));
}

registrarAcoes({
  abrirFinGrupo: abrirGrupo,
  abrirFinCommessa: abrirCommessa,
  filtroFinDestino: function (d) { aberto.destino = Fin.GRUPOS.indexOf(d) >= 0 ? d : ''; renderItens(); },
  exportarRomaneio: exportarRomaneio,
  destinarPeca: function (id, destino, btn) { destinar(id, destino, btn); }
});
