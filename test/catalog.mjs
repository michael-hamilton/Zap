// Downloads every module in the catalog through the app, imports it in a sketch, then does it again offline.
import { _electron } from 'playwright-core';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const data = await mkdtemp(path.join(tmpdir(), 'zap-cat-'));
const catalog = JSON.parse(await readFile('src/main/catalog.json', 'utf8'));
const linux = process.platform === 'linux', bad = [];
const only = process.argv.slice(2);
for (const pass of ['online', 'offline']) {
  const app = await _electron.launch({ args: ['.', ...(linux ? ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [])], env: { ...process.env, ZAP_DATA: data, ZAP_OFFLINE: pass === 'offline' ? '1' : '', ZAP_NODE_FETCH: linux ? '1' : '' } });
  const page = await app.firstWindow();
  await page.waitForSelector('.tile.new, .monaco-editor');
  if (pass === 'online') { await page.click('.tile.new'); await page.click('#new-dialog [type=submit]'); }
  await page.waitForSelector('#editor .view-lines');
  for (const m of catalog.filter((c) => !only.length || only.includes(c.name))) {
    let note = '';
    if (pass === 'online') note = await page.evaluate(([n, v]) => window.zap.modules.install(n, v).then(() => '', (e) => e.message), [m.name, m.version]);
    const names = [...m.code.matchAll(/import\s+(?:\* as )?(\w+)|[{,]\s*(\w+)(?=\s*[,}])/g)].map((x) => x[1] ?? x[2]);
    await page.evaluate((c) => window.__zapEditor.setValue(c), `${m.code}\nconsole.log('GOT ${m.name}', ${names.map((n) => `typeof ${n}`).join(', ')});`);
    // The app learns about modules installed behind its back when it reloads, so ask the output directly.
    const frame = await page.evaluate(async ([id, code]) => {
      const f = document.createElement('iframe'); f.src = `zap-out://test${id}/canvas/index.html`; f.style.cssText = 'position:fixed;width:200px;height:200px;z-index:99';
      return new Promise((done) => {
        const logs = [], end = (r) => { removeEventListener('message', on); f.remove(); done(r); };
        const on = (e) => {
          if (e.source !== f.contentWindow) return;
          if (e.data.type === 'hello') f.contentWindow.postMessage({ type: 'start', code, original: code, module: true, time: 0, box: { width: 200, height: 200 } }, '*');
          if (e.data.type === 'log') { logs.push(...e.data.entries.map((x) => x.text)); if (logs.some((l) => l.startsWith('GOT'))) end(logs.join(' | ')); }
          if (e.data.type === 'error') end(`ERROR ${e.data.message}`);
        };
        addEventListener('message', on); document.body.append(f); setTimeout(() => end(`TIMEOUT ${logs.join(' | ')}`), 15000);
      });
    }, [Math.random().toString(36).slice(2, 10), `${m.code}\nconsole.log('GOT ${m.name}', ${names.map((n) => `typeof ${n}`).join(', ')});`]);
    const ok = !note && /GOT/.test(frame) && !/undefined/.test(frame.slice(frame.indexOf('GOT')));
    if (!ok) bad.push(`${pass} ${m.name}`);
    if (!ok || pass === 'online') console.log(ok ? 'ok  ' : 'BAD ', pass, note || frame.slice(0, 220));
  }
  await app.close();
}
console.log(bad.length ? `${bad.length} failed: ${bad.join(', ')}` : 'every module works, online and offline');
process.exit(bad.length ? 1 : 0);
