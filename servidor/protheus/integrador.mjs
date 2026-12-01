/* ---------------------------------------------------------------------------
   Leitura automática das OPs do Protheus (dentro do servidor do PCP).

   A cada intervalo (padrão 5 min) roda servidor/protheus/ler-ops.ps1, que
   consulta o SQL do Protheus SÓ PARA LER, e grava no banco do PCP:
     - OPs novas (Carga Fábrica / Carga Máquina) e as que mudaram
     - as máquinas da lista que ainda não existem na Carga Máquina
     - a situação da leitura em equipes/{id}/config/protheus
   Sem <dados>/protheus.json (o assistente configurar.ps1 cria), fica
   esperando: confere de novo a cada minuto.
--------------------------------------------------------------------------- */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { converter, planejar, maquinasFaltando } from './mapear.mjs';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const LOTE = 400;
const ESPERA_SEM_CONFIG = 60 * 1000;

// Roda o script de leitura e devolve o JSON dele.
export function executarLeitura(arqConfig) {
  return new Promise(function (ok, falha) {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(AQUI, 'ler-ops.ps1'), '-Config', arqConfig],
      { timeout: 4 * 60 * 1000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      function (e, saida) {
        let j = null;
        try { j = JSON.parse(String(saida || '').trim()); } catch (x) { /* sem JSON */ }
        if (j && j.ok) return ok(j);
        falha(new Error((j && j.erro) || (e && e.message) || 'leitura sem resposta'));
      });
  });
}

function docs(banco, colecao) { return banco.listar(colecao).map(function ([c, reg]) { return Object.assign({ id: c.slice(colecao.length + 1) }, reg.dados); }); }

// Equipe que recebe as OPs: a da configuração ou, havendo uma só, ela.
function equipeAlvo(banco, cfg) {
  if (cfg.equipeId) return cfg.equipeId;
  const l = banco.listar('equipes');
  if (l.length === 1) return l[0][0].slice('equipes/'.length);
  throw new Error(l.length ? 'há mais de uma equipe: informe "equipeId" em protheus.json' : 'nenhuma equipe criada ainda');
}

/** Uma leitura completa. Devolve a situação gravada. */
export async function lerUmaVez({ motor, banco, arqConfig, ler, agora }) {
  const ident = { admin: true };
  const inicio = Date.now();
  const cfg = JSON.parse(fs.readFileSync(arqConfig, 'utf8').replace(/^﻿/, ''));
  const eq = equipeAlvo(banco, cfg);
  const base = 'equipes/' + eq;
  const quando = agora || new Date().toISOString().slice(0, 19);
  const gravarSituacao = function (s) { motor.gravar(ident, { escritas: [{ tipo: 'set', caminho: base + '/config/protheus', dados: s }] }); return s; };
  try {
    const bruto = await ler(arqConfig);
    const lidas = converter(bruto, cfg);
    const ck = banco.ler(base + '/config/checklist');
    const plano = planejar(lidas, docs(banco, base + '/projetos'), docs(banco, base + '/ops'), quando,
      { criarProjetos: cfg.criarProjetos !== false, checklist: ck && ck.dados ? ck.dados.itens : null });
    const escritas = [];
    plano.projetosNovos.forEach(function (p) { escritas.push({ tipo: 'set', caminho: base + '/projetos/' + p.id, dados: p.dados }); });
    maquinasFaltando(cfg, docs(banco, base + '/maquinas'), quando).forEach(function (m) { escritas.push({ tipo: 'set', caminho: base + '/maquinas/' + m.id, dados: m.dados }); });
    plano.criar.forEach(function (c) { escritas.push({ tipo: 'set', caminho: base + '/ops/' + c.id, dados: c.dados }); });
    plano.atualizar.forEach(function (a) { escritas.push({ tipo: 'merge', caminho: base + '/ops/' + a.id, dados: a.dados }); });
    for (let i = 0; i < escritas.length; i += LOTE) motor.gravar(ident, { escritas: escritas.slice(i, i + LOTE) });
    return gravarSituacao({
      ok: true, erro: null, ultimaLeitura: quando, ultimaOk: quando, duracaoMs: Date.now() - inicio,
      lidas: lidas.ops.length, criadas: plano.criar.length, atualizadas: plano.atualizar.length, projetosCriados: plano.projetosNovos.length,
      caldeiraria: plano.porArea.caldeiraria, usinagem: plano.porArea.usinagem,
      semProjeto: plano.semProjeto.slice(0, 100), semCommessa: plano.semCommessa, ignoradas: lidas.ignoradas,
      filial: cfg.filial || '01', desde: cfg.desde || ''
    });
  } catch (e) {
    const antes = banco.ler(base + '/config/protheus');
    return gravarSituacao(Object.assign({}, antes ? antes.dados : {}, { ok: false, erro: String(e.message || e).slice(0, 300), ultimaLeitura: quando }));
  }
}

/** Liga a leitura periódica. Devolve { parar }. */
export function iniciarProtheus({ motor, banco, pastaDados, log, ler }) {
  const arqConfig = path.join(pastaDados, 'protheus.json');
  let timer = null, rodando = false, parado = false;
  function agendar(ms) { if (!parado) { timer = setTimeout(ciclo, ms); timer.unref && timer.unref(); } }
  async function ciclo() {
    if (rodando || parado) return;
    if (!fs.existsSync(arqConfig)) { agendar(ESPERA_SEM_CONFIG); return; }
    rodando = true;
    let intervalo = 5;
    try {
      try { intervalo = Math.max(1, Number(JSON.parse(fs.readFileSync(arqConfig, 'utf8').replace(/^﻿/, '')).intervaloMin) || 5); } catch (e) { /* usa 5 */ }
      const s = await lerUmaVez({ motor, banco, arqConfig, ler: ler || executarLeitura });
      if (s.ok) log('protheus', 'lidas ' + s.lidas + ' OPs: ' + s.criadas + ' novas, ' + s.atualizadas + ' atualizadas, ' + s.projetosCriados + ' projetos criados, ' + s.semProjeto.length + ' commessas sem projeto');
      else log('erro', 'leitura do Protheus: ' + s.erro);
    } catch (e) {
      log('erro', 'leitura do Protheus: ' + (e && e.message));
    } finally {
      rodando = false;
      agendar(intervalo * 60 * 1000);
    }
  }
  agendar(5000);   // primeira leitura logo depois de ligar
  return { parar() { parado = true; if (timer) clearTimeout(timer); }, lerAgora: ciclo };
}
