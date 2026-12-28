__zap.template({
  canvas: true,
  async setup(z) {
    const THREE = await import('three');
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    z.global('THREE', () => THREE);

    const make = {
      renderer: () => {
        const r = new THREE.WebGLRenderer({ canvas: z.canvas, antialias: true });
        r.setPixelRatio(1); // the canvas is already sized in real screen pixels
        r.setSize(z.canvas.width, z.canvas.height, false);
        r.shadowMap.enabled = true;
        return r;
      },
      scene: () => new THREE.Scene(),
      camera: () => {
        const c = new THREE.PerspectiveCamera(50, z.canvas.width / z.canvas.height, 0.1, 1000);
        c.position.z = 5;
        return c;
      },
      controls: () => {
        const c = new OrbitControls(z.read('camera'), z.canvas);
        c.enableDamping = true;
        return c;
      },
    };
    // Made on first use, so sketches that build their own renderer are left alone.
    this.made = {};
    for (const [name, create] of Object.entries(make)) z.global(name, () => (this.made[name] ??= create()));
  },
  resized() {
    const { renderer, camera } = this.made, { width, height } = __zap.canvas;
    renderer?.setSize(width, height, false);
    if (camera) { camera.aspect = width / height; camera.updateProjectionMatrix(); }
  },
  run(z) {
    // Something was added to the scene but nothing animates it, so draw it anyway.
    if (!z.running && this.made.scene?.children.length) z.loop(() => {});
  },
  afterFrame() {
    // Only draw for sketches that use Zap's scene. read() finds the sketch's own camera or scene if it made one.
    if (!this.made.scene && !this.made.renderer) return;
    this.made.controls?.update();
    __zap.read('renderer').render(__zap.read('scene'), __zap.read('camera'));
  },
});
