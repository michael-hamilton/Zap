__zap.template({
  canvas: true,
  setup(z) {
    const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform float time;
uniform vec2 resolution;
uniform vec3 mouse;
uniform int frame;
uniform sampler2D prev;
out vec4 fragColor;
#define iTime time
#define iResolution vec3(resolution, 1.0)
#define iMouse vec4(mouse.xy * mouse.z, mouse.z, 0.0)
#define iFrame frame
#define iChannel0 prev
#define texture2D texture
`;
    const VERT = `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
}`;
    let gl, current = null, warm = null;

    const glslType = (v) => {
      if (typeof v === 'number') return 'float';
      if (typeof v === 'boolean') return 'bool';
      if (v?.length >= 2 && v.length <= 4) return `vec${v.length}`;
      return null;
    };

    function compile(type, text) {
      const s = gl.createShader(type);
      gl.shaderSource(s, text); gl.compileShader(s);
      return s;
    }

    // Shader text normally sits in the sketch as a template literal, so a line in it is a line in the editor.
    function shaderError(log, source, headLines) {
      const found = [...log.matchAll(/ERROR: \d+:(\d+): (.*)/g)].map((m) => ({ line: +m[1] - headLines, text: m[2].replace(/\0/g, '').trim() }));
      const at = z.code.replace(/\r/g, '').indexOf(source);
      const first = found[0], offset = at < 0 ? null : z.code.slice(0, at).split('\n').length - 1;
      const e = new Error(first ? first.text : log.replace(/\0/g, '').trim());
      e.name = 'Shader error';
      e.stack = offset !== null && first?.line > 0 ? `main.js:${first.line + offset}:1` : '';
      return e;
    }

    function target(w, h) {
      const tex = gl.createTexture(), fbo = gl.createFramebuffer(), half = gl.getExtension('EXT_color_buffer_float');
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, w, h);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo };
    }

    function shader(source, uniforms = {}) {
      if (Array.isArray(source)) { source = source.raw[0]; uniforms = {}; } // shader`...`
      if (typeof source !== 'string') throw new Error('shader() needs GLSL code as text');
      gl ??= canvas.getContext('webgl2', { antialias: false, alpha: false });
      if (!gl) throw new Error('WebGL 2 is not available.');

      const evaluate = (t) => Object.entries(uniforms).map(([k, v]) => [k, typeof v === 'function' ? v(t) : v]);
      let head = '';
      if (!/^\s*#version/.test(source)) {
        head = HEAD;
        for (const [name, v] of evaluate(z.startTime)) {
          const type = glslType(v);
          if (!type) throw new Error(`The uniform “${name}” must be a number, true or false, or a list of 2 to 4 numbers.`);
          if (!new RegExp(`uniform\\s+\\w+\\s+${name}\\b`).test(source)) head += `uniform ${type} ${name};\n`;
        }
      }
      const body = head ? source.replace(/\bgl_FragColor\b/g, 'fragColor') : source;
      const tail = head && /\bmainImage\s*\(/.test(source) && !/void\s+main\s*\(/.test(source) ? '\nvoid main() { mainImage(fragColor, gl_FragCoord.xy); fragColor.a = 1.0; }' : '';

      const program = gl.createProgram();
      const frag = compile(gl.FRAGMENT_SHADER, head + body + tail);
      gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT)); gl.attachShader(program, frag);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw shaderError(gl.getShaderInfoLog(frag) || gl.getProgramInfoLog(program) || 'The shader could not be compiled.', source, head.split('\n').length - 1);

      const at = (n) => gl.getUniformLocation(program, n);
      const spots = { time: at('time'), resolution: at('resolution'), mouse: at('mouse'), frame: at('frame'), prev: at('prev') };
      const started = current !== null;
      current = { program, spots, evaluate, own: Object.fromEntries(Object.keys(uniforms).map((k) => [k, at(k)])), targets: null, frame: 0 };
      if (!started) z.loop(draw);
    }

    function draw(t) {
      const c = current, { spots } = c, w = canvas.width, h = canvas.height;
      gl.viewport(0, 0, w, h);
      gl.useProgram(c.program);
      gl.uniform1f(spots.time, t);
      gl.uniform2f(spots.resolution, w, h);
      gl.uniform3f(spots.mouse, z.mouse.x, h - z.mouse.y, z.mouse.down ? 1 : 0);
      gl.uniform1i(spots.frame, c.frame);
      for (const [name, v] of c.evaluate(t)) {
        if (c.own[name] === null) continue;
        if (typeof v === 'boolean') gl.uniform1i(c.own[name], v ? 1 : 0);
        else if (typeof v === 'number') gl.uniform1f(c.own[name], v);
        else gl[`uniform${v.length}fv`](c.own[name], v);
      }
      // Shaders that read prev draw into a texture first, so the next frame can look at it.
      if (spots.prev !== null) {
        if (c.targets?.w !== w || c.targets?.h !== h) c.targets = { w, h, pair: [target(w, h), target(w, h)] };
        const [to, from] = c.frame % 2 ? c.targets.pair : [...c.targets.pair].reverse();
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, from.tex);
        gl.uniform1i(spots.prev, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        warm ??= (() => {
          const p = gl.createProgram();
          gl.attachShader(p, compile(gl.VERTEX_SHADER, VERT));
          gl.attachShader(p, compile(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform sampler2D s; out vec4 c; void main() { c = vec4(texelFetch(s, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }'));
          gl.linkProgram(p);
          return p;
        })();
        gl.useProgram(warm);
        gl.bindTexture(gl.TEXTURE_2D, to.tex);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      c.frame++;
    }

    z.global('shader', () => shader);
  },
});
