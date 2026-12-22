import type { DeepTemplate } from '../../template.ts';

// Piano keys, octave after octave, one keyboard above the other.
export default {
  name: 'piano',
  unit: [11, 11],
  glsl: /* glsl */ `
float T_piano(Ctx c) {
  const float H = 3.4;
  float row = floor(c.a.y / H), y = c.a.y - row * H, x = c.a.x * 1.7 + h11(row + c.salt.x) * 7.0;
  if (y < 0.28) { hue = 0.9; return y < 0.22 ? -0.75 : 0.3; }                  // the case, and the felt
  float i = floor(x), f = x - i, note = mod(i, 7.0);
  bool pressed = h21(vec2(i, row) + c.salt) < 0.12;
  // Black keys sit on the joints, but not between E and F, nor between B and C.
  float j = floor(x + 0.5), joint = mod(j, 7.0), g = abs(x - j);
  if (joint != 0.0 && joint != 3.0 && g < 0.3 && y < 2.1) {
    float gloss = stroke(g, 0.12, c.px * 1.7) * step(y, 1.9);
    hue = 0.0;
    return g > 0.27 || y > 2.05 ? -1.0 : mix(-0.85, -0.45, gloss);
  }
  float v = pressed ? 0.15 : 0.7;
  v -= 0.35 * smoothstep(3.1, 3.4, y) + 0.3 * smoothstep(0.7, 0.28, y);
  hue = pressed ? 0.9 : -0.2 + 0.06 * note;
  return mix(v, -0.9, stroke(min(f, 1.0 - f), 0.035, c.px * 1.7));
}`,
} satisfies DeepTemplate;
