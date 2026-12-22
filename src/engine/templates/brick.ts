import type { Template } from '../template.ts';

// Running-bond brickwork: staggered courses, mortar joints, each brick its own shade.
export default {
  name: 'brick',
  when: '(0.45 * f_warm + 0.3 * f_gray) * (0.4 + 0.6 * f_flat) * (1.0 - f_sky) * (1.0 - f_blue) * (1.0 - f_dark)',
  unit: [11, 16], // course height
  gain: 1.8,
  glsl: /* glsl */ `
float T_brick(Ctx c) {
  const float LEN = 2.3;                                  // brick length in course heights
  vec2 u = c.r;
  float row = floor(u.y);
  float x = u.x / LEN + mod(row, 2.0) * 0.5 + h21(vec2(row, 3.0) + c.salt) * 0.15;
  vec2 f = vec2(fract(x) * LEN, fract(u.y));
  float w = 0.6 * c.w;
  float joint = max(stroke(min(f.x, LEN - f.x), w, c.px), stroke(min(f.y, 1.0 - f.y), w, c.px));
  float shade = h21(vec2(floor(x), row) + c.salt) - 0.5;
  float pit = vnoise(u * 3.0 + c.salt) - 0.5;
  // Mortar is lighter than the brick about as often as it is darker.
  return mix(shade * 0.5 + pit * 0.35 + 0.08, c.rnd.y > 0.55 ? 0.9 : -0.9, joint);
}`,
} satisfies Template;
