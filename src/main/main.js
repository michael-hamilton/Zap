const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Store } = require('./store');
const { Modules } = require('./modules');
const CATALOG = require('./catalog.json');

if (process.env.ZAP_DATA) app.setPath('userData', process.env.ZAP_DATA);

const APP_DIR = path.join(__dirname, '../../dist');
const TEMPLATE_DIR = path.join(__dirname, '../templates');
const RUNTIME_DIR = path.join(__dirname, '../runtime');
const RESOURCES = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../..');
const store = new Store(path.join(app.getPath('userData'), 'projects'));
const prefsFile = path.join(app.getPath('userData'), 'prefs.json');
let prefs = {};
let win = null;

const modules = new Modules({
  root: path.join(app.getPath('userData'), 'modules'),
  seed: path.join(RESOURCES, 'seed'),
  // Tests set ZAP_OFFLINE to prove that nothing needs the network.
  fetch: (url, options) => {
    if (!app.isPackaged && process.env.ZAP_OFFLINE) return Promise.reject(new Error('offline'));
    // Node's own network stack honours NODE_EXTRA_CA_CERTS, which test machines behind a proxy need.
    if (!app.isPackaged && process.env.ZAP_NODE_FETCH) return fetch(url, options);
    return net.fetch(url, options);
  },
  deps: require('../../dist/vendor/deps.js'),
  esbuild: () => require('../../dist/vendor/esbuild/lib/main.js'),
});

// The app and the sketches live on two different schemes. That makes them different
// sites, so Chromium runs sketches in their own process: a sketch can hang or crash
// without taking the editor with it, and it has no path to the app's file access.
const privileges = { standard: true, secure: true, supportFetchAPI: true, stream: true };
protocol.registerSchemesAsPrivileged([
  { scheme: 'zap', privileges },
  { scheme: 'zap-out', privileges },
]);

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.mjs': 'text/javascript', '.cjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.jpg': 'image/jpeg',
};
const APP_CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src zap-out:";

async function serve(file, headers = {}) {
  try {
    const body = await fs.readFile(file);
    return new Response(body, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...headers } });
  } catch { return new Response('Not found', { status: 404 }); }
}

function inside(root, name) {
  const file = path.join(root, decodeURIComponent(name));
  return file.startsWith(root + path.sep) ? file : null;
}

function registerProtocols() {
  protocol.handle('zap', (req) => {
    const { pathname } = new URL(req.url);
    const snap = pathname.match(/^\/snapshot\/([a-z0-9]+)$/);
    if (snap) { try { return serve(store.snapshotPath(snap[1])); } catch { return new Response('', { status: 404 }); } }
    const file = inside(APP_DIR, pathname === '/' ? 'index.html' : pathname);
    return file ? serve(file, { 'content-security-policy': APP_CSP }) : new Response('', { status: 404 });
  });
  // zap-out://<project id>/<template>/index.html, with /base.js for all and /~/ for downloaded modules
  protocol.handle('zap-out', async (req) => {
    const { pathname } = new URL(req.url), none = new Response('Not found', { status: 404 });
    if (pathname === '/base.js') return serve(path.join(RUNTIME_DIR, 'base.js'));
    const mod = pathname.match(/^\/~\/(raw|bundle)\/([^/]+)\/(.+)$/);
    if (mod) {
      try {
        const file = await modules.file(mod[1], ...mod.slice(2).map(decodeURIComponent));
        return file ? serve(file) : none;
      } catch (e) {
        // Shown in the sketch's console, because a failed import on its own says nothing useful.
        return new Response(`throw new Error(${JSON.stringify(e.message)})`, { headers: { 'content-type': 'text/javascript' } });
      }
    }
    const page = pathname.match(/^\/([a-z0-9-]+)\/(index\.html|setup\.js)$/);
    if (!page) return none;
    if (page[2] === 'setup.js') return serve(path.join(TEMPLATE_DIR, page[1], 'setup.js'));
    const html = await fs.readFile(path.join(RUNTIME_DIR, 'index.html'), 'utf8');
    const imports = JSON.stringify(await modules.importMap()).replace(/</g, '\\u003c');
    return new Response(html.replace('<!--imports-->', () => imports), { headers: { 'content-type': 'text/html' } });
  });
}

/* ---------- templates ---------- */

async function loadTemplates() {
  const out = [];
  for (const id of await fs.readdir(TEMPLATE_DIR)) {
    const dir = path.join(TEMPLATE_DIR, id);
    const read = (f) => fs.readFile(path.join(dir, f), 'utf8');
    const info = JSON.parse(await read('template.json').catch(() => 'null'));
    if (!info) continue;
    const [starter, types, readme] = await Promise.all([read('starter.js'), read('globals.d.ts'), read('readme.html')]);
    out.push({ ...info, id, starter, types, readme });
  }
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}

/* ---------- ipc ---------- */

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    // Only the app's own top-level page may call in.
    if (!win || event.senderFrame !== win.webContents.mainFrame) throw new Error('Not allowed');
    if (!QUEUED.has(channel)) return fn(...args);
    return (queue = queue.catch(() => {}).then(() => fn(...args)));
  });
}
// Writes to project files happen one at a time, so a rename can't race an autosave.
const QUEUED = new Set(['create', 'save', 'rename', 'duplicate', 'snapshot'].map((c) => `projects:${c}`));
let queue = Promise.resolve();

function registerIpc() {
  let templates;
  handle('templates', async () => (templates ??= await loadTemplates()));
  handle('projects:list', () => store.list());
  handle('projects:create', async ({ name, template }) => {
    const t = (templates ??= await loadTemplates()).find((x) => x.id === template);
    if (!t) throw new Error('Unknown template');
    return store.create({ name, template, code: t.starter });
  });
  handle('projects:open', (id) => store.open(id));
  handle('projects:save', (id, code) => store.saveCode(id, code));
  handle('projects:rename', (id, name) => store.rename(id, name));
  handle('projects:duplicate', (id) => store.duplicate(id));
  handle('projects:snapshot', (id, bytes) => store.saveSnapshot(id, Buffer.from(bytes)));
  handle('projects:menu', (project) => new Promise((resolve) => {
    const pick = (action) => () => resolve(action);
    Menu.buildFromTemplate([
      { label: 'Open', click: pick('open') },
      { label: 'Rename…', click: pick('rename') },
      { label: 'Duplicate', click: pick('duplicate') },
      { label: 'Show in Finder', click: () => { shell.showItemInFolder(path.join(store.dir(project.id), 'main.js')); resolve(null); } },
      { type: 'separator' },
      { label: 'Move to Trash…', click: pick('trash') },
    ]).popup({ window: win, callback: () => setTimeout(() => resolve(null), 200) });
  }));
  handle('projects:trash', async (id) => {
    const { name } = await store.meta(id);
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning', message: `Move “${name}” to the Trash?`, detail: 'You can put it back from the Trash in Finder.',
      buttons: ['Move to Trash', 'Cancel'], defaultId: 0, cancelId: 1,
    });
    if (response !== 0) return false;
    await shell.trashItem(store.dir(id));
    return true;
  });

  // Fallback when a sketch's pixels can't be read from inside its own page.
  handle('preview:capture', async (rect, max) => {
    const r = Object.fromEntries(['x', 'y', 'width', 'height'].map((k) => [k, Math.round(rect[k])]));
    let image = await win.webContents.capturePage(r);
    if (image.isEmpty()) return null;
    if (image.getSize().width > max) image = image.resize({ width: max });
    return image.toJPEG(90);
  });
  // A sketch stuck in an endless loop never yields, so its process has to go.
  handle('preview:kill', () => {
    const main = win.webContents.mainFrame;
    for (const pid of new Set(main.framesInSubtree.filter((f) => f.url.startsWith('zap-out:')).map((f) => f.osProcessId))) {
      if (pid && pid !== main.osProcessId) { try { process.kill(pid, 'SIGKILL'); } catch {} }
    }
  });

  const progress = (name) => (p) => win?.webContents.send('module-progress', { ...p, name });
  handle('modules:catalog', () => CATALOG);
  handle('modules:list', () => modules.list());
  handle('modules:search', (text) => modules.search(String(text).slice(0, 100)));
  handle('modules:install', (name, version) => modules.install(name, version ?? CATALOG.find((c) => c.name === name)?.version ?? 'latest', progress(name)));
  handle('modules:remove', (name) => modules.remove(name));
  handle('modules:types', (names) => modules.types(names));
  // Makes sure a template has what it needs. These ship with Zap, so this works offline.
  handle('modules:ensure', async (needs) => {
    for (const [name, version] of Object.entries(needs)) if (!modules.installed[name]) await modules.install(name, version, progress(name));
    return modules.list();
  });
  handle('clipboard:write', (text) => clipboard.writeText(String(text)));

  handle('prefs:get', () => prefs);
  handle('prefs:set', (changes) => { prefs = { ...prefs, ...changes }; return savePrefs(); });
  handle('window:fullscreen', (on) => win.setFullScreen(!!on));
}

const savePrefs = () => store.write(prefsFile, JSON.stringify(prefs, null, 2)).catch(() => {});

/* ---------- window ---------- */

function createWindow() {
  const b = prefs.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 800, x: b.x, y: b.y, minWidth: 760, minHeight: 480,
    title: 'Zap', backgroundColor: '#f7df1e', show: false,
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 15 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true,
      autoplayPolicy: 'no-user-gesture-required', spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, permission, cb) => cb(['fullscreen', 'pointerLock'].includes(permission)));
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));

  // Let the page save its last edits and snapshot before the window goes.
  let flushed = false;
  win.on('close', (e) => {
    if (flushed) return;
    e.preventDefault();
    if (!win.isFullScreen()) prefs.bounds = win.getNormalBounds();
    const done = async () => {
      if (flushed) return;
      flushed = true;
      await savePrefs();
      win?.destroy();
    };
    ipcMain.once('flushed', done);
    win.webContents.send('flush');
    setTimeout(done, 2500);
  });
  win.on('closed', () => { win = null; });
  win.loadURL('zap://app/');
}

/* ---------- menu ---------- */

function buildMenu() {
  const cmd = (id, label, accelerator) => ({ id, label, accelerator, click: () => win?.webContents.send('command', id) });
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      cmd('new', 'New Project…', 'Cmd+N'), cmd('projects', 'All Projects', 'Cmd+O'),
      { type: 'separator' }, cmd('save', 'Save Snapshot', 'Cmd+S'),
      { type: 'separator' }, { role: 'close' },
    ].map(fix) },
    { label: 'Edit', submenu: [
      cmd('undo', 'Undo', 'Cmd+Z'), cmd('redo', 'Redo', 'Shift+Cmd+Z'),
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      { type: 'separator' }, cmd('find', 'Find…', 'Cmd+F'), cmd('replace', 'Find and Replace…', 'Alt+Cmd+F'),
      { type: 'separator' }, cmd('comment', 'Toggle Comment', 'Cmd+/'), cmd('format', 'Format Code', 'Shift+Alt+F'),
    ].map(fix) },
    { label: 'Sketch', submenu: [
      cmd('run', 'Run from Start', 'Cmd+Return'), cmd('stop', 'Stop', 'Cmd+.'), cmd('live', 'Turn Live Updates On or Off', 'Alt+Cmd+L'),
      { type: 'separator' }, cmd('console', 'Show or Hide Console', 'Cmd+J'), cmd('clear', 'Clear Console', 'Cmd+K'),
      { type: 'separator' }, cmd('modules', 'Modules…', 'Shift+Cmd+M'),
    ].map(fix) },
    { label: 'View', submenu: [
      cmd('present', 'Present Output', 'Shift+Cmd+P'), { type: 'separator' },
      cmd('bigger', 'Larger Code', 'Cmd+Plus'), cmd('smaller', 'Smaller Code', 'Cmd+-'),
      { type: 'separator' }, { role: 'togglefullscreen' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
    ].map(fix) },
    { role: 'windowMenu' },
    { role: 'help', submenu: [cmd('help', 'Template Guide', 'Shift+Cmd+H')].map(fix) },
  ]));
  function fix(item) {
    if (!mac && item.accelerator) item.accelerator = item.accelerator.replace('Cmd', 'Ctrl');
    return item;
  }
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { win?.show(); win?.focus(); });
app.on('window-all-closed', () => app.quit());
app.whenReady().then(async () => {
  try { prefs = JSON.parse(await fs.readFile(prefsFile, 'utf8')); } catch {}
  await modules.load();
  registerProtocols();
  registerIpc();
  buildMenu();
  createWindow();
});
