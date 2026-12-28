// setup() runs once, draw() runs every frame.
// p5's functions are all available without a prefix.

const count = 900;
const dots = [];

function setup() {
  createCanvas(windowWidth, windowHeight);
  background(0);
  for (let i = 0; i < count; i++) {
    dots.push({ x: random(width), y: random(height), warm: random() < 0.7 });
  }
}

function draw() {
  background(0, 14);
  strokeWeight(1.5);

  for (const p of dots) {
    const angle = noise(p.x * 0.003, p.y * 0.003, frameCount * 0.004) * TAU * 2.5;
    const x = p.x + cos(angle) * 2.4;
    const y = p.y + sin(angle) * 2.4;

    if (p.warm) stroke(247, 223, 30);
    else stroke(255, 110, 60);
    line(p.x, p.y, x, y);

    p.x = x;
    p.y = y;
    if (x < 0 || x > width || y < 0 || y > height || random() < 0.004) {
      p.x = random(width);
      p.y = random(height);
    }
  }
}
