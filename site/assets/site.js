/* Morning Telos shared site script. Every block checks that its section exists,
   so the same file runs on every page. */
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

  /* hero intro */
  const hero = $('#hero');
  if (hero) requestAnimationFrame(() => setTimeout(() => hero.classList.add('go'), 80));

  /* reveal on scroll */
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .18, rootMargin: '0px 0px -6% 0px' });
  $$('.rv, .giant, .draw').forEach(el => io.observe(el));

  function countTo(el, to, suffix = '%') {
    const from = parseInt(el.textContent) || 0, t0 = performance.now();
    (function f(t) { const k = Math.min(1, (t - t0) / 600); el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))) + suffix; if (k < 1) requestAnimationFrame(f); })(t0);
  }

  /* scroll-driven effects */
  const bar = $('.progress'), nav = $('#nav');
  const sl = $('#stallList');
  const strainBox = $('.strain'), strainNum = $('#strainNum');
  let ticking = false;

  function onScroll() {
    const y = scrollY, h = document.documentElement.scrollHeight - innerHeight;
    if (bar) bar.style.setProperty('--sp', h > 0 ? y / h : 0);
    if (nav) nav.classList.toggle('scrolled', y > 8);

    if (sl) {
      const items = $$('.sitem', sl), mark = innerHeight * .55;
      let active = -1;
      items.forEach((it, k) => { if (it.getBoundingClientRect().top < mark) active = k; });
      items.forEach((it, k) => { it.classList.toggle('on', k === active); it.classList.toggle('past', k < active); });
      const lr = sl.getBoundingClientRect();
      sl.style.setProperty('--sf', Math.max(0, Math.min(lr.height - 64, mark - lr.top - 32)) + 'px');
      if (strainBox && strainNum) {
        const levels = (strainBox.dataset.levels || '28,54,79,96').split(',').map(Number);
        const strain = active < 0 ? 0 : levels[Math.min(active, levels.length - 1)];
        strainBox.style.setProperty('--st', strain + '%');
        strainBox.classList.toggle('hot', active >= 2);
        if (strainNum.dataset.v != strain) { strainNum.dataset.v = strain; countTo(strainNum, strain); }
      }
    }
    ticking = false;
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  addEventListener('resize', onScroll); onScroll();


  /* nav dropdown + mobile menu */
  // One panel at a time. A mouse opens it on hover; a tap, a click or the keyboard opens and closes it.
  const dds = $$('.dd'), openDd = one => dds.forEach(dd => { dd.classList.toggle('open', dd === one); $('.dd-btn', dd).setAttribute('aria-expanded', String(dd === one)); });
  let leaving = 0, touch = false;
  dds.forEach(dd => {
    dd.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { clearTimeout(leaving); openDd(dd); } });
    dd.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !dd.contains(document.activeElement?.closest('input'))) leaving = setTimeout(openDd, 180); });
    dd.addEventListener('focusout', e => { if (e.relatedTarget && !dd.contains(e.relatedTarget)) openDd(); });
    const b = $('.dd-btn', dd);
    b.addEventListener('pointerdown', e => { touch = e.pointerType !== 'mouse'; });
    // A mouse has already opened it by hovering, so its click must not close it again. detail is 0 for the keyboard.
    b.addEventListener('click', e => { openDd(dd.classList.contains('open') && (touch || !e.detail) ? null : dd); });
  });
  document.addEventListener('click', e => { if (!e.target.closest('.dd')) openDd(); });
  document.addEventListener('keydown', e => { const on = e.key === 'Escape' && $('.dd.open'); if (on) { openDd(); $('.dd-btn', on).focus(); } });
  const mb = $('.menu-btn');
  if (mb && nav) mb.addEventListener('click', () => {
    const o = nav.classList.toggle('menu-open'); mb.setAttribute('aria-expanded', o); $('.mnav', nav).setAttribute('aria-hidden', !o);
  });
  $$('.mnav a').forEach(a => a.addEventListener('click', () => nav && nav.classList.remove('menu-open')));


  /* before/after toggle */
  $$('.ba').forEach(box => {
    const btns = $$('.ba-tog button', box); let touched = false;
    const set = v => { box.dataset.s = v; btns.forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)); };
    btns.forEach(b => b.addEventListener('click', () => { touched = true; set(b.dataset.v); }));
    new IntersectionObserver((es, o) => es.forEach(e => {
      if (!e.isIntersecting) return; o.disconnect();
      setTimeout(() => { if (!touched) set('after'); }, reduce ? 0 : 1600);
    }), { threshold: .55 }).observe(box);
  });


  /* blog: AI summary menu, copy link, table of contents */
  $$('.act.ai').forEach(w => {
    const b = $('button', w);
    b.addEventListener('click', e => { e.stopPropagation(); const o = w.classList.toggle('open'); b.setAttribute('aria-expanded', o); });
  });
  document.addEventListener('click', () => $$('.act.ai.open').forEach(w => w.classList.remove('open')));
  $$('.act.copy').forEach(b => b.addEventListener('click', () => {
    const done = () => { b.classList.add('done'); $('span', b).textContent = 'Copied'; setTimeout(() => { b.classList.remove('done'); $('span', b).textContent = 'Copy link'; }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.url).then(done, done); else done();
  }));
  const tocLinks = $$('.toc a');
  if (tocLinks.length) {
    const targets = tocLinks.map(a => document.getElementById(a.getAttribute('href').slice(1))).filter(Boolean);
    const spy = () => {
      let cur = null;
      targets.forEach(t => { if (t.getBoundingClientRect().top < 140) cur = t.id; });
      tocLinks.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + cur));
    };
    addEventListener('scroll', () => requestAnimationFrame(spy), { passive: true }); spy();
  }


  /* blog: copy template buttons */
  $$('.tpl-copy').forEach(b => b.addEventListener('click', () => {
    const txt = b.closest('.tpl').querySelector('.tpl-t').innerText;
    const done = () => { b.classList.add('done'); b.textContent = 'Copied'; setTimeout(() => { b.classList.remove('done'); b.textContent = 'Copy'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(done, done); else done();
  }));

  /* pointer effects */
  if (!reduce && matchMedia('(hover: hover)').matches) {
    $$('.tilt').forEach(c => {
      c.addEventListener('pointermove', e => {
        const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        c.style.setProperty('--mx', x * 100 + '%'); c.style.setProperty('--my', y * 100 + '%');
        c.style.transform = `perspective(900px) rotateX(${(.5 - y) * 6}deg) rotateY(${(x - .5) * 8}deg) translateY(-4px)`;
      });
      c.addEventListener('pointerleave', () => { c.style.transform = ''; });
    });
    $$('.mag').forEach(b => {
      b.addEventListener('pointermove', e => { const r = b.getBoundingClientRect(); b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * .18}px, ${(e.clientY - r.top - r.height / 2) * .28}px)`; });
      b.addEventListener('pointerleave', () => { b.style.transform = ''; });
    });
  }

  /* FAQ accordion */
  $$('.qa button').forEach(b => b.addEventListener('click', () => {
    const q = b.parentElement, open = !q.classList.contains('open');
    $$('.qa.open').forEach(o => { o.classList.remove('open'); $('button', o).setAttribute('aria-expanded', 'false'); });
    if (open) { q.classList.add('open'); b.setAttribute('aria-expanded', 'true'); }
  }));

  /* count-up stats: <b class="countup" data-to="40" data-suffix="%">0%</b> */
  const cio = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return; cio.unobserve(e.target);
    const el = e.target, to = +el.dataset.to, suf = el.dataset.suffix || '';
    if (reduce) { el.textContent = to + suf; return; }
    countTo(el, to, suf);
  }), { threshold: .6 });
  $$('.countup').forEach(el => cio.observe(el));
})();
