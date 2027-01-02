/* The pages about two apps: the picker that writes the message to Telos, and the searchable list of actions. */
(() => {
  const box = document.getElementById('picker');
  if (!box) return;
  const data = JSON.parse(document.getElementById('picker-data').textContent);
  const [when, act] = box.querySelectorAll('select'), [fromLogo, toLogo] = box.querySelectorAll('.pk-s img');
  const text = box.querySelector('.pk-m span'), go = box.querySelector('.pk-m a');
  let from = box.dataset.from, to = box.dataset.to;
  const write = () => {
    const w = data[from].when[when.value][1], d = data[to].do[act.value][1];
    const line = `${w}${w.includes(', check ') ? ' and' : ','} ${d}.`;
    text.textContent = line;
    const url = new URL(go.href);
    url.searchParams.set('ask', line);
    go.href = url;
  };
  const fill = (select, items) => select.replaceChildren(...items.map(([label], i) => new Option(label, i)));
  const draw = () => {
    fill(when, data[from].when); fill(act, data[to].do);
    fromLogo.src = data[from].logo; toLogo.src = data[to].logo;
    write();
  };
  box.addEventListener('change', write);
  box.querySelector('button.pk-x')?.addEventListener('click', () => { [from, to] = [to, from]; draw(); });
  draw();
})();

(() => {
  const box = document.getElementById('pair-actions');
  if (!box) return;
  const tabs = [...box.querySelectorAll('[role="tab"]')], lists = [...box.querySelectorAll('ul')];
  const input = box.querySelector('input'), note = box.querySelector('.pa-n'), more = box.querySelector('.pa-more');
  const FIRST = 12;
  let on = 0, all = false;
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    tabs.forEach((t, i) => { t.setAttribute('aria-selected', i === on); t.tabIndex = i === on ? 0 : -1; lists[i].hidden = i !== on; });
    const hits = [...lists[on].children].filter(li => { const hit = li.textContent.toLowerCase().includes(q); li.hidden = !hit; return hit; });
    if (!q && !all) hits.slice(FIRST).forEach(li => { li.hidden = true; });
    more.hidden = Boolean(q) || all || hits.length <= FIRST;
    more.textContent = `Show all ${hits.length}`;
    const left = Number(lists[on].dataset.left);
    note.textContent = !hits.length ? 'Nothing by that name. Ask Telos in chat, and it will tell you what it can do.' : more.hidden && !q && left ? `And ${left} more for setup and special cases.` : '';
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => { on = i; all = false; draw(); });
    t.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { on = (on + 1) % tabs.length; all = false; draw(); tabs[on].focus(); } });
  });
  input.addEventListener('input', draw);
  more.addEventListener('click', () => { all = true; draw(); });
  draw();
})();
