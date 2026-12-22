import type { Template } from '../template.ts';

/** Coherence at which grains start to draw out into fibres, and are all fibres. */
const FIBRE_FROM = 0.2;
const FIBRE_FULL = 0.55;

// Fine film grain. The quiet default for flat areas, and the only thing skin gets. Where the
// surface runs one way (fur, grass, wood) the grains draw out along it into short fibres: sparse
// convolution noise (Lewis 1989; oriented by the local flow, as in Lagae et al. 2009), one stroke
// of random strength at a random spot of every cell.
export default {
  name: 'grain',
  when: { flat: 0.5, any: 0.15, quiet: 1.0, dark: 0.2, text: 0.15 },
  unit: [2.2, 3],
  aperiodic: true,
  gain: 0.9,
  fallback: true,
  natural: true,
  glsl: /* glsl */ `
float T_grain(Ctx c) {
  vec2 u = c.r + c.salt;
  float fibre = smoothstep(${FIBRE_FROM}, ${FIBRE_FULL}, c.coh);
  float g = 0.0, f = 0.0;
  if (fibre < 1.0) g = (vnoise(u) * 0.6 + vnoise(u * 2.3 + 11.0) * 0.4 - 0.5) * 2.4;
  if (fibre > 0.0) {
    // Across a stroke 0.2 units, along it up to twice that: the 3x3 cells around reach past
    // where the longest one has faded. One hash a cell: where its stroke is, and how strong.
    float len = 1.0 + fibre;
    vec2 across = vec2(-c.flow.y, c.flow.x), cell = floor(u);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 k = cell + vec2(i, j);
      uint h = hash2u(ivec2(k) + 31);
      vec2 d = u - k - vec2(float(h & 1023U), float((h >> 10) & 1023U)) / 1024.0;
      float a = dot(d, c.flow) / len, b = dot(d, across);
      f += (float(h >> 20) / 4096.0 - 0.5) * exp(-11.0 * (a * a + b * b));
    }
    // The same spread as the grain, however long the strokes.
    f *= 3.4 / sqrt(len);
  }
  return mix(g, f, fibre);
}`,
} satisfies Template;
