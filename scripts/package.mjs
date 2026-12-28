// Builds release/Zap-<arch>.zip. Usage: node scripts/package.mjs [arm64|x64]
// On a Mac it signs with codesign. Elsewhere set RCODESIGN to the rcodesign binary.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const arch = process.argv[2] ?? 'arm64';
const [dir] = await packager({
  dir: '.', out: 'release', overwrite: true, platform: 'darwin', arch, name: 'Zap',
  appBundleId: 'app.zap.sandbox', appCategoryType: 'public.app-category.developer-tools', icon: 'assets/icon.icns',
  asar: true, electronLanguages: ['en'], appCopyright: '',
  // Only what runs: the bundled interface, the main process and the templates.
  ignore: (f) => f !== '' && !/^\/(package\.json|dist(\/|$)|src$|src\/(main|runtime|templates)(\/|$))/.test(f),
  prune: false,
  extraResource: ['seed'],
});
const bundle = path.join(dir, 'Zap.app');
const run = (cmd, args, options) => execFileSync(cmd, args, { stdio: 'inherit', ...options });
if (process.platform === 'darwin') run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
else run(process.env.RCODESIGN ?? 'rcodesign', ['sign', bundle]);
const zip = `Zap-${arch}.zip`;
run('rm', ['-f', path.join('release', zip)]);
run('zip', ['-qry9', path.resolve('release', zip), 'Zap.app'], { cwd: dir });
