import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const release = process.argv.includes('--release');
const common = {
  bundle: true, minify: release, sourcemap: !release, target: 'chrome140',
  loader: { '.ttf': 'file', '.woff2': 'file' }, logLevel: 'warning', legalComments: 'none',
  define: { RELEASE: String(release) },
};
const monaco = 'node_modules/monaco-editor/esm/vs';

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await Promise.all([
  esbuild.build({ ...common, format: 'esm', entryPoints: { app: 'src/app/app.js' }, outdir: 'dist' }),
  esbuild.build({
    ...common, format: 'iife', sourcemap: false, outdir: 'dist',
    entryPoints: {
      'editor.worker': `${monaco}/editor/editor.worker.js`,
      'ts.worker': `${monaco}/language/typescript/ts.worker.js`,
    },
  }),
  esbuild.build({ ...common, sourcemap: false, platform: 'node', format: 'cjs', loader: {}, entryPoints: { deps: 'src/main/deps.js' }, outdir: 'dist/vendor' }),
  cp('node_modules/esbuild-wasm', 'dist/vendor/esbuild', { recursive: true, filter: (f) => !/\.d\.ts$|browser|[/\\]esm$/.test(f) }),
  cp('src/app/index.html', 'dist/index.html'),
  cp('assets/logo.svg', 'dist/logo.svg'),
]);

// Zap bundles modules with esbuild's WebAssembly build. Run it with Zap's own executable, because
// people's Macs may not have Node, and macOS can block extra programs inside an app that isn't notarized.
const file = 'dist/vendor/esbuild/lib/main.js';
let code = await readFile(file, 'utf8');
for (const [from, to] of [
  ['return ["node", [path2.join(__dirname, "..", "bin", "esbuild")]];', 'return [process.execPath, [path2.join(__dirname, "..", "bin", "esbuild")]];'],
  ['    cwd: defaultWD\n', '    cwd: defaultWD,\n    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }\n'],
]) {
  if (!code.includes(from)) throw new Error('esbuild-wasm has changed; update the patch in scripts/build.mjs');
  code = code.replace(from, to);
}
await writeFile(file, code);
