// Órbita e Atalho compartilham a mesma marcação e os mesmos comandos.
(() => {
  const paths = {
    gear:'M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    play:'M6 3l14 9-14 9Z', history:'M4 20v-6m7 6V4m7 16V9',
    games:'M3 3h7v7H3zM14 14h7v7h-7zM3 14h7v7H3zM14 3h7v7h-7z',
    hint:'M9 18h6m-5 3h4M8 15c0-3-3-3-3-7a7 7 0 0 1 14 0c0 4-3 4-3 7Z',
    reset:'M4 4v6h6M4 10a8 8 0 1 1 1 7', arrow:'M20 12H4m7-7-7 7 7 7',
    g1:'M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18',
    'sudoku.com':'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-7 9 0 18 7-9 0-18',
    dito:'M4 20 11 4h2l7 16M7 14h10',
    soletra:'M12 2l9 5v10l-9 5-9-5V7zM12 7l4 3v4l-4 3-4-3v-4z',
    combinado:'M3 4h7v6H3zM14 4h7v6h-7zM3 14h7v6H3zM14 14h7v6h-7zM10 7h4m-4 10h4',
    labirinto:'M3 8V3h18v18H3v-9h6v4h7V8H8m0 0 2-2M8 8l2 2',
    crossword:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6zM9 9h6v6H9z',
    wordsearch:'M16 16l6 6M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M7 13l3-6 3 6m-5-2h4'
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg');
    const path = document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.classList.add('symbol');
    path.setAttribute('d',paths[name] || paths.games);
    svg.append(path);
    return svg;
  }
  function mount(root, read, write) {
    const find = selector => root.querySelector(selector);
    const all = selector => root.querySelectorAll(selector);
    for (const b of all('[data-icon]')) {
      if (b.closest('nav')) {
        b.title = b.textContent;
        b.setAttribute('aria-label',b.title);
        const label = document.createElement('span');
        label.textContent = b.title;
        b.replaceChildren(label);
      }
      b.prepend(icon(b.dataset.icon));
    }
    const tempo = find('.tempo');
    const updateTempo = () => {
      tempo.hidden = !find('[data-acao=automatico]') ||
        (root.dataset.layout !== 'compact' && !find('[data-acao=automatico].on'));
    };
    const scheme = matchMedia('(prefers-color-scheme: light)');
    const theme = find('[data-pref=theme]');
    const layout = find('[data-pref=layout]');
    const reduced = find('[data-pref=reduce]');
    function paint() {
      root.dataset.theme = theme.value === 'system' ? (scheme.matches ? 'light':'dark') : theme.value;
      root.dataset.layout = layout.value;
      root.dataset.reduce = String(reduced.checked);
      updateTempo();
    }
    read(data => {
      if (['light','dark','system'].includes(data?.theme)) theme.value = data.theme;
      if (data?.layout === 'compact') layout.value = data.layout;
      reduced.checked = !!data?.reduce;
      paint();
    });
    scheme.addEventListener('change',paint);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function stopMotion() {
      if (motion.matches || reduced.checked) {
        root.getAnimations({subtree:true}).forEach(animation => animation.cancel());
      }
    }
    motion.addEventListener('change', stopMotion);
    for (const field of all('[data-pref]')) field.onchange = () => {
      paint();
      stopMotion();
      write({theme:theme.value, layout:layout.value, reduce:reduced.checked});
    };
    const back = () => { const play = find('[data-view=play]'); play.click(); play.focus(); };
    find('.back').onclick = back;
    root.addEventListener('keydown',e => {
      if (e.key === 'Escape' && find('[data-view=play]').getAttribute('aria-pressed') !== 'true') {
        e.preventDefault(); back();
      }
    });
    const sync = () => {
      updateTempo();
      for (const b of all('.seg button')) b.setAttribute('aria-pressed',String(b.classList.contains('on')));
    };
    new MutationObserver(sync).observe(root,{attributes:true,subtree:true,attributeFilter:['class']});
    sync();
    for (const b of all('[data-quick]')) b.onclick = () => {
      if (b.dataset.quick === 'hint') return find('.hint').click();
      find(b.dataset.quick === 'solve' ? '[data-acao=automatico]' : '[data-acao=assistido]').click();
      find('.principal').click();
    };
    return (game, res) => {
      for (const b of all('[data-quick]')) b.disabled = !game || (b.dataset.quick === 'show' && !game.ver);
      find('.hint').disabled = !game;
      const dial = find('.dial'), track = find('.track');
      const sudoku = ['g1','sudoku.com','inputs','table'].includes(game?.id);
      const info = res?.info;
      let [n,total] = sudoku ? [res.filled,res.filled+res.empty] : game?.id === 'soletra' ? [info?.achadas,info?.total] : game?.id === 'combinado' ? [info?.gruposResolvidos,4] : [];
      const valid = Number.isFinite(n) && Number.isFinite(total) && total>0 && n>=0 && n<=total;
      const ratio = valid ? Math.round(n*100/total)+'%' : '';
      root.style.setProperty('--ratio',ratio || '0%');
      track.hidden = !valid;
      dial.classList.toggle('measured',valid);
      const inner = document.createElement('span');
      inner.append(valid ? ratio : icon(game?.id));
      dial.replaceChildren(inner);
    };
  }
  window.g1Menu = {mount,icon};
})();
