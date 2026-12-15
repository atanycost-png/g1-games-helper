# Validação da candidata 4.4.1

Versão de correções sobre a 4.4.0. Testes em perfil descartável, sem conta. Os números
abaixo descrevem uma rodada, não garantem que o site não vá mudar.

| Jogo | Sinal observado em Chromium, extensão MV3 completa |
|---|---|
| Sudoku G1, fácil | 19/19 casas; releitura sem vazios e tela de parabéns |
| Dito | resposta acentuada na primeira tentativa, cinco letras corretas |
| Soletra | placar 21/21, 130 pontos |
| Combinado | 4/4, uma confirmação após 16 seleções e mensagem de vitória |
| Labirinto | 49 casas sem CDP; após fechar o tutorial, o G1 exibiu “Parabéns! Mestre do labirinto!” em 00:05 |
| Caça-Palavras | 7/7 aceitas |
| Cruzadas mini / grande | 23/23 e 78/78 letras relidas, sem divergência |
| Sudoku.com, fácil | 43 comandos de preenchimento, tela de sequência e resultado “Excelente!” |

O Sudoku.com foi exercitado separadamente com tráfego de terceiros bloqueado no
ambiente de teste. O lápis foi ligado e desligado para inicializar `main_game`.
O executor mede erros de envio e não deve ser usado sozinho para afirmar vitória.
Houve também um HTTP 403 e demoras em aberturas do G1. Não se contabilizam
falhas de carga como partidas validadas. Não foram testadas as grades HTML genéricas.

## Como conferir

- `npm test`, `npm run test:controls`, `npm run test:menu`, `python test/mv3.py` e
  `python test/integration_test.py` (Chromium com CDP local em 9222). Fixtures não
  enviam jogadas ao G1. A integração Sudoku verifica inclusive a segunda execução.
- `npm run build:userscript`, `npm run build:firefox`, `python test/firefox_smoke.py`.
  Firefox 162 via Playwright: scripts gerados em fixture com ponte simulada e
  userscript injetado, não instalação assinada pela Mozilla. Também instalamos temporariamente o ZIP da extensão no Firefox 162 via Geckodriver e confirmamos no AddonManager que a versão 4.4.1 estava ativa.
- Microsoft Edge 155.0.4283.62 no Linux: extensão carregada, popup, histórico e dicas na fixture; no Sudoku G1 real, 19/19 casas, nenhuma vazia na releitura e tela “Ótimo!” em 00:04. Perfis temporários, sem conta.
- Opcional, **envia jogadas reais**: `python test/live_g1.py sudoku dito soletra combinado labirinto caca-palavras palavras-cruzadas-mini palavras-cruzadas`.
  Inspecionar também as capturas `dist/live-*.png` e o resultado do site.

## Permissões e privacidade

A completa ainda injeta scripts em `<all_urls>` para detectar grades genéricas e
usa `debugger` para o canvas. O executor aceita comandos apenas do popup da extensão.
A URL de cache do Dito é limitada a módulos na própria origem. Loja e Firefox:
`activeTab`, `scripting`, `storage`, somente `https://g1.globo.com/*`, sem background
ou debugger. Firefox também recusa `auto`, `fill`, `plan` e início de execução por
mensagem. Histórico local e limpeza em [PRIVACY.md](../PRIVACY.md). Revisão de
código e pacotes, não auditoria independente ou aprovação das lojas.

## Promoção e retorno

1. Rascunho e branch de revisão, sem atualização automática. Antes de publicar,
   testar uma rodada diária com o pacote instalado em cada navegador de destino.
2. Publicar somente se não houver escrita no modo assistido, falsa vitória ou
   regressão dos controles. Não há divisão de tráfego: a instalação é manual.
3. Na primeira ocorrência desses problemas durante essa rodada, interromper a
   promoção. O mantenedor pode gerar a base anterior com
   `git archive --format=zip -o g1-anterior.zip bed1c5d extension userscript`.
   Descompactar e recarregar `extension/` ou reinstalar o userscript anterior.
   Isso não desfaz jogadas nem limpa o histórico. Se já publicado, distribuir a
   correção em nova versão, sem reutilizar a tag.