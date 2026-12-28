import { parse } from 'acorn';
import { transform } from 'sucrase';

/**
 * Gets code ready to run. Returns { original, source, module, imports }, or { error: { message, line, column } }.
 * JSX is turned into plain JavaScript on the same lines, so errors still point at the right place.
 */
export function check(original, { jsx = false } = {}) {
  let code = original;
  if (jsx) {
    try { code = transform(original, { transforms: ['jsx'], production: true, disableESTransforms: true }).code; } catch (e) {
      return { error: { message: e.message.replace(/^Error transforming [^:]*: /, '').replace(/ \(\d+:\d+\)$/, ''), line: e.loc?.line ?? 1, column: e.loc?.column ?? 1 } };
    }
  }
  const base = { ecmaVersion: 'latest', allowHashBang: true };
  const later = [...code.matchAll(/\bimport\(\s*(['"])([^'"\n]+)\1/g)].map((m) => m[2]);
  try { parse(code, { ...base, sourceType: 'script' }); return { original, source: code, module: false, imports: later }; } catch (scriptError) {
    try {
      const tree = parse(code, { ...base, sourceType: 'module', allowAwaitOutsideFunction: true });
      return { original, source: code, module: true, imports: [...tree.body.map((n) => n.source?.value).filter(Boolean), ...later] };
    } catch (moduleError) {
      // Report whichever reading of the code got further.
      const e = moduleError.pos > scriptError.pos ? moduleError : scriptError;
      return { error: { message: e.message.replace(/ \(\d+:\d+\)$/, ''), line: e.loc.line, column: e.loc.column + 1 } };
    }
  }
}

const HANG_MS = 3000;

/**
 * Runs sketches in the stage. A new version loads behind the current one and only replaces it
 * once its first frame is drawn, so live edits never flash and broken edits never blank the output.
 */
export class Preview {
  constructor(stage, still, on) {
    this.stage = stage; this.still = still; this.on = on;
    this.active = null; this.next = null; this.last = null;
    this.snapshots = new Map(); this.snapshotId = 0;
    window.addEventListener('message', (e) => this.receive(e));
    setInterval(() => this.heartbeat(), 500);
    let size = '';
    new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect, now = `${width}x${height}`;
      if (now === size || !width || !height) return;
      size = now;
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.last && (this.next || (this.active && !this.active.fixed && this.active.size !== now))) this.run({ ...this.last, keepTime: true, resized: true });
      }, 180);
    }).observe(stage);
  }

  open(projectId, template, snapshotUrl) {
    this.close();
    this.project = projectId; this.template = template;
    this.showStill(snapshotUrl);
  }

  close() { this.drop('next'); this.drop('active'); this.last = null; this.showStill(null); }

  showStill(url) { this.still.hidden = !url; if (url) this.still.src = url; else this.still.removeAttribute('src'); }

  run({ keepTime, resized, ...sketch }) {
    this.drop('next');
    this.last = sketch;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
    frame.allow = 'autoplay; fullscreen';
    frame.title = 'Output';
    frame.src = `zap-out://${this.project}/${this.template}/index.html`;
    this.next = { frame, sketch, resized, time: keepTime ? this.time() : 0, seen: performance.now(), logs: [], size: `${this.stage.clientWidth}x${this.stage.clientHeight}` };
    this.stage.prepend(frame);
  }

  time() {
    const a = this.active;
    if (!a) return 0;
    return a.failed ? a.t ?? 0 : (a.t ?? a.time) + (performance.now() - (a.tAt ?? performance.now())) / 1000;
  }

  drop(slot) {
    const run = this[slot];
    if (!run) return;
    this[slot] = null;
    run.frame.remove();
    for (const [id, s] of this.snapshots) if (s.run === run) { this.snapshots.delete(id); s.resolve(null); }
  }

  post(run, message) { run?.frame.contentWindow?.postMessage(message, `zap-out://${this.project}`); }

  receive(e) {
    const run = [this.next, this.active].find((r) => r && r.frame.contentWindow === e.source);
    if (!run) return;
    const m = e.data, live = run === this.active;
    run.seen = performance.now();
    if (m.type === 'hello') this.post(run, { type: 'start', code: run.sketch.source, original: run.sketch.original, module: run.sketch.module, time: run.time, mouse: this.active?.mouse, box: { width: this.stage.clientWidth, height: this.stage.clientHeight } });
    else if (m.type === 'pong') { run.t = m.t; run.tAt = performance.now(); run.mouse = m.mouse; }
    else if (m.type === 'log') { run.logs.push(...m.entries); if (live) this.on.log(m.entries); }
    else if (m.type === 'clear') { run.logs = []; if (live) this.on.clear(); }
    else if (m.type === 'ready') this.swap(run, m);
    else if (m.type === 'stats') { run.stats = { ...m, fps: m.fps ?? run.stats?.fps }; run.fixed = m.fixed; if (live) this.on.stats(run.stats); }
    else if (m.type === 'escape') this.on.escape();
    else if (m.type === 'error') {
      run.failed = true;
      if (live) return this.on.error(m, { stillPlaying: false });
      const hasActive = !!this.active && !this.active.failed;
      this.next = null;
      if (this.active) run.frame.remove(); else this.promote(run);
      this.on.error(m, { stillPlaying: hasActive, logs: run.logs });
    } else if (m.type === 'snapshot') {
      const s = this.snapshots.get(m.id);
      this.snapshots.delete(m.id);
      s?.resolve(m);
    }
  }

  promote(run) {
    if (this.active && document.activeElement === this.active.frame) run.frame.focus();
    this.drop('active');
    this.next = null; this.active = run;
    this.showStill(null);
  }

  swap(run, { fixed }) {
    if (run !== this.next) return;
    run.fixed = fixed;
    this.promote(run);
    this.on.ready({ logs: run.logs, resized: run.resized });
  }

  // Sketches run in another process. If it stops answering, that process is stuck.
  heartbeat() {
    const now = performance.now(), late = now - (this.beat ?? now) > 1500;
    this.beat = now;
    for (const run of [this.next, this.active]) {
      if (!run) continue;
      if (document.hidden || late) { run.seen = now; continue; }
      if (now - run.seen > HANG_MS) return this.hung();
      this.post(run, { type: 'ping' });
    }
  }

  async hung() {
    this.drop('next'); this.drop('active');
    await window.zap.kill();
    this.on.hung();
  }

  async stop() {
    const bytes = await this.snapshot(4096);
    this.drop('next'); this.drop('active');
    if (bytes) this.showStill(URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })));
  }

  eval(code) { if (!this.active) return false; this.post(this.active, { type: 'eval', code }); return true; }

  /** JPEG bytes of the current picture, or null. */
  async snapshot(max = 1280) {
    // A newer version may be about to take over. Give it a moment, so the picture matches the code.
    for (let i = 0; this.next && i < 40; i++) await new Promise((r) => setTimeout(r, 25));
    const run = this.active;
    if (!run) return null;
    const id = ++this.snapshotId;
    const result = await new Promise((resolve) => {
      this.snapshots.set(id, { run, resolve });
      this.post(run, { type: 'snapshot', id, max });
      setTimeout(() => { this.snapshots.delete(id); resolve(null); }, 1200);
    });
    if (result?.bytes) return result.bytes;
    if (!result?.fallback || this.stage.hidden || document.querySelector('dialog[open]')) return null;
    const { x, y, width, height } = this.stage.getBoundingClientRect();
    return width && height ? window.zap.capture({ x, y, width, height }, max) : null;
  }
}
