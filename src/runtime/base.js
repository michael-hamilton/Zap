// Runs inside the output page, for every template. Handles the console, errors, input, timing and snapshots,
// runs the sketch and reports back to Zap. Each template's setup.js adds what is particular to it:
//
//   __zap.template({
//     canvas: true,          give the sketch a full-size canvas, plus width, height, mouse, keys, loop() and size()
//     fluid: false,          true if the page lays itself out again on resize, so the sketch needn't restart
//     expose: ['draw'],      functions to look for in the sketch and put on window
//     async setup(z) {},     runs before the sketch
//     async run(z) {},       runs after it
//     afterFrame(t, dt) {},  runs after each loop() callback
//   })
(() => {
  const FILE = 'main.js';
  const send = (type, data = {}) => window.parent.postMessage({ type, ...data }, 'zap://app');
  const raf = window.requestAnimationFrame.bind(window);
  let canvas = null, template = {}, code = '', lookup = null;

  let started = false, failed = false, looping = false, fixed = false;
  let t0 = 0, startTime = 0, frames = 0;

  /* ---------- console ---------- */

  const MAX_TEXT = 4000;
  const clip = (s) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '…' : s);

  function format(v, depth = 0, seen = new Set()) {
    switch (typeof v) {
      case 'string': return depth ? JSON.stringify(clip(v)) : clip(v);
      case 'function': return `ƒ ${v.name || 'anonymous'}()`;
      case 'bigint': return `${v}n`;
      case 'symbol': return v.toString();
      case 'object': break;
      default: return Object.is(v, -0) ? '-0' : String(v);
    }
    if (v === null) return 'null';
    if (seen.has(v)) return '[circular]';
    if (v instanceof Error) return clip(v.stack && v.stack.includes(v.message) ? cleanStack(v.stack) : `${v.name}: ${v.message}`);
    if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : v.toISOString();
    if (v instanceof RegExp) return String(v);
    if (v instanceof Node) return v instanceof Element ? `<${v.tagName.toLowerCase()}${v.id ? ` id="${v.id}"` : ''}>` : v.nodeName;
    const type = v.constructor?.name ?? 'Object';
    const isList = Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
    if (depth >= 3) return isList ? `${type}(${v.length})` : `${type} {…}`;
    seen = new Set(seen).add(v);
    if (isList) {
      const shown = Array.prototype.slice.call(v, 0, 100).map((x) => format(x, depth + 1, seen));
      if (v.length > 100) shown.push(`… ${v.length - 100} more`);
      return `${Array.isArray(v) ? '' : `${type}(${v.length}) `}[${shown.join(', ')}]`;
    }
    if (v instanceof Map) return `Map(${v.size}) {${[...v].slice(0, 50).map(([k, x]) => `${format(k, depth + 1, seen)} => ${format(x, depth + 1, seen)}`).join(', ')}}`;
    if (v instanceof Set) return `Set(${v.size}) {${[...v].slice(0, 50).map((x) => format(x, depth + 1, seen)).join(', ')}}`;
    const names = [];
    for (const k in v) { names.push(k); if (names.length > 40) break; }
    const body = names.slice(0, 40).map((k) => {
      let x; try { x = format(v[k], depth + 1, seen); } catch { x = '(unreadable)'; }
      return `${k}: ${x}`;
    });
    if (names.length > 40) body.push('…');
    return `${type === 'Object' ? '' : `${type} `}{${body.length ? ` ${body.join(', ')} ` : ''}}`;
  }

  const cleanStack = (stack) => stack.split('\n').filter((l) => !/(base|setup)\.js/.test(l)).join('\n');
  function place(stack) {
    const m = String(stack ?? '').match(/main\.js:(\d+):(\d+)/);
    return m ? { line: +m[1], column: +m[2] } : {};
  }

  // Logs are sent in batches, repeats are counted, and floods are cut short.
  const BATCH = 200;
  let batch = [], dropped = 0, timer = null;
  function log(level, args, where) {
    let text;
    try { text = args.map((a) => format(a)).join(' '); } catch (e) { text = `(could not print: ${e.message})`; }
    const last = batch[batch.length - 1];
    if (last && last.level === level && last.text === text && last.line === where.line) last.count++;
    else if (batch.length < BATCH) batch.push({ level, text, count: 1, ...where });
    else dropped++;
    timer ??= setTimeout(flush, 80);
  }
  function flush() {
    clearTimeout(timer); timer = null;
    if (dropped) batch.push({ level: 'warn', text: `${dropped} more messages skipped`, count: 1 });
    if (batch.length) send('log', { entries: batch });
    batch = []; dropped = 0;
  }
  const here = () => (batch.length < BATCH ? place(new Error().stack) : {});
  const native = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    native[level] = console[level].bind(console);
    console[level] = (...args) => { native[level](...args); log(level === 'debug' ? 'log' : level, args, here()); };
  }
  console.table = console.dir = (...args) => log('log', args, here());
  console.assert = (ok, ...args) => { if (!ok) log('error', ['Assertion failed', ...args], here()); };
  console.clear = () => { batch = []; dropped = 0; send('clear'); };
  // Dialogs would pop up on every live update, so they go to the console instead.
  window.alert = (v) => log('info', [v], here());
  window.confirm = () => true;
  window.prompt = () => null;

  /* ---------- errors ---------- */

  function fail(message, where) {
    failed = true; looping = false;
    flush();
    send('error', { message: clip(message), ...where });
  }
  window.addEventListener('error', (e) => {
    if (e.target instanceof HTMLScriptElement) return; // handled where the script is added
    if (/ResizeObserver loop/.test(e.message)) return;
    if (!(e instanceof ErrorEvent)) return;
    let where = place(e.error?.stack);
    if (!where.line && e.filename.endsWith(FILE)) where = { line: e.lineno, column: e.colno };
    fail(e.message.replace(/^Uncaught /, ''), where);
  }, true);
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    fail(r instanceof Error ? `${r.name}: ${r.message}` : `Unhandled rejection: ${format(r)}`, place(r?.stack));
  });

  /* ---------- globals ---------- */

  // Configurable accessors, so a sketch can declare its own `ctx` or `width` without a clash.
  const global = (name, get) => Object.defineProperty(window, name, {
    configurable: true, enumerable: true, get,
    set: (value) => Object.defineProperty(window, name, { configurable: true, enumerable: true, writable: true, value }),
  });
  const context = (name, kind, options) => global(name, () => {
    const c = canvas.getContext(kind, options);
    if (c) return c;
    throw new Error(kind === '2d'
      ? 'This canvas is already using WebGL, so ctx is not available. Use either gl or ctx.'
      : 'gl is not available. If the sketch already used ctx, use only one of them.');
  });

  const mouse = { x: 0, y: 0, down: false, over: false };
  const keys = {};
  function canvasGlobals() {
    canvas = document.createElement('canvas');
    canvas.id = 'canvas';
    document.body.prepend(canvas);
    global('canvas', () => canvas);
    global('width', () => canvas.width);
    global('height', () => canvas.height);
    global('mouse', () => mouse);
    global('keys', () => keys);
    global('size', () => (w, h) => {
      if (!(w >= 1 && h >= 1)) throw new Error('size(width, height) needs two numbers of 1 or more');
      canvas.width = Math.round(w); canvas.height = Math.round(h);
      canvas.classList.add('fixed');
      fixed = true;
      template.resized?.();
    });
  }
  global('dpr', () => window.devicePixelRatio);

  const loop = (draw) => {
    if (typeof draw !== 'function') throw new Error('loop() needs a function, e.g. loop((t) => { … })');
    looping = true;
    let frame = 0, last = null;
    const step = () => {
      if (failed) return;
      raf(step);
      const now = performance.now();
      const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.1);
      last = now;
      frames++;
      const t = startTime + (now - t0) / 1000;
      draw(t, dt, frame++);
      template.afterFrame?.(t, dt);
    };
    raf(step);
  };

  // Plain requestAnimationFrame works too; it's wrapped only to count frames.
  let pending = 0;
  window.requestAnimationFrame = (fn) => {
    pending++;
    return raf((ts) => { pending--; if (!failed) { frames++; fn(ts); } });
  };

  /* ---------- input ---------- */

  function point(e) {
    if (!canvas) return;
    const scale = Math.min(innerWidth / canvas.width, innerHeight / canvas.height);
    mouse.x = (e.clientX - (innerWidth - canvas.width * scale) / 2) / scale;
    mouse.y = (e.clientY - (innerHeight - canvas.height * scale) / 2) / scale;
    mouse.over = true;
  }
  addEventListener('pointermove', point, true);
  addEventListener('pointerdown', (e) => { point(e); mouse.down = true; }, true);
  addEventListener('pointerup', (e) => { point(e); mouse.down = false; }, true);
  document.addEventListener('pointerleave', () => { mouse.over = false; });
  const setKey = (e, on) => { for (const k of [e.key, e.code]) if (on) keys[k] = true; else delete keys[k]; };
  addEventListener('keydown', (e) => { if (e.key === 'Escape') send('escape'); setKey(e, true); }, true);
  addEventListener('keyup', (e) => setKey(e, false), true);
  addEventListener('blur', () => { for (const k in keys) delete keys[k]; mouse.down = false; });

  /* ---------- running ---------- */

  // Direct eval placed at the end of the sketch can read its top-level const and let, even in a module.
  // The console and some templates use it to look names up.
  const read = (name) => { try { return (lookup ?? eval_)(`typeof ${name} === 'undefined' ? undefined : ${name}`); } catch { return undefined; } };
  const eval_ = eval;

  const nextFrame = () => new Promise((done) => raf(done));
  const picture = () => {
    const all = [...document.querySelectorAll('canvas')].filter((c) => c.clientWidth > 8 && c.clientHeight > 8);
    return all.length === 1 ? all[0] : null;
  };
  const report = (fps) => {
    const c = canvas ?? picture();
    send('stats', { fps, looping: looping || pending > 0, fixed: fixed || !!template.fluid, width: c?.width ?? innerWidth, height: c?.height ?? innerHeight });
  };

  async function start({ code: source, original, module, time, mouse: m, box }) {
    if (started) return;
    started = true;
    code = original;
    try {
      if (template.canvas) {
        canvasGlobals();
        // The size comes from Zap because a new page can start running before it has been laid out.
        canvas.width = Math.max(1, Math.round(box.width * devicePixelRatio));
        canvas.height = Math.max(1, Math.round(box.height * devicePixelRatio));
      }
      if (template.loop !== false) global('loop', () => loop);
      if (m) { mouse.x = m.x; mouse.y = m.y; mouse.over = m.over; }
      startTime = time;
      await template.setup?.(zap);
      t0 = performance.now();
      if (!await inject(source, module) || failed) return;
      for (const name of template.expose ?? []) { const f = read(name); if (typeof f === 'function') window[name] = f; }
      await template.run?.(zap);
    } catch (e) {
      return fail(`${e?.name ?? 'Error'}: ${e?.message ?? e}`, place(e?.stack));
    }
    // Ready means the sketch ran and its first frame has been drawn.
    await nextFrame();
    if (failed) return;
    flush();
    send('ready', { fixed: fixed || !!template.fluid });
    setInterval(() => { report(frames); frames = 0; }, 1000);
    raf(() => report(null));
  }

  function inject(source, module) {
    return new Promise((done) => {
      const script = document.createElement('script');
      const text = `${source}\n;__zap.scope((s) => eval(s));\n//# sourceURL=${FILE}`;
      if (module) {
        script.type = 'module';
        script.src = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
        script.onload = () => done(true);
        script.onerror = () => { fail('An import could not be loaded. Check its name, or your connection if it is a web address.', {}); done(false); };
        document.body.append(script);
      } else {
        script.textContent = text;
        document.body.append(script);
        done(true);
      }
    });
  }

  // Registered after the sketch's own frame callback, so it reads the finished frame.
  function snapshot({ id, max }) {
    raf(() => {
      const reply = (extra) => send('snapshot', { id, ...extra });
      try {
        const from = picture();
        if (!from) return reply({ fallback: true });
        // A still WebGL picture is no longer readable here, so Zap captures the screen instead.
        const still = !looping && pending === 0;
        if (still && !from.getContext('2d')) return reply({ fallback: true });
        const scale = fixed ? Math.max(1, Math.floor(max / from.width)) : Math.min(1, max / from.width);
        const out = document.createElement('canvas');
        out.width = Math.max(1, Math.round(from.width * scale));
        out.height = Math.max(1, Math.round(from.height * scale));
        const c = out.getContext('2d');
        c.fillRect(0, 0, out.width, out.height);
        c.imageSmoothingEnabled = !fixed;
        c.imageSmoothingQuality = 'high';
        c.drawImage(from, 0, 0, out.width, out.height);
        out.toBlob(async (blob) => reply(blob ? { bytes: await blob.arrayBuffer() } : { fallback: true }), 'image/jpeg', 0.92);
      } catch { reply({ fallback: true }); }
    });
  }

  function evaluate({ code }) {
    try { log('result', [(lookup ?? eval_)(code)], {}); } catch (e) { log('error', [`${e?.name ?? 'Error'}: ${e?.message ?? e}`], {}); }
    flush();
  }

  window.addEventListener('message', (e) => {
    if (e.origin !== 'zap://app' || e.source !== window.parent) return;
    const m = e.data;
    if (m.type === 'start') start(m);
    else if (m.type === 'ping') send('pong', { t: started ? startTime + (performance.now() - t0) / 1000 : 0, mouse: { ...mouse } });
    else if (m.type === 'snapshot') snapshot(m);
    else if (m.type === 'eval') evaluate(m);
  });
  const zap = {
    template: (t) => { template = t; send('hello'); },
    scope: (fn) => { lookup = fn; },
    global, context, loop, read, fail, place, mouse, keys, nextFrame,
    get canvas() { return canvas; }, get code() { return code; }, get startTime() { return startTime; },
    get running() { return looping || pending > 0; }, get failed() { return failed; },
  };
  Object.defineProperty(window, '__zap', { value: zap });
})();
