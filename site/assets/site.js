/* Morning Telos shared site script. Every block checks that its section exists,
   so the same file runs on the homepage and on every service page. */
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

  /* hero intro */
  const hero = $('#hero');
  if (hero) requestAnimationFrame(() => setTimeout(() => hero.classList.add('go'), 80));
  $$('.chip').forEach((c, i) => setTimeout(() => { c.classList.add('on'); setTimeout(() => c.classList.add('float'), 800); }, reduce ? 0 : 1300 + i * 450));

  /* reveal on scroll */
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .18, rootMargin: '0px 0px -6% 0px' });
  $$('.rv, .giant, .final-card, .draw').forEach(el => io.observe(el));

  function countTo(el, to, suffix = '%') {
    const from = parseInt(el.textContent) || 0, t0 = performance.now();
    (function f(t) { const k = Math.min(1, (t - t0) / 600); el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))) + suffix; if (k < 1) requestAnimationFrame(f); })(t0);
  }

  /* scroll-driven effects */
  const bar = $('.progress'), nav = $('#nav'), telos = $('#telos'), telosPin = $('#telosPin');
  const how = $('#how'), steps = $('#steps'), stepEls = steps ? $$('.step', steps) : [];
  const forge = $('#forge'), sl = $('#stallList');
  const strainBox = $('.strain'), strainNum = $('#strainNum');
  let ticking = false;

  function onScroll() {
    const y = scrollY, h = document.documentElement.scrollHeight - innerHeight;
    if (bar) bar.style.setProperty('--sp', h > 0 ? y / h : 0);
    if (nav) nav.classList.toggle('scrolled', y > 8);

    if (telos) {
      const tr = telos.getBoundingClientRect();
      const tp = clamp(-tr.top / (tr.height - innerHeight));
      telos.style.setProperty('--p', reduce ? 1 : tp.toFixed(3));
      if (telosPin) telosPin.classList.toggle('done', tp > .92);
    }

    if (how && steps && stepEls.length) {
      const hr = how.getBoundingClientRect();
      let hp;
      if (how.firstElementChild && getComputedStyle(how.firstElementChild).position === 'sticky') {
        hp = clamp(-hr.top / (hr.height - innerHeight) / .82);
      } else {
        const sr = steps.getBoundingClientRect();
        hp = clamp((innerHeight * .75 - sr.top) / (sr.height + innerHeight * .25));
      }
      steps.style.setProperty('--hp', hp.toFixed(3));
      let lit = 0;
      stepEls.forEach((s, i) => { const on = hp >= i / (stepEls.length - 1) - .02; s.classList.toggle('lit', on); if (on) lit = i + 1; });
      const sn = $('#stepNow'); if (sn) sn.textContent = String(Math.max(1, lit)).padStart(2, '0');
    }

    if (forge) {
      const fr = forge.getBoundingClientRect();
      forge.style.setProperty('--py', reduce ? '0px' : ((fr.top + fr.height / 2 - innerHeight / 2) * -0.08).toFixed(1) + 'px');
    }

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
    dd.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') leaving = setTimeout(openDd, 180); });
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
    const stage = $('#stage');
    if (hero && stage) hero.addEventListener('pointermove', e => {
      const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
      $$('.chip', stage).forEach((c, i) => { c.style.translate = `${x * (10 + i * 6)}px ${y * (8 + i * 5)}px`; });
      const st = $('.statue', stage); if (st) st.style.translate = `${x * -10}px ${y * -6}px`;
    });
  }

  /* rotating word in headline (words come from data-words, comma separated) */
  const rot = $('#rot');
  if (rot && !reduce) {
    const words = (rot.dataset.words || 'founders,business owners,operators,decision makers').split(','); let wi = 0;
    setInterval(() => {
      rot.classList.add('out');
      setTimeout(() => { wi = (wi + 1) % words.length; rot.textContent = words[wi]; rot.classList.remove('out'); rot.classList.add('pre'); void rot.offsetWidth; rot.classList.remove('pre'); }, 420);
    }, 2600);
  }

  /* FAQ accordion */
  $$('.qa button').forEach(b => b.addEventListener('click', () => {
    const q = b.parentElement, open = !q.classList.contains('open');
    $$('.qa.open').forEach(o => { o.classList.remove('open'); $('button', o).setAttribute('aria-expanded', 'false'); });
    if (open) { q.classList.add('open'); b.setAttribute('aria-expanded', 'true'); }
  }));

  /* typed quote */
  const quote = $('#quote');
  if (quote) {
    const full = quote.dataset.text; let typed = false;
    new IntersectionObserver((es, o) => es.forEach(e => {
      if (!e.isIntersecting || typed) return; typed = true; o.disconnect();
      if (reduce) { quote.textContent = full; return; }
      let i = 0; const cur = '<span class="cur"></span>';
      (function t() { quote.innerHTML = full.slice(0, i) + cur; if (i++ < full.length) setTimeout(t, full[i - 1] === ',' ? 160 : 26); })();
    }), { threshold: .5 }).observe(quote);
  }

  /* AI team demo: tabs that play one job each. It tours on its own until someone picks a tab, presses a button or
     edits the text. After that the visitor runs each job. */
  const td = $('#td');
  if (td) {
    const tabs = $$('[role="tab"]', td), panels = $$('.td-panel', td), list = $('.td-tabs', td), win = $('.td-win', td);
    const playB = $('#tdPlay'), replayB = $('#tdReplay');
    let at = 0, run = 0, auto = !reduce, seen = false, held = false;
    /* The tour waits while the demo is off screen or the pointer is over it. A new run cancels the old one. */
    const wait = ms => new Promise(done => {
      const id = run; let t = 0, last = performance.now();
      (function f(now) {
        if (id !== run) return;
        if (!auto || (seen && !held)) t += Math.min(now - last, 100);
        last = now;
        if (t >= ms) done(); else requestAnimationFrame(f);
      })(last);
    });
    const label = () => { playB.textContent = auto ? 'Pause' : 'Play all'; };
    const progress = p => tabs[at].style.setProperty('--p', auto ? p + '%' : '0%');
    const takeOver = () => { if (auto) { auto = false; progress(0); label(); } };
    const post = (p, n) => {
      $$('article', p).forEach((a, i) => a.classList.toggle('on', i === n));
      $$('.td-slot', p).forEach((s, i) => s.classList.toggle('on', i < n));
      const c = $('.td-n', p); if (c) c.textContent = n + 1;
    };
    function reset(p) {
      p.classList.remove('done'); p.dataset.n = 0;
      $$('.on', p).forEach(e => e.classList.remove('on'));
      $$('button', p).forEach(b => { b.disabled = false; b.classList.remove('cue', 'press'); });
      if ($('article', p)) post(p, 0);
    }
    async function finish(p) {
      p.classList.add('done'); $$('.td-act, .td-time', p).forEach(b => { b.disabled = true; });
      for (const e of $$('[data-out]', p)) { if (!reduce) await wait(450); e.classList.add('on'); }
    }
    function act(p, b) {
      if (p.classList.contains('done')) return;
      if (b.dataset.i) { b.classList.add('on'); $(`[data-slot="${b.dataset.i}"]`, p).classList.add('on'); $('.td-picked', p).textContent = b.textContent; }
      const posts = $$('article', p).length;
      if (posts) {
        const n = +p.dataset.n + 1; p.dataset.n = n;
        if (n < posts) return post(p, n);
        $$('.td-slot', p).forEach(s => s.classList.add('on'));
      }
      return finish(p);
    }
    async function play(i) {
      run++; at = i;
      const p = panels[i];
      tabs.forEach((t, j) => { t.setAttribute('aria-selected', j === i); t.tabIndex = j === i ? 0 : -1; t.style.setProperty('--p', '0%'); });
      panels.forEach((x, j) => x.classList.toggle('on', j === i));
      if (list.scrollWidth > list.clientWidth) list.scrollTo({ left: tabs[i].offsetLeft - 16, behavior: reduce ? 'auto' : 'smooth' });
      reset(p);
      const chat = $$('.td-chat [data-in]', p), rows = $$('.td-side [data-in]', p), main = $('.td-act', p) || $$('.td-time', p)[2];
      if (reduce) { [...chat, ...rows].forEach(e => e.classList.add('on')); return; }
      for (let k = 0; k < chat.length; k++) {
        await wait(k === 0 ? 350 : chat[k].matches('li') ? 650 : 800);
        chat[k].classList.add('on'); rows.filter(r => +r.dataset.in === k).forEach(r => r.classList.add('on'));
        progress((k + 1) / chat.length * 50);
      }
      if (main.matches('.td-act')) main.classList.add('cue');
      const clicks = $$('article', p).length || 1;
      for (let k = 0; k < clicks; k++) {
        await wait(k ? 1700 : 3200);
        if (!auto) return;
        main.classList.add('press'); await wait(160); main.classList.remove('press');
        progress(50 + (k + 1) / clicks * 25);
        await act(p, main);
      }
      progress(100);
      await wait(3600);
      /* On a phone each job has its own height, so moving on by itself would shift the page. */
      if (auto && matchMedia('(min-width: 761px)').matches) play((i + 1) % panels.length); else takeOver();
    }
    td.classList.add('js'); $$('article', td).forEach((a, i) => { if (i) a.classList.remove('on'); });
    tabs.forEach((t, i) => t.addEventListener('click', () => { takeOver(); play(i); }));
    list.addEventListener('keydown', e => {
      const n = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (n === undefined) return;
      e.preventDefault(); takeOver(); const j = (n + tabs.length) % tabs.length; play(j); tabs[j].focus({ preventScroll: true });
    });
    win.addEventListener('click', e => { const b = e.target.closest('.td-act, .td-time'); if (b) { takeOver(); act(panels[at], b); } });
    win.addEventListener('focusin', takeOver);
    win.addEventListener('pointerenter', e => { held = e.pointerType === 'mouse'; });
    win.addEventListener('pointerleave', () => { held = false; });
    playB.addEventListener('click', () => { if (auto) takeOver(); else { auto = true; label(); play(panels[at].classList.contains('done') ? (at + 1) % panels.length : at); } });
    replayB.addEventListener('click', () => play(at));
    playB.hidden = reduce; replayB.hidden = false; label();
    new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; }, { threshold: .15 }).observe(td);
    play(0);
  }

  /* team wheel (AI employee pages): the statues sit on a ring. Scrolling the page spins it one teammate at a time,
     with a short pause on each, and the name under the wheel follows the one in front. Buttons, dots and a tap on a
     side statue spin to that teammate. */
  const roul = $('.roul');
  if (roul) {
    const items = $$('.roul-item', roul), dots = $$('.roul-dot', roul), n = items.length;
    const stage = $('.roul-stage', roul), info = $('.roul-name', roul), hint = $('.roul-hint', roul);
    const still = reduce;
    roul.classList.add('live'); if (still) roul.classList.add('still');
    const mod = (v, m) => ((v % m) + m) % m;
    // Linger on each teammate: the wheel moves slowly near a stop and quickly between stops.
    const detent = x => x - Math.sin(2 * Math.PI * x) / (2 * Math.PI) * .82;
    let cur = 0, target = 0, shown = -1, raf = 0, moved = false;

    function show(i) {
      if (i === shown) return;
      const first = shown < 0; shown = i;
      const it = items[i];
      dots.forEach((d, k) => d.classList.toggle('on', k === i));
      items.forEach((el, k) => { el.tabIndex = k === i ? 0 : -1; el.setAttribute('aria-hidden', k === i ? 'false' : 'true'); });
      const fill = () => {
        info.querySelector('b').textContent = it.dataset.name;
        info.querySelector('small').textContent = it.dataset.role;
        info.querySelector('p').textContent = it.dataset.line;
        const a = info.querySelector('a'); a.href = it.getAttribute('href'); a.textContent = `Meet ${it.dataset.first} →`;
      };
      if (first || still) { fill(); return; }
      info.classList.add('swap');
      setTimeout(() => { fill(); info.classList.remove('swap'); }, 180);
    }

    function draw() {
      const w = stage.clientWidth, R = Math.min(w * (w < 700 ? .38 : .36), 520);
      items.forEach((el, i) => {
        const off = mod(i - cur + n / 2, n) - n / 2;            // -n/2 .. n/2, 0 is the front
        const a = off * 2 * Math.PI / n, depth = (Math.cos(a) + 1) / 2;
        const s = .32 + .68 * Math.pow(depth, 3.2);
        el.style.transform = `translateX(-50%) translateX(${(Math.sin(a) * R).toFixed(1)}px) scale(${s.toFixed(3)})`;
        el.style.opacity = (.06 + .94 * Math.pow(depth, 4)).toFixed(3);
        el.style.zIndex = Math.round(depth * 100);
        el.style.filter = `grayscale(${((1 - depth) * .9).toFixed(2)})`;
      });
      show(mod(Math.round(cur), n));
    }

    function tick() {
      const d = target - cur;
      cur = Math.abs(d) < .0005 ? target : cur + d * (still ? 1 : .14);
      draw();
      raf = cur !== target ? requestAnimationFrame(tick) : 0;
    }
    const go = () => { if (!raf) raf = requestAnimationFrame(tick); };

    // Page scroll -> wheel position. The section is tall, and the wheel stays pinned while you scroll through it.
    const span = () => roul.offsetHeight - innerHeight;
    function fromScroll() {
      if (still) return;
      const p = clamp(-roul.getBoundingClientRect().top / Math.max(1, span()));
      target = detent(p * (n - 1));
      if (!moved && p > .02) { moved = true; if (hint) hint.style.opacity = 0; }
      go();
    }
    addEventListener('scroll', fromScroll, { passive: true });
    addEventListener('resize', () => { draw(); fromScroll(); });

    // Spin to teammate k: scroll to its stop, or turn the wheel directly when motion is reduced.
    function to(k) {
      if (still) { target = Math.round(cur) + (mod(k - Math.round(cur) + n / 2, n) - n / 2); go(); return; }
      k = mod(k, n);
      const top = roul.getBoundingClientRect().top + scrollY;
      scrollTo({ top: top + span() * k / (n - 1) + 1, behavior: 'smooth' });
    }
    $$('.roul-btn', roul).forEach(b => b.addEventListener('click', () => to(mod(Math.round(cur), n) + +b.dataset.step)));
    dots.forEach((d, k) => d.addEventListener('click', () => to(k)));
    items.forEach((el, k) => el.addEventListener('click', e => { if (k !== mod(Math.round(cur), n)) { e.preventDefault(); to(k); } }));
    roul.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); to(mod(Math.round(cur), n) + (e.key === 'ArrowRight' ? 1 : -1)); }
    });

    $$('img', roul).forEach(img => { img.loading = 'eager'; });
    draw(); fromScroll(); cur = target; draw();
  }

  /* count-up stats: <b class="countup" data-to="40" data-suffix="%">0%</b> */
  const cio = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return; cio.unobserve(e.target);
    const el = e.target, to = +el.dataset.to, suf = el.dataset.suffix || '';
    if (reduce) { el.textContent = to + suf; return; }
    countTo(el, to, suf);
  }), { threshold: .6 });
  $$('.countup').forEach(el => cio.observe(el));
})();
