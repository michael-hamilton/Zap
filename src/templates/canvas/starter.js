// Change anything here and the output follows.
// ctx draws in 2D. Swap it for gl if you want WebGL.

const rings = 48;
const dots = 26;

loop((t) => {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f7df1e';

  for (let i = rings; i > 0; i--) {
    const depth = (i - (t * 4) % 1) / rings;
    const radius = (0.05 * width) / depth;
    const cx = width / 2 + Math.sin(t + depth * 5) * width * 0.16;
    const cy = height / 2 + Math.cos(t * 0.7 + depth * 4) * height * 0.16;
    const twist = t * 0.3 + depth * 6;

    ctx.globalAlpha = (1 - depth) ** 2;
    for (let j = 0; j < dots; j++) {
      const angle = (j / dots) * Math.PI * 2 + twist;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const s = (0.0022 * width) / depth;
      ctx.fillRect(x, y, s, s);
    }
  }
  ctx.globalAlpha = 1;
});
