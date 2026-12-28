__zap.template({
  loop: false, // p5 has its own loop()
  expose: ['preload', 'setup', 'draw', 'mousePressed', 'mouseReleased', 'mouseClicked', 'doubleClicked', 'mouseMoved', 'mouseDragged', 'mouseWheel', 'keyPressed', 'keyReleased', 'keyTyped', 'touchStarted', 'touchMoved', 'touchEnded', 'windowResized', 'deviceMoved', 'deviceTurned', 'deviceShaken'],
  async setup(z) {
    if (document.readyState !== 'complete') await new Promise((done) => addEventListener('load', done, { once: true }));
    const { default: p5 } = await import('p5');
    z.global('p5', () => p5);
    this.p5 = p5;
    await z.nextFrame();
  },
  async run(z) {
    const { p5 } = this;
    if (!p5.instance && (window.setup || window.draw)) new p5();
    // Wait for the first frame, but not forever: setup() may be loading something large.
    for (let i = 0; i < 120 && !z.failed && !(p5.instance?.frameCount > 0); i++) await z.nextFrame();
  },
});
