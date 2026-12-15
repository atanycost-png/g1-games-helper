# G1 Games Helper

Extensão de navegador (Manifest V3) que **resolve os jogos de lógica e palavras do
G1** — e também o Sudoku.com — com **ritmo humanizado** e um painel de
acompanhamento na própria página.

Não depende de nenhum serviço local, chave de API ou modelo de linguagem: os
gabaritos vêm dos **JSONs estáticos que o próprio site já envia ao navegador**, ou
da base de palavras embutida no bundle do jogo. Tudo roda no cliente.

![Órbita, Atalho e tema claro no Chromium](assets/v4.4/menus.png)

[Validação e limitações da versão 4.4.1](docs/VALIDACAO-4.4.1.md)

## Jogos suportados

| Jogo | Como resolve | Status |
|---|---|---|
| 🔢 **Sudoku (G1)** | lê a grade `DIV.cell` e resolve por backtracking | ✅ validado |
| 🐴 **Dito** (Wordle) | palavra do dia lida da base embutida no bundle do site | ✅ validado |
| 🔤 **Soletra** (Spelling Bee) | digita as palavras do `soletra.json` | ✅ validado (21/21 na rodada de teste) |
| 🧩 **Combinado** (Connections) | agrupa pelas `groups` + `words` do `combinado.json` | ✅ validado |
| 🌀 **Labirinto** | traça o `solution_path` e confere a palavra no painel do jogo | ✅ validado |
| 🔎 **Caça-Palavras** | destaca ou seleciona as palavras e verifica a confirmação do jogo | ✅ validado |
| ⬜ **Palavras Cruzadas** (mini e grande) | preenche pelo `cruzada_mini.json` / `cruzada.json` | ✅ validado (23/23 e 78/78 na rodada de teste) |
| 🌐 **Sudoku.com** | lê `localStorage['main_game']` e preenche o canvas | ✅ validado (43 entradas; veja condições de teste) |
| 📋 **Grade HTML 9×9** / **Formulário 9×9** | fallbacks genéricos | nunca exercitados em site real |

## Instalação

1. Abra `edge://extensions/` (ou `chrome://extensions/`)
2. Ative **Developer mode**
3. **Load unpacked** → selecione a pasta `extension/`
4. Abra o jogo e clique no ícone da extensão

> A extensão precisa ser recarregada (**Reload**) no `edge://extensions/` depois de
> qualquer atualização dos arquivos — content scripts só entram em páginas abertas
> *depois* da instalação/atualização.

## Userscript (Tampermonkey / Violentmonkey / Greasemonkey)

Além da extensão, o projeto gera um **userscript único** — útil para quem não
quer instalar extensão (ou usa Firefox, onde o gerenciador já resolve tudo):

```
userscript/g1-games-helper.user.js     ← gerado por tools/build_userscript.py
```

**Instalar pelo GitHub:** abra
<https://raw.githubusercontent.com/atanycost-png/g1-games-helper/master/userscript/g1-games-helper.user.js>
com o gerenciador instalado — ele oferece a instalação.

O menu fica **na própria página**: um botão 🧩 no canto abre um cartão com o jogo
detectado, o botão de ação rotulado, o ritmo (Humano/Normal/Rápido) e atalhos para
cada jogo. Nos gerenciadores que suportam, também entram atalhos no menu nativo
(`GM_registerMenuCommand`).

| | Extensão | Userscript |
|---|---|---|
| Sudoku (G1), Dito, Soletra, Combinado, Caça-Palavras, Cruzadas | ✅ | ✅ |
| Labirinto | traça o caminho sozinho | **mostra o caminho** (você traça) |
| Sudoku.com (canvas) | ✅ | ❌ indisponível |
| Preferências | `chrome.storage` | `GM_setValue` (fallback `localStorage`) |

O userscript não tem acesso a `chrome.debugger`. Por isso, não atende ao Sudoku.com e no Labirinto orienta o trajeto manual.

> O arquivo `.user.js` é **gerado** a partir dos mesmos módulos da extensão, então
> não há duas bases de código para manter. Depois de mexer em `extension/*.js`,
> rode `python tools/build_userscript.py` (ele também valida as regras do Greasy
> Fork: descrição ≤132, licença, `@match` restrito, sem `eval`, sem CDN, <2 MB).

## Uso

O popup detecta o jogo da aba e mostra **um botão de ação** já com o que vai fazer
(*Resolver a palavra do dia*, *Digitar as palavras*, *Traçar o caminho*, …). Ao lado
do botão:

- **Ritmo** — `Humano` (pausas e movimento naturais), `Normal` ou `Rápido`;
- **Fechar o popup ao agir** — deixando marcado, a página recupera o foco (o G1
  pausa o jogo quando a janela perde o foco) e você acompanha o robô trabalhando;
- **Jogos** — atalhos para abrir os jogos em uma nova aba.

### Partida e Histórico (v4.3)

A aba **Partida** salva o modo e o ritmo por jogo. O novo padrão é **Só mostrar**
até escolher Resolver para aquele jogo. Arraste os painéis de dica, guia e execução
pela faixa superior; use **−** para minimizar e **+** para restaurar.

Em **Histórico**, consulte os últimos 100 registros locais do jogo atual. Cada
registro tem tipo, data e duração, sem respostas ou URLs. A média considera só
execuções automáticas concluídas pelo helper e exclui pausas. Não é o tempo do
relógio do site nem uma confirmação de vitória. Dicas são contadas a cada revelação;
resoluções parciais, cancelamentos e erros aparecem separadamente. O histórico não
acompanha jogadas manuais. Use **Limpar histórico deste jogo** para apagá-lo.
A extensão usa chrome.storage.local; o userscript usa o armazenamento do gerenciador
ou localStorage do site quando a API não está disponível.

Durante a execução aparece um **painel flutuante** na página com o passo a passo do
jogo (lista de palavras, grupos, trajeto em setas, legenda de cores…), que pode ser
fechado no ✕ ou pelo botão *Fechar painel*.

## Como cada jogo é resolvido

Nenhum gabarito é embutido na extensão: ela lê o que o site já manda.

| Jogo | Fonte | Campo usado |
|---|---|---|
| Dito | chunk `_astro/index.*.js` | `JSON.parse('[{"date":…,"value":"moeda"}, …]')` — base diária |
| Soletra | `/jogos/static/soletra.json` | `word_list`, `pangram_list` |
| Combinado | `/jogos/static/combinado.json` | `words` (em blocos de 4), `groups`, `order` |
| Labirinto | `/jogos/static/labirinto.json` | `solution_path`, `letter_positions` |
| Caça-Palavras | `/jogos/static/c_palavras.json` | `answer` (caminho) + `suggestions` |
| Cruzadas / Mini | `/jogos/static/cruzada.json` · `cruzada_mini.json` | `grid.cell[].solution` |
| Sudoku.com | `localStorage['main_game']` | `mission`, `solution` |

Detalhes, evidências e armadilhas de cada um estão em [`docs/REFERENCIA.md`](docs/REFERENCIA.md).

## Assets para Mozilla Add-ons

As capturas reais e o ícone da variante Firefox ficam em [`assets/amo/final`](assets/amo/final).
Para regenerá-los após novos testes:

```bash
npm run build:amo-assets
```

## Dois modos: **só mostrar** e **resolver**

O popup (e o menu do userscript) tem o controle **Como age**:

| Modo | O que faz | Para quem |
|---|---|---|
| 👀 **Só mostrar** *(padrão)* | pinta a solução na página e para. Nada é digitado, nada é submetido — se você não jogar, o jogo fica exatamente como estava. | quem quer jogar, mas travou |
| 🤖 **Resolver** | joga por você, no ritmo escolhido. | quem só quer o jogo feito |

O que cada jogo mostra no modo assistido:

| Jogo | O que aparece na página |
|---|---|
| Sudoku (G1) | dígito em rosa em cada casa vazia |
| Dito | a palavra do dia em letras rosa na primeira linha vazia + painel |
| Soletra | painel com as palavras do dia (★ = pangrama) e contador que acompanha você |
| Combinado | painel com os 4 grupos + selo colorido em cada palavra do tabuleiro |
| Labirinto | trajeto desenhado **sobre** o canvas, em linha tracejada, com ▶ no início |
| Caça-Palavras | destaque das palavras na grade + legenda de cores |
| Cruzadas | letra rosa em cada casa vazia |

Todas as marcas são elementos próprios (`.__g1g_ghost`), `pointer-events: none`,
e **nunca** tocam no estado do jogo: a detecção inclusive as ignora, então rodar
o helper de novo continua enxergando o tabuleiro como ele realmente está.
*Limpar marcas* (no popup) remove tudo.

## Dicas, velocidade e progresso

- **Uma dica por vez** abre um cartão sem preencher nem enviar nada. Use
  **Próxima dica** para trocar a resposta visível. A sequência usa a partida
  no momento do pedido; feche e peça de novo para reler a grade.
- Sudoku e Cruzadas indicam linha e coluna. Dito revela uma letra, Soletra uma
  palavra, Combinado uma palavra do grupo, Caça-Palavras uma palavra e sua
  posição inicial, e Labirinto uma direção por vez.
- Em **Resolver**, arraste o controle de **0,5× a 4×**. A preferência fica salva
  para as próximas partidas. O ajuste altera as pausas, não o relógio do jogo.
  Os três atalhos continuam disponíveis; Rápido usa entrada direta.
- A barra mostra etapas percorridas, não pontuação. O tempo restante é uma
  estimativa pela média das etapas, excluindo pausas. A preparação do jogo e
  a confirmação final podem levar tempo adicional.

### Órbita e Atalho (v4.4)

Abra a **engrenagem → Menu** para alternar entre Órbita (padrão, abas superiores)
e Atalho (compacto, navegação lateral). Quando há dados suficientes, o círculo ou a
barra representa o preenchimento da partida na última leitura. Use **Atualizar**
para reler a página. No Atalho, **Resolver** inicia a ação imediatamente. A variante
assistiva do Firefox oferece apenas Dica e Mostrar.

Na engrenagem, escolha o tema Escuro, Claro ou Sistema. O menu respeita a preferência
de movimento reduzido do sistema e permite desligar as transições manualmente.
Use Tab para navegar, Enter para ativar botões e Escape para voltar à partida.
O tema e o menu são locais a cada instalação, separados do ritmo de cada jogo.


Em Histórico, o gráfico dos últimos sete dias conta as execuções concluídas de cada dia no horário local. Selecione uma data para filtrar a lista e use **Todos os registros** para voltar. Os números refletem apenas os últimos 100 registros daquele jogo.

No painel flutuante, **Compacto** esconde o tempo e a barra, mantendo percentual, pausa e cancelamento. **Expandir** restaura os detalhes. Essa opção é independente do menu Atalho.

## Pausar, continuar e cancelar

Em **Resolver**, use a barra no canto inferior esquerdo da página. Você pode
fechar o popup. Com o foco na página, **Alt+Shift+P** pausa ou continua;
**Alt+Shift+C** cancela. Prefira os atalhos durante o arrasto do Labirinto
para não deslocar o mouse.

O controle vale para o helper, não para o relógio do jogo. Uma ação em curso
pode terminar antes da pausa. Cancelar não desfaz jogadas. Não edite a grade
em pausa: cancele antes de jogar manualmente. Só uma execução automática por
aba é aceita. No modo **Só mostrar**, não há execução a controlar.

## Modo humanizado

O ritmo (só faz diferença no modo **Resolver**) é aplicado em todos os jogos:

- **Dito** — digita letra a letra com pausa variável e confirma com ENTER;
- **Soletra** — digita cada palavra tecla a tecla, com pausa maior a cada 4;
- **Combinado** — seleciona as 16 palavras em blocos de quatro e confirma uma única vez;
- **Labirinto** — arrasta o mouse casa por casa, com movimento interpolado;
- **Caça-Palavras** — seleciona uma palavra por vez e pula as já confirmadas;
- **Sudoku / Cruzadas** — pausa de 220–540 ms por célula e pausa maior a cada ~12.

### O que "modo humano" significa

O modo **Humano** usa cadência configurável: pausas aleatórias, entrada letra a
letra, ordem gradual, pausas maiores em blocos e movimento interpolado nos
caminhos que usam CDP. **Não** significa "indetectável" nem é promessa de evasão
antibot; é apenas ritmo/UX. No modo **Só mostrar**, o usuário faz os gestos e a
extensão não submete nada.

### Builds sincronizados

`extension/` é a fonte única. Para gerar a variante publicável sem API
privilegiada:

```bash
npm run check:store
npm run build:store
```

O resultado é `dist/g1-games-helper-store.zip`. O build remove Sudoku.com,
`chrome.debugger`, o service worker e `<all_urls>`, mas mantém os jogos do
G1. Ele falha se esses itens ou marcadores de transformação aparecerem no
artefato. Não edite `dist/` manualmente.

O que ainda falta antes da postagem: screenshots/tile/ícone finais, preencher a
ficha da loja (privacidade, práticas de dados e *single purpose*), escolher um
nome sem a marca G1 e passar pela revisão. Remover `debugger` reduz a superfície
técnica, mas não elimina o risco de política da automação de jogos de terceiros.
Detalhes e checklist estão em [`docs/LOJA.md`](docs/LOJA.md).

## Quando é preciso `chrome.debugger`

A extensão completa pode usar essa permissão em dois jogos:

- **Sudoku.com** — cliques por coordenada e teclado numérico. Se a grade ainda
  não foi detectada, ligue e desligue o lápis antes de clicar em Atualizar.
  O site pode só criar `main_game` depois da primeira interação. Deixe o lápis desligado.
- **Labirinto** — arrasto real como alternativa quando o jogo não aceita o sintético.
  O envio de eventos por si só não comprova vitória.

Nesses casos o plano é enviado ao service worker, que usa a API `debugger`
(mesmo caminho do DevTools, `Input.dispatchMouseEvent`). É por isso que o manifest
pede a permissão `debugger` e aparece a faixa *"está sendo depurada"* durante a
execução. Nos demais jogos **nada disso é usado** — o content script resolve com
DOM normal.

Também entram no caminho CDP os *blockers* que cobrem o tabuleiro:
`#pause-overlay`, o iframe de anúncio `.ima-container` (sudoku.com) e o
tour/drawer de boas-vindas do G1 (`.tour-spotlight`, `.drawer-overlay`).

## Estrutura

```
extension/
├── manifest.json       # MV3; build completo usa debugger; build de loja não
├── g1common.js         # base compartilhada: gates, ritmo, painel, teclado
├── content.js          # detecção (10 estratégias) + ações
├── dito.js             # Wordle: base diária
├── soletra.js          # Spelling Bee
├── combinado.js        # Connections
├── labirinto.js        # labirinto (canvas)
├── wordsearch.js       # caça-palavras (destaque)
├── crossword.js        # palavras cruzadas (mini e grande)
├── solver.js           # backtracking 9×9 (com teste unitário)
├── background.js       # executor CDP (cliques e arrasto) + modo humanizado
├── popup.html/js       # estrutura e ações do popup
├── menu.js, styles.css # interface compartilhada com o userscript
└── icons/
tools/                  # scripts CDP standalone (validação fora da extensão)
bend/                   # solver de sudoku em Bend 2, com leis provadas
test/                   # teste unitário, fixture e integração
docs/REFERENCIA.md      # descobertas, evidências, pitfalls e histórico
```

## Testes

Para testar o Firefox, gere o pacote com `npm run build:firefox` e execute
`python test/firefox_smoke.py` com Playwright e Firefox instalados.
`python test/live_g1.py sudoku dito` **envia jogadas reais** em perfil descartável.
Passe somente os jogos que quer exercitar; o teste não usa sua conta.

```bash
npm test                   # solver e controles (offline, sem browser)
npm run test:controls      # fixtures locais: requer Python, Playwright e Chromium
python test/mv3.py         # extensão instalada em Chromium de teste, canvas local
npm run test:menu          # painel, histórico e extensão em Chromium
python test/live_hints.py dito soletra  # opcional, abre jogos reais sem enviar respostas
npm run test:integration   # integração com fixture do G1 via CDP (precisa do Edge em 9222)

python tools/test_jogos_cdp.py              # todos os jogos (injeta a extensão real)
python tools/test_jogos_cdp.py dito soletra # só alguns
python tools/solve_labirinto_cdp.py         # labirinto ponta a ponta (arrasto real)
python tools/fill_sudokucom_cdp.py --check  # sudoku.com: estado + plano
```

Os scripts em `tools/` existem para validar **fora** da extensão o mesmo caminho
que o `background.js` usa — inclusive quando a instalação da extensão não é prática.

## Bend 2 (`bend/`)

O solver de sudoku também foi escrito em **Bend 2** (bendlang), com **9 leis
provadas** (`bend PROOF.bend` → `All terms check.`): o solver completa o
tabuleiro, a saída tem 0 conflitos, casa com o gabarito e preserva as células
dadas. Roda via WSL (Bend não tem build nativo no Windows) e resolve o puzzle do
G1 em ~0,1 s.

## Privacidade e uso

- Não há telemetria própria nem chave de API. O site recebe as jogadas normalmente. As únicas requisições são para o próprio site do jogo,
  na origem dele.
- Ela **não automatiza login nem lê credenciais**. Se o site exigir sessão, faça
  login você mesmo — a extensão usa a sessão que já existe no navegador.
- Projeto **educacional e de uso pessoal**. Os gabaritos são dados que o site
  publica no próprio cliente; o objetivo é estudar extração de estado em jogos de
  navegador (DOM, JSON estático, canvas, event delegation). Use por sua conta e
  respeite os termos de uso dos sites.

## Licença

MIT — veja [`LICENSE`](LICENSE). © 2026 [atanycost-png](https://github.com/atanycost-png)