// Draws assets/icon.icns from the logo geometry. Needs rsvg-convert.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// macOS icon grid: an 824px continuous-corner tile centred on a 1024px canvas.
const c = 512, r = 412, n = 5, pts = [];
for (let i = 0; i < 720; i++) {
  const a = (i / 720) * Math.PI * 2, x = Math.cos(a), y = Math.sin(a);
  pts.push([c + r * Math.sign(x) * Math.abs(x) ** (2 / n), c + r * Math.sign(y) * Math.abs(y) ** (2 / n)].map((v) => v.toFixed(1)).join(' '));
}
const s = 824 / 630;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><filter id="s" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="10" flood-opacity=".3"/></filter></defs>
<path filter="url(#s)" fill="#f7df1e" d="M${pts.join('L')}Z"/>
<path transform="translate(${100 - 30} ${100 - 14}) scale(${s})" d="M382 118 H558 L486 286 H590 L300 590 L368 388 H262 Z"/></svg>`;
writeFileSync('assets/icon.svg', svg);

const png = (px) => execFileSync('rsvg-convert', ['-w', String(px), '-h', String(px), 'assets/icon.svg'], { maxBuffer: 1 << 26 });
const entries = [['icp4', 16], ['icp5', 32], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
const parts = entries.map(([type, px]) => {
  const data = png(px), head = Buffer.alloc(8);
  head.write(type, 0, 'latin1'); head.writeUInt32BE(data.length + 8, 4);
  return Buffer.concat([head, data]);
});
const body = Buffer.concat(parts), head = Buffer.alloc(8);
head.write('icns', 0, 'latin1'); head.writeUInt32BE(body.length + 8, 4);
writeFileSync('assets/icon.icns', Buffer.concat([head, body]));
writeFileSync('assets/icon.png', png(1024));
