// The GLSL below runs once forevery pixel, every frame.
// Pass your own values in at the bottom and read them by name.

shader(`
mat2 rot(float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)); }

float map(vec3 p) {
  p.xy *= rot(p.z * 0.12);
  float gyroid = dot(sin(p * 1.6), cos(p.zxy * 1.6));
  return max(abs(gyroid) - 0.08, 0.9 - length(p.xy)) * 0.45;
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - resolution) / resolution.y;
  vec3 pos = vec3(0.0, 0.0, time * speed);
  vec3 dir = normalize(vec3(uv, 1.2));

  float dist = 0.0, glow = 0.0;
  for (int i = 0; i < 70; i++) {
    float d = map(pos + dir * dist);
    glow += 0.012 / (0.02 + abs(d));
    dist += max(d, 0.006);
    if (d < 0.001 || dist > 14.0) break;
  }

  vec3 color = tint * glow * 0.09;
  color += vec3(0.1, 0.3, 0.9) * exp(-abs(dist - 5.0)) * 0.4;
  color *= exp(-dist * 0.12);
  fragColor = vec4(pow(color, vec3(0.8)), 1.0);
}
`, {
  speed: 0.8,
  tint: [1.0, 0.75, 0.15],
});
