/* The home page's first screen: each yes finishes a job, changes the app beside it and lifts the sun a little.
   The first one plays by itself, so visitors see that the buttons work. */
(() => {
  const box = document.getElementById('morning');
  if (!box) return;
  const rows = [...box.querySelectorAll('li')], text = box.querySelector('.m-s'), stage = box.parentElement;
  const yes = row => {
    if (row.classList.contains('ok')) return;
    row.classList.add('ok');
    if (window.sunburst) sunburst(row.querySelector('.yes'));
    const app = stage.querySelector(`.aw[data-i="${rows.indexOf(row)}"]`);
    if (app) app.classList.add('ok');
    const left = rows.filter(r => !r.classList.contains('ok')).length;
    stage.style.setProperty('--up', rows.length - left);
    box.classList.toggle('all', !left);
    text.textContent = left ? `${left} ${left === 1 ? 'thing is' : 'things are'} ready for your approval` : 'All done. Your teams are ahead.';
  };
  let touched = false;
  rows.forEach((row, i) => row.querySelector('.yes').addEventListener('click', e => {
    touched = true;
    yes(row);
    /* The pressed button goes away, so keyboard users move on to the next one. */
    if (!e.detail) { const next = [...rows.slice(i + 1), ...rows].find(r => !r.classList.contains('ok')); if (next) next.querySelector('.yes').focus(); }
  }));
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  new IntersectionObserver((es, o) => {
    if (!es[es.length - 1].isIntersecting) return;
    o.disconnect();
    setTimeout(() => {
      const b = rows[0].querySelector('.yes');
      if (touched || b === document.activeElement) return;
      b.classList.add('press');
      setTimeout(() => { b.classList.remove('press'); yes(rows[0]); }, 180);
    }, 1800);
  }, { threshold: .6 }).observe(box);
})();

/* The headline names a few teams, then comes back to the whole company. */
(() => {
  const box = document.querySelector('#hero h1 .clay');
  if (!box || !box.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const last = box.textContent, turns = ['for your sales team.', 'for your support team.', 'for your finance team.', last], h1 = box.parentElement;
  const word = document.createElement('span');
  word.className = 'turn'; word.textContent = last;
  const next = () => {
    const text = turns.shift();
    word.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -.35em' }], { duration: 200, easing: 'ease-in' }).onfinish = () => {
      word.textContent = text;
      word.animate([{ opacity: 0, translate: '0 .5em' }, { opacity: 1, translate: '0 0' }], { duration: 480, easing: 'cubic-bezier(.16,1,.3,1)' });
      if (turns.length) return setTimeout(next, 1150);
      box.textContent = last; box.style.minHeight = ''; h1.removeAttribute('aria-label');
    };
  };
  setTimeout(() => {
    if (scrollY > innerHeight / 2) return;
    /* The longest words set the height, so the page below stays put. */
    box.style.minHeight = box.offsetHeight + 'px'; h1.setAttribute('aria-label', h1.textContent);
    box.replaceChildren(word); next();
  }, 1500);
})();

/* The product screens: each plays when it comes into view and stays on its last picture. When you leave and come back,
   it plays again. data-at shows a part, data-type types it, data-find lights up a source and data-press sends the
   cursor to a button. Every number is milliseconds from the start. */
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  /* A step that was planned before the scene started over is dropped. */
  const later = (scene, run, ms) => { const n = scene.turn; setTimeout(() => { if (scene.turn === n) run(); }, ms); };
  const type = (scene, el) => {
    const { node, text, rest } = el.typed, t0 = performance.now(), turn = scene.turn;
    (function f(t) {
      if (scene.turn !== turn) return;
      const n = Math.min(text.length, Math.max(0, Math.round((t - t0) / 26)));
      node.data = text.slice(0, n); rest.textContent = text.slice(n);
      if (n < text.length) requestAnimationFrame(f);
    })(t0);
  };
  const press = (scene, button) => {
    const cur = scene.querySelector('.cur'), s = scene.getBoundingClientRect(), b = button.getBoundingClientRect();
    const x = b.left - s.left + b.width * .6, y = b.top - s.top + b.height * .55;
    cur.style.transform = `translate(${x + 90}px, ${y + 80}px)`;
    cur.getBoundingClientRect();
    cur.classList.add('on');
    cur.style.transform = `translate(${x}px, ${y}px)`;
    later(scene, () => button.classList.add('press'), 800);
    later(scene, () => { button.classList.remove('press'); if (window.sunburst) sunburst(button); scene.classList.add('finished'); }, 960);
    later(scene, () => cur.classList.remove('on'), 1300);
  };
  const reset = scene => {
    scene.turn = (scene.turn || 0) + 1; scene.played = false;
    scene.classList.remove('finished');
    scene.querySelectorAll('.on[data-at], .found, .press, .cur.on').forEach(el => el.classList.remove('on', 'found', 'press'));
    scene.querySelectorAll('[data-type]').forEach(el => { el.typed.node.data = ''; el.typed.rest.textContent = el.typed.text; });
  };
  const play = scene => {
    scene.played = true;
    const at = (key, run) => scene.querySelectorAll(`[data-${key}]`).forEach(el => later(scene, () => run(el), +el.dataset[key]));
    at('at', el => el.classList.add('on'));
    at('type', el => type(scene, el));
    at('find', el => el.classList.add('found'));
    at('press', el => press(scene, el));
  };
  const io = new IntersectionObserver(es => es.forEach(e => {
    const scene = e.target;
    scene.classList.toggle('seen', e.isIntersecting);
    if (!e.isIntersecting) { if (scene.played) reset(scene); } else if (!scene.played && e.intersectionRatio >= .35) play(scene);
  }), { threshold: [0, .35] });
  document.querySelectorAll('.scene').forEach(scene => {
    scene.classList.add('live');
    /* The words still to come keep their space, so nothing moves while they are typed. */
    scene.querySelectorAll('[data-type]').forEach(el => {
      const text = el.textContent, node = document.createTextNode(''), rest = document.createElement('span');
      rest.className = 'rest'; rest.textContent = text;
      el.replaceChildren(node, rest); el.typed = { node, text, rest };
    });
    io.observe(scene);
  });
})();

/* A Copy button beside a message or an address. */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  navigator.clipboard.writeText(b.previousElementSibling.textContent).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); }, () => getSelection().selectAllChildren(b.previousElementSibling));
});
