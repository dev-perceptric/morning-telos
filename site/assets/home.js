/* The home page's first screen: each yes finishes a job and lifts the sun a little.
   The first one plays by itself, so visitors see that the buttons work. */
(() => {
  const box = document.getElementById('morning');
  if (!box) return;
  const rows = [...box.querySelectorAll('li')], text = box.querySelector('.m-s'), stage = box.parentElement;
  const yes = row => {
    if (row.classList.contains('ok')) return;
    row.classList.add('ok');
    const left = rows.filter(r => !r.classList.contains('ok')).length;
    stage.style.setProperty('--up', rows.length - left);
    box.classList.toggle('all', !left);
    text.textContent = left ? `${left} ${left === 1 ? 'thing is' : 'things are'} ready for your yes` : 'All done. Enjoy your coffee.';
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
