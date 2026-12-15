# G1 Games Helper — painel de jogo
Direção: placar compacto, escuro, integrado à paleta do popup, sem fontes remotas.
System-ui / Segoe UI, 14 px, números tabulares, títulos 600. Fundo #171923,
texto #e9ebf2, secundário #b6c1cf, progresso e ação #4ecdc4, cancelar #ffc0cb.
Espaço 6/12 px. Painel fixo de até 300 px com margem de 12 px, sem deslocar a página.
Controles nativos acessíveis por teclado, foco visível, hover mais claro, sem animação.
Dica: uma resposta por vez, próxima e fechar. Execução: preparando, medida, pausa,
cancelamento e limpeza. Erro no menu. ETA só com amostras, sem contar tempo pausado.
Verificar em Chromium a 375/768/1440 px, textos pt-BR, sem corte nem excesso horizontal.
Alvo de interação local: abaixo de 200 ms no controle de pausa (sem alegação de INP de campo).
## Menu 4.3
Placar noturno com marca geométrica de quatro peças, fundo #10151d, cartões #19212c,
texto #f4f7fa, ação menta #65e1c1. Sem fontes externas, sem gradientes. Menu de 370 px,
três destinos fixos: Partida, Histórico e Jogos. O jogo ativo é o título principal.
Sem histórico: explicar o estado, sem dados de exemplo. Não confundir execução com vitória.
## 4.4 · Órbita + Atalho
Órbita usa grafite #131625, superfície #202439, menta #83efd4 e lilás #bbb2ff.
Atalho troca para azul #102039 e lima #cdf86d, com navegação lateral. Usar a mesma
estrutura de teclado e nomes nos dois layouts. Progresso só quando mensurável;
sem proporção, apresentar o ícone do jogo. Guardar tema, layout e movimento localmente.
O tema Sistema acompanha prefers-color-scheme. Priorizar prefers-reduced-motion.
