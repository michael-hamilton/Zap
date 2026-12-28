import '@fontsource-variable/jetbrains-mono';
import './style.css';
import { createEditor, colorize } from './editor.js';
import { Preview, check } from './preview.js';
import { Console } from './console.js';
import { createModules } from './modules.js';

const $ = (id) => document.getElementById(id);
const api = window.zap;
const root = document.documentElement;
root.classList.toggle('mac', api.mac);

const [templates, prefs] = await Promise.all([api.templates(), api.prefs()]);
const templateOf = (p) => templates.find((t) => t.id === p.template);
const setPref = (key, value) => { prefs[key] = value; api.setPrefs({ [key]: value }); };

let project = null;      // the open project, or null on the projects screen
let live = prefs.live ?? true;
let stopped = false;
let dirty = false;       // code changed since it was last written to disk
let snapshotDue = false; // the picture changed since the stored snapshot
let error = null;        // { message, line, column, stillPlaying }
let stats = null;
let busy = '';           // shown while a template gets ready
let quiet = false;       // a sound project was opened without playing it

/* ---------- pieces ---------- */

const editor = createEditor($('editor'), { fontSize: prefs.fontSize, onChange: edited });
if (!RELEASE) window.__zapEditor = editor.editor;
const log = new Console({ list: $('log'), count: $('count'), onJump: editor.jump });

const preview = new Preview($('stage'), $('still'), {
  ready({ logs, resized }) {
    if (!resized || error) setError(null);
    log.clear(); log.add(logs);
    if (snapshotDue) scheduleSnapshot();
    renderStatus();
  },
  log: (entries) => log.add(entries),
  clear: () => log.clear(),
  stats: (s) => { stats = s; renderStatus(); },
  error(e, { stillPlaying, logs = [] }) {
    log.dropPending();
    log.add([...logs, { level: 'error', text: e.message, line: e.line, column: e.column }], { pending: stillPlaying });
    setError({ ...e, stillPlaying });
  },
  hung() {
    stopped = true;
    preview.showStill(project?.snapshot ? snapshotUrl(project) : null);
    const message = 'Stopped a loop that never finished. Fix it and the output starts again.';
    log.dropPending();
    log.add([{ level: 'error', text: message }], { pending: true });
    setError({ message, hung: true });
  },
  escape: () => { if (presenting) present(false); },
});

const modules = await createModules({
  canInsert: () => !!project,
  insert(name, code) {
    if (new RegExp(`from\\s*['"]${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(editor.value())) notice(`${name} is already in your code`);
    else editor.jump(editor.addImport(code));
  },
  // The output reads the list of modules when it loads, so run again once that list has changed.
  changed() { typed = ''; if (project && !stopped) run({ keepTime: true }); },
});

const snapshotUrl = (p) => `zap://app/snapshot/${p.id}?v=${p.snapshot}`;

function notice(text) {
  const el = $('notice');
  el.textContent = text; el.hidden = false;
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => { el.hidden = true; }, 2400);
}

/* ---------- running ---------- */

let runTimer, saveTimer, errorTimer, snapshotTimer;

function edited() {
  dirty = true; snapshotDue = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(save, 400);
  clearTimeout(runTimer);
  clearTimeout(errorTimer);
  clearTimeout(snapshotTimer);
  if (live && (!stopped || error?.hung)) runTimer = setTimeout(() => run({ keepTime: true }), 120); else runTimer = null;
}

function run({ keepTime = false } = {}) {
  clearTimeout(runTimer); runTimer = null; clearTimeout(errorTimer);
  if (!project) return;
  const template = templateOf(project), result = check(editor.value(), { jsx: template.jsx });
  if (result.error) {
    // While typing, code is broken more often than not. Wait for a pause before saying so.
    const show = () => {
      const playing = !!preview.active && !preview.active.failed;
      log.dropPending();
      log.add([{ level: 'error', text: `SyntaxError: ${result.error.message}`, ...result.error }], { pending: true });
      setError({ ...result.error, message: `SyntaxError: ${result.error.message}`, stillPlaying: playing });
    };
    if (keepTime) errorTimer = setTimeout(show, 600); else show();
    return;
  }
  loadTypes([...Object.keys(template.modules), ...result.imports.map(packageOf)]);
  const missing = [...new Set(result.imports.filter((i) => !/^([./]|[a-z]+:)/i.test(i)).map(packageOf))].find((n) => !modules.has(n));
  if (missing) return needsModule(missing, keepTime);
  stopped = quiet = false;
  preview.run({ ...result, keepTime });
  renderStatus();
}

const packageOf = (path) => path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/');

function needsModule(name, keepTime) {
  const line = editor.value().split('\n').findIndex((l) => l.includes(`'${name}`) || l.includes(`"${name}`)) + 1;
  const show = () => {
    const text = `${name} hasn't been downloaded yet.`, playing = !!preview.active && !preview.active.failed;
    const get = async () => { if (!await modules.download(name)) modules.open(name); };
    log.dropPending();
    log.add([{ level: 'error', text, line: line || undefined, action: { label: `Download ${name}`, run: get } }], { pending: true });
    setError({ message: text, line: line || undefined, stillPlaying: playing });
  };
  if (keepTime) errorTimer = setTimeout(show, 600); else show();
}

// Completions for the modules a sketch uses. Loaded only when the set changes, since some are large.
let typed = '';
async function loadTypes(names) {
  const wanted = [...new Set(names)].filter((n) => modules.has(n)).sort(), key = `${project.id} ${wanted}`;
  if (key === typed) return;
  typed = key;
  const files = await api.modules.types(wanted);
  if (typed === key) editor.setTypes(files);
}

async function stop() {
  if (!project || stopped) return;
  clearTimeout(runTimer); runTimer = null;
  stopped = true;
  renderStatus();
  await preview.stop();
}

function setError(e) {
  error = e;
  editor.markError(e);
  renderStatus();
}

function renderStatus() {
  const el = $('status');
  el.className = error ? 'bad' : '';
  el.disabled = !error?.line;
  if (busy) el.textContent = busy;
  else if (error) {
    const where = error.line ? `Line ${error.line}: ` : '';
    el.textContent = error.stillPlaying ? `${where}error, playing the last working version` : error.hung ? 'Stopped: endless loop' : `${where}${error.message}`;
    el.title = error.message;
  } else {
    el.title = '';
    if (stopped) el.textContent = quiet ? 'Press Run to hear it' : 'Stopped';
    else if (stats && preview.active) el.textContent = `${stats.looping && stats.fps != null ? `${stats.fps} fps, ` : ''}${stats.width} × ${stats.height}`;
    else el.textContent = '';
  }
  $('b-stop').disabled = stopped;
  $('b-live').setAttribute('aria-checked', live);
}
$('status').onclick = () => { if (error?.line) editor.jump(error.line, error.column); };

/* ---------- saving ---------- */

async function save() {
  clearTimeout(saveTimer);
  if (!project || !dirty) return;
  dirty = false;
  const id = project.id;
  try { await api.save(id, editor.value()); } catch (e) { dirty = true; notice(`Could not save: ${e.message}`); }
}

// The stored picture is refreshed shortly after new code settles, and again on the way out.
function scheduleSnapshot() { clearTimeout(snapshotTimer); snapshotTimer = setTimeout(() => takeSnapshot(), 1800); }

async function takeSnapshot() {
  clearTimeout(snapshotTimer);
  const p = project;
  if (!p || !preview.active || (preview.active.failed && p.snapshot)) return false;
  const bytes = await preview.snapshot();
  if (!bytes) return false;
  const meta = await api.saveSnapshot(p.id, new Uint8Array(bytes));
  p.snapshot = meta.snapshot;
  snapshotDue = false;
  return true;
}

async function leave() {
  if (!project) return;
  if (runTimer) run({ keepTime: true });
  clearTimeout(errorTimer);
  await save();
  if (snapshotDue || !project.snapshot) await takeSnapshot();
}

/* ---------- screens ---------- */

async function openProject(id, { fresh = false } = {}) {
  const p = await api.open(id);
  const template = templateOf(p);
  if (!template) return notice('This project uses a template this version of Zap does not have.');
  await leave();
  project = p; dirty = false; stopped = false; stats = null; error = null;
  snapshotDue = !p.snapshot;
  $('projects').hidden = true; $('workspace').hidden = false;
  root.classList.add('editing');
  $('title').textContent = p.name;
  document.title = p.name;
  log.clear();
  preview.open(p.id, p.template, p.snapshot && snapshotUrl(p));
  editor.open(p.id, p.code, template);
  setPref('last', p.id);
  if (Object.keys(template.modules).some((n) => !modules.has(n))) {
    busy = `Getting ${template.name} ready`; renderStatus();
    try { await modules.ensure(template.modules); } catch (e) { notice(`${template.name} could not be set up: ${e.message}`); }
    busy = '';
    if (project !== p) return;
  }
  // Opening an old project shouldn't start making noise.
  quiet = stopped = !!template.sound && !fresh;
  if (quiet) { renderStatus(); loadTypes([]); } else run();
}

async function showProjects() {
  await leave();
  project = null;
  preview.close(); editor.close(); log.clear();
  $('workspace').hidden = true; $('projects').hidden = false;
  root.classList.remove('editing');
  document.title = 'Zap';
  setPref('last', null);
  await renderProjects();
}

const age = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function edited_ago(ms) {
  const s = (ms - Date.now()) / 1000;
  for (const [unit, n] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]])
    if (-s >= n) return age.format(Math.round(s / n), unit);
  return 'just now';
}

async function renderProjects(focusId) {
  const list = await api.list(), grid = $('grid');
  const add = document.createElement('button');
  add.className = 'tile new';
  add.innerHTML = '<span class="shot"><svg viewBox="252 108 348 492"><path d="M382 118 H558 L486 286 H590 L300 590 L368 388 H262 Z"/></svg></span><b>New project</b>';
  add.onclick = newProject;
  grid.replaceChildren(add, ...list.map((p) => {
    const tile = document.createElement('div');
    tile.className = 'tile'; tile.dataset.id = p.id;
    const open = document.createElement('button');
    open.className = 'open'; open.setAttribute('aria-label', `Open ${p.name}`);
    const shot = document.createElement('span');
    shot.className = 'shot';
    if (p.snapshot) { const img = new Image(); img.src = snapshotUrl(p); img.alt = ''; shot.append(img); } else shot.append('No snapshot yet');
    open.append(shot);
    open.onclick = () => openProject(p.id);
    const name = document.createElement('b'); name.textContent = p.name; name.title = p.name;
    const when = document.createElement('small'); when.textContent = `${templateOf(p)?.name ?? 'Unknown template'}, edited ${edited_ago(p.modified)}`;
    const more = document.createElement('button');
    more.className = 'icon more'; more.setAttribute('aria-label', `Actions for ${p.name}`);
    more.innerHTML = '<svg><use href="#i-more"/></svg>';
    more.onclick = () => menu(p, tile);
    tile.oncontextmenu = (e) => { e.preventDefault(); menu(p, tile); };
    tile.append(open, name, when, more);
    return tile;
  }));
  if (focusId) grid.querySelector(`[data-id="${focusId}"] .open`)?.focus();
}

async function menu(p, tile) {
  const action = await api.projectMenu({ id: p.id });
  if (action === 'open') openProject(p.id);
  else if (action === 'duplicate') renderProjects((await api.duplicate(p.id)).id);
  else if (action === 'trash') { if (await api.trash(p.id)) renderProjects(); }
  else if (action === 'rename') {
    const label = tile.querySelector('b'), input = document.createElement('input');
    input.value = p.name; input.maxLength = 80; input.setAttribute('aria-label', 'Project name');
    label.replaceWith(input);
    editName(input, async (name) => { if (name) await api.rename(p.id, name); renderProjects(p.id); });
  }
}

/** Enter or clicking away keeps the new name, Escape drops it. */
function editName(input, done) {
  let finished = false;
  const finish = (name) => { if (!finished) { finished = true; done(name); } };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(input.value.trim());
    if (e.key === 'Escape') finish('');
  };
  input.onblur = () => finish(input.value.trim());
  input.focus(); input.select();
}

$('title').onclick = () => {
  const input = $('title-edit'), title = $('title');
  input.value = project.name;
  title.hidden = true; input.hidden = false;
  editName(input, async (name) => {
    input.hidden = true; title.hidden = false;
    if (!name || name === project.name) return;
    project.name = (await api.rename(project.id, name)).name;
    title.textContent = document.title = project.name;
  });
};

/* ---------- dialogs ---------- */

function newProject() {
  const d = $('new-dialog');
  if (d.open) return;
  $('new-name').value = 'Untitled';
  $('template-list').replaceChildren(...templates.map((t, i) => {
    const label = document.createElement('label');
    label.className = 'template';
    label.innerHTML = '<input type="radio" name="template"><span><b></b><small></small></span>';
    const input = label.querySelector('input');
    input.value = t.id; input.checked = i === 0;
    label.querySelector('b').textContent = t.name;
    label.querySelector('small').textContent = t.summary;
    return label;
  }));
  d.showModal();
  $('new-name').select();
}
$('new-dialog').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('new-name').value, template = e.target.elements.template.value;
  $('new-dialog').close();
  try { await openProject((await api.create({ name, template })).id, { fresh: true }); } catch (err) { notice(`Could not create the project: ${err.message}`); }
};

const KEYS = [
  ['Run from start', 'run'], ['Stop', 'stop'], ['Live updates on or off', 'live'], ['Find', 'find'], ['Find and replace', 'replace'],
  ['Toggle comment', 'comment'], ['Format code', 'format'], ['Show or hide console', 'console'], ['Clear console', 'clear'],
  ['Browse modules', 'modules'], ['Present output', 'present'], ['Save snapshot now', 'save'], ['New project', 'new'], ['All projects', 'projects'], ['This guide', 'help'],
];

async function help() {
  const d = $('help-dialog');
  if (d.open) return d.close();
  const t = templates.find((x) => x.id === (project?.template ?? templates[0].id));
  $('help-h').textContent = `${t.name} template`;
  const body = $('help-body');
  body.innerHTML = t.readme;
  body.insertAdjacentHTML('beforeend', `<h3>Keyboard shortcuts</h3><table>${KEYS.map(([label, id]) => `<tr><td>${label}</td><td><kbd>${keyLabel(id)}</kbd></td></tr>`).join('')}</table>`);
  d.showModal();
  body.scrollTop = 0; body.focus();
  for (const pre of body.querySelectorAll('pre')) {
    const code = pre.textContent;
    pre.replaceChildren(document.createElement('div'));
    pre.firstChild.innerHTML = await colorize(code);
    const copy = document.createElement('button');
    copy.type = 'button'; copy.textContent = 'Copy';
    copy.onclick = async () => { await api.copy(code); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); };
    pre.append(copy);
  }
}

for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.addEventListener('close', () => { if (project) editor.editor.focus(); });
}

/* ---------- presenting ---------- */

let presenting = false, wasFullscreen = false;
function present(on) {
  if (!project || on === presenting) return;
  presenting = on;
  root.classList.toggle('presenting', on);
  // Leave a window that was already full screen the way it was.
  if (on) wasFullscreen = root.classList.contains('fullscreen');
  if (!wasFullscreen) api.fullscreen(on);
  if (on) preview.active?.frame.focus(); else editor.editor.focus();
}
api.onFullscreen((on) => { root.classList.toggle('fullscreen', on); if (!on && presenting) present(false); });

/* ---------- layout ---------- */

const layout = { x: prefs.splitX ?? 0.5, y: prefs.splitY ?? 0.28, console: prefs.console ?? true };
function applyLayout() {
  root.style.setProperty('--x', `${layout.x * 100}%`);
  root.style.setProperty('--y', `${layout.y * 100}%`);
  root.classList.toggle('console-closed', !layout.console);
  $('b-console').setAttribute('aria-expanded', layout.console);
}
function splitter(el, key, from) {
  const set = (v) => { layout[key] = Math.min(0.8, Math.max(key === 'x' ? 0.2 : 0.12, v)); applyLayout(); };
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    root.classList.add('dragging');
    el.onpointermove = (m) => set(from(m));
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; root.classList.remove('dragging'); setPref(key === 'x' ? 'splitX' : 'splitY', layout[key]); };
  };
  el.onkeydown = (e) => {
    const step = { ArrowLeft: -0.02, ArrowRight: 0.02, ArrowUp: 0.02, ArrowDown: -0.02 }[e.key];
    if (step && (key === 'x') === /Left|Right/.test(e.key)) { e.preventDefault(); set(layout[key] + step); setPref(key === 'x' ? 'splitX' : 'splitY', layout[key]); }
  };
}
splitter($('split-x'), 'x', (e) => e.clientX / innerWidth);
splitter($('split-y'), 'y', (e) => { const r = $('side').getBoundingClientRect(); return (r.bottom - e.clientY) / r.height; });
applyLayout();

/* ---------- commands ---------- */

const EDITING = {
  run: () => run(),
  stop,
  live: () => { live = !live; setPref('live', live); renderStatus(); if (live && !stopped) run({ keepTime: true }); },
  console: () => { layout.console = !layout.console; setPref('console', layout.console); applyLayout(); },
  clear: () => log.clear(),
  find: () => editor.action('actions.find'),
  replace: () => editor.action('editor.action.startFindReplaceAction'),
  comment: () => editor.action('editor.action.commentLine'),
  format: () => editor.action('editor.action.formatDocument'),
  save: async () => { await save(); notice(await takeSnapshot() ? 'Snapshot saved' : 'Code saved. There is no output to snapshot.'); },
  present: () => present(!presenting),
  projects: () => { present(false); showProjects(); },
  bigger: () => setPref('fontSize', editor.zoom(1)),
  smaller: () => setPref('fontSize', editor.zoom(-1)),
};
const ALWAYS = {
  new: newProject,
  help,
  modules: () => modules.open(),
  undo: () => (editor.hasFocus() || !isField() ? project && editor.trigger('undo') : document.execCommand('undo')),
  redo: () => (editor.hasFocus() || !isField() ? project && editor.trigger('redo') : document.execCommand('redo')),
};
const isField = () => document.activeElement?.matches('input');

// The macOS menu and the page can both see a shortcut. Whichever arrives second is ignored.
let lastCommand = { id: '', at: 0 };
function command(id) {
  const now = performance.now();
  if (lastCommand.id === id && now - lastCommand.at < 60) return;
  lastCommand = { id, at: now };
  const openDialog = document.querySelector('dialog[open]');
  if (openDialog && openDialog.id !== `${id}-dialog`) return;
  if (ALWAYS[id]) ALWAYS[id](); else if (project) EDITING[id]?.();
}
api.onCommand(command);

const SHORTCUTS = {
  new: 'N', projects: 'O', save: 'S', run: 'Enter', stop: '.', live: 'alt+L', console: 'J', clear: 'K',
  find: 'F', replace: 'alt+F', comment: '/', present: 'shift+P', help: 'shift+H', modules: 'shift+M', bigger: '=', smaller: '-', format: 'shift+alt+F',
};
const combo = (id) => {
  const parts = SHORTCUTS[id].split('+'), key = parts.pop();
  return { key, alt: parts.includes('alt'), shift: parts.includes('shift'), mod: id !== 'format' };
};
function keyLabel(id) {
  const { key, alt, shift, mod } = combo(id), k = key === 'Enter' ? (api.mac ? '↩' : 'Enter') : key;
  return api.mac ? `${alt ? '⌥' : ''}${shift ? '⇧' : ''}${mod ? '⌘' : ''}${k}` : [mod && 'Ctrl', alt && 'Alt', shift && 'Shift', k].filter(Boolean).join('+');
}
// Option changes what a Mac key types, so letters are matched by position on the keyboard.
const CODES = { Enter: 'Enter', '.': 'Period', '/': 'Slash', '=': 'Equal', '-': 'Minus' };
const LOOKUP = new Map(Object.keys(SHORTCUTS).map((id) => {
  const { key, alt, shift, mod } = combo(id);
  return [`${mod}|${alt}|${shift}|${CODES[key] ?? `Key${key}`}`, id];
}));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && presenting) { e.preventDefault(); return present(false); }
  const mod = api.mac ? e.metaKey : e.ctrlKey;
  const byLetter = !e.altKey && /^[a-z]$/i.test(e.key) ? `Key${e.key.toUpperCase()}` : e.code;
  const id = LOOKUP.get(`${mod}|${e.altKey}|${e.shiftKey}|${byLetter}`);
  if (!id || (!project && !ALWAYS[id])) return;
  e.preventDefault(); e.stopPropagation();
  command(id);
}, true);

for (const b of document.querySelectorAll('[data-cmd]')) b.addEventListener('click', () => command(b.dataset.cmd));
for (const b of document.querySelectorAll('[data-tip]')) {
  b.title = SHORTCUTS[b.dataset.cmd] ? `${b.dataset.tip} (${keyLabel(b.dataset.cmd)})` : b.dataset.tip;
  if (b.classList.contains('icon')) b.setAttribute('aria-label', b.dataset.tip);
}

const history = []; let recall = 0;
$('repl').onkeydown = (e) => {
  const input = e.target;
  if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && input.value.trim()) {
    history.push(input.value); recall = history.length;
    log.add([{ level: 'input', text: input.value }]);
    if (!preview.eval(input.value)) log.add([{ level: 'error', text: 'Nothing is running. Run the sketch first.' }]);
    $('log').scrollTop = $('log').scrollHeight;
    input.value = '';
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    recall = Math.min(history.length, Math.max(0, recall + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[recall] ?? '';
  }
};

api.onFlush(async () => { try { await leave(); } finally { api.flushed(); } });

/* ---------- start ---------- */

renderStatus();
const last = prefs.last && (await api.list()).find((p) => p.id === prefs.last);
if (last) await openProject(last.id); else await showProjects();
