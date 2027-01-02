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

  /* Motion. The styles are at the end of site.css. */
  // Little rays around whatever was just approved, like the sun in the logo. home.js uses it too.
  const burst = window.sunburst = el => {
    if (reduce || !el.animate) return;
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2 + scrollX, y = r.top + r.height / 2 + scrollY;
    for (let i = 0; i < 12; i++) {
      const ray = document.createElement('i'), a = i * 30;
      ray.className = 'ray'; ray.style.left = x + 'px'; ray.style.top = y + 'px';
      /* The rays start on the button's edge, so a wide button gets a wide sun. */
      const turn = a * Math.PI / 180, at = d => `translate(${Math.sin(turn) * (r.width / 2 + d)}px, ${-Math.cos(turn) * (r.height / 2 + d)}px) rotate(${a}deg)`;
      document.body.append(ray);
      ray.animate([{ transform: at(2) + ' scaleY(.3)', opacity: 1 }, { transform: at(16), opacity: 1, offset: .55 }, { transform: at(26) + ' scaleY(.1)', opacity: 0 }], { duration: 650, easing: 'ease-out' }).onfinish = () => ray.remove();
    }
  };

  /* the board beside a headline: approve the work yourself */
  $$('.board [data-yes]').forEach(b => b.addEventListener('click', () => {
    const done = document.createElement('em');
    done.className = 'so-tag ok'; done.textContent = 'Approved'; done.tabIndex = -1;
    burst(b);
    b.replaceWith(done); done.focus({ preventScroll: true });
  }));
  document.addEventListener('click', e => { const b = e.target.closest('#uc-yes'); if (b) burst(b); }, true);

  $$('.final:not(.dawn)').forEach(f => { const sun = document.createElement('i'); sun.className = 'f-sun'; sun.setAttribute('aria-hidden', 'true'); f.append(sun); });
  const rise = new IntersectionObserver(es => es.forEach(e => e.target.lastElementChild.classList.toggle('up', e.isIntersecting)), { threshold: .45 });
  $$('.final:not(.dawn)').forEach(f => rise.observe(f));

  if (reduce) return;

  /* numbers count up to themselves: $214,000 or 1,000 credits */
  const countUp = el => {
    const text = el.textContent, m = text.match(/\d[\d,]*(\.\d+)?/);
    if (!m || el.children.length) return;
    const to = +m[0].replace(/,/g, ''), dec = (m[1] || '.').length - 1, t0 = performance.now(), dur = 1300;
    const show = v => text.replace(m[0], v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
    (function f(t) {
      const k = Math.min(1, Math.max(0, (t - t0 - 250) / dur));
      el.textContent = k < 1 ? show(to * (1 - Math.pow(1 - k, 4))) : text;
      if (k < 1) requestAnimationFrame(f);
    })(t0);
  };
  $$('.board-n strong, .pr-credits b').forEach(countUp);

  /* what is below the screen waits, then arrives in turn */
  const below = el => el.getBoundingClientRect().top > innerHeight * .92;
  const words = h => {
    let i = 0;
    h.was = h.innerHTML;
    [h, ...$$('.clay', h)].forEach(box => [...box.childNodes].forEach(n => {
      if (n.nodeType !== 3) return;
      const parts = n.data.split(/(\s+)/).filter(Boolean).map(w => {
        if (!w.trim()) return ' ';
        const s = document.createElement('span');
        s.className = 'wd'; s.textContent = w; return s;
      });
      n.replaceWith(...parts);
    }));
    $$('.wd', h).forEach(w => w.style.setProperty('--i', i++));
  };
  const show = new IntersectionObserver(es => {
    let i = 0;
    es.forEach(e => {
      if (!e.isIntersecting) return;
      const el = e.target;
      show.unobserve(el);
      if (!el.was) el.style.setProperty('--i', Math.min(i++, 9));
      el.classList.add('go');
      /* Everything goes back to how it was written, so hovers and copied text work as before. */
      setTimeout(() => { if (el.was) el.innerHTML = el.was; el.classList.remove('mv', 'go', 'pop', 'side'); el.style.removeProperty('--i'); }, 1700);
    });
  }, { threshold: .12, rootMargin: '0px 0px -5% 0px' });
  const wait = (sel, kind) => $$(sel).filter(el => below(el) && !el.closest('.rv, .scene, .mv, .dd, footer')).forEach(el => { el.classList.add('mv'); if (kind) el.classList.add(kind); show.observe(el); });
  $$('main h2.big').filter(h => below(h) && !h.closest('.rv')).forEach(h => { words(h); show.observe(h); });
  wait('.so-tile .app-logo, .belt span, .bchip', 'pop');
  wait('.ticks li, .can li, .pr-list li, .promise li, .pr-table tbody tr, .asks li, .dir-tabs button', 'side');
  wait('.cell, .so-tile, .bento article, .three > li, .nsteps li, .uc-card, .uc-steps li, .uc-fact, .pcard, .pr-pack, .pr-all > div, .pr-talk, .icard, .acard, .win, .dir-box, .post-cta, .lead, .more, .final .hero-ctas, .duo > svg, .prose > :is(figure, table, img, .tpl, blockquote.answer), .band-t p');
  addEventListener('beforeprint', () => $$('.mv, .big').forEach(el => el.classList.add('go')));

  /* the menus' links follow one another */
  $$('.dd-panel').forEach(p => $$('a', p).forEach((a, i) => a.style.setProperty('--i', Math.min(i, 14))));

  /* the logo strips run faster while you scroll */
  const strips = $$('.lg-track, .belt, .uc-belt').flatMap(el => el.getAnimations().filter(a => a.animationName !== 'mv-rise'));
  if (strips.length) {
    let last = scrollY, speed = 1, raf = 0;
    const ease = () => {
      speed += (1 - speed) * .07;
      if (speed < 1.02) { speed = 1; raf = 0; } else raf = requestAnimationFrame(ease);
      strips.forEach(a => { a.playbackRate = speed; });
    };
    addEventListener('scroll', () => { speed = Math.min(9, speed + Math.abs(scrollY - last) / 40); last = scrollY; if (!raf) raf = requestAnimationFrame(ease); }, { passive: true });
  }

  /* the first screen leans toward the pointer (--px and --py run from -.5 to .5) */
  if (matchMedia('(hover: hover)').matches) $$('.so-hero, .home #hero, .so-app, .hero.svc').forEach(h => h.addEventListener('pointermove', e => {
    const r = h.getBoundingClientRect();
    h.style.setProperty('--px', ((e.clientX - r.left) / r.width - .5).toFixed(3)); h.style.setProperty('--py', ((e.clientY - r.top) / r.height - .5).toFixed(3));
  }));

  /* words and numbers that change after a press or a slider answer with a small move */
  $$('#uc-text, .uc-sum b').forEach(el => new MutationObserver(() => el.animate(el.id ? [{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }] : [{ scale: 1.07 }, { scale: 1 }], { duration: 350, easing: 'cubic-bezier(.16,1,.3,1)' })).observe(el, { childList: true, characterData: true, subtree: true }));

  /* the app directory deals its apps out again after each choice */
  const dir = $('#dir');
  if (dir) {
    const deal = () => [...dir.children].filter(li => !li.hidden).slice(0, 36).forEach((li, i) => li.animate([{ opacity: 0, translate: '0 14px', scale: .94 }, { opacity: 1, translate: '0 0', scale: 1 }], { duration: 380, delay: i * 14, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'backwards' }));
    $$('.dir-tabs button, #more').forEach(b => b.addEventListener('click', deal));
    $('#chat-only').addEventListener('change', deal);
  }
})();

/* ---------- Pixels: suns, dark bands and big words drawn in small dots ---------- */
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clamp = v => Math.min(1, Math.max(0, v)), ease = v => 1 - (1 - clamp(v)) ** 3;
  const all = s => [...document.querySelectorAll(s)];
  const noise = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
  const CLAY = '#d97757', items = [], mouse = { x: -999, y: -999 };

  /* Puts a canvas in `host` and calls paint(ctx, w, h, seconds, mouse) while it's on screen. */
  function dots(host, paint, every = 32) {
    const c = document.createElement('canvas'); c.className = 'px'; c.setAttribute('aria-hidden', 'true'); host.prepend(c);
    const it = { c, ctx: c.getContext('2d'), paint, every, last: 0, on: false, w: 0, h: 0 };
    const size = () => {
      const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
      const d = px;
      it.w = w; it.h = h; c.width = Math.round(w * d); c.height = Math.round(h * d); it.ctx.setTransform(d, 0, 0, d, 0, 0); draw(it, performance.now());
    };
    new ResizeObserver(size).observe(c);
    new IntersectionObserver(([e]) => { it.on = e.isIntersecting; if (it.on && !still) wake(); }, { rootMargin: '80px' }).observe(c);
    items.push(it); return it;
  }
  function draw(it, now) {
    if (!it.w) return;
    const r = it.c.getBoundingClientRect(), k = r.width / it.w || 1;
    it.ctx.clearRect(0, 0, it.w, it.h);
    it.paint(it.ctx, it.w, it.h, still ? 4 : now / 1000, { x: (mouse.x - r.left) / k, y: (mouse.y - r.top) / k });
  }
  let awake = false;
  function wake() { if (!awake) { awake = true; requestAnimationFrame(tick); } }
  function tick(now) {
    const on = items.filter(i => i.on);
    if (!on.length) { awake = false; return; }
    on.forEach(i => { if (now - i.last > i.every) { i.last = now; draw(i, now); } });
    requestAnimationFrame(tick);
  }
  addEventListener('pointermove', e => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  const cell = w => w < 560 ? 5 : 7;
  /* Whole pixels only: sharper, and much cheaper to draw. */
  const px = Math.min(2, devicePixelRatio || 1), snap = v => Math.round(v * px) / px;
  const dot = (ctx, x, y, s) => { const z = snap(s) || 1 / px; ctx.fillRect(snap(x - s / 2), snap(y - s / 2), z, z); };

  /* One sun, solid in the middle, breaking into loose dots at its edge. Rings of light move outward.
     The grid is worked out once per size, so each frame only has to pick a size for each dot. */
  const grids = {};
  function grid(R, g) {
    const key = Math.round(R) + ':' + g; if (grids[key]) return grids[key];
    const out = [], n = Math.ceil(R * 1.16 / g);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const r = Math.hypot(i, j) * g / R, z = noise(i, j); if (r > 1.16) continue;
      if (r >= 1) { if (z > .9 + (r - 1) * .6) out.push(i * g, j * g, r, 0, z); }
      else out.push(i * g, j * g, r, (.5 + .42 * Math.min(1, (1 - r) * 2.2)) * (r > .9 && z <= (r - .9) * 6 ? .35 : 1), z);
    }
    return grids[key] = out;
  }
  function sun(ctx, cx, cy, R, t, m, g, h) {
    const a = grid(R, g), wave = []; ctx.fillStyle = CLAY; cx = snap(cx); cy = snap(cy);
    for (let i = 0; i < 64; i++) wave[i] = .13 * Math.sin(i / 64 * 17 - t * 1.5);
    for (let i = 0; i < a.length; i += 5) {
      const y = cy + a[i + 1]; if (y < 0) continue; if (y > h) break;
      const x = cx + a[i], r = a[i + 2];
      let k = r < 1 ? a[i + 3] + wave[r * 64 | 0] : .25 + .25 * Math.sin(t * 1.4 + a[i + 4] * 60);
      const dx = x - m.x, dy = y - m.y, q = dx * dx + dy * dy; if (q < 6400 && r < 1) k *= .35 + .65 * Math.sqrt(q) / 80;
      /* Every dot grows from the same corner of its cell, so the gaps stay in straight lines. */
      if (k > .08) { const z = Math.min(g - 1, snap(g * k) || 1); ctx.fillRect(x, y, z, z); }
    }
  }
  all('.sun, .f-sun, .so-sun').forEach(el => {
    el.classList.add('px-sun');
    dots(el, (ctx, w, h, t, m) => {
      /* The canvas is 8% wider than the sun on each side, so loose dots have room. */
      const tall = el.clientHeight, half = tall < w * .65;
      sun(ctx, w / 2, half ? tall * 1.16 : h / 2, w / 2.32, t, m, w > 1000 ? 8 : cell(w), h);
    }, 64);
  });

  /* Dots rising along the bottom of the dark band. */
  all('.promise').forEach(el => dots(el, (ctx, w, h, t, m) => {
    const g = cell(w); ctx.fillStyle = CLAY;
    for (let x = g / 2, i = 0; x < w; x += g, i++) {
      const wave = .3 + .13 * Math.sin(i * .045 + t * .35) + .1 * Math.sin(i * .11 - t * .5), lift = 90 * Math.exp(-(((x - m.x) / 90) ** 2)) * (m.y > 0 && m.y < h ? 1 : 0);
      const tall = h * wave + lift;
      for (let y = h - g / 2, j = 0; y > h - tall; y -= g, j++) {
        const n = noise(i, j), up = (h - y) / tall;
        if (n < (1 - up) ** 1.5) { ctx.globalAlpha = .25 + .75 * (1 - up) * (.6 + .4 * Math.sin(t * 1.6 + n * 50)); dot(ctx, x, y, g * .55); }
      }
    }
    ctx.globalAlpha = 1;
  }));

  /* Reads a word as a grid of dots, in the element's own font. */
  function letters(el, w, h, g, base) {
    const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h);
    const x = c.getContext('2d', { willReadFrequently: true }), s = getComputedStyle(el);
    x.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`; if ('letterSpacing' in x) x.letterSpacing = s.letterSpacing;
    x.textBaseline = 'alphabetic'; x.textAlign = base.align; x.fillText(el.dataset.word || el.textContent.trim(), base.x, base.y);
    const d = x.getImageData(0, 0, c.width, c.height).data, out = [];
    for (let py = g / 2; py < h; py += g) for (let px = g / 2; px < w; px += g) {
      if (d[(Math.floor(py) * c.width + Math.floor(px)) * 4 + 3] > 110) out.push({ x: px, y: py, n: noise(px / g | 0, py / g | 0), k: noise(py / g | 0, px / g | 0) });
    }
    return out;
  }
  const push = (d, m, R) => { const dx = d.x - m.x, dy = d.y - m.y, r = Math.hypot(dx, dy); if (r > R || !r) return [0, 0]; const f = (1 - r / R) * 22; return [dx / r * f, dy / r * f]; };

  document.fonts.ready.then(() => {
    /* The name in the footer. */
    all('.giant').forEach(el => {
      let pts, key, start;
      el.classList.add('px-word');
      const it = dots(el, (ctx, w, h, t, m) => {
        const g = w < 560 ? 3 : 6;
        if (key !== w + 'x' + h) { key = w + 'x' + h; pts = letters(el, w, h, g, { align: 'left', x: 0, y: h * .7 }); }
        if (it && it.on && start === undefined) start = t;
        const p = still ? 9 : start === undefined ? 0 : t - start;
        for (const d of pts) {
          const k = ease(p * 1.1 - d.x / w * .9 - d.n * .3); if (!k) continue;
          const [mx, my] = push(d, m, 70), lit = Math.sin(t * .9 - d.x / w * 7 + d.n) > .93;
          ctx.fillStyle = mx || my || lit ? CLAY : '#5d544e';
          dot(ctx, d.x + mx, d.y + my + (1 - k) * 60 * (d.k + .3), g * .62 * k);
        }
      });
    });

    /* Telos: loose dots come together as the word, then the sun rises behind it. */
    const sec = document.querySelector('.telos'); if (!sec) return;
    const pin = sec.firstElementChild, word = sec.querySelector('.te-word'), row = sec.querySelector('.te-prog');
    let pts, key, shown = still ? 1 : 0;
    sec.classList.add('live');
    dots(pin, (ctx, w, h, t, m) => {
      const r = sec.getBoundingClientRect(), goal = still ? 1 : clamp(-r.top / (r.height - innerHeight)), early = still ? 1 : clamp((innerHeight - r.top) / innerHeight);
      shown += (goal - shown) * .16; const p = shown, g = w < 560 ? 4 : 7;
      sec.classList.toggle('said', p > .3);
      if (key !== w + 'x' + h) { key = w + 'x' + h; const a = word.getBoundingClientRect(), b = pin.getBoundingClientRect(); pts = letters(word, w, h, g, { align: 'center', x: w / 2, y: a.top - b.top + a.height * .8 }); }

      const up = ease((p - .45) / .5), R = Math.min(w * (w < 560 ? .56 : .42), h * .5), cy = h + R * (1.05 - up * (w < 560 ? .9 : .62));
      if (up > 0) {
        /* rays */
        ctx.fillStyle = CLAY;
        for (let a = 0; a < 48; a++) {
          const an = Math.PI * (1 + (a + (t * .12) % 1) / 48), long = (a % 2 ? .5 : .85) * up;
          for (let s = R * 1.22; s < R * (1.22 + long * 1.7); s += g * 2) { ctx.globalAlpha = .5 * (1 - (s / R - 1.22) / (long * 1.7)); dot(ctx, w / 2 + Math.cos(an) * s, cy + Math.sin(an) * s, g * .42); }
        }
        ctx.globalAlpha = 1; sun(ctx, w / 2, cy, R, t, m, g, h);
      }

      const left = pts.length ? pts[0].left ?? (pts[0].left = Math.min(...pts.map(d => d.x))) : 0, wide = w - left * 2;
      for (const d of pts) {
        const k = ease((p * 3.4 + early * .25 - d.n * .55) / .7), far = 1 - k, spin = d.k * 6.28 + t * .15;
        const [mx, my] = push(d, m, 90);
        const x = d.x + Math.cos(spin) * far * w * (.12 + d.n * .4) + mx, y = d.y + Math.sin(spin) * far * h * (.12 + d.k * .42) + my;
        const warm = clamp((p - .5) * 3.2 - (d.x - left) / wide + d.n * .15) > .1;
        ctx.globalAlpha = .28 + .72 * k; ctx.fillStyle = warm ? '#c8603f' : '#2e2926';
        dot(ctx, x, y, g * (.4 + .44 * k));
      }
      ctx.globalAlpha = 1;
      if (row) row.textContent = String(Math.round(p * 100)).padStart(3, '0') + '%';
    });
  });
})();

// The chat with our team, on every page (chat.js).
(() => {
  const s = document.createElement('script');
  s.src = '/assets/chat.js';
  document.head.append(s);
})();
