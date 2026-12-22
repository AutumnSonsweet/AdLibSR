import type { DeepTemplate } from '../../template.ts';

// A jigsaw puzzle: pieces with knobs, a few of them missing.
export default {
  name: 'jigsaw',
  unit: [20, 20],
  glsl: /* glsl */ `
// Across an edge of a piece: x along it from its middle, y across; s which side the knob is on.
// Returns the distance to the cut, and in y whether the point is inside the knob.
vec2 cut(vec2 p, float s) {
  p.y *= s;
  const float R = 0.145, NECK = 0.075, OUT = 0.17;
  float ring = length(p - vec2(0.0, OUT)) - R;
  bool gap = abs(p.x) < NECK && p.y < OUT;
  float line = abs(p.x) > NECK ? abs(p.y) : length(vec2(abs(p.x) - NECK, p.y));
  float round1 = gap ? 9.0 : abs(ring);
  float neck = p.y > 0.0 && p.y < OUT - 0.1 ? abs(abs(p.x) - NECK) : 9.0;
  return vec2(min(min(line, round1), neck), float(ring < 0.0 || (gap && p.y > 0.0)));
}
float T_jigsaw(Ctx c) {
  vec2 id = floor(c.r), f = fract(c.r) - 0.5, s = c.salt, own = id;
  float d = 9.0;
  for (int i = 0; i < 4; i++) {
    float far = i < 2 ? 0.5 : -0.5;
    bool side = (i & 1) == 0;                              // an upright edge
    vec2 edge = side ? vec2(far > 0.0 ? 0.0 : -1.0, 0.0) : vec2(0.0, far > 0.0 ? 0.0 : -1.0);
    float way = h21(id + edge + s + (side ? 0.0 : 37.0)) < 0.5 ? -1.0 : 1.0;
    vec2 q = side ? vec2(f.y, f.x - far) : vec2(f.x, f.y - far);
    vec2 r = cut(q, way);
    d = min(d, r.x);
    // Inside a knob that reaches in from next door: that piece, not this one.
    if (r.y > 0.5 && way * far < 0.0) own = id + (side ? vec2(sign(far), 0.0) : vec2(0.0, sign(far)));
  }
  float one = h21(own + s + 11.0);
  hue = h21(own + s + 23.0) * 2.0 - 1.0;
  float rim = 1.0 - smoothstep(0.0, 0.07, d);
  if (one < 0.09) return -0.9 + 0.3 * rim;                 // a missing piece
  return 0.12 + (one - 0.5) * 0.7 + 0.2 * rim * sign(f.x + f.y + 0.0001) - 1.1 * stroke(d, 0.022, c.px);
}`,
} satisfies DeepTemplate;
