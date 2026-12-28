__zap.template({
  fluid: true,
  async setup(z) {
    const React = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    z.global('React', () => React.default);
    for (const [name, value] of Object.entries(React)) if (/^(use$|use[A-Z]|memo$|createContext$|forwardRef$|Fragment$|Suspense$|startTransition$|lazy$)/.test(name)) z.global(name, () => value);

    let root = null, host = null;
    z.global('render', () => (element) => {
      if (!host) {
        host = document.createElement('div');
        host.id = 'root';
        host.style.cssText = 'height:100%;overflow:auto';
        document.body.append(host);
        root = createRoot(host);
      }
      flushSync(() => root.render(element));
    });
    z.global('css', () => (parts, ...values) => {
      const style = document.createElement('style');
      style.textContent = String.raw({ raw: parts.raw ?? [parts] }, ...values);
      document.head.append(style);
    });

    // One clock forevery component, continuing across live edits like loop() does.
    const t0 = performance.now();
    z.global('useLoop', () => (fn) => {
      const latest = React.useRef(fn);
      latest.current = fn;
      React.useEffect(() => {
        let id, last = null, frame = 0;
        const step = () => {
          id = requestAnimationFrame(step);
          const now = performance.now(), dt = last === null ? 0 : Math.min((now - last) / 1000, 0.1);
          last = now;
          latest.current(z.startTime + (now - t0) / 1000, dt, frame++);
        };
        id = requestAnimationFrame(step);
        return () => cancelAnimationFrame(id);
      }, []);
    });
  },
});
