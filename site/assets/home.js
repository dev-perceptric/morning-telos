/* The home page's first screen: each yes finishes a job, changes the app beside it and lifts the sun a little.
   The first one plays by itself, so visitors see that the buttons work. */
(() => {
  const box = document.getElementById('morning');
  if (!box) return;
  const rows = [...box.querySelectorAll('li')], text = box.querySelector('.m-s'), stage = box.parentElement;
  const yes = row => {
    if (row.classList.contains('ok')) return;
    row.classList.add('ok');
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

/* The product screens: each plays once, the first time it comes into view, and stays on its last picture.
   data-at shows a part, data-type types it, data-find lights up a source and data-press sends the cursor to a button.
   Every number is milliseconds from the start. */
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const type = el => {
    const { node, text, rest } = el.typed, t0 = performance.now();
    (function f(t) {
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
    setTimeout(() => button.classList.add('press'), 800);
    setTimeout(() => { button.classList.remove('press'); scene.classList.add('finished'); }, 960);
    setTimeout(() => cur.classList.remove('on'), 1300);
  };
  const play = scene => {
    const at = (key, run) => scene.querySelectorAll(`[data-${key}]`).forEach(el => setTimeout(run, +el.dataset[key], el));
    at('at', el => el.classList.add('on'));
    at('type', type);
    at('find', el => el.classList.add('found'));
    at('press', el => press(scene, el));
  };
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { io.unobserve(e.target); play(e.target); } }), { threshold: .35 });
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
