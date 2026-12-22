import type { Template } from '../template.ts';

// Print halftone: a rotated dot screen, the dots larger where the image is darker.
// Goes for flat saturated colour: posters and sign boards turn out to be printed.
export default {
  name: 'halftone',
  when: { sat: 0.5, bright: 0.08, text: 0.25 },
  unit: [9, 12], // dot pitch
  gain: 1.5,
  glsl: /* glsl */ `
float T_halftone(Ctx c) {
  vec2 u = rot(0.26 + c.rnd.x * 1.05) * c.r;
  float r = length(fract(u) - 0.5);
  float dotInk = stroke(r, mix(0.36, 0.2, c.luma), c.px);
  return 0.35 - dotInk;
}`,
} satisfies Template;
