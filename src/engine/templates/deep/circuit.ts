import type { DeepTemplate } from '../../template.ts';

// A circuit board: tracks that turn at 45 degrees, pads with holes, chips on their legs.
export default {
  name: 'circuit',
  unit: [12, 12],
  glsl: /* glsl */ `
float T_circuit(Ctx c) {
  vec2 id = floor(c.r), f = fract(c.r) - 0.5, s = c.salt;
  hue = -0.5;
  // A chip on some of the plots of four by four.
  vec2 plot = floor(c.r / 4.0), g = c.r - (plot + 0.5) * 4.0;
  float dice = h21(plot + s + 5.0);
  if (dice < 0.2) g = g.yx;
  if (dice < 0.45) {
    float body = sdBox(g, vec2(0.0), vec2(1.45, 0.8));
    if (body < 0.0) {
      float dot1 = length(g - vec2(-1.2, -0.52)) - 0.1;
      float print = step(abs(abs(g.y) - 0.17), 0.09) * step(abs(g.x), 0.9) * step(0.35, h21(floor(vec2(g.x * 9.0, g.y * 3.0 + 9.0)) + s));
      hue = 0.2;
      return -0.95 + 0.7 * print + 0.5 * stroke(dot1, 0.0, c.px) + 0.25 * stroke(abs(body + 0.06), 0.02, c.px);
    }
    if (abs(g.x) < 1.4 && abs(g.y) < 1.12) {
      hue = 0.9;
      return abs(fract(g.x * 2.5) - 0.5) < 0.26 ? 0.95 : -0.6;
    }
  }
  // Which of the four neighbours a cell is wired to; both sides of an edge agree.
  bool R = h21(id + s) > 0.45, L = h21(id - vec2(1, 0) + s) > 0.45;
  bool U = h21(id + s + 71.0) > 0.45, D = h21(id - vec2(0, 1) + s + 71.0) > 0.45;
  int n = int(R) + int(L) + int(U) + int(D);
  float d = 9.0;
  bool corner = n == 2 && R != L;
  if (corner) d = sdSeg(f, vec2(R ? 0.5 : -0.5, 0.0), vec2(0.0, U ? 0.5 : -0.5));
  else {
    if (R) d = min(d, sdSeg(f, vec2(0), vec2(0.5, 0)));
    if (L) d = min(d, sdSeg(f, vec2(0), vec2(-0.5, 0)));
    if (U) d = min(d, sdSeg(f, vec2(0), vec2(0, 0.5)));
    if (D) d = min(d, sdSeg(f, vec2(0), vec2(0, -0.5)));
  }
  bool pad = n != 2;
  float r = pad ? length(f) : 9.0;
  float copper = max(stroke(d, 0.085, c.px), stroke(r, 0.23, c.px));
  float halo = max(stroke(d, 0.16, c.px), stroke(r, 0.3, c.px));
  float hole = stroke(r, 0.11, c.px);
  hue = mix(hue, 0.9, copper);
  return mix(mix(mix(-0.2, -0.6, halo), 0.7, copper), -1.0, hole);
}`,
} satisfies DeepTemplate;
