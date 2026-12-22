// The stroke field the compositor redraws unresolved lettering with: a network
// of strokes on a square lattice, horizontals and verticals joined the way the
// strokes of dense characters are, with the odd slanted stroke and dot. Which
// strokes go where depends only on the seed, so "once more" rewrites every sign.
// Inside a mosaic the field is one pseudo-character per block instead.
// Needs the hashes from lib.ts.
import { GLYPHS } from './glyphs.ts';

export const REDRAW =
  GLYPHS +
  /* glsl */ `
float redraw_link(vec2 k, float p) { return step(h21(k), p); }   // does a stroke cross this cell edge?

// Distance to the nearest stroke, in cells.
float redraw_net(vec2 u) {
  vec2 id = floor(u), f = fract(u) - 0.5;
  vec2 k = id * 2.0;                                              // cell edges live on the odd lattice points
  float R = redraw_link(k + vec2(1.0, 0.0), 0.56), L = redraw_link(k + vec2(-1.0, 0.0), 0.56);
  float T = redraw_link(k + vec2(0.0, 1.0), 0.40), B = redraw_link(k + vec2(0.0, -1.0), 0.40);
  float n = R + L + T + B;
  vec4 h = h24(k + 0.5);
  if (n == 0.0) return h.x > 0.6 ? length(f) + 0.04 : sdSeg(f, vec2(-0.2, 0.28), vec2(0.22, -0.3));   // a dot, or a short slash
  if (n == 2.0 && R != L && h.y > 0.55)                           // a corner drawn as one slanted stroke
    return sdSeg(f, vec2(R > 0.5 ? 0.5 : -0.5, 0.0), vec2(0.0, T > 0.5 ? 0.5 : -0.5));
  float d = 1e3;
  if (R > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.5, 0.0)));
  if (L > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(-0.5, 0.0)));
  if (T > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.0, 0.5)));
  if (B > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.0, -0.5)));
  return d;
}

// -1 on a stroke, rising to +1 a third of a cell away. p and pitch in low-res pixels.
float redrawField(vec2 p, float pitch) {
  return clamp(redraw_net(p / pitch) / 0.3, 0.0, 1.0) * 2.0 - 1.0;
}
`;
