import type { DeepTemplate } from '../../template.ts';

// A town from the air: avenues with cars on them, side streets, roofs, a park here and there.
export default {
  name: 'streets',
  unit: [15, 15],
  glsl: /* glsl */ `
float T_streets(Ctx c) {
  const float S = 6.0;
  vec2 id = floor(c.r / S), p = c.r - id * S, lo = vec2(0.0), hi = vec2(S), k = id + c.salt, block = k;
  vec2 e = min(p, S - p);
  float road = min(e.x, e.y) - 0.34, alley = 9.0;
  // Blocks are cut in two, and in two again, until they are the size of a house.
  for (int i = 0; i < 6; i++) {
    int a = hi.x - lo.x > hi.y - lo.y ? 0 : 1;
    if (hi[a] - lo[a] < 0.8) break;
    float at = mix(lo[a], hi[a], 0.36 + 0.28 * h21(k + 5.3));
    float d = abs(p[a] - at);
    if (i < 3) road = min(road, d - 0.15); else alley = min(alley, d - 0.035);
    bool beyond = p[a] > at;
    if (beyond) lo[a] = at; else hi[a] = at;
    k = k * 1.7 + (beyond ? 11.3 : 29.1) + float(a);
    if (i == 2) block = k;
  }
  if (road < 0.0) {
    // Along the avenues: a broken line down the middle, and traffic on both sides of it.
    vec2 q = e.x < e.y ? vec2(p.x < 1.0 ? p.x : p.x - S, p.y) : vec2(p.y < 1.0 ? p.y : p.y - S, p.x);
    float dash = stroke(abs(q.x), 0.02, c.px) * step(0.5, fract(q.y * 2.5));
    vec2 lane = vec2(abs(abs(q.x) - 0.17), fract(q.y * 1.6) - 0.5);
    float car = step(0.55, h21(vec2(floor(q.y * 1.6), sign(q.x)) + id * 3.1 + c.salt)) * step(lane.x, 0.055) * step(abs(lane.y), 0.17);
    return mix(mix(-0.8, 0.5, dash), 0.9, car) * step(min(e.x, e.y), 0.34) - 0.7 * step(0.34, min(e.x, e.y));
  }
  if (h21(block + 3.0) < 0.17) {
    hue = 0.9;
    return (vnoise(p * 5.0 + c.salt) - 0.5) * 1.5 - 0.2;   // trees
  }
  if (alley < 0.0) return -0.45;
  // A gable roof: one side in the light.
  vec2 size = hi - lo, m = p - 0.5 * (lo + hi);
  float side = size.x > size.y ? m.y : m.x;
  float ridge = stroke(abs(side), 0.02, c.px);
  hue = h21(k + 7.0) * 1.4 - 0.9;
  return 0.35 + 0.35 * (h21(k + 9.0) - 0.5) + 0.22 * sign(side) - 0.25 * ridge;
}`,
} satisfies DeepTemplate;
