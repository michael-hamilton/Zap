// Fetches the modules the templates need into seed/, to ship with the app. Uses the app's own installer.
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { Modules } = require('../src/main/modules.js');

const seeds = {}, tarballs = new Map();
const root = await mkdtemp(path.join(tmpdir(), 'zap-seed-'));
const modules = new Modules({
  root, seed: root, deps: require('../dist/vendor/deps.js'), esbuild: () => require('esbuild'),
  fetch: async (url, options) => {
    const res = await fetch(url, options);
    if (!url.endsWith('.tgz') || !res.ok) return res;
    const body = await res.arrayBuffer();
    tarballs.set(url, Buffer.from(body));
    return new Response(body);
  },
});
await modules.load();
const manifest = modules.manifest.bind(modules), seen = new Map();
modules.manifest = async (name, range) => { const m = await manifest(name, range); seen.set(m.dist.tarball, m); return m; };

for (const t of await readdir('src/templates')) {
  const { modules: needs = {} } = JSON.parse(await readFile(`src/templates/${t}/template.json`, 'utf8'));
  for (const [name, version] of Object.entries(needs)) await modules.install(name, version);
}
await modules.bundle('react-dom', 'sub/client');
await rm('seed', { recursive: true, force: true }); await mkdir('seed');
await cp(path.join(root, 'cache'), 'seed/cache', { recursive: true });
for (const [url, data] of tarballs) {
  const { name, version, dependencies, peerDependencies, peerDependenciesMeta, dist } = seen.get(url);
  (seeds[name] ??= {})[version] = { name, version, dependencies, peerDependencies, peerDependenciesMeta, dist: { tarball: dist.tarball, integrity: dist.integrity } };
  await writeFile(`seed/${modules.key(name, version)}.tgz`, data);
}
await writeFile('seed/registry.json', JSON.stringify(seeds, null, 1));
await rm(root, { recursive: true, force: true });
console.log(`seed: ${tarballs.size} packages, ${(([...tarballs.values()].reduce((n, b) => n + b.length, 0)) / 1e6).toFixed(1)} MB`);
process.exit(0);
