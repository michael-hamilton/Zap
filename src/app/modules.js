// The module browser: a hand-picked list, plus everything on npm through search.
const api = window.zap.modules;
const $ = (id) => document.getElementById(id);

const size = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c != null)); return e; };

/** A readable variable name for a package: '@scope/some-lib.js' becomes someLib. */
const identifier = (name) => name.split('/').pop().replace(/\.js$/, '').replace(/[^a-z0-9]+(.)?/gi, (_, c) => (c ?? '').toUpperCase()).replace(/^(\d)/, '_$1') || 'lib';

export async function createModules({ canInsert, insert, changed }) {
  const catalog = await api.catalog(), groups = [...new Set(catalog.map((c) => c.group))];
  const busy = new Map(), failed = new Map(), found = new Map();
  let installed = new Map((await api.list()).map((m) => [m.name, m]));
  let group = 'All', query = '', results = [], searching = false, searchError = '', timer;

  const update = (list) => { installed = new Map(list.map((m) => [m.name, m])); changed(); };
  const codeFor = (name) => catalog.find((c) => c.name === name)?.code
    ?? `import ${installed.get(name)?.style === 'all' ? '* as ' : ''}${identifier(name)} from '${name}';`;

  api.onProgress(({ name, done, total }) => {
    if (!busy.has(name)) return;
    busy.set(name, total > 1 ? `${done} of ${total}` : 'Downloading');
    const label = document.querySelector(`[data-module="${CSS.escape(name)}"] .state`);
    if (label) label.textContent = busy.get(name);
  });

  async function download(name) {
    if (busy.has(name)) return false;
    busy.set(name, 'Downloading'); failed.delete(name); render();
    try { update(await api.install(name, found.get(name)?.version)); return true; }
    catch (e) { failed.set(name, e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); return false; }
    finally { busy.delete(name); render(); }
  }

  function row(m) {
    const have = installed.get(m.name), state = busy.get(m.name);
    const actions = el('div', { className: 'actions' });
    if (state) actions.append(el('span', { className: 'state', textContent: state }));
    else if (!have) actions.append(el('button', { type: 'button', className: 'solid', textContent: failed.has(m.name) ? 'Try again' : 'Download', ariaLabel: `Download ${m.title}`, onclick: () => download(m.name) }));
    else {
      if (canInsert()) actions.append(el('button', { type: 'button', className: 'outline', textContent: 'Add to code', ariaLabel: `Add ${m.title} to code`, onclick: () => { $('modules-dialog').close(); insert(m.name, codeFor(m.name)); } }));
      else actions.append(el('span', { className: 'state', textContent: 'Downloaded' }));
      actions.append(el('button', { type: 'button', className: 'quiet', textContent: 'Remove', ariaLabel: `Remove ${m.title}`, onclick: async () => { update(await api.remove(m.name)); render(); } }));
    }
    const facts = [m.version ?? have?.version, have ? size(have.bytes) : m.weekly ? `${m.weekly.toLocaleString('en')} downloads a week` : null].filter(Boolean).join(', ');
    const item = el('div', { className: `module${have ? ' have' : ''}` },
      el('div', { className: 'about' },
        el('b', { textContent: m.title }), el('small', { textContent: m.title === m.name ? facts : `${m.name} ${facts}` }),
        el('p', { textContent: m.about }),
        failed.has(m.name) ? el('p', { className: 'problem', textContent: failed.get(m.name) }) : null),
      actions);
    item.dataset.module = m.name;
    return item;
  }

  function render() {
    if (!$('modules-dialog').open) return;
    const known = new Set(catalog.map((c) => c.name));
    const others = [...installed.values()].filter((m) => !known.has(m.name) && !m.auto).map((m) => ({ name: m.name, title: m.name, about: found.get(m.name)?.about ?? 'Added from npm.', version: m.version, group: 'Added from npm' }));
    const all = [...catalog, ...others];
    $('module-groups').replaceChildren(...['All', 'Downloaded', ...groups].map((g) => {
      const n = g === 'Downloaded' ? all.filter((m) => installed.has(m.name)).length : 0;
      const b = el('button', { type: 'button', textContent: g + (n ? ` (${n})` : ''), onclick: () => { group = g; query = $('module-search').value = ''; results = []; render(); $('module-list').scrollTop = 0; } });
      if (!query && g === group) b.setAttribute('aria-current', 'true');
      return b;
    }));

    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = all.filter((m) => (words.length
      ? words.every((w) => `${m.name} ${m.title} ${m.about} ${m.group}`.toLowerCase().includes(w))
      : group === 'All' || (group === 'Downloaded' ? installed.has(m.name) : m.group === group)));
    const parts = [], sections = words.length || group !== 'All' ? [[null, shown]] : [...groups, 'Added from npm'].map((g) => [g, shown.filter((m) => m.group === g)]);
    for (const [title, list] of sections) if (list.length) { if (title) parts.push(el('h3', { textContent: title })); parts.push(...list.map(row)); }
    if (!shown.length && !words.length) parts.push(el('p', { className: 'empty', textContent: 'Nothing downloaded yet. Pick something from All and it will keep working without a connection.' }));
    if (words.length) {
      const names = new Set(all.map((m) => m.name)), more = results.filter((r) => !names.has(r.name));
      parts.push(el('h3', { textContent: 'From npm' }));
      if (searching) parts.push(el('p', { className: 'empty', textContent: 'Searching…' }));
      else if (searchError) parts.push(el('p', { className: 'empty', textContent: searchError }));
      else if (!more.length) parts.push(el('p', { className: 'empty', textContent: `Nothing else on npm matches “${query}”.` }));
      else parts.push(el('p', { className: 'empty', textContent: 'Anyone can publish to npm, and some modules only work outside a browser.' }), ...more.map(row));
    }
    // Keep keyboard focus on the same control when the list is redrawn.
    const label = document.activeElement?.getAttribute('aria-label'), name = document.activeElement?.closest?.('.module')?.dataset.module;
    $('module-list').replaceChildren(...parts);
    if (name && label) ($('module-list').querySelector(`[data-module="${CSS.escape(name)}"] button`))?.focus();
  }

  $('module-search').oninput = (e) => {
    query = e.target.value.trim();
    clearTimeout(timer);
    results = []; searchError = ''; searching = query.length > 1;
    render();
    if (!searching) return;
    timer = setTimeout(async () => {
      const asked = query;
      try {
        const list = (await api.search(asked)).map((r) => ({ name: r.name, title: r.name, about: r.description, version: r.version, weekly: r.weekly }));
        if (asked !== query) return;
        for (const r of list) found.set(r.name, r);
        results = list;
      } catch { if (asked !== query) return; searchError = 'npm could not be reached. Modules you have already downloaded still work.'; }
      searching = false; render();
    }, 350);
  };
  $('module-search').onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };

  return {
    open(text = '') {
      const d = $('modules-dialog');
      if (d.open) return d.close();
      query = $('module-search').value = ''; results = []; searchError = '';
      d.showModal(); render();
      $('module-search').focus();
      if (text) { $('module-search').value = text; $('module-search').oninput({ target: $('module-search') }); }
    },
    has: (name) => installed.has(name),
    async ensure(needs) { if (Object.keys(needs).some((n) => !installed.has(n))) update(await api.ensure(needs)); },
    download,
    problem: (name) => failed.get(name),
  };
}
