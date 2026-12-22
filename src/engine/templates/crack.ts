import type { Template } from '../template.ts';

// Craquelure: plates separated by cracks, with hairlines inside some plates.
export default {
  name: 'crack',
  when: '(0.45 * f_flat + 0.15) * f_gray * (1.0 - f_sky) * (1.0 - f_blue)',
  unit: [14, 22],
  gain: 2.0,
  glsl: /* glsl */ `
float T_crack(Ctx c) {
  vec2 u = c.r + c.salt;
  vec2 w = u + (vec2(vnoise(u * 1.7), vnoise(u * 1.7 + 5.0)) - 0.5) * 0.5;   // wobbly edges
  vec3 a = voro(w);
  float big = stroke(a.x, 0.65 * c.w, c.px);
  const float K = 2.7;
  vec3 b = voroFast(w * K + 13.0);
  float hairline = stroke(b.x * 0.5, 0.3 * c.w * K, c.px * K) * step(0.5, a.z);
  return c.ground * (0.1 + (a.z - 0.5) * 0.2 - big - hairline * 0.45);
}`,
} satisfies Template;
