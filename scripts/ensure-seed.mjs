import { access } from 'node:fs/promises';
// seed/ isn't in the source, so fetch it the first time.
await access('seed/registry.json').catch(() => import('./seed.mjs'));
