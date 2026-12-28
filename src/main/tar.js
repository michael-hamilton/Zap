// Reads the .tgz files npm publishes. Only regular files are returned.
const { gunzipSync } = require('node:zlib');

function untar(tgz) {
  const buf = gunzipSync(tgz), files = [];
  const str = (at, len) => { const s = buf.subarray(at, at + len), end = s.indexOf(0); return s.subarray(0, end < 0 ? len : end).toString('utf8'); };
  let at = 0, longName = null;
  while (at + 512 <= buf.length && buf[at] !== 0) {
    const size = parseInt(str(at + 124, 12).trim() || '0', 8), type = String.fromCharCode(buf[at + 156] || 48);
    const body = buf.subarray(at + 512, at + 512 + size);
    if (type === 'x') { const m = body.toString('utf8').match(/(?:^|\n)\d+ path=([^\n]+)/); if (m) longName = m[1]; }
    else if (type === 'L') longName = body.toString('utf8').replace(/\0+$/, '');
    else {
      if (type === '0') {
        const prefix = str(at + 257, 5) === 'ustar' ? str(at + 345, 155) : '';
        files.push({ name: longName ?? (prefix ? `${prefix}/${str(at, 100)}` : str(at, 100)), body });
      }
      longName = null;
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
module.exports = { untar };
