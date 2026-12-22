import type { DeepTemplate } from '../../template.ts';

// Fish scales: rows of round plates, each lying on the two below it.
export default {
  name: 'scales',
  unit: [11, 11],
  glsl: /* glsl */ `
float T_scales(Ctx c) {
  vec2 u = c.r * vec2(1.0, 2.0);
  float v = -1.0, row = floor(u.y);
  for (int j = 2; j >= -2; j--) {
    float r = row + float(j), shift = mod(r, 2.0) * 0.5;
    float i = floor(u.x + shift);
    vec2 p = vec2(fract(u.x + shift) - 0.5, (u.y - r) * 0.5);
    float d = length(p) - 0.56;
    if (d > 0.0) continue;
    float one = h21(vec2(i, r) + c.salt);
    float rays = 0.12 * sin(atan(p.x, p.y + 0.15) * 26.0) * smoothstep(0.1, 0.4, length(p));
    v = (one - 0.5) * 0.5 + 0.75 * p.y / 0.56 - 0.15 + rays;
    v = mix(v, 0.95, stroke(abs(d + 0.045), 0.022, c.px));
    v = mix(v, -1.0, stroke(abs(d), 0.022, c.px));
    hue = one * 1.6 - 0.8;
  }
  return v;
}`,
} satisfies DeepTemplate;
