// Hooks, render, css and useLoop are ready to use.

css`
  main { height: 100%; display: grid; place-items: center; }
  svg { width: min(72vw, 72vh); overflow: visible; }
  footer { position: fixed; bottom: 20px; display: flex; gap: 24px; }
  input { accent-color: #f7df1e; vertical-align: middle; }
`;

function Slider({ label, value, onChange, min, max }) {
  return (
    <label>
      {label}{' '}
      <input
        type="range" min={min} max={max} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function App() {
  const [petals, setPetals] = useState(7);
  const [layers, setLayers] = useState(14);
  const [time, setTime] = useState(0);
  useLoop((t) => setTime(t));

  return (
    <main>
      <svg viewBox="-110 -110 220 220">
        {Array.from({ length: layers }, (_, i) => {
          const size = 100 * (1 - i / layers);
          return (
            <path
              key={i}
              d={flower(petals, size, time * 0.6 + i * 0.25)}
              fill="none"
              stroke={`hsl(${50 - i * 3} 95% ${62 - i * 2}%)`}
              strokeWidth="1.2"
            />
          );
        })}
      </svg>
      <footer>
        <Slider label="Petals" value={petals} onChange={setPetals} min={2} max={16} />
        <Slider label="Layers" value={layers} onChange={setLayers} min={1} max={30} />
      </footer>
    </main>
  );
}

function flower(petals, size, phase) {
  let d = '';
  for (let i = 0; i <= 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const r = size * (0.72 + 0.28 * Math.sin(a * petals + phase * 2));
    const x = Math.cos(a + phase * 0.2) * r;
    const y = Math.sin(a + phase * 0.2) * r;
    d += `${i ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

render(<App />);
