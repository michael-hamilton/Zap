// Drives the real app and checks the behaviour people rely on. Linux: xvfb-run -a npm test
import { _electron } from 'playwright-core';
import { mkdtemp, mkdir, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const data = await mkdtemp(path.join(tmpdir(), 'zap-'));
const shots = process.env.SHOTS; if (shots) await mkdir(shots, { recursive: true });
const args = ['.', ...(process.platform === 'linux' ? ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [])];
let app, page;
const errors = [];
const EXPECTED = /nope|gl is not available|oops|missing is not defined|is not a constructor/; // mistakes the tests make on purpose
// Everything runs offline unless a step says otherwise.
async function launch({ online = false } = {}) {
  app = await _electron.launch({ args, env: { ...process.env, ZAP_DATA: data, ZAP_OFFLINE: online ? '' : '1', ZAP_NODE_FETCH: process.platform === 'linux' ? '1' : '' } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => EXPECTED.test(e.message) || errors.push(e.message)); // sketch errors are expected
  page.on('console', (m) => { if (m.type() === 'error' && page.mainFrame() === (m.location().url.startsWith('zap://') ? page.mainFrame() : null)) errors.push(m.text()); });
  await page.waitForSelector('#grid .tile, .monaco-editor');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
const text = (s) => page.locator(s).innerText();
const menu = (id) => app.evaluate(({ Menu }, i) => Menu.getApplicationMenu().getMenuItemById(i).click(), id);
const type = (code) => page.evaluate((c) => { const e = window.__zapEditor; e.executeEdits('test', [{ range: e.getModel().getFullModelRange(), text: c }]); }, code);
async function until(fn, what, ms = 6000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { if ((last = await fn())) return last; } catch (e) { last = e.message; } await sleep(50); }
  throw new Error(`Timed out: ${what} (last: ${last}) status=${await text('#status').catch(() => '')} log=${await text('#log').catch(() => '')}`);
}
const out = () => page.frames().filter((f) => f.url().startsWith('zap-out:')).at(-1);
const pixel = (x, y) => out().evaluate(([x, y]) => { const c = document.createElement('canvas'); c.width = c.height = 1; c.getContext('2d').drawImage(document.getElementById('canvas'), -x, -y); return [...c.getContext('2d').getImageData(0, 0, 1, 1).data].slice(0, 3).join(); }, [x, y]);
// How much a picture varies: 0 for a flat colour.
const variety = async () => {
  const png = await page.locator('#stage').screenshot();
  return page.evaluate(async (b64) => {
    const i = new Image(); i.src = `data:image/png;base64,${b64}`; await i.decode();
    const c = new OffscreenCanvas(80, 60), x = c.getContext('2d'); x.drawImage(i, 0, 0, 80, 60);
    const d = x.getImageData(0, 0, 80, 60).data; let s = 0, q = 0;
    for (let k = 0; k < d.length; k += 4) { const v = d[k] + d[k + 1] + d[k + 2]; s += v; q += v * v; }
    const n = d.length / 4; return Math.sqrt(q / n - (s / n) ** 2);
  }, png.toString('base64'));
};
const create = async (name, template = 'canvas') => {
  if (await page.locator('#workspace').isVisible()) { await menu('projects'); await page.waitForSelector('.tile.new', { state: 'visible' }); }
  await page.click('.tile.new'); await page.fill('#new-name', name);
  await page.locator(`#template-list input[value="${template}"]`).check(); await page.click('#new-dialog [type=submit]');
  await page.waitForSelector('#workspace', { state: 'visible' });
};
const noErrors = async (what) => assert.equal(await page.locator('.entry.error').count(), 0, `${what}: ${await text('#log')}`);
const step = async (name, fn) => { const t = Date.now(); await fn(); console.log(`ok  ${name} (${Date.now() - t} ms)`); };

try {
  await launch();
  await step('starts on an empty projects screen', async () => { assert.equal(await page.locator('.tile').count(), 1); await shot('01-empty'); });

  await step('creates a project from the canvas template', async () => {
    await page.click('.tile.new'); await shot('02-new');
    await page.fill('#new-name', 'Tunnel'); await page.keyboard.press('Enter');
    await until(async () => /fps/.test(await text('#status')), 'starter runs');
    await sleep(2600); await shot('03-editor');
  });

  await step('sketch runs in a separate process', async () => {
    const pids = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.mainFrame.framesInSubtree.map((f) => f.osProcessId));
    assert.ok(new Set(pids).size > 1, `pids ${pids}`);
    assert.equal(await out().evaluate(() => typeof window.zap), 'undefined');
  });

  await step('real typing updates the output live', async () => {
    await type(''); await page.click('#editor .view-lines'); 
    const t = Date.now();
    await page.keyboard.type("ctx.fillStyle='rgb(10,200,30)';ctx.fillRect(0,0,width,height)");
    await until(async () => (await pixel(5, 5)) === '10,200,30', 'green');
  });

  await step('broken edits keep the last working picture', async () => {
    await type("ctx.fillStyle='red'; ctx.fillRect(0,0,width,");
    await until(async () => /last working version/.test(await text('#status')), 'syntax error shown');
    assert.equal(await pixel(5, 5), '10,200,30');
    assert.match(await text('#log'), /SyntaxError/);
    await type("ctx.fillStyle='red'; ctx.fillRect(0,0,width,height);\nnope()");
    await until(async () => /nope is not defined/.test(await text('#log')), 'runtime error');
    assert.match(await text('#log'), /line 2/);
    assert.equal(await pixel(5, 5), '10,200,30');
    await shot('04-error');
  });

  await step('console prints values, counts repeats and evaluates', async () => {
    await type("const speed = 3;\nconsole.log('hi', {a:[1,2]}, new Map([['k',1]]));\nfor (let i=0;i<5;i++) console.warn('again');\nconsole.log(new Float32Array(3), null, undefined)");
    await until(async () => /hi \{ a: \[1, 2\] \} Map\(1\)/.test(await text('#log')), 'log');
    assert.match(await text('#log'), /5\s+again/);
    await page.fill('#repl', 'speed * width'); await page.press('#repl', 'Enter');
    await until(async () => (await text('.entry.result')) === String(3 * await out().evaluate(() => canvas.width)), 'repl');
    await shot('05-console');
  });

  await step('time carries over live edits and Run starts from zero', async () => {
    await type('let first; loop((t)=>{ first ??= t; })'); await until(() => out().evaluate(() => first !== undefined), 'loop');
    await sleep(1500);
    await type('let first; loop((t)=>{ first ??= t; }) //'); await until(() => out().evaluate(() => first > 1), 'kept time');
    await page.click('#b-run'); await sleep(300); await until(() => out().evaluate(() => first < 0.5), 'reset');
  });

  await step('an endless loop is stopped and the next edit recovers', async () => {
    await type('while (true) {}');
    await until(async () => /endless loop/.test(await text('#status')), 'hang', 9000); await shot('06-hang');
    await type("ctx.fillStyle='blue'; ctx.fillRect(0,0,width,height)");
    await until(async () => (await pixel(5, 5)) === '0,0,255', 'recovered');
    await until(async () => !/endless/.test(await text('#status')), 'status cleared');
  });

  await step('an endless loop inside loop() is stopped too', async () => {
    await type('loop((t, dt, n) => { if (n > 20) for (;;); })');
    await until(async () => /endless loop/.test(await text('#status')), 'hang', 9000);
    await type("ctx.fillStyle='blue'; ctx.fillRect(0,0,width,height)");
    await until(async () => (await pixel(5, 5)) === '0,0,255', 'recovered');
    await until(async () => !/endless/.test(await text('#status')), 'status cleared');
  });

  await step('the Copy buttons in the guide copy the example', async () => {
    await page.click('#b-help'); await sleep(400);
    const button = page.locator('#help-body pre button').first(), code = await page.locator('#help-body pre > div').first().innerText();
    await button.click(); await until(async () => (await button.innerText()) === 'Copied', 'says Copied');
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    assert.match(copied, /^loop\(\(t\) => \{\n  ctx\.clearRect/); assert.equal(copied.replace(/\s/g, ''), code.replace(/\s/g, ''));
    await shot('07-help'); await page.click('#help-dialog [data-close]');
  });

  await step('modules, own declarations and sloppy golf code all run', async () => {
    await type("await 0; console.log('module ok')"); await until(async () => /module ok/.test(await text('#log')), 'tla');
    await type("import x from 'data:text/javascript,export default 42'; console.log('import', x)"); await until(async () => /import 42/.test(await text('#log')), 'import');
    await type("const canvas = document.querySelector('canvas'); const ctx = canvas.getContext('2d'); let width = 7, height; function loop(){}; for(i=3;i--;); console.log('own', width, i)");
    await until(async () => /own 7 -1/.test(await text('#log')), 'redeclare');
    await type("ctx; gl"); await until(async () => /use only one/.test(await text('#log')), 'mixed contexts');
  });

  await step('find, replace, console and stop work from the menu', async () => {
    await menu('find'); await until(() => page.locator('.find-widget.visible').count(), 'find');
    await menu('replace'); await until(() => page.locator('.find-widget.replaceToggled').count(), 'replace'); await shot('10-replace');
    await page.keyboard.press('Escape');
    await menu('console'); assert.equal(await page.locator('#console-body').isVisible(), false); await menu('console').then(() => sleep(100)); await sleep(100);
    if (!await page.locator('#console-body').isVisible()) { await menu('console'); }
    await type("loop(t=>{ctx.fillStyle='#f0f';ctx.fillRect(0,0,width,height)})"); await until(async () => (await pixel(5, 5)) === '255,0,255', 'magenta');
    await menu('stop'); await until(async () => (await text('#status')) === 'Stopped' && await page.locator('#still').evaluate((i) => !i.hidden && i.naturalWidth > 0), 'stopped with its last frame');
    assert.equal(await page.locator('iframe').count(), 0);
    await page.click('#editor .view-lines'); await page.keyboard.press('Control+Enter'); await until(async () => /fps/.test(await text('#status')), 'rerun by shortcut');
  });

  await step('Live off waits for Run', async () => {
    await page.click('#b-live'); await type("ctx.fillStyle='#0f0';ctx.fillRect(0,0,width,height)"); await sleep(700);
    assert.equal(await pixel(5, 5), '255,0,255');
    await page.click('#b-run'); await until(async () => (await pixel(5, 5)) === '0,255,0', 'ran'); await page.click('#b-live');
  });

  await step('dragging the divider reruns at the new size', async () => {
    await sleep(500);
    const before = await out().evaluate(() => canvas.width), box = await page.locator('#split-x').boundingBox();
    await page.mouse.move(box.x, 300); await page.mouse.down(); await page.mouse.move(box.x + 150, 300, { steps: 4 }); await page.mouse.up();
    await until(async () => { const w = await out().evaluate(() => canvas.width); return Math.abs(before - w - 150) < 3; }, 'narrower canvas');
    assert.equal(await pixel(5, 5), '0,255,0');
  });

  await step('presenting fills the window and Escape leaves', async () => {
    await menu('present'); await until(async () => !(await page.locator('#bar').isVisible()), 'bar hidden');
    await until(() => out().evaluate(() => canvas.width >= innerWidth && innerWidth > 1000), 'full width'); await shot('13-present');
    await page.keyboard.press('Escape'); await until(() => page.locator('#bar').isVisible(), 'bar back'); await sleep(400);
  });

  await step('mouse and keys reach the sketch', async () => {
    await type("size(100, 50); loop(() => { ctx.fillStyle = keys.a ? 'red' : 'blue'; ctx.fillRect(0, 0, width, height); })");
    await until(async () => (await pixel(5, 5)) === '0,0,255', 'blue');
    await until(async () => /100 × 50/.test(await text('#status')) && page.frames().filter((f) => f.url().startsWith('zap-out:')).length === 1, 'settled');
    await sleep(300); // Chromium takes up to ~0.1 s to route clicks to a page that just appeared
    const b = await page.locator('#stage').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    const m = await out().evaluate(() => ({ ...mouse })); assert.ok(Math.abs(m.x - 50) < 1 && Math.abs(m.y - 25) < 1, JSON.stringify(m));
    await page.keyboard.down('a'); await until(async () => (await pixel(5, 5)) === '255,0,0', 'red'); await page.keyboard.up('a');
  });

  await step('completions know the template globals', async () => {
    await type(''); await page.click('#editor .view-lines'); await page.keyboard.type('ctx.fillR');
    await until(async () => /fillRect/.test(await text('.suggest-widget')), 'suggest', 15000); await shot('11-complete');
    await page.keyboard.press('Escape');
  });

  await step('a missing module says so, and offline that fails politely', async () => {
    await type("import { createNoise2D } from 'simplex-noise';\nconsole.log(createNoise2D())");
    await until(async () => /simplex-noise hasn't been downloaded yet/.test(await text('#log')), 'missing');
    await page.click('text=Download simplex-noise'); await until(async () => /npm could not be reached/.test(await text('#module-list')), 'offline message');
    await page.click('#modules-dialog [data-close]'); await type('ctx.fillRect(0,0,9,9)');
  });

  await step('leaving stores the picture, reopening restores the project', async () => {
    await type("ctx.fillStyle='rgb(255,120,0)'; ctx.fillRect(0,0,width,height); ctx.fillStyle='#000'; ctx.font='200px sans-serif'; ctx.fillText('two', 80, 300)");
    await until(async () => (await pixel(5, 5)) === '255,120,0', 'orange');
    await menu('projects'); await until(() => page.locator('.tile').count().then((n) => n === 2), 'grid');
    await until(() => page.locator('.tile img').evaluate((i) => i.naturalWidth > 0), 'thumbnail');
    const rgb = await page.locator('.tile img').evaluate((i) => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return [...x.getImageData(0, 0, 1, 1).data]; });
    assert.ok(rgb[0] > 240 && Math.abs(rgb[1] - 120) < 8 && rgb[2] < 12, `thumb ${rgb}`);
    await page.click('.tile .open'); await until(async () => /120,0/.test(await page.evaluate(() => window.__zapEditor.getValue())), 'code back');
  });

  await step('a still WebGL picture is captured', async () => {
    await type('gl.clearColor(0,1,1,1); gl.clear(gl.COLOR_BUFFER_BIT)'); await sleep(2600);
    await menu('projects'); await until(() => page.locator('.tile img').evaluate((i) => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, 1, 1).data; return d[1] > 240 && d[0] < 12; }), 'cyan thumb');
  });

  await step('renames and a second project', async () => {
    await page.click('.tile.new'); await page.fill('#new-name', 'Plasma'); await page.keyboard.press('Enter');
    await until(async () => (await text('#title')) === 'Plasma', 'open');
    await page.click('#title'); await page.fill('#title-edit', 'Tunnel'); await page.keyboard.press('Enter');
    await until(async () => (await text('#title')) === 'Tunnel 2', 'unique name');
  });

  await step('edits made just before quitting survive', async () => {
    await type('// last words'); await app.close(); await launch();
    await until(async () => /last words/.test(await page.evaluate(() => window.__zapEditor.getValue())), 'reopened with last edit');
    assert.equal(await text('#title'), 'Tunnel 2');
    await menu('projects'); await sleep(400); await shot('12-projects');
    for (const id of await readdir(path.join(data, 'projects'))) assert.ok((await readdir(path.join(data, 'projects', id))).every((f) => !f.endsWith('.tmp')));
  });
  for (const template of ['canvas', 'shader', 'three', 'p5', 'react', 'bytebeat']) {
    await step(`${template}: the starter and every example run offline`, async () => {
      await create(`Test ${template}`, template);
      await until(async () => /fps|×/.test(await text('#status')) && (await page.locator('iframe').count()) === 1, 'starter', 20000);
      await sleep(2500); await noErrors('starter'); await shot(`20-${template}`);
      const v = await variety(); assert.ok(v > 15, `starter looks flat: ${v}`);
      const html = await readFile(`src/templates/${template}/readme.html`, 'utf8');
      const examples = await page.evaluate((h) => [...new DOMParser().parseFromString(h, 'text/html').querySelectorAll('pre:not(.no-run)')].map((p) => p.textContent), html);
      for (const [i, code] of examples.entries()) {
        await type(`${code}\nconsole.log('example ${i}')`);
        await until(async () => (await text('#log')).includes(`example ${i}`), `${template} example ${i}`, 10000);
        await sleep(900); await noErrors(`example ${i}`);
        const flat = await variety(); await shot(`21-${template}-${i}`);
        assert.ok(flat > 3, `example ${i} looks flat: ${flat}`);
      }
    });
  }

  await step('GLSL mistakes point at the right line and keep the last shader', async () => {
    await create('Glsl', 'shader'); await until(async () => /fps/.test(await text('#status')), 'runs', 15000);
    await type('shader(`\nvoid main() {\n  float a = 1.0;\n  fragColor = vec4(oops, 1.0);\n}\n`);');
    await until(async () => /oops/.test(await text('#log')), 'glsl error'); await shot('22-glsl-error');
    assert.match(await text('#log'), /line 4/); assert.match(await text('#status'), /last working version/);
  });

  await step('React errors point at the right line', async () => {
    await create('Jsx', 'react'); await until(async () => /×/.test(await text('#status')), 'runs', 15000);
    await type('function App() {\n  return (\n    <div>\n      {missing}\n    </div>\n  );\n}\nrender(<App />);');
    await until(async () => /missing is not defined/.test(await text('#log')), 'jsx error'); assert.match(await text('#log'), /line 4/);
    await type('const a = <div>;'); await until(async () => /SyntaxError/.test(await text('#log')), 'jsx syntax error');
  });

  await step('completions know the modules', async () => {
    await create('Types', 'three'); await until(async () => /fps/.test(await text('#status')), 'runs', 15000);
    await type(''); await page.click('#editor .view-lines'); await page.keyboard.type('new THREE.TorusKn');
    await until(async () => /TorusKnotGeometry/.test(await text('.suggest-widget')), 'suggest', 20000); await shot('23-three-complete');
    await page.keyboard.press('Escape');
  });

  await step('a sound project opens silently', async () => {
    await menu('projects'); await page.click('[aria-label="Open Test bytebeat"]');
    await until(async () => (await text('#status')) === 'Press Run to hear it', 'silent'); assert.equal(await page.locator('iframe').count(), 0);
    await page.click('#b-run'); await until(async () => /fps/.test(await text('#status')), 'plays');
  });

  await app.close(); await launch({ online: true });
  await step('modules can be found, downloaded, added to code and used', async () => {
    await create('Mods'); await until(async () => /fps/.test(await text('#status')), 'runs');
    await type("console.log('noise', typeof createNoise3D)");
    await page.click('#b-modules'); await sleep(300); await shot('24-modules');
    const row = page.locator('[data-module="simplex-noise"]');
    await row.getByText('Download').click(); await until(() => row.getByText('Add to code').count(), 'downloaded', 20000); await shot('25-downloaded');
    await row.getByText('Add to code').click();
    await until(async () => /noise function/.test(await text('#log')), 'used'); await noErrors('import');
    await page.click('#b-modules'); await page.fill('#module-search', 'nanoid');
    await until(() => page.locator('[data-module="nanoid"]').count(), 'npm result', 15000); await shot('26-search');
    await page.locator('[data-module="nanoid"]').getByText('Download', { exact: true }).click(); await until(() => page.locator('[data-module="nanoid"]').getByText('Add to code').count(), 'nanoid', 20000);
    await page.click('#modules-dialog [data-close]');
    await type("import * as x from 'nanoid'; console.log('id', x.nanoid().length)"); await until(async () => /id 21/.test(await text('#log')), 'nanoid used');
  });
  await step('add-ons share one copy of React and Three.js', async () => {
    for (const n of ['@react-three/fiber', '@react-three/drei', 'postprocessing', 'gsap']) await page.evaluate(async (m) => { const c = (await window.zap.modules.catalog()).find((x) => x.name === m); await window.zap.modules.install(m, c.version); }, n);
    await page.reload(); await page.waitForSelector('.monaco-editor');
    await create('Fiber', 'react');
    await type("import { Canvas, useFrame } from '@react-three/fiber';\nimport { OrbitControls, Environment, Float } from '@react-three/drei';\nfunction Box() { const r = useRef(); useFrame((s, d) => { r.current.rotation.y += d; }); return <mesh ref={r}><boxGeometry args={[2, 2, 2]} /><meshNormalMaterial /></mesh>; }\nrender(<Canvas><Float><Box /></Float><OrbitControls /></Canvas>);\nconsole.log('fiber ready')");
    await until(async () => /fiber ready/.test(await text('#log')), 'fiber', 40000); await sleep(1800); await noErrors('fiber'); await shot('27-fiber'); assert.ok(await variety() > 15);
    assert.doesNotMatch(await text('#log'), /Multiple instances/);
    await create('Bloom', 'three');
    await type("import { EffectComposer, RenderPass, EffectPass, BloomEffect } from 'postprocessing';\nimport { gsap } from 'gsap';\nconst m = new THREE.Mesh(new THREE.TorusKnotGeometry(1, 0.3, 100, 16), new THREE.MeshNormalMaterial()); scene.add(m);\ngsap.to(m.rotation, { y: 6, duration: 4, repeat: -1 });\nconst fx = new EffectComposer(renderer); fx.addPass(new RenderPass(scene, camera)); fx.addPass(new EffectPass(camera, new BloomEffect()));\n(function draw() { requestAnimationFrame(draw); fx.render(); })();\nconsole.log('bloom ready')");
    await until(async () => /bloom ready/.test(await text('#log')), 'bloom', 20000); await sleep(1200); await noErrors('bloom'); await shot('28-bloom'); assert.ok(await variety() > 15);
    assert.doesNotMatch(await text('#log'), /Multiple instances/);
  });
  await app.close(); await launch();
  await step('downloaded modules keep working offline after a restart', async () => {
    await create('Offline');
    await type("import { createNoise3D } from 'simplex-noise'; import { nanoid } from 'nanoid'; console.log('offline', typeof createNoise3D, nanoid().length)");
    await until(async () => /offline function 21/.test(await text('#log')), 'offline import');
  });
  assert.deepEqual(errors, []);
  console.log('all passed');
} catch (e) { console.error('FAILED', e); console.error('page errors', errors); await shot('fail'); process.exitCode = 1; } finally { await app?.close().catch(() => {}); }
