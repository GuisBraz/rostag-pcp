# Especificação — ROSTAG PCP integrado

Sistema único, da criação da commessa à aprovação das peças na fábrica.
Este documento registra o que foi combinado com o usuário (out/2026). Itens
marcados **(depois)** ficaram para lapidar em outra etapa.

## 1. Fluxo

```
Gerente de PCP (ou GP) cria a commessa ─► GP define o cronograma macro ─► Técnico executa o PCP
        commessa, cliente, entrega,           PCP: início e fim             checklist + planilha de OPs
        GP e técnico responsáveis             Produção: fim                          │
                                                                                     ▼
                       CQ dá baixa em cada OP: ✅ Aprovada  ou  🔴 RNC (formulário R02) → retrabalho → reinspeção
```

Situação do projeto enquanto não tem cronograma: **Aguardando cronograma**
(só Gerente de PCP e GP veem; o técnico ainda não).

## 1.1 Entrada no sistema

1. **Login** (primeira tela) — ou **Criar conta** (nome, e-mail, senha ≥ 8).
   Sem chave de acesso nem plano.
2. **Tem equipe** → entra direto na **equipe principal** (`usuarios/{uid}.equipePrincipal`;
   sem escolha, a primeira em que entrou). "Trocar" vale só na aba atual até sair.
3. **Não tem equipe** → entra no app com menu reduzido (Painel, Notificações,
   Configurações) e o botão **"＋ Entrar em uma equipe"**: entrar por nome + senha,
   por link de convite, ou criar equipe (com "Migrar meus dados" para quem tem o
   espaço antigo).

## 2. Cargos

Uma pessoa tem **um** cargo por equipe. Um projeto tem **um** GP e **um** técnico.

| Ação | Gerente de PCP | GP | Técnico de processo | Prog. usinagem | Prog. caldeiraria | CQ |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Administrar a equipe (convites, cargos, remover) | ✅ | | | | | |
| Criar projeto | ✅ | ✅ (vira o GP do projeto) | | | | |
| Designar GP | ✅ | | | | | |
| Designar técnico | ✅ | ✅ | | | | |
| Cronograma macro e tarefas | ✅ | ✅ | | | | |
| Checklist do PCP | | | ✅ | | | |
| Subir a planilha de OPs | ✅ | | ✅ | | | |
| Ver OPs | todas | dos projetos dele | dos projetos dele | todas de usinagem | todas de caldeiraria | todas |
| Dar baixa na OP (Aprovar / RNC / reinspeção) | | | | | | ✅ |
| Aba RNC (formulário e PDF) | ✅ (leitura) | dos projetos dele (leitura) | dos projetos dele (leitura) | | | ✅ (edita) |
| Paralisar / cancelar projeto | ✅ (direto ou aprovando pedido) | pede à Gerência | | | | |
| Projetos que vê | todos | os dele | os dele (após o cronograma) | — | — | — |

- **Não há mais coordenador.** A Gerência pode ter várias pessoas; qualquer
  gerente administra a equipe e troca a senha. Ninguém muda o próprio cargo e
  gerente não sai sozinho (outro gerente muda o cargo dele antes), então a
  equipe nunca fica sem Gerência. Em equipe antiga, quem a criou vale como
  gerente até a migração gravar `papeisMigrados` na equipe.
- Programadores apenas **consultam** as OPs da área (não dão baixa).
- **Migração** das equipes que já existem: quem criou → Gerente de PCP,
  GP → GP, Planejador → Técnico de processo. Programadores e CQ são
  atribuídos depois pelo Gerente de PCP. Quem entra pelo nome + senha da
  equipe entra como Técnico de processo.

## 3. Cronograma macro

Duas etapas, cada uma com início e fim, mais a entrega:

- **PCP:** início e fim informados pelo GP (ou Gerente de PCP). As tarefas do
  checklist são encadeadas dentro dessa janela; se ainda não têm duração, o
  sistema distribui os dias úteis entre elas **(ajuste fino: depois)**.
- **Produção:** o início é **sempre o fim do PCP** (datas atreladas); o GP
  informa só o fim.
- **Nada se move sozinho.** Se o PCP atrasar, o sistema marca *PCP atrasado*,
  conta os dias e notifica GP e Gerente de PCP; quem decide reprogramar é o GP.
  Ao reprogramar o fim do PCP, o início da Produção acompanha; o fim da
  Produção só muda se o GP alterar.
- Produção que termina depois da entrega **não é bloqueada**: o sistema avisa
  e conta os dias.
- Toda reprogramação fica no histórico do projeto (data antiga, nova, quem e
  quando) e entra no **desempenho por pessoa** da Gerência.
- **Paralisar e cancelar** são da Gerência. O GP pede (com motivo); o projeto
  não muda enquanto o pedido espera ("Aguardando a Gerência"); a Gerência
  aprova (aplica) ou recusa (com motivo) pela fila de pendências ou pelo
  detalhe do projeto. Retomar, concluir e reabrir o GP faz direto.

Situação da Produção: *Planejada* (antes do início) → *Em produção* → *Atrasada*
(passou do fim com OPs abertas) → *Concluída* (todas as OPs aprovadas).

Avanço da Produção em 3 números: **geral, caldeiraria e usinagem** = OPs
aprovadas (com e sem desvio) ÷ total. OP em retrabalho conta como não
aprovada; peça morta sai do total (a OP de retrabalho que nasce dela entra).

## 4. Fábrica (OPs)

- O técnico sobe a **planilha de avanço pronta** (.xls, .xlsx ou .csv), quando
  o PCP está pronto (OPs, produtos e serviços já definidos).
  - A **lista inteira** fica guardada no projeto (`avanco/{projetoId}`):
    peças, conjuntos e itens comerciais, para todos verem em **Lista de avanço**.
  - Cada linha com "N° OP CALD" vira uma OP de caldeiraria; com
    "N° OP USINAGEM", uma OP de usinagem. A OP leva também o **N° Produto**, a
    **observação** e as marcas de **pintura, serviço externo, TTAT e oxidação**.
- Uma peça (desenho + posição) tem **no máximo uma OP por área**.
- Campos da OP: nº, área, commessa, desenho, posição, rev., descrição,
  quantidade, peso unitário, peso total, produto, observação e marcas.
- **PDF da OP** (Fábrica → ＋ Adicionar OPs → PDF da OP): um ou vários PDFs
  gerados pelo sistema da empresa. A OP é achada pelo número e recebe as
  **operações** (setor, horas, etapa). Os dados da peça continuam os da
  planilha; o que não bater aparece como aviso. O sistema às vezes exporta
  a OP como imagem (impressa): essas páginas são lidas por OCR (Tesseract,
  em português, no próprio navegador; ~5 s por página) e a OP fica marcada
  "lido da imagem — confira as horas".
- **Carga máquina:** OP com PDF entra pelas operações — cada setor vai para a
  máquina de mesmo nome ou para a escolhida em Carga → Setores do PDF da OP
  (ou "não é máquina"). OP sem PDF continua com máquina e horas à mão.
- **Avanço por peças:** aprovada (ou com desvio) = todas as peças feitas; com
  RNC = as boas feitas e as reprovadas (Qtde. N/C, obrigatória) em RNC; peça
  morta passa as reprovadas para a OP de retrabalho, que nasce com essa
  quantidade.
- **Baixar planilha de avanço:** devolve a aba no mesmo layout com MONT, SOLD,
  ACAB e PINTURA (caldeiraria) e AVANÇO TOTAL / Avanço Usi (usinagem) em peças
  feitas, e o resumo do topo com fórmulas corrigidas.
- **Reenvio da planilha:** OPs novas entram; as que já existem são
  atualizadas sem perder a finalização do CQ.
- Situações da OP: *Aberta* → *Em retrabalho* (com RNC) → *Aprovada*,
  *Aprovada com desvio* ou *Peça morta*. Aprovada, desvio e morta são finais.
- O **CQ dá baixa**: *Aprovar* (com confirmação) ou *Abrir RNC*. A RNC é o
  formulário **R02** da SOFIR em tela cheia; o que a OP já tem vem preenchido.
  Ao salvar, a OP volta para a Fábrica *em retrabalho*.
- **Reinspeção** (na RNC atual): conforme → aprovada; liberada com desvio →
  aprovada com desvio; não conforme → RNC encerrada e a OP segue em retrabalho
  (pode abrir nova RNC); **Nº OP – Retrabalho** preenchido → nasce a OP nova
  ligada à original (`origemOpId`) e a original vira **peça morta**.
- **PDF** da RNC igual à planilha R02 (logo SOFIR, frente e verso).
- Aba **RNC**: todas as RNCs (abertas e encerradas) com o resultado; o
  formulário completo e o PDF para Gerência, GP e técnico do projeto.
- **Painel do CQ**: aprovadas × RNC e em aberto × finalizadas do mês, com tela
  cheia de 6 e 12 meses; retrabalho, peças mortas e desvio.

## 4.1 Programação (programadores) e OPs finalizadas

- **Abas do programador de caldeiraria:** Painel (gráfico mês a mês: em aberto ×
  concluídas × RNC), Linha do Tempo, Ordens de Produção, **Fábrica** (o quadro),
  RNC (só leitura) e OPs Finalizadas. **Usinagem:** o mesmo, com a **Carga
  Máquina** no lugar da Fábrica.
- **Caldeiraria (quadro):** Em aberto → **Em fábrica** (terceirizada + data
  prevista para finalizar; nunca antes de hoje; depois do prazo do projeto só
  avisa) → Baixa do CQ → Finalizar. "Tirar" devolve para em aberto. RNC fica
  "aguardando disposição". Carga em kg por terceirizada; cadastro de
  terceirizadas só com o nome (programadora e Gerência).
- **Usinagem (Carga Máquina, como o MS Project):** uma fila por máquina
  (`maquinas/{id}.fila`). As horas vêm do PDF da OP (setor → máquina) ou são
  digitadas; início e fim saem do calendário da máquina (horas/dia, seg–sex),
  a partir de hoje ou de "não iniciar antes de". Máquina ocupada empurra a OP;
  fim depois do prazo do projeto = "planejado em atraso". Horas reais por OP,
  com aviso quando passam das previstas. OP aprovada pelo CQ deixa de ocupar a
  máquina.
- **Finalizar:** CQ aprova → o programador da área é avisado → ele finaliza
  (`encerradaEm`) → a OP sai da programação e o técnico e o GP recebem o
  próximo passo (TTAT → serviço externo → oxidação → pintura, pelas marcas da
  planilha) ou "sem próxima etapa".
- **Avisos graduais do programador** (sino): OPs em aberto há mais de 2 dias,
  OP programada com a data a 2 dias (ou vencida), OP planejada em atraso,
  projeto com o fim da produção a 7 dias e projeto atrasado — este também põe
  a **borda vermelha** nas OPs do projeto.
- **OPs Finalizadas (todos):** botões Expedição, Montagem mecânica, Pintura e
  OP sem destino → commessas não finalizadas (tela cheia) → peças da commessa
  (disponível, em produção, outro destino) e **romaneio** (.xlsx, só as
  disponíveis). Peça pronta = todas as OPs dela finalizadas; destino gravado em
  `op.destino` (Gerência, GP e técnico do projeto); sem destino gravado, peça
  com pintura marcada vai para Pintura.

## 4.1.1 Menus, Linha do Tempo para todos e Carga Fábrica por recursos

- **Menu do programador de usinagem:** Painel Geral, Carga Máquina, Projetos,
  Linha do Tempo, Ordens de Produção, RNC (só da usinagem), Minhas tarefas,
  Notificações. **Caldeiraria:** Painel Geral, Carga Fábrica, Carga Máquina
  (cortes), Projetos, Linha do Tempo, Ordens de Produção, RNC (só da
  caldeiraria), Minhas tarefas, Notificações. "Todas as OPs" sai dos dois.
- **Projetos para programadores e CQ (só consulta):** o projeto abre sem PCP,
  informações gerais, cronograma, checklist, chat e botões de editar.
  Programador (só os projetos com OPs da área dele): planilha de avanço, OPs
  da área, itens comerciais e serviços, sem alterar nada. CQ (projetos com
  OPs): planilha de avanço (só leitura) e OPs — no detalhe da OP vê a
  programação, dá a baixa e abre RNC.
- **Apagar OPs do projeto:** na lista de OPs do projeto, Gerência, GP do
  projeto e técnico responsável marcam OPs e apagam as selecionadas ou todas
  (todas pede a commessa digitada). O técnico só apaga OP em aberto; OP com
  RNC aberta não sai; OP programada sai da programação (avisa antes).
- **Linha do Tempo para todos os cargos:** visão 🏭 Fábrica (todos os projetos
  da equipe, com o GP de cada um; o de outra pessoa só mostra, não abre) e
  👤 Meus projetos (GP, técnico e programadores). A regra deixa qualquer membro
  ler os projetos; editar e o chat continuam só de quem é do projeto. As outras
  telas seguem só com os projetos de cada um.
- **Ordens de Produção em cartões para todos:** um cartão por projeto (só os
  seus); programador vê só as OPs da área. Busca e situação filtram os
  cartões; "Ver as OPs" abre a lista já na área, situação e busca.
- **Carga Máquina (usinagem): programar a OP inteira e situações especiais.**
  Na lista "para programar" aparece só a 1ª operação ainda fora de fila;
  incluí-la programa todas as operações de máquina do roteiro, cada uma na
  máquina do setor, começando quando a anterior termina (máquina ocupada →
  fim da fila, com aviso). Nenhuma operação começa antes da anterior da mesma
  OP terminar. O atraso é acusado só pela última operação (a parte que
  termina por último), e "passam do prazo" conta cada OP uma vez.
  ❄ Congelar (hora de retorno e motivo): a OP não conta horas, a fila de trás
  é reprogramada; na hora do retorno, aviso em tela cheia + notificação do
  Windows (navegador aberto): retomar ou reprogramar a parada; as paradas
  ficam no histórico (`pausas`). 🚨 Urgência: interrompe a OP em máquina, que
  volta com só as horas que faltam (`feitas` guarda o já feito), logo depois
  da urgente ou no fim. ⚙ Programação especial (no detalhe da OP): dividir uma
  operação em várias máquinas por peças (horas proporcionais), cada máquina
  furando a fila (logo depois da OP em máquina) ou no fim; desfazer volta
  tudo para uma. Tirar, congelar ou interromper uma operação manda as
  seguintes da OP para o fim da fila "⟳ aguardando reprogramação", com aviso
  na tela e no sino. Mapa de fabricação "Por máquina" ou "Geral" (máquinas ×
  dias, setas ligando as operações de cada OP; clicar destaca o caminho e
  mostra o roteiro).
- **Carga Máquina (cortes) com PGMs:** a máquina tem área (`maquinas.area`:
  usinagem ou caldeiraria). Máquinas de corte: Plasma e Oxicorte. O técnico
  do projeto sobe os PDFs dos PGMs (programas de corte) no cartão "Programas
  de corte" da página do projeto; o site lê nº (CNC), máquina (pelo nome:
  PLASMA / OXICORTE), tempo total × quantidade de chapas, chapa, peso,
  commessa e trabalho (coleção `pgms`, um por nº dentro do projeto). Controle
  só pelo nº do PGM. A programadora de caldeiraria programa por máquina:
  aguardando programação → na fila (início por pedaços, fim previsto) →
  ▶ cortando → ✓ cortado (sai da carga e da fila). Mapa de fabricação igual
  ao da usinagem. Turno do corte: seg–sex 07:00–17:00; extensão até 22:00
  como exceção, ligada na máquina (`extensao`) ou em data avulsa
  (`extras[data] = 'extensao' | 'folga'`). A usinagem segue com o horário dela.
- **Carga Fábrica por recursos:** abas Aguardando, Lista, Mapa de recursos,
  Baixa do CQ e Recursos. Cadastro (`config/recursosCald`): empresas (começa
  com a YANI), pessoas de cada recurso por empresa (Montagem = caldeireiros,
  Solda = soldadores, Acabamento = ajudantes, e outros que ela criar; o
  controle de qualidade não entra), dias de trabalho (seg–sex por padrão) e
  datas avulsas. Programar: empresa e, por etapa, pessoas, início e fim
  (datas); não passa do que a empresa tem em nenhum dia (mostra os dias que
  faltam). OPs programadas juntas dividem a equipe. A pessoa fica livre no fim
  da etapa ou na baixa da etapa; reprogramar segura o recurso até a nova data;
  0 pessoas com datas (recurso deslocado) ou falta de gente = "Programada sem
  recurso", com alerta no sino. Carga em peças e kg por semana e por empresa.
  SOFIR e terceirizadas saem; programação antiga fica marcada até reprogramar.
  `op.programacao` ganha `etapas [{t, q, i, f, b}]`, `grupo` e `semRecurso`.

## 4.1.2 Aba Projetos: andamento geral e fase

- **Andamento:** número geral = PCP 20% + Fábrica 80% (sem OPs, só o PCP),
  com as barras de PCP (checklist) e Fábrica (peças feitas das OPs do
  projeto); a dica mostra caldeiraria, usinagem, OPs em aberto e em RNC. A
  barra da Fábrica fica laranja/vermelha quando está atrás do tempo que já
  passou da produção (15 / 30 pontos ou depois do fim da produção).
- **Fase:** PCP → Aguardando OPs → Fabricação → Acabamento (aprovadas pelo CQ
  que ainda vão para pintura / serviço externo / TTAT / oxidação) → Pronto
  para entrega; ou Paralisado / Entregue / Cancelado. Ordena e filtra.

## 4.1.3 Excluir projeto (cascata) e limpeza de órfãos

- Excluir um projeto (Gerência ou GP dele) apaga, nesta ordem: itens das filas
  das máquinas (se quem exclui pode mexer nelas), OPs, RNCs (só depois que a
  OP não existe — RNC de OP viva ninguém apaga), PGMs, tarefas, conversa,
  lista de avanço, comerciais, serviços, valores e por fim o projeto.
- O que a pessoa não pode apagar é limpo depois: o programador, ao abrir a
  Carga Máquina, tira da fila OP/PGM que não existe mais (confere no
  servidor); cada um apaga as próprias notificações de projeto excluído.
- Notificação de projeto excluído aparece marcada e sem "Abrir"; o filtro
  junta essas em "Projetos excluídos".

## 4.1.4 Planilha "Controle de Commesse" → projetos novos (despertador)

- A Gerência escolhe o arquivo em Configurações (Chrome/Edge lembram o acesso;
  a cada abertura do site o navegador pede "permitir leitura"). Com o site
  aberto, a cada 5 min ele relê a aba Controle (só se o arquivo mudou) e cria
  os projetos novos: ignora Entregues e os que já existem (commessa sem
  REV/COMPL); commessa repetida vira um projeto (descrições juntas, embarque
  mais longe); 2025-016, 2025-031, 2025-067, 2026-003, 2026-004 e 2025-005
  entram por OM. Entrega = Prazo de embarque previsto (sem data: espera). O
  projeto entra "aguardando cronograma", sem GP/técnico; id fixo (não duplica).
  Aviso no sino de toda a Gerência. O que já está no site não muda.
- Depois: integrador lendo direto o banco do TOTVS Protheus (comerciais,
  serviços e OPs), sem planilha no meio.

## 4.1.5 Contratos com OM (subprojetos)

- OM = Ordem de Manutenção: num contrato (ex.: 2026-004, AMT) o cliente envia
  vários subprojetos, cada um com escopo e entrega próprios. Cada OM é um
  projeto independente (cronograma, OPs, avanço, comerciais, serviços, RNC,
  chat); o contrato é só um agrupador.
- Lista de contratos em Configurações → Geral (só a Gerência edita;
  padrão: 2025-006, 2025-016, 2025-031, 2025-067, 2026-003, 2026-004).
- Identidade = commessa + OM: no contrato a OM é obrigatória no projeto novo e
  não repete. Nome nas telas: "2026-004 · OM 900038789147".
- Aba Projetos: linha do contrato que abre e fecha (nº de OMs, em aberto,
  próxima entrega, andamento médio, atrasadas) e "+ Nova OM" (commessa,
  cliente e GP já preenchidos). Busca digitada abre os contratos.
- Um GP e um técnico por contrato: editar uma OM leva GP e técnico para as OMs
  abertas (a Gerência muda todas; o GP, as que já são dele). Número do
  contrato e das OMs em verde na lista.
- Planilha: contrato sem número de OM na linha (2025-006) vira um subprojeto
  por descrição; descrições iguais juntam (embarque mais longe).

## 4.1.6 Telas sem barra horizontal

- Nenhuma tela tem barra de rolagem horizontal, exceto Carga Máquina e Carga
  Fábrica (mapas com muitos dias). Aba Projetos: Commessa (descrição em linha
  pequena embaixo), Cliente, Entrega, Fase (andamento na dica), Status e
  Finalizar. Planilha de avanço: títulos curtos nas colunas de marca (nome
  inteiro na dica) e OP com 6 dígitos.
- Nome de pessoa sem cadastro aparece sem o "@…" do e-mail.
- No site local (localhost) um vigia avisa no console quando alguma tela passa
  da largura.
- Técnico vê também os projetos designados que aguardam o cronograma do GP,
  num bloco cinza no fim da lista (só consulta; o checklist abre e as tarefas
  chegam quando o cronograma é definido).

## 4.1.7 BOM (escopo do projeto)

- "Planilha de avanço" virou BOM: o escopo "virgem" (Rev., desenho, posição,
  descrição, qtd, pesos e as marcas 🛒 COM., 🔨 CALD, ⚙️ USI, 🎨 PINT., 🧪 OXID.,
  🚚 SERV., 🔥 TTAT). Subir a planilha grava só a BOM: as colunas de OP são
  ignoradas (OPs novas virão do Protheus, depois).
- Inclusão de OPs pelo site (PDF, manual, planilha) foi retirada. As OPs que já
  existem continuam (Ordens de Produção, Carga Máquina/Fábrica, CQ, RNC).
- O andamento por peça (BOM + OPs) conta Cald e Usi pelas peças **aprovadas
  pelo CQ** — a aprovação do CQ é a baixa real e encerra a OP. Não há mais a
  "baixa do programador" nem a aba "Baixa do CQ — finalizar".
- Incluir, revisar e exportar planilhas: só Gerência, GP e técnico do projeto.

## 4.1.8 Novo projeto em tela cheia e cronograma por processo

- Etapa 1: commessa, OM (quando aplicável), cliente, descrição, PM e técnico
  de processos, e as chaves dos processos: 🔨 Caldeiraria, ⚙️ Usinagem,
  🔬 Ensaios, 🎨 Pintura, 🫧 Decapagem, 🔧 Montagem mecânica.
- Etapa 2: cronograma — PCP e cada processo ligado com início e fim, e a
  entrega. A janela de produção (prodInicio → prodFim) sai dos processos (do
  1º início ao último fim). Avisos: processo depois da entrega; pintura antes
  do fim da caldeiraria. Projeto antigo: Cald + Usi com a produção de antes.
- A etapa 2 mostra só os processos ligados. PCP (início/fim) + **Emissão de SC
  MP** (data única que fixa a tarefa "SC chapas" do checklist com 📌; o resto
  do checklist se ajusta em volta, dentro da janela do PCP). Compras: **Emissão
  de PC MP** (data única; só um marco ◆ no Cronograma de planejamento).
- Caldeiraria: o GP marca as etapas que o projeto tem (Montagem, Solda,
  Acabamento — pode não ter solda), cada uma com início e fim. Ensaios: marca
  os tipos (EVS, L.P, P.M, U.S, Teste de estanqueidade), cada um com início e
  fim; pode ficar sem tipo e ser detalhado depois. Sem etapa marcada, vale uma
  janela geral (opcional). A janela do processo vai da 1ª etapa à última.
- Usinagem, Pintura, Decapagem e Montagem mecânica: início e fim.
- Layout da etapa 2: cartões em grade que ocupam a largura da tela (duas
  colunas no computador, uma no celular): Planejamento (PCP, SC MP, Compras ·
  PC MP), um cartão por processo ligado e Entrega (data, status automático e a
  janela da produção calculada). Etapas e tipos de ensaio são botões de marcar;
  ao marcar, aparece a linha com início e fim. Uma rolagem só, botões no pé.
- A Linha do tempo virou Gantt: cada commessa numa linha, uma barra por
  processo e o losango da entrega; a escala cabe na largura da tela.

## 4.1.9 Página do projeto e checklist do técnico

- Saem os cartões Avanço e Ordens de Produção e o quadro Informações gerais;
  o quadro Produção virou "Avanço" (com os processos e as janelas); as ações
  (paralisar, reagendar) ficam numa barra; o histórico fica no Checklist (e no
  Acompanhamento do GP).
- O técnico inclui (escolhendo a posição), apaga e remarca tarefas (data
  prevista). As não feitas se reajustam na proporção para terminar no fim do
  PCP; se não couber, o site não deixa. Tarefa concluída não muda nem é
  apagada. Mudar a janela do PCP também reajusta. Tudo vai para o histórico.

## 4.1.10 Carga Máquina (usinagem) em quadro

- Por máquina: Aguardando programação | Programadas | Finalizadas (últimos 7
  dias, "ver mais"), com o Gantt da máquina ao lado. Cartão: commessa, OP
  (6 dígitos) e descrição; clicar abre o detalhe com as ações (horas,
  finalizar, ❄, 🚨, programação especial, tirar).
- Arrastar: Aguardando → Programadas na posição desejada (as de baixo se
  reprogramam; as operações seguintes da OP entram nas máquinas delas);
  dentro de Programadas muda a ordem; Programadas → Finalizadas encerra só
  aquela operação (fica registrada na fila; a próxima da OP aparece na máquina
  seguinte); Programadas → Aguardando tira da fila.
- Cartão vermelho: sem horas (até o programador informar) ou passou do fim
  previsto sem ser finalizado — este também gera aviso no sino, um por dia.

## 4.1.12 Datas e horas, máquinas e recursos, carga semanal

- Datas e horas (Carga Máquina → Máquinas e setores): turnos com nome, início,
  fim e intervalo opcional (padrão "Indefinido" = não desconta); grade dos
  turnos por dia da semana (domingo incluído); exceções por data (sem
  expediente, outros turnos/dia extra, hora extra até). Um calendário da
  usinagem (programador de usinagem) e outro dos cortes (programadora de
  caldeiraria); a máquina pode usar calendário próprio. Turno que vira a noite
  continua no dia seguinte. A programação, o Gantt e a capacidade seguem isso.
- Máquinas em cartões (nome, tipo, quantas na fila), agrupadas pelo tipo, com
  "+ Nova máquina", editar (janela) e remover (as operações da fila voltam para
  "Aguardando"; as já finalizadas passam para outra do mesmo tipo).
- Recursos (pessoas): Ajustagem (Ajustador) e Controle de Qualidade (Inspetor
  de qualidade), em fila como uma máquina; o setor do PDF liga pelo nome/quem faz.
- Baixa final da OP de usinagem: o programador finaliza o cartão no recurso
  Controle de Qualidade (ou a última operação da OP sem CQ no roteiro). O
  usuário do CQ deixa de aprovar OP de usinagem e fica com a RNC.
- Plasma e Oxicorte só aparecem para a programadora de caldeiraria (e Gerência).
- Carga semanal em gráfico: % por semana (clique escolhe) e as máquinas da
  semana escolhida; a tabela fica em "Ver tabela".
- Carga Máquina: uma barra de rolagem só (as colunas crescem), o Gantt fica
  preso no topo e a página rola sozinha ao arrastar perto da borda.

## 4.1.13 Cronograma de planejamento

- A Linha do tempo virou o Cronograma de planejamento (todos os cargos; no menu
  "Cronograma Plan."), como o quadro do mural, mas na própria página: sem
  folha branca colada nem grade; linhas e colunas separadas por traços leves
  (mais marcados entre os grupos e no começo de cada semana).
- Colunas: projeto num bloco só (commessa · OM; cliente · descrição · peso),
  status em etiqueta; matéria-prima (SC MP com progresso da "SC chapas", PC MP,
  entrega e status da MP — esses dois ligam depois com dados reais); período e
  progresso de Caldeiraria, Usinagem e Pintura, período de Ensaios, Decapagem
  e Montagem (quando houver); embarque. Cada grupo com o título sublinhado na
  cor do processo.
- Gantt por dia (24 px), com uma forma por processo em cada dia trabalhado:
  quadrado Caldeiraria, losango Usinagem, círculo Ensaios, estrela Pintura,
  triângulo Decapagem, hexágono Montagem mecânica (cada processo na sua faixa
  dentro da linha; etapas e tipos de ensaio pelas próprias datas). Etiqueta
  "PC" na emissão de PC MP, bloco escuro no embarque, linha de hoje, fim de
  semana em faixa suave, cabeçalho "Sem N dd/mm" com dia da semana e dia.
- Filtros no topo: mês de entrega, commessa (busca também pela OM) e cliente,
  com "Limpar filtros" e a contagem de projetos.
- Período: 4 semanas ou até a semana da última entrega. Só a rolagem da página:
  o cabeçalho flutua no topo ao rolar e a barra horizontal fica presa embaixo
  da tela (coluna do projeto fixa). Só visualização; clicar abre o projeto.
- Imprimir A1 deitado (841 × 594 mm, margem de 15 mm): logo SOFIR, título e
  caixa "DATA DE ATUALIZAÇÃO"; o cronograma ampliado ou reduzido para ocupar a
  folha, no mesmo visual da tela (sem os filtros).

## 4.1.14 Projetos e Carga Máquina na própria página

- Lista de Projetos sem folha colada: linhas e colunas com traços leves,
  contratos com fundo levemente destacado e as OMs recuadas com uma guia;
  "Finalizar" e "+ Nova OM" como botões de contorno. Filtros no topo (mês de
  entrega, commessa/OM e cliente), além de "Mais filtros" (busca, status,
  situação do PCP, GP e fase).
- Carga Máquina: abas sublinhadas e os números como texto; seletor de máquinas
  numa faixa da página; quadro (Aguardando, Programadas, Finalizadas) na
  largura toda, separado por traços, com só os cartões das OPs como objetos; o
  mapa de fabricação embaixo, na largura toda. As seções de "Máquinas e
  setores" também sem cartão. O mapa sem OP não repete o seletor de máquinas.
- Mapa de fabricação: com o caminho de uma OP aberto, o Esc fecha e volta ao
  mapa completo (como o ✕).
- Cronograma Plan.: a barra do pé da tela e a tabela rolam juntas sem uma
  puxar a outra de volta (quem manda é a que está sendo mexida).

## 4.1.15 Janela da OP na Carga Máquina e Carga Fábrica no mesmo modelo

- Janela da OP (Carga Máquina): maior (900 px), sem a descrição da operação e
  sem o roteiro (as OPs do Protheus não trazem o roteiro). Mostra o nome do
  equipamento (do projeto) e o da peça; dados da OP (commessa, nº da OP,
  desenho, nº do produto); previsto (início, fim, horas); e os ajustes do
  programador (início, horas, congelar, urgência, programação especial). Só
  o botão "Fechar". Finalizar e tirar da máquina: arrastando o cartão.
- Carga Fábrica (caldeiraria) no modelo da Carga Máquina: abas Programação por
  empresa · Mapa de fabricação · Recursos; números como texto no topo.
- Seletor: cada empresa é um grupo com "Empresa toda" e as etapas que ela tem
  (com as pessoas). Escolher uma etapa mostra só as OPs naquela etapa.
- Quadro: Aguardando (todas as OPs em aberto; marcar várias da mesma commessa e
  "Programar"), Programadas (da empresa, com a barrinha das etapas, a etapa
  atual, pessoas e situação; clique abre a OP) e Finalizadas (baixa do CQ ou
  encerradas nos últimos 7 dias). Arrastar de Aguardando para Programadas abre
  a janela de programação já com a empresa (e a etapa) escolhida.
- Mapa de fabricação: linhas empresa × etapa, dias nas colunas (4 semanas, com
  ◀ Hoje ▶); cada bloco é uma etapa da OP (ou grupo) com as pessoas; setas
  ligam as etapas da mesma OP; clique mostra o caminho (Esc ou ✕ voltam).
  Visões Geral (todas as empresas, padrão) e Por empresa.
- Aba Recursos: a carga semanal, a ocupação por dia (pessoas em uso / da
  empresa) e os cadastros (empresas, pessoas, dias de trabalho). A antiga aba
  "Lista" saiu (o quadro faz o papel dela).

## 4.1.16 Percurso da OP (sem o texto do roteiro) e sequência na Carga Máquina

- A OP vem com o percurso (recursos na ordem, com as horas: FOREST → AJUSTAGEM
  → CONTROLE), sem o texto do que fazer em cada máquina. O texto do roteiro
  saiu de todas as telas e não é mais guardado ao importar o PDF; onde havia o
  roteiro, aparece o percurso (janela da OP, lista de OPs, Carga Máquina,
  programação especial).
- OP sem recurso de máquina no percurso (nenhum recurso, ou só recursos que não
  são máquinas cadastradas) não entra em nenhuma máquina: aparece no aviso
  vermelho "OP(s) sem percurso de máquina" no topo da Carga Máquina, com o
  motivo; na lista de OPs, "sem percurso".
- Sequência: ao incluir ou reordenar uma operação, se o recurso anterior do
  percurso ainda não terminou nesse horário, aparece o aviso "Fora da
  sequência do percurso" (programar depois do anterior ou cancelar); o início
  digitado antes do fim do anterior é recusado. O cartão que espera o anterior
  mostra "⏳ espera FOREST (data)".
- Programação especial: divide a operação de um recurso entre máquinas do
  mesmo tipo (ex.: Forest, San Rocco, Permac), peças por máquina.
- OP em tela cheia na Carga Máquina, com os textos centralizados: equipamento
  e peça no topo; cartões Dados da OP, Previsto e Percurso (máquina atual
  marcada, feitas com ✓); Ajustes do programador; só "Fechar" (Esc fecha).

## 4.1.11 Visual (estilo do Rostag Systems)

- Fundo branco gelo liso, azul royal e celeste (tema escuro azul-marinho),
  barra lateral clara, títulos e números centralizados, cartões com faixa no
  topo, commessa em azul royal (contratos com OM em verde) e rodapé fixo.
- Painel: "Boa noite Guilherme", data – hora e Semana N (sem o título da página nem o cargo).
- Entrada: logo, "Rostag PCP", saudação com data e semana, e o cartão no centro.

## 4.2 Página do projeto do técnico e Todas as OPs

- **Cartões no projeto (só técnico):** **Checklist** (abre e fecha o cronograma
  do PCP; começa fechado toda vez que se entra no projeto), **Planilha de
  avanço**, **Ordens de Produção** (tela cheia: as OPs do projeto, importar PDF e
  OP manual; clicar abre o roteiro com o texto de cada operação), **Itens
  comerciais** e **Serviços**. Gerência e GP abrem Planilha, Itens comerciais e
  Serviços pelos botões do acompanhamento do projeto.
- **Planilha de avanço (personalizada):** não é mais o espelho do Excel. Topo:
  qtd de peças, peso total, qtd de usinagem e de caldeiraria (só peças finais —
  o conjunto já soma as filhas; comerciais fora). Colunas: Revisão, Desenho,
  Posição, Descrição (observação vira 💬), Qtd total, Peso unitário, Peso total,
  Comercial, Cald, Usinagem, Pintura, Oxidação negra, Serviços externos, TTAT,
  Produto, OP cald, OP usi. Sem colunas de avanço e sem as linhas comerciais.
  Subir, baixar e "apagar lista e OPs" continuam.
- **Filtro pelo cabeçalho da planilha:** clicar no título de uma coluna de
  marca (Comercial, Cald, Usinagem, Pintura, Oxidação negra, Serv. externos,
  TTAT) mostra só as linhas marcadas; vários juntos = todas as marcas; o
  conjunto da peça continua aparecendo; os números do topo acompanham o
  filtro; os comerciais só aparecem com o filtro Comercial.
- **Itens comerciais:** as linhas "Comercial" da planilha com quantidade, SC,
  pedido de compra, fornecedor, valor e chegada (parcial ou completa). O pedido
  entra pelo **PDF do pedido de compra** (sistema da empresa): o site lê número,
  fornecedor, emissão, comprador, total e os itens da commessa do projeto e liga
  cada linha ao item da planilha pelo código do produto, depois pela SC (a mais
  parecida) e, por fim, só sugere pela descrição; o técnico confere, escolhe à
  mão, ignora ou cria item "fora da planilha". SC e pedido têm 6 dígitos (a SC
  que quebra em duas linhas no PDF é juntada). A data de entrega do sistema não
  é usada. **Valores** ficam num documento à parte que só Gerência, o GP e o
  técnico do projeto leem (programadores e CQ não).
- **Serviços:** usinagem externa, corte laser, dobra, TTAT… vindos da aba
  SERVIÇOS da planilha e das peças marcadas com Serviço externo / TTAT. Situação
  a enviar · enviado · parcial · voltou. O técnico registra o envio (data, qtd,
  fornecedor e prazo em **dias úteis** — padrão — ou **corridos**) e o retorno;
  os dois podem ser parciais. Sem nº de NF/romaneio e sem ligação automática
  com a próxima etapa da OP.
- **Pedido de compra do serviço:** o mesmo PDF dos comerciais, importado na
  tela de Serviços; liga pela SC, pelo desenho citado na descrição ou à mão;
  grava pedido e fornecedor no serviço e o valor no documento restrito
  (comerciaisValores, chaves S|…).
- **Fábrica do CQ:** só os cartões, um por commessa (com quantas OPs aguardam
  o CQ); o cartão abre as OPs da commessa em tela cheia com filtros; a OP abre
  em tela cheia (roteiro e informações) com Aprovar e Abrir RNC.
- **Próximo passo na baixa do CQ:** ao aprovar, o CQ escolhe o próximo
  passo da peça (usinagem, caldeiraria, pintura, decapagem, serviço externo,
  embarque), com sugestão pela planilha; avisa o programador de usinagem
  (usinagem), o de caldeiraria (caldeiraria, pintura, decapagem), o técnico do
  projeto (serviço externo) ou o GP e a Gerência (embarque). O programador
  ainda finaliza a OP. "Todas as OPs" separa as peças prontas pelo passo
  (embarque = expedição). Gravado em `op.proximoPasso`/`proximoPassoEm`.
- **Desfazer baixa (CQ):** OP aprovada direto (sem RNC) e ainda não encerrada
  pelo programador volta para em aberto, com confirmação.
- **Ordens de Produção (Gerência, GP, técnico):** cartões por commessa (OPs,
  prazo, avanço e contagem por situação); o cartão abre as OPs em tela cheia.
  Gerência e GP não têm mais Carga, Fábrica e Todas as OPs no menu.
- **Carga Fábrica (programadora de caldeiraria):** abas Aguardando
  programação (por commessa; programa várias OPs de uma vez com empresa —
  SOFIR interna ou terceirizada —, início e previsão de término), Lista
  (quem está com cada OP, pelo término), Linha do tempo (no visual da linha
  das entregas, com a faixa de hoje e os meses), Baixa do CQ (finalizar) e
  Empresas. Filtros de empresa, commessa e mês de entrega. Reagendar guarda a
  previsão anterior em `programacao.historico` (OP "Reagendada") e avisa o
  técnico e o GP; previsão vencida com a OP na fábrica avisa os dois (alerta
  do Sistema).
- **Carga Máquina (programador de usinagem), por operação do roteiro:**
  abas Programação por máquina (escolhe a máquina, agrupadas pelo tipo; a
  "planilha" da fila com incluir operação — só as do tipo da máquina —,
  ordem, horas, início e fim; início e fim calculados, e a próxima
  operação da OP só começa quando a anterior termina), Mapa de fabricação
  (uma máquina por vez, mesma seleção da Programação: cada OP é um cartão
  — 6 primeiros dígitos da OP quando termina em 01001, e a commessa — na hora
  em que começa; a régua mostra só os horários de início e fim, com espaço
  igual, "livre" quando a máquina para; uma OP por linha em escada com seta
  até a próxima; OP que passa do turno continua no dia seguinte com ↪; linha
  vermelha no agora; zoom Dia/Semana/Mês, ◀ Hoje ▶, rolagem lateral só aqui,
  arrastar ou Shift+roda; altura até o fim da tela; clique no cartão abre a
  programação e os dados da OP, com Abrir OP e Ver na programação. Atalhos:
  Ctrl ← → troca a máquina, Shift ← → programação ↔ mapa), Baixa do CQ (finalizar) e Máquinas e
  setores (cadastro com o tipo, setores do PDF, carga por semana). A fila
  guarda `{opId, n (operação), horas, inicio, fimAjustado}`; `maquina.tipo` agrupa.
  Horas em hh:mm. Calendário (por enquanto igual para todas): seg–sex
  06:00–23:00, sáb 07:00–14:00. O programador dá o início (data e hora) e a
  fila se ordena por ele; sem início, vai para o fim. Fim = início + horas no
  calendário; o fim ajustado à mão só fica registrado (estimado × feito).
  Início em cima de outra OP pergunta "Tem certeza?" e empurra as outras.
  OP sem horas fica destacada (importar o PDF ou digitar).
  Início e fim digitados como "hh:mm dd/mm/aa", por pedaços (clicou na hora,
  troca só a hora e pula; ⌫ apaga só o pedaço; ← → andam; ↑ ↓ somam; Esc
  desfaz; ano com 2 dígitos = 20aa; inválido fica vermelho). Abaixo da fila,
  a lista retrátil "OPs para programar" (operações do tipo da máquina, por
  prazo, com busca, início opcional e Incluir na linha). Explicações ficam na dica
  do campo, sem texto embaixo. Situação: a primeira da fila "Em máquina", as
  outras "Aguardando"; linha vermelha quando termina depois do prazo.
- **Checklist padrão novo (14 tarefas):** Análise de escopo, Criar lista de
  avanço, SC itens críticos, Criar LM, Aproveitamento de laminados, SC
  laminados, Aproveitamento de chapas, SC chapas, Detalhamento de dobra (quando
  aplicável), SC dobra (quando aplicável), Criar ordem de produção, Imprimir as
  OPs, Criar plano de pintura, Entregar os documentos. Os dias do PCP são
  divididos com peso maior para Criar LM, Lista de avanço, Aproveitamento de
  chapas e Ordem de produção (1ª tarefa no início do PCP, última no fim).
  Projetos com PCP em andamento migram para a lista nova mantendo o que já foi
  feito e as observações; PCP concluído fica como está.
- O técnico não tem mais a aba **Fábrica**: tudo do projeto fica no projeto.
- **PDF da OP por projeto:** a OP é procurada só no projeto escolhido; PDF de
  outra commessa é recusado. PDF impresso em retrato (texto girado 90°) é lido
  normalmente; o texto das instruções vai para `operacoes[].texto`.
- **Commessa base:** PDF da OP e pedido de compra são comparados pela commessa
  base, sem o sufixo de complemento ("2025-061P - REV.1" aceita a 2025-061P).
- **Mesmo nº de OP em várias linhas** (peça igual em conjuntos diferentes,
  aberta numa OP só): vira uma OP com quantidade e peso somados e as posições
  juntas ("1.3 / 2.3"); ao subir de novo, as duplicadas antigas ainda em aberto
  são juntadas (as que o CQ já movimentou ficam, com aviso).
- **Todas as OPs** (antes "OPs Finalizadas"): Em andamento, Em RNC, Expedição,
  Montagem mecânica, Pintura e Sem destino — só projetos em andamento.
- **Excluir projeto** apaga junto as OPs, a lista de avanço, os comerciais e os serviços (as RNCs ficam).
- **Início da produção** (`prodInicio`) é escolhido pelo GP, independente do
  PCP; sem ele, vale o fim do PCP. O tipo de serviço saiu do projeto.

## 4.3 RNC (tela simples) e tarefas avulsas

- **RNC:** o CQ abre pela OP numa janela simples — desenho, posição, rev.,
  commessa, OP, qtd e setor vêm da OP; inspetor, data e nº são automáticos; o
  CQ informa só a observação, a quantidade não conforme e a procedência. A RNC
  vai para o GP, o técnico do projeto e a Gerência (**aguardando
  disposição**); basta um deles dar a disposição, que sai assinada por quem
  deu, e a RNC volta para o CQ (**aguardando o CQ**). O CQ dá seguimento:
  conforme, liberada com desvio, não conforme ou OP nova de retrabalho
  (**encerrada**). O PDF continua saindo na folha padrão SOFIR R02. A aba RNC
  filtra por situação e o número no menu é o que espera por você.
- **Tarefas avulsas:** imprevistos do projeto, fora do checklist. GP do
  projeto e Gerência criam (título, detalhes, para quem, prazo opcional); a
  pessoa recebe notificação, vê em "Minhas tarefas" (menu) ou no cartão
  Tarefas do projeto, marca como concluída (com observação opcional) e quem
  pediu é avisado. A concluída mostra quem fez e quanto tempo levou. Não
  entram no cronograma nem no % do checklist.

## 5. Notificações

| # | Evento | Quem recebe | Origem |
|---|---|---|---|
| 1 | Projeto criado e designado a você | GP designado | quem criou |
| 2 | Cronograma definido — projeto liberado | Técnico | GP |
| 3 | Datas do cronograma alteradas | Técnico | quem alterou |
| 4 | Designação trocada | quem entrou e quem saiu | quem alterou |
| 5 | Tarefa do checklist vencendo / atrasada | Técnico e GP | Sistema |
| 6 | PCP concluído (checklist 100%) | GP e Gerente de PCP | Sistema |
| 7 | Planilha de OPs enviada | GP do projeto | técnico |
| 8 | RNC aberta | Gerente de PCP, GP e técnico | CQ |
| 9 | Produção atrasada | Gerente de PCP e GP | Sistema |
| 10 | Produção concluída | Gerente de PCP, GP e técnico | Sistema |
| 11 | Entrega se aproximando | GP e técnico | Sistema |
| 12 | Entrega atrasada | Gerente de PCP e GP | Sistema |
| 13 | Mensagem no chat do projeto | GP e técnico, menos quem enviou | quem enviou |
| 14 | Observação numa tarefa | técnico do projeto | quem escreveu |
| 15 | PCP atrasado | GP e Gerente de PCP | Sistema |
| 16 | Pedido para paralisar / cancelar | Gerentes | GP |
| 17 | Pedido aprovado ou recusado (com motivo) | GP que pediu | Gerente |
| 18 | Serviço externo: prazo do fornecedor vence hoje / venceu (cobrar) | técnico do projeto | Sistema |
| 19 | Disposição dada na RNC | CQ | quem deu |
| 20 | Tarefa avulsa para você | quem recebe | GP / Gerência |
| 21 | Tarefa avulsa concluída | quem pediu | quem concluiu |
| 22 | Tarefa avulsa vence hoje / atrasada | quem recebe | Sistema |

As de *Sistema* são calculadas pelas datas e aparecem com origem "Sistema".

**Tela cheia** (menu Notificações, `Alt+6`): abas Não lidas / Lidas / Todas,
filtros por assunto, origem (pessoas ou Sistema) e projeto, agrupadas por
dia. Cada uma mostra de quem veio, quando chegou e quando foi lida, e pode ser
marcada como lida ou não lida. O "lido" vale em todos os aparelhos.

**Expiração semanal** (semana de segunda a domingo): na segunda, todas as
notificações da semana anterior somem — lidas ou não. Os alertas do Sistema
que continuam valendo reaparecem como não lidos. No plano gratuito do
Firebase não há rotina agendada no servidor: a virada acontece quando cada
pessoa abre o app (cada um apaga as próprias). O estado dos alertas do
Sistema (quando apareceu, quando foi lido) fica em
`usuarios/{uid}/alertas/{semana_equipe_alerta}`.

## 6. Ordem de construção

1. Cargos, permissões e migração das equipes. ✅
2. Fluxo do projeto: designação, cronograma macro, notificações dos eventos. ✅
3. Fábrica: planilha, lista de OPs, finalização pelo CQ, aba RNC. ✅
4. Tela cheia de notificações com expiração semanal. ✅
5. Linha do tempo com as etapas. **(depois)**
6. CQ completo (RNC R02, reinspeção, peça morta, PDF, painel) e Gerência
   (pedidos, pendências, desempenho, vários gerentes). ✅

## 7. Modelo de dados (Firestore)

- `equipes/{id}/membros/{uid}.papel`: `gerente_pcp`, `gp`, `tecnico`,
  `prog_usinagem`, `prog_caldeiraria`, `cq` (o legado `planejador` vale como
  `tecnico`).
- `equipes/{id}/projetos/{id}`: além dos campos anteriores, `gpUid` (GP),
  `responsavelUid` (técnico), `prodFim`, `cronogramaDefinido`.
  `pcpInicio`/`pcpFim` podem ficar vazios enquanto aguarda o cronograma.
- `equipes/{id}/ops/{id}`: uma por peça e área. Id =
  `projeto__area__desenho__posicao`. Guarda cópia de `gpUid`/`tecnicoUid` do
  projeto para as regras decidirem quem vê.
  Situação em `status`: `aberta`, `retrabalho` (legado `rnc`), `aprovada`,
  `desvio`, `morta`; mais `rncAtualId`/`rncNumero`, `retrabalhoDesde`,
  `finalizadoEm`, `mortaEm`, `opNovaId` e, na OP de retrabalho,
  `origemOpId`/`origemRncId`. Da planilha: `produto`, `obs`, `marcas`
  (`pintura`, `servicoExterno`, `ttat`, `oxidacao`). Do PDF: `operacoes
  [{n, setor, horas, etapa}]`, `pdfEm`, `pdfPorUid`. Da RNC: `qtdNc` (peças
  reprovadas).
- `equipes/{id}/avanco/{projetoId}`: a aba da planilha como valores
  (`linhas [{c: [...]}]`, `merges`, `larguras`), `arquivo`, `aba`,
  `opPintura`, `servicos` (linhas da aba SERVIÇOS), `enviadoEm/PorUid/PorNome`.
  Toda a equipe lê; Gerência e o técnico do projeto gravam.
- `equipes/{id}/comerciais/{projetoId}`: `itens {chave: {pc, sc, fornecedor,
  produtoPc, descricaoPc, unidade, qtdPedido, chegadas [{qtd, em, porNome}]}}`,
  `pedidos {numero: {fornecedor, emissao, comprador, importadoEm, porNome,
  itens}}`. Toda a equipe lê; Gerência, GP e técnico do projeto gravam.
- `equipes/{id}/comerciaisValores/{projetoId}`: `itens {chave: {pc, valorUnit,
  valorTotal}}`, `pedidos {numero: {total}}`. Só Gerência, GP e técnico do
  projeto leem e gravam.
- `equipes/{id}/servicos/{projetoId}`: `itens {chave: {qtd, tipo, peca, desenho,
  posicao, fornecedor, envios [{qtd, em, prazo, tipoPrazo, previsto,
  fornecedor}], retornos [{qtd, em}]}}`. Toda a equipe lê; Gerência, GP e
  técnico do projeto gravam.
- `equipes/{id}/config/setores`: `mapa {SETOR: idDaMaquina | ''}`; programador
  de usinagem e Gerência gravam.
- `equipes/{id}/rncs/{id}`: os campos do R02, `opId`, `projetoId`, `area`,
  `gpUid`, `tecnicoUid`, `situacao` (`aberta`/`encerrada`). O CQ grava tudo;
  Gerência, o GP ou o técnico do projeto gravam só a disposição
  (`disposicao`, `dispResponsavel`, `dispData`) — uma vez, quem der primeiro —
  enquanto a RNC está aberta. Ninguém apaga.
- `equipes/{id}/tarefas/{id}`: tarefa avulsa (`projetoId`, `commessa`,
  `titulo`, `descricao`, `paraUid/Nome`, `prazo`, `status` aberta/concluida,
  `criadoPor*`, `criadoEm`, `concluidaEm`, `concluidaPor*`, `obsConclusao`).
  Toda a equipe lê; GP do projeto e Gerência criam, editam, reabrem e apagam;
  quem recebeu só conclui.
- Projeto: `pedido {tipo, motivo, porUid, porNome, em}` enquanto espera a
  Gerência; `motivoCancelamento`. Equipe: `papeisMigrados`.
- `equipes/{id}/config/checklist`: checklist padrão do PCP da equipe (`itens [{t, dias}]`, `atualizadoEm`, `porUid`, `porNome`); Gerência e GP gravam. Sem ele vale a lista de fábrica.
- `usuarios/{uid}`: o dono pode apagar (encerrar conta).
- `notificacoes/{id}`: `tipo`, `mensagem`, `deUid`/`deNome`, `paraUid`,
  `projetoId`, `equipeId`, `lida`, `lidaEm`, `criadoEm`.
