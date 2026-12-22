import type { DeepTemplate } from '../../template.ts';

// Sheet music: staves with notes, beams and bar lines that nobody can play.
export default {
  name: 'score',
  unit: [10, 10],
  glsl: /* glsl */ `
float T_score(Ctx c) {
  const float H = 3.4, GAP = 0.25;                          // staff spacing, line spacing
  float row = floor(c.a.y / H), y = c.a.y - (row + 0.5) * H;
  vec2 s = vec2(row * 131.0, row * 17.0) + c.salt;
  float ink = 0.0, thin = max(0.02, 0.35 * c.w);
  float near = clamp(floor(y / GAP + 0.5), -2.0, 2.0);
  ink = stroke(abs(y - near * GAP), thin, c.px);
  // Two notes to a cell, often joined by a beam.
  float i = floor(c.a.x / 1.7), x = c.a.x - i * 1.7;
  vec2 k = vec2(i, 0.0) + s;
  float bar = mod(i, 3.0) < 0.5 ? stroke(abs(x - 0.02), thin * 1.6, c.px) * step(abs(y), 2.0 * GAP) : 0.0;
  ink = max(ink, bar);
  float p0 = floor(h21(k + 1.0) * 9.0) - 4.0, p1 = clamp(p0 + floor(h21(k + 2.0) * 5.0) - 2.0, -4.0, 4.0);
  bool up = p0 + p1 > 0.0, beam = h21(k + 3.0) < 0.6, rest = h21(k + 5.0) < 0.12;
  float way = up ? -1.0 : 1.0, stem = way * 0.85;
  for (int n = 0; n < 2 && !rest; n++) {
    vec2 at = vec2(n == 0 ? 0.48 : 1.2, (n == 0 ? p0 : p1) * GAP * 0.5);
    vec2 q = rot(0.35) * (vec2(x, y) - at);
    float head = (length(q / vec2(0.175, 0.125)) - 1.0) * 0.125;
    float sx = at.x + (up ? 0.15 : -0.15);
    float far = at.y + stem;
    ink = max(ink, stroke(head, 0.0, c.px));
    ink = max(ink, stroke(abs(x - sx), thin * 1.3, c.px) * step(min(at.y, far), y) * step(y, max(at.y, far)));
    if (!beam && h21(k + float(n) + 9.0) < 0.5) ink = max(ink, stroke(sdSeg(vec2(x, y), vec2(sx, far), vec2(sx + 0.2, far - way * 0.3)), 0.035, c.px));
  }
  if (beam && !rest) {
    float a = 0.48 + (up ? 0.15 : -0.15), b = 1.2 + (up ? 0.15 : -0.15);
    float yb = mix(p0, p1, (x - a) / (b - a)) * GAP * 0.5 + stem;
    ink = max(ink, stroke(abs(y - yb), 0.06, c.px) * step(a, x) * step(x, b));
  }
  if (rest) ink = max(ink, stroke(sdBox(vec2(x, y), vec2(0.85, 0.06), vec2(0.17, 0.06)), 0.0, c.px));
  hue = 0.4;
  return 0.45 - 1.4 * ink;
}`,
} satisfies DeepTemplate;
