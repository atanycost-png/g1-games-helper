# Política de Privacidade — G1 Games Helper

**Última atualização:** 15 de dezembro de 2026

## Resumo

A extensão **não coleta, não armazena em servidores, não transmite e não vende
nenhum dado pessoal**. Não há telemetria, analytics, rastreadores, contas de
usuário ou servidor próprio.

## O que a extensão acessa

| Dado | Por quê | Onde fica |
|---|---|---|
| Conteúdo da página do jogo (DOM/SVG/canvas) | ler o tabuleiro e aplicar a jogada | só na aba aberta, em memória |
| `localStorage`/`sessionStorage` **do próprio site do jogo** | ler o gabarito que o site já publica ao cliente (ex.: `main_game`) e guardar a URL do chunk já identificado | no domínio do site, como qualquer script da página |
| `chrome.storage.local` | guardar tema, layout, movimento reduzido, fechamento do popup, modo, ritmo, velocidade e histórico local por jogo | localmente, no seu navegador |

## O que a extensão NÃO faz

- Não envia o histórico do helper a servidores. O próprio jogo processa as jogadas.
- Não lê, preenche nem armazena credenciais, senhas ou cookies de sessão.
- Não consulta o histórico de navegação. A versão completa declara `<all_urls>` para grades genéricas e carrega scripts também fora dos jogos. As variantes de loja limitam os scripts ao G1.
- Não injeta anúncios, não afilia, não redireciona e não monetiza.
- Não executa código remoto: todo o JavaScript vem empacotado na extensão
  (Manifest V3, sem `eval` e sem CDN).

## Requisições de rede

As únicas requisições são feitas **para o próprio site do jogo, na origem dele**,
para ler os arquivos que o site já entrega ao navegador (por exemplo
`https://g1.globo.com/jogos/static/soletra.json`). No userscript, o gerenciador pode buscar o ícone no GitHub. Abrir atalhos e jogar produz o tráfego normal do site.

## Permissões declaradas e justificativa

| Permissão | Para quê |
|---|---|
| `activeTab` | agir apenas na aba em que você clicou no ícone |
| `scripting` | injetar os módulos do jogo quando a página já estava aberta antes da instalação |
| `storage` | guardar o histórico e as preferências locais |
| `debugger` | **apenas** nos jogos que são `<canvas>` e ignoram eventos sintéticos (Sudoku.com e o arrasto do Labirinto): é a única API de extensão que gera input real (`Input.dispatchMouseEvent`) |

> Enquanto a permissão `debugger` estiver em uso, o navegador mostra a faixa
> *"está sendo depurada"* — é esperado e temporário: a extensão se desconecta
> (`detach`) ao terminar a jogada.

## Remoção dos dados

O histórico guarda até 100 eventos por jogo (tipo, data e duração, sem gabaritos).
Use **Histórico → Limpar histórico deste jogo**. Desinstalar a extensão remove
`chrome.storage.local`, não o armazenamento do site. No userscript os dados ficam no
gerenciador ou, na falta dessa API, em `localStorage` do domínio e podem ser lidos
pelo próprio site. Para removê-los, use o gerenciador ou as opções de dados do site.

## Contato

Dúvidas ou pedidos de remoção: abra uma issue em
<https://github.com/atanycost-png/g1-games-helper/issues>.