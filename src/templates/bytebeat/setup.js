__zap.template({
  canvas: true,
  setup(z) {
    const W = 256, H = 128;
    const wave = new Float32Array(1024);
    let player = null, level = 0;

    function bytebeat(fn, { rate = 8000, float = false, volume = 0.3 } = {}) {
      if (typeof fn !== 'function') throw new Error('bytebeat() needs a function, e.g. bytebeat((t) => t & (t >> 8))');
      if (!(rate >= 3000 && rate <= 96000)) throw new Error('rate must be between 3000 and 96000');
      player?.stop();
      const audio = new AudioContext({ sampleRate: rate, latencyHint: 'playback' });
      const gain = audio.createGain();
      gain.gain.value = volume;
      gain.connect(audio.destination);

      const first = Math.floor(z.startTime * rate);
      const history = new Float32Array(W * H * 2), raw = new Uint8Array(W * H * 2);
      let n = first, when = null;
      const sample = float
        ? (v) => Math.max(-1, Math.min(1, +v || 0))
        : (v) => ((v & 255) - 128) / 128;

      // Samples are worked out a little ahead of time, in the page itself, so the formula can use anything in the sketch.
      function fill() {
        when ??= audio.currentTime + 0.06;
        if (when < audio.currentTime) when = audio.currentTime + 0.03;
        while (when < audio.currentTime + 0.2) {
          const count = Math.ceil(rate * 0.04), buffer = audio.createBuffer(2, count, rate);
          const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
          for (let i = 0; i < count; i++, n++) {
            const v = fn(n), pair = Array.isArray(v);
            left[i] = sample(pair ? v[0] : v);
            right[i] = pair ? sample(v[1]) : left[i];
            const at = n % history.length;
            history[at] = (left[i] + right[i]) / 2;
            raw[at] = (history[at] + 1) * 127.5;
          }
          const node = audio.createBufferSource();
          node.buffer = buffer;
          node.connect(gain);
          node.start(when);
          when += count / rate;
        }
      }
      fill();
      const timer = setInterval(() => (z.failed ? stop() : fill()), 40);
      const stop = () => { clearInterval(timer); audio.close(); };
      player = {
        stop, history, raw, first,
        heard: () => Math.max(first, Math.floor(n - (when - audio.currentTime) * rate)),
      };
    }

    z.global('bytebeat', () => bytebeat);
    z.global('wave', () => { listen(); return wave; });
    z.global('level', () => { listen(); return level; });

    // Copies the samples being heard right now into wave.
    function listen() {
      if (!player) return;
      const end = player.heard();
      let sum = 0;
      for (let i = 0; i < wave.length; i++) {
        const at = end - wave.length + i;
        const v = at < player.first ? 0 : player.history[at % player.history.length];
        wave[i] = v; sum += v * v;
      }
      level = Math.sqrt(sum / wave.length);
    }

    // The picture you get when the sketch doesn't draw its own: one pixel per sample, 256 to a row.
    this.picture = () => {
      size(W, H);
      const ctx = canvas.getContext('2d'), image = ctx.createImageData(W, H), px = new Uint32Array(image.data.buffer);
      px.fill(0xff000000);
      let drawn = null;
      z.loop(() => {
        if (!player) return;
        const now = player.heard();
        for (let i = Math.max(drawn ?? player.first, now - W * H); i < now; i++) {
          const v = player.raw[i % player.raw.length];
          px[i % (W * H)] = 0xff000000 | (((v * 30) / 255) << 16) | (((v * 223) / 255) << 8) | ((v * 247) / 255);
        }
        drawn = now;
        ctx.putImageData(image, 0, 0);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, (Math.floor(now / W) + 1) % H, W, 1);
      });
    };
    z.global('ctx', () => canvas.getContext('2d'));
    this.playing = () => !!player;
  },
  run(z) { if (this.playing() && !z.running) this.picture(); },
});
