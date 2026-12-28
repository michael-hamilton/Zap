// Projects on disk: <root>/<id>/{project.json, main.js, snapshot.jpg}
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

class Store {
  constructor(root) { this.root = root; }

  dir(id) {
    if (typeof id !== 'string' || !/^[a-z0-9]{8,32}$/.test(id)) throw new Error('Invalid project id');
    return path.join(this.root, id);
  }

  // Write beside the target and rename, so a crash can't leave half a file.
  async write(file, data) {
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  }

  async meta(id) {
    const meta = JSON.parse(await fs.readFile(path.join(this.dir(id), 'project.json'), 'utf8'));
    const snap = await fs.stat(path.join(this.dir(id), 'snapshot.jpg')).catch(() => null);
    return { ...meta, id, snapshot: snap ? Math.round(snap.mtimeMs) : null };
  }

  async saveMeta(id, changes) {
    const { snapshot, ...meta } = await this.meta(id);
    const next = { ...meta, ...changes, id };
    await this.write(path.join(this.dir(id), 'project.json'), JSON.stringify(next, null, 2));
    return { ...next, snapshot };
  }

  async list() {
    const names = await fs.readdir(this.root).catch(() => []);
    const all = await Promise.all(names.map((id) => {
      try { return this.meta(id).catch(() => null); } catch { return null; }
    }));
    return all.filter(Boolean).sort((a, b) => b.modified - a.modified);
  }

  async uniqueName(name, exceptId) {
    const base = String(name ?? '').trim().slice(0, 80) || 'Untitled';
    const taken = new Set((await this.list()).filter((p) => p.id !== exceptId).map((p) => p.name));
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  async create({ name, template, code }) {
    const id = randomBytes(8).toString('hex');
    await fs.mkdir(this.dir(id), { recursive: true });
    const now = Date.now();
    await this.write(path.join(this.dir(id), 'main.js'), code);
    await this.write(path.join(this.dir(id), 'project.json'),
      JSON.stringify({ id, name: await this.uniqueName(name), template, created: now, modified: now }, null, 2));
    return this.meta(id);
  }

  async open(id) {
    return { ...(await this.meta(id)), code: await fs.readFile(path.join(this.dir(id), 'main.js'), 'utf8') };
  }

  async saveCode(id, code) {
    await this.write(path.join(this.dir(id), 'main.js'), String(code));
    return this.saveMeta(id, { modified: Date.now() });
  }

  async saveSnapshot(id, buffer) {
    await this.write(path.join(this.dir(id), 'snapshot.jpg'), buffer);
    return this.meta(id);
  }

  async rename(id, name) { return this.saveMeta(id, { name: await this.uniqueName(name, id) }); }

  async duplicate(id) {
    const from = await this.open(id);
    const copy = await this.create({ name: `${from.name} copy`, template: from.template, code: from.code });
    await fs.copyFile(this.snapshotPath(id), this.snapshotPath(copy.id)).catch(() => {});
    return this.meta(copy.id);
  }

  snapshotPath(id) { return path.join(this.dir(id), 'snapshot.jpg'); }
}

module.exports = { Store };
