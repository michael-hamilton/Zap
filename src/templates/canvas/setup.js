__zap.template({
  canvas: true,
  setup(z) {
    z.context('ctx', '2d');
    z.context('gl', 'webgl2');
  },
});
