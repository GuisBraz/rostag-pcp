/* ---------------------------------------------------------------------------
   Service worker do ROSTAG PCP — deixa o app instalado abrir sem internet.

   Estratégia "rede primeiro": sempre tenta buscar a versão mais nova do
   site; só usa a cópia guardada quando está offline. Assim uma publicação
   nova aparece no próximo carregamento, sem ficar presa em cache.
   Os dados (Firestore) não passam por aqui: o próprio SDK guarda o cache.
--------------------------------------------------------------------------- */
const CACHE = 'rostag-pcp-v69';
const ARQUIVOS = [
  './', 'index.html', 'manifest.json', 'css/app.css', 'css/temas.css', 'vendor/chart.umd.min.js', 'img/logo.png',
  'img/favicon.png', 'img/sobre.jpg', 'img/logo-sofir.png', 'img/login-arte.webp', 'img/login-fundo.webp',
  'icon-192.png', 'icon-512.png',
  'js/estado.js', 'js/main.js',
  'js/nucleo/fmt.js', 'js/nucleo/prefs.js',
  'js/i18n/en.js', 'js/i18n/index.js', 'js/i18n/pt.js',
  'js/dominio/alertas.js', 'js/dominio/avanco.js', 'js/dominio/carga.js', 'js/dominio/controle.js', 'js/dominio/contratos.js', 'js/dominio/calendario.js', 'js/dominio/comerciais.js', 'js/dominio/constantes.js',
  'js/dominio/cronograma.js', 'js/dominio/desempenho.js', 'js/dominio/finalizadas.js', 'js/dominio/opManual.js',
  'js/dominio/opPdf.js', 'js/dominio/papeis.js', 'js/dominio/pedidoPdf.js', 'js/dominio/planilha.js', 'js/dominio/producao.js',
  'js/dominio/programacao.js', 'js/dominio/recursos.js', 'js/dominio/andamento.js', 'js/dominio/pgm.js', 'js/dominio/projeto.js', 'js/dominio/rnc.js', 'js/dominio/semana.js',
  'js/dominio/serie.js', 'js/dominio/servicos.js', 'js/dominio/tarefas.js',
  'js/dados/contratos.js', 'js/dados/auth.js', 'js/dados/avanco.js', 'js/dados/carga.js', 'js/dados/cascata.js', 'js/dados/checklist.js', 'js/dados/comerciais.js', 'js/dados/firebase.js',
  'js/dados/ops.js', 'js/dados/pgms.js', 'js/dados/programacao.js', 'js/dados/rncs.js', 'js/dados/store.js', 'js/dados/tarefas.js',
  'js/ui/acesso.js', 'js/ui/ano.js', 'js/ui/app.js', 'js/ui/atalhos.js', 'js/ui/atualizacao.js', 'js/ui/avanco.js',
  'js/ui/bibliotecas.js', 'js/ui/carga.js', 'js/ui/cargaEspecial.js', 'js/ui/cargaFabrica.js', 'js/ui/cargaMaquina.js', 'js/ui/checklistPadrao.js', 'js/ui/comerciais.js', 'js/ui/componentes.js', 'js/ui/dados.js', 'js/ui/despertador.js', 'js/ui/contratos.js', 'js/ui/calendarioEditor.js', 'js/ui/vigiaLargura.js', 'js/ui/bomResumo.js',
  'js/ui/desempenho.js', 'js/ui/detalhe.js', 'js/ui/dom.js', 'js/ui/equipe.js', 'js/ui/fabrica.js',
  'js/ui/filtros.js', 'js/ui/finalizadas.js', 'js/ui/formulario.js', 'js/ui/gerencia.js', 'js/ui/graficos.js',
  'js/ui/linha.js', 'js/ui/listaOps.js', 'js/ui/minhasEquipes.js', 'js/ui/modal.js', 'js/ui/notificacoes.js', 'js/ui/opDetalhe.js',
  'js/ui/opManual.js', 'js/ui/opPdf.js', 'js/ui/ordens.js', 'js/ui/painel.js', 'js/ui/painelCq.js', 'js/ui/pdfTexto.js',
  'js/ui/pedidos.js', 'js/ui/pgms.js', 'js/ui/preferencias.js', 'js/ui/projetoTecnico.js', 'js/ui/programacao.js', 'js/ui/projetos.js', 'js/ui/qualidade.js',
  'js/ui/rncPdf.js', 'js/ui/rota.js', 'js/ui/servicos.js', 'js/ui/sidebar.js', 'js/ui/tarefas.js', 'js/ui/toast.js'
];
// SDK do Firebase (gstatic): sem ele o app não abre offline. A URL tem a
// versão, então o conteúdo nunca muda — cache primeiro. Mesmas URLs do index.html.
const SDK = [
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // o SDK não pode travar a instalação: se falhar aqui, entra no cache no primeiro uso
    return c.addAll(ARQUIVOS).then(function () {
      return Promise.all(SDK.map(function (u) { return c.add(new Request(u, { mode: 'cors' })).catch(function () {}); }));
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (nomes) {
    return Promise.all(nomes.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (SDK.indexOf(req.url) >= 0) {
    e.respondWith(caches.match(req.url, { ignoreVary: true }).then(function (r) {
      return r || fetch(req).then(function (resp) {
        if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(function (c) { c.put(req.url, copia); }); }
        return resp;
      });
    }));
    return;
  }
  // resto do Firebase, fontes e CDN: direto na rede, sem passar pelo cache daqui
  if (url.origin !== self.location.origin) return;
  // API do servidor local (dados e eventos ao vivo): nunca pelo cache
  if (url.pathname.indexOf('/api/') === 0) return;
  // "no-cache" revalida com o servidor (ETag): sem isso o cache HTTP do
  // navegador pode servir arquivos velhos misturados com novos logo depois
  // de uma publicação (módulos de versões diferentes não conversam).
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(function (resp) {
    if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(function (c) { c.put(req, copia); }); }
    return resp;
  }).catch(function () {
    return caches.match(req, { ignoreSearch: true }).then(function (r) {
      return r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error());
    });
  }));
});
