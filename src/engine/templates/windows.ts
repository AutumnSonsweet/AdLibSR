import type { Template } from '../template.ts';

// A facade seen from far away: rows of small windows, some with the light on.
// Lines up with the dominant direction of the region (the building's own edges).
export default {
  name: 'windows',
  when: '(f_dir * (0.55 * f_gray + 0.3 * f_blue) + 0.12 * f_gray * f_dark) * (1.0 - f_sky)',
  unit: [13, 18],
  gain: 1.6,
  glsl: /* glsl */ `
float T_windows(Ctx c) {
  vec2 u = c.r * vec2(1.0, 0.75);                       // cells a third taller than wide
  vec2 id = floor(u), f = fract(u);
  float box = sdBox(f, vec2(0.5), vec2(0.3, 0.34));     // negative inside the window
  float lit = step(0.62, h21(id + c.salt));
  float pane = mix(-0.5, 0.8, lit) + (h21(id + c.salt + 3.0) - 0.5) * 0.3;
  float bars = max(stroke(abs(f.x - 0.5), 0.5 * c.w, c.px), stroke(abs(f.y - 0.42), 0.5 * c.w, c.px));
  float v = box < 0.0 ? mix(pane, -0.8, bars) : 0.1;
  return mix(v, -0.9, stroke(abs(box), 0.6 * c.w, c.px));
}`,
} satisfies Template;
