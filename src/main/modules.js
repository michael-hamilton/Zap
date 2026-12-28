// Downloads npm packages and turns them into ES modules the output page can import offline.
//
//   <root>/installed.json            what the user has, one version of each
//   <root>/store/<name@version>/     the package files, with links to its dependencies (pnpm's layout)
//   <root>/cache/<name@version>/     bundles made from them
//
// A package and its private dependencies become one file. Peer dependencies and shared libraries such
// as three and react stay separate, because two copies of those in one page would not work together.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { builtinModules } = require('node:module');
const { untar } = require('./tar');

const REGISTRY = 'https://registry.npmjs.org';
const SHARED = new Set(['three', 'react', 'react-dom']);
// Already plain ES modules with many optional parts, so the files are served as they are.
const RAW = new Set(['three']);
const KEEP = /\.(m?js|cjs|json|wasm|css|glsl|d\.[mc]?ts)$|(^|\/)licen[sc]e[^/]*$/i;
const SKIP = /\.min\.[mc]?js$|(^|\/)(test|tests|__tests__|docs|\.github)\//;
const NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;
const FORMAT = 7; // raise to rebuild every cached bundle
const builtins = new Set(builtinModules);

const split = (spec) => { const p = spec.split('/'), n = spec[0] === '@' ? 2 : 1; return { name: p.slice(0, n).join('/'), sub: p.slice(n).join('/') }; };
const typesFor = (name) => `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`;
const exists = (f) => fs.access(f).then(() => true, () => false);

class Modules {
  constructor({ root, seed, fetch, deps, esbuild }) {
    Object.assign(this, { root, seed, fetch, deps, esbuild });
    this.installed = {};
    this.manifests = new Map();
    this.builds = new Map();
  }

  async load() {
    try { this.installed = JSON.parse(await fs.readFile(path.join(this.root, 'installed.json'), 'utf8')); } catch {}
    try { this.seeds = JSON.parse(await fs.readFile(path.join(this.seed, 'registry.json'), 'utf8')); } catch { this.seeds = {}; }
    for (const [name, m] of Object.entries(this.installed)) if (!await exists(this.dir(name, m.key))) delete this.installed[name];
  }

  async save() {
    await fs.mkdir(this.root, { recursive: true });
    const file = path.join(this.root, 'installed.json');
    await fs.writeFile(`${file}.tmp`, JSON.stringify(this.installed, null, 2));
    await fs.rename(`${file}.tmp`, file);
  }

  key(name, version) { return `${name.replace('/', '+')}@${version}`; }
  dir(name, key) { return path.join(this.root, 'store', key, 'node_modules', name); }
  list() { return Object.entries(this.installed).map(([name, m]) => ({ name, version: m.version, bytes: m.bytes, auto: !!m.auto, style: m.style ?? 'default' })); }

  /* ---------- finding packages ---------- */

  async get(url, type) {
    let res;
    try { res = await this.fetch(url, type ? { headers: { accept: type } } : undefined); } catch { throw new Error('npm could not be reached. Check your connection.'); }
    if (res.status === 404) throw new Error('That module was not found on npm.');
    if (!res.ok) throw new Error(`npm answered with an error (${res.status}). Try again in a moment.`);
    return res;
  }

  async manifest(name, range) {
    const alias = /^npm:(@?[^@]+)@?(.*)$/.exec(range);
    if (alias) [, name, range] = alias;
    if (!NAME.test(name)) throw new Error(`“${name}” is not a valid module name.`);
    range ||= 'latest';
    // Whatever ships with Zap is used first, so templates work without a connection.
    const seeded = this.seeds[name];
    if (seeded && range !== 'latest') {
      const v = this.deps.maxSatisfying(Object.keys(seeded), range);
      if (v) return { ...seeded[v], name, seed: true };
    }
    if (!this.manifests.has(name)) {
      const pending = this.get(`${REGISTRY}/${name.replace('/', '%2F')}`, 'application/vnd.npm.install-v1+json').then((r) => r.json());
      this.manifests.set(name, pending);
      pending.catch(() => this.manifests.delete(name));
    }
    const { versions, 'dist-tags': tags } = await this.manifests.get(name);
    const latest = tags.latest;
    const v = tags[range] ?? (this.deps.validRange(range) === null ? null : this.deps.satisfies(latest, range) ? latest : this.deps.maxSatisfying(Object.keys(versions), range));
    if (!v || !versions[v]) throw new Error(`No version of ${name} matches ${range}.`);
    return { ...versions[v], name };
  }

  async search(text) {
    const res = await this.get(`${REGISTRY}/-/v1/search?size=20&text=${encodeURIComponent(text)}`);
    return (await res.json()).objects.filter((o) => !o.package.name.startsWith('@types/')).map(({ package: p, downloads }) => ({ name: p.name, version: p.version, description: p.description ?? '', weekly: downloads?.weekly ?? 0 }));
  }

  /* ---------- installing ---------- */

  install(name, range, progress = () => {}) {
    // One at a time, so two installs never write the same package at once.
    return (this.queue = (this.queue ?? Promise.resolve()).catch(() => {}).then(() => this.add(name, range, progress)));
  }

  async add(name, range, progress) {
    const before = structuredClone(this.installed);
    try {
      await this.plan(name, range, progress);
      if (!RAW.has(name)) await this.bundle(name, 'index.js'); // find out now, not in the sketch
      await this.save();
      return this.list();
    } catch (e) {
      this.installed = before;
      throw e;
    } finally { await this.sweep(); }
  }

  async plan(name, range, progress, { auto = false } = {}) {
    const root = await this.manifest(name, range);
    const have = this.installed[name];
    if (have?.version === root.version) { if (!auto) delete have.auto; return; }

    const optional = root.peerDependenciesMeta ?? {};
    const peers = Object.entries(root.peerDependencies ?? {}).filter(([n]) => !n.startsWith('@types/'));
    const isShared = (n) => n === name || SHARED.has(n) || peers.some(([p]) => p === n);
    const wanted = new Map(peers.filter(([n]) => !optional[n]?.optional));

    const found = new Map();
    const visit = async (m, from = {}) => {
      const key = this.key(m.name, m.version);
      if (found.has(key)) return key;
      const node = { key, name: m.name, version: m.version, dist: m.dist, seed: m.seed, links: {} };
      found.set(key, node);
      const needs = { ...m.dependencies };
      if (m !== root) for (const [n, r] of Object.entries(m.peerDependencies ?? {})) if (!m.peerDependenciesMeta?.[n]?.optional || from[n]) needs[n] ??= from[n] ?? r;
      await Promise.all(Object.entries(needs).map(async ([n, r]) => {
        if (n.startsWith('@types/')) return;
        if (isShared(n)) { if (n !== name && !wanted.has(n)) wanted.set(n, r); return; }
        const dep = await this.manifest(n, r);
        node.links[n] = { key: await visit(dep, m.dependencies), name: dep.name };
      }));
      return key;
    };
    await visit(root);

    const own = path.basename(name);
    let done = 0, bytes = 0;
    const nodes = [...found.values()], todo = [...nodes];
    progress({ name: own, done, total: nodes.length });
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let node; (node = todo.pop());) { const size = await this.unpack(node); bytes += size; progress({ name: own, done: ++done, total: nodes.length }); }
    }));
    for (const node of nodes) await this.link(node);
    const types = await this.addTypes(name, root.version, this.dir(name, this.key(name, root.version)));
    if (types && !found.has(types.key)) nodes.push(types);

    // Bundles for the modules that ship with Zap are ready made.
    if (root.seed) await fs.cp(path.join(this.seed, 'cache', this.key(name, root.version)), path.join(this.root, 'cache', this.key(name, root.version)), { recursive: true }).catch(() => {});
    this.installed[name] = {
      version: root.version, key: this.key(name, root.version), bytes, ...(RAW.has(name) ? { style: 'all' } : {}), types: types && { name: types.name, key: types.key }, ...(auto ? { auto: true } : {}),
      store: nodes.map((n) => n.key), peers: peers.map(([n]) => n),
    };
    for (const [n, r] of wanted) if (!this.installed[n]) await this.plan(n, r, progress, { auto: true });
  }

  /** Packages without their own type definitions often have them under @types. Only completions need these. */
  async addTypes(name, version, dir) {
    const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.types || pkg.typings || /"types":/.test(JSON.stringify(pkg.exports ?? '')) || await exists(path.join(dir, 'index.d.ts'))) return null;
    const [major, minor] = version.split('.');
    for (const range of [`~${major}.${minor}`, `^${major}`]) {
      try {
        const t = await this.manifest(typesFor(name), range);
        if (t.deprecated) return null;
        const node = { ...t, key: this.key(t.name, t.version), links: {} };
        await this.unpack(node);
        return node;
      } catch {}
    }
    return null;
  }

  async unpack(node) {
    const dir = this.dir(node.name, node.key), sizeFile = path.join(this.root, 'store', node.key, 'size');
    if (await exists(sizeFile)) return Number(await fs.readFile(sizeFile, 'utf8'));
    const tgz = node.seed
      ? await fs.readFile(path.join(this.seed, `${node.key}.tgz`))
      : Buffer.from(await (await this.get(node.dist.tarball)).arrayBuffer());
    if (node.dist.integrity) {
      const ok = node.dist.integrity.split(/\s+/).some((i) => { const at = i.indexOf('-'); return ['sha512', 'sha384', 'sha256', 'sha1'].includes(i.slice(0, at)) && createHash(i.slice(0, at)).update(tgz).digest('base64') === i.slice(at + 1); });
      if (!ok) throw new Error(`The download of ${node.name} was damaged. Try again.`);
    }
    await fs.rm(dir, { recursive: true, force: true });
    let bytes = 0;
    const made = new Set();
    for (const { name, body } of untar(tgz)) {
      const rel = name.split('/').slice(1).join('/'); // everything sits in one top folder
      const file = path.join(dir, rel);
      if (!rel || !file.startsWith(dir + path.sep) || !KEEP.test(rel) || SKIP.test(rel)) {
        // Some packages use a .min.js file as their main entry, so keep those named in package.json.
        if (!/\.min\.[mc]?js$/.test(rel) || !file.startsWith(dir + path.sep)) continue;
      }
      const parent = path.dirname(file);
      if (!made.has(parent)) { await fs.mkdir(parent, { recursive: true }); made.add(parent); }
      await fs.writeFile(file, body);
      bytes += body.length;
    }
    await fs.writeFile(sizeFile, String(bytes));
    return bytes;
  }

  async link(node) {
    for (const [as, target] of Object.entries(node.links)) {
      const at = path.join(this.root, 'store', node.key, 'node_modules', as);
      if (at === this.dir(node.name, node.key)) continue;
      await fs.mkdir(path.dirname(at), { recursive: true });
      await fs.rm(at, { force: true, recursive: true });
      await fs.symlink(path.relative(path.dirname(at), this.dir(target.name, target.key)), at);
    }
  }

  async remove(name) {
    delete this.installed[name];
    // Drop what was only there for the module just removed.
    for (let again = true; again;) {
      again = false;
      for (const [n, m] of Object.entries(this.installed)) if (m.auto && !Object.values(this.installed).some((o) => o.peers.includes(n))) { delete this.installed[n]; again = true; }
    }
    await this.save(); await this.sweep();
    return this.list();
  }

  async sweep() {
    const used = new Set(Object.values(this.installed).flatMap((m) => m.store));
    for (const area of ['store', 'cache'])
      for (const key of await fs.readdir(path.join(this.root, area)).catch(() => []))
        if (!used.has(key)) await fs.rm(path.join(this.root, area, key), { recursive: true, force: true });
  }

  /* ---------- serving ---------- */

  async importMap() {
    const imports = {};
    for (const [name, m] of Object.entries(this.installed)) {
      if (!RAW.has(name)) {
        imports[name] = `/~/bundle/${m.key}/index.js`;
        imports[`${name}/`] = `/~/bundle/${m.key}/sub/`;
        continue;
      }
      const { exports: ex } = JSON.parse(await fs.readFile(path.join(this.dir(name, m.key), 'package.json'), 'utf8'));
      for (const [k, v] of Object.entries(ex)) {
        const to = typeof v === 'string' ? v : v.import ?? v.default;
        if (typeof to !== 'string') continue;
        const from = k === '.' ? name : `${name}${k.slice(1)}`;
        if (!k.includes('*')) imports[from] = `/~/raw/${m.key}/${to.slice(2)}`;
        else if (k.endsWith('/*') && to.endsWith('/*')) imports[from.slice(0, -1)] = `/~/raw/${m.key}/${to.slice(2, -1)}`;
      }
    }
    return { imports };
  }

  /** The file behind /~/<kind>/<key>/<rest>, or null. */
  async file(kind, key, rest) {
    const [name, m] = Object.entries(this.installed).find(([, x]) => x.key === key) ?? [];
    if (!m) return null;
    if (kind === 'bundle') return this.bundle(name, rest);
    const dir = this.dir(name, key), file = path.join(dir, rest);
    return file.startsWith(dir + path.sep) ? file : null;
  }

  async bundle(name, rest) {
    const m = this.installed[name];
    const sub = rest === 'index.js' ? '' : rest.replace(/^sub\//, '');
    if (sub.split('/').includes('..')) return null;
    const spec = sub ? `${name}/${sub}` : name;
    const present = m.peers.filter((p) => this.installed[p]);
    const id = createHash('sha1').update(JSON.stringify([FORMAT, spec, present])).digest('hex').slice(0, 16);
    const out = path.join(this.root, 'cache', m.key, `${id}.js`);
    if (await exists(out)) return out;
    if (!this.builds.has(out)) this.builds.set(out, this.build(name, spec, m, out).finally(() => this.builds.delete(out)));
    return this.builds.get(out);
  }

  async build(name, spec, m, out) {
    const { sub } = split(spec);
    const resolveDir = path.join(this.root, 'store', m.key, 'node_modules');
    const outside = new Set([name, ...SHARED, ...m.peers]);
    const plugin = {
      name: 'zap',
      setup: (b) => {
        b.onResolve({ filter: /^[^./]|^\.[^./]/ }, (args) => {
          if (args.pluginData === 'inner' || args.namespace === 'shared') return args.namespace === 'shared' ? { path: args.path, external: true } : undefined;
          if (args.kind === 'entry-point' || (args.path === spec && args.importer.endsWith('zap-entry.js'))) return;
          if (/^(data|https?):/.test(args.path)) return { path: args.path, external: true };
          const { name: dep } = split(args.path);
          // A package's own other entry points go in the bundle. Its main one is shared with it.
          if (dep === name && (sub === '' || args.path !== name)) return;
          if (outside.has(dep)) {
            if (dep !== name && !this.installed[dep]) return { path: args.path, namespace: 'missing' };
            // require() of something shared goes through a small wrapper that imports it.
            return args.kind === 'require-call' ? { path: args.path, namespace: 'shared' } : { path: args.path, external: true };
          }
          if (builtins.has(args.path) || args.path.startsWith('node:')) {
            // Prefer a browser version from npm if the package brought one, else an empty stand-in.
            return b.resolve(args.path.replace('node:', ''), { resolveDir: args.resolveDir, kind: args.kind, pluginData: 'inner' })
              .then((r) => (r.errors.length || r.external || r.namespace !== 'file' || !path.isAbsolute(r.path) ? { path: args.path, namespace: 'missing' } : r));
          }
        });
        b.onLoad({ filter: /.*/, namespace: 'missing' }, () => ({ contents: 'module.exports = {};' }));
        b.onLoad({ filter: /.*/, namespace: 'shared' }, ({ path: p }) => ({ contents: `import * as m from ${JSON.stringify(p)}; export * from ${JSON.stringify(p)}; export default m.default;` }));
      },
    };
    const options = {
      bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, metafile: true, logLevel: 'silent',
      conditions: ['module', 'browser'], mainFields: ['browser', 'module', 'main'], minifyWhitespace: true, legalComments: 'none',
      define: { 'process.env.NODE_ENV': '"development"', 'process.env': '{}', global: 'globalThis' },
      loader: { '.css': 'empty', '.wasm': 'binary', '.glsl': 'text' }, plugins: [plugin], nodePaths: [], absWorkingDir: resolveDir,
    };
    // The bundler is a separate process. Let it go once it has been idle for a while.
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.builds.size) this.esbuild().stop?.(); }, 20000);
    this.idle.unref();
    const make = async (contents) => this.esbuild().build({ ...options, stdin: { contents, resolveDir, sourcefile: 'zap-entry.js' } });
    let result;
    try {
      const q = JSON.stringify(spec);
      let hasDefault = true;
      try { result = await make(`export * from ${q}; export { default } from ${q};`); } catch (e) {
        if (!/No matching export .* for import "default"/.test(e.errors?.[0]?.text)) throw e;
        hasDefault = false;
        result = await make(`export * from ${q};`);
      }
      if (spec === name) m.style = hasDefault ? 'default' : 'all';
      const inputs = Object.keys(result.metafile.inputs);
      const first = result.metafile.inputs[inputs.find((i) => i.endsWith('zap-entry.js'))]?.imports[0]?.path;
      if (first && result.metafile.inputs[first]?.format !== 'esm') {
        // CommonJS has no named exports, so read their names from the source and declare them.
        const names = [...await this.exportNames(path.resolve(resolveDir, first))].filter((n) => n !== 'default' && n !== '__esModule' && /^[\w$]+$/.test(n));
        result = await make(`const m = require(${q});\nexport default m && m.__esModule && 'default' in m ? m.default : m;\n${names.map((n, i) => `const _${i} = m.${n}; export { _${i} as ${n} };`).join('\n')}`);
      }
    } catch (e) {
      const missing = e.errors?.[0]?.text ?? e.message;
      throw new Error(/Could not resolve/.test(missing) && missing.includes(spec) ? `${spec} has nothing that can run in the output.` : `${name} can't run in the output: ${missing}`);
    }
    await fs.mkdir(path.dirname(out), { recursive: true });
    await fs.writeFile(`${out}.tmp`, result.outputFiles[0].contents);
    await fs.rename(`${out}.tmp`, out);
    return out;
  }

  async exportNames(file, seen = new Set()) {
    const names = new Set();
    if (seen.has(file)) return names;
    seen.add(file);
    let found;
    try { found = this.deps.cjsExports(await fs.readFile(file, 'utf8')); } catch { return names; }
    for (const n of found.exports) names.add(n);
    for (const r of found.reexports) {
      if (!r.startsWith('.')) continue;
      const base = path.resolve(path.dirname(file), r);
      for (const f of [base, `${base}.js`, `${base}.cjs`, path.join(base, 'index.js')])
        if ((await fs.stat(f).catch(() => null))?.isFile()) { for (const n of await this.exportNames(f, seen)) names.add(n); break; }
    }
    return names;
  }

  /* ---------- completions ---------- */

  /** Type definitions for the editor, as { path, text } under /node_modules. */
  async types(names) {
    const out = [], done = new Set();
    let bytes = 0;
    const read = async (name, dir) => {
      if (done.has(name)) return;
      done.add(name);
      const walk = async (at) => {
        for (const e of await fs.readdir(at, { withFileTypes: true }).catch(() => [])) {
          const f = path.join(at, e.name);
          if (e.isDirectory()) await walk(f);
          else if (/\.d\.[mc]?ts$/.test(e.name) || f === path.join(dir, 'package.json')) {
            const text = await fs.readFile(f, 'utf8');
            if ((bytes += text.length) > 9e6) return;
            out.push({ path: `/node_modules/${name}/${path.relative(dir, f)}`, text });
          }
        }
      };
      await walk(dir);
    };
    for (const name of names) {
      const m = this.installed[name];
      if (!m) continue;
      await read(name, this.dir(name, m.key));
      if (m.types) await read(m.types.name, this.dir(m.types.name, m.types.key));
      if (['d3', 'react-dom'].includes(name) || m.store.length > 1) for (const key of m.store.slice(0, 40)) {
        const at = key.lastIndexOf('@'), dep = key.slice(0, at).replace('+', '/');
        if (!dep.startsWith('@types/')) await read(dep, this.dir(dep, key));
      }
      for (const p of m.peers) if (this.installed[p]) names = [...new Set([...names, p])];
    }
    return out;
  }
}

module.exports = { Modules, NAME, split };
