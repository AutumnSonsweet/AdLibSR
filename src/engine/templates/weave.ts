import type { Template } from '../template.ts';

// Plain-weave cloth: warp and weft threads going over and under each other.
// Goes for blocks of saturated colour: awnings, banners, clothes.
export default {
  name: 'weave',
  when: { sat: 0.7, warm: 0.15, flat: 0.12, text: 0.25 },
  unit: [10, 14],
  gain: 1.2,
  glsl: /* glsl */ `
float T_weave(Ctx c) {
  vec2 u = c.r;
  vec2 id = floor(u), f = fract(u) - 0.5;
  bool across = mod(id.x + id.y, 2.0) > 0.5;       // which thread is on top in this cell
  vec2 g = across ? f : f.yx;
  vec2 along = across ? u : u.yx;
  float body = cos(g.y * 3.14159) * (0.75 + 0.25 * cos(g.x * 3.14159));   // round thread, dipping at both ends
  float gap = stroke(0.5 - abs(g.y), 0.5 * c.w, c.px);                    // the dark slit between two threads
  float fibre = vnoise(vec2(along.x * 0.8, along.y * 6.0) + c.salt) - 0.5;
  return (body - 0.6) * 1.6 + fibre * 0.5 - gap * 0.6;
}`,
} satisfies Template;
