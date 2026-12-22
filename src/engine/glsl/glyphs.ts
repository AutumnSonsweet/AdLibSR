// Pseudo-character shapes, shared by the fine-print template and by the
// compositor's redraw of mosaic blocks. Glyphs are assembled from stroke
// components the way real characters are (radical + body, top + bottom, boxes,
// trees, legs), or from stems and bowls for a Latin look. Nothing here is an
// actual character. Each function returns the distance to the nearest stroke.
// Needs sdSeg / sdBox from lib.ts.

export const GLYPHS = /* glsl */ `
#define GLYPH_P(x, y) (o + s * vec2(x, y))

// Narrow left-hand radicals.
float glyph_radical(vec2 p, vec2 o, vec2 s, vec4 h) {
  float k = floor(h.x * 4.0);
  if (k < 1.0)   // three drops
    return min(min(sdSeg(p, GLYPH_P(0.3, 0.12), GLYPH_P(0.65, 0.22)), sdSeg(p, GLYPH_P(0.2, 0.42), GLYPH_P(0.55, 0.52))),
               sdSeg(p, GLYPH_P(0.2, 0.92), GLYPH_P(0.75, 0.62)));
  if (k < 2.0)   // a slash and a post
    return min(sdSeg(p, GLYPH_P(0.8, 0.05), GLYPH_P(0.1, 0.45)), sdSeg(p, GLYPH_P(0.5, 0.3), GLYPH_P(0.5, 0.95)));
  if (k < 3.0) { // a post with cross strokes
    float d = min(sdSeg(p, GLYPH_P(0.55, 0.05), GLYPH_P(0.55, 0.95)), sdSeg(p, GLYPH_P(0.05, 0.3), GLYPH_P(1.0, 0.3)));
    return h.y > 0.5
      ? min(d, sdSeg(p, GLYPH_P(0.05, 0.7), GLYPH_P(1.0, 0.52)))
      : min(d, min(sdSeg(p, GLYPH_P(0.55, 0.35), GLYPH_P(0.05, 0.75)), sdSeg(p, GLYPH_P(0.55, 0.42), GLYPH_P(1.0, 0.62))));
  }
  float d = abs(sdBox(p, GLYPH_P(0.5, 0.45), s * vec2(0.4, 0.26)));   // a small box
  return h.y > 0.5 ? min(d, sdSeg(p, GLYPH_P(0.1, 0.45), GLYPH_P(0.9, 0.45))) : d;
}

// Flat top components.
float glyph_top(vec2 p, vec2 o, vec2 s, vec4 h) {
  float k = floor(h.x * 3.0);
  float d = sdSeg(p, GLYPH_P(0.05, 0.75), GLYPH_P(0.95, 0.75));
  if (k < 1.0) return min(d, sdSeg(p, GLYPH_P(0.5, 0.1), GLYPH_P(0.5, 0.55)));
  if (k < 2.0) return min(d, min(sdSeg(p, GLYPH_P(0.3, 0.2), GLYPH_P(0.3, 1.1)), sdSeg(p, GLYPH_P(0.7, 0.2), GLYPH_P(0.7, 1.1))));
  return min(min(d, sdSeg(p, GLYPH_P(0.5, 0.05), GLYPH_P(0.5, 0.6))),
             min(sdSeg(p, GLYPH_P(0.05, 0.75), GLYPH_P(0.05, 1.3)), sdSeg(p, GLYPH_P(0.95, 0.75), GLYPH_P(0.95, 1.3))));
}

// Main components.
float glyph_body(vec2 p, vec2 o, vec2 s, vec4 h) {
  float k = floor(h.x * 5.0);
  float d = 1e3;
  if (k < 1.0) {            // box with inner strokes
    d = abs(sdBox(p, GLYPH_P(0.5, 0.52), s * vec2(0.42, 0.42)));
    if (h.y > 0.3) d = min(d, sdSeg(p, GLYPH_P(0.08, 0.52), GLYPH_P(0.92, 0.52)));
    if (h.z > 0.55) d = min(d, sdSeg(p, GLYPH_P(0.5, 0.1), GLYPH_P(0.5, 0.94)));
    if (h.w > 0.7) d = min(d, min(sdSeg(p, GLYPH_P(0.08, 0.3), GLYPH_P(0.92, 0.3)), sdSeg(p, GLYPH_P(0.08, 0.74), GLYPH_P(0.92, 0.74))));
  } else if (k < 2.0) {     // a trunk with bars, then either spreading strokes or a base
    float y1 = 0.2 + h.y * 0.15;
    d = min(sdSeg(p, GLYPH_P(0.5, 0.04), GLYPH_P(0.5, 0.96)), sdSeg(p, GLYPH_P(0.1 + h.z * 0.15, y1), GLYPH_P(0.9 - h.z * 0.15, y1)));
    if (h.w > 0.4) d = min(d, sdSeg(p, GLYPH_P(0.02, 0.55), GLYPH_P(0.98, 0.55)));
    if (h.z > 0.5) d = min(d, min(sdSeg(p, GLYPH_P(0.5, y1 + 0.05), GLYPH_P(0.04, 0.95)), sdSeg(p, GLYPH_P(0.5, y1 + 0.05), GLYPH_P(0.96, 0.95))));
    else if (h.y > 0.4) d = min(d, sdSeg(p, GLYPH_P(0.08, 0.94), GLYPH_P(0.92, 0.94)));
  } else if (k < 3.0) {     // stacked bars tied by a post
    for (int i = 0; i < 4; i++) {
      float y = 0.12 + float(i) * 0.27;
      float inset = (i == 0 || h.y > 0.5) ? 0.04 : 0.22 * fract(h.z * float(i + 2) * 3.7);
      d = min(d, sdSeg(p, GLYPH_P(inset, y), GLYPH_P(1.0 - inset, y)));
    }
    float x = 0.25 + h.w * 0.5;
    d = min(d, sdSeg(p, GLYPH_P(x, 0.39), GLYPH_P(x, 0.93)));
    if (h.z > 0.5) d = min(d, sdSeg(p, GLYPH_P(0.5, 0.0), GLYPH_P(0.56, 0.08)));
  } else if (k < 4.0) {     // a lid over two legs, the right one hooked
    float y0 = 0.15 + h.y * 0.2;
    if (h.z > 0.3) d = min(d, sdSeg(p, GLYPH_P(0.05, y0), GLYPH_P(0.95, y0)));
    d = min(d, sdSeg(p, GLYPH_P(0.38, y0), GLYPH_P(0.06, 0.95)));
    d = min(d, min(sdSeg(p, GLYPH_P(0.62, y0), GLYPH_P(0.66, 0.82)), sdSeg(p, GLYPH_P(0.66, 0.82), GLYPH_P(0.97, 0.9))));
    if (h.w > 0.5) d = min(d, sdSeg(p, GLYPH_P(0.5, 0.0), GLYPH_P(0.5, y0)));
  } else {                  // a frame open at the bottom, with something inside
    d = min(sdSeg(p, GLYPH_P(0.08, 0.1), GLYPH_P(0.92, 0.1)), min(sdSeg(p, GLYPH_P(0.08, 0.1), GLYPH_P(0.08, 0.95)), sdSeg(p, GLYPH_P(0.92, 0.1), GLYPH_P(0.92, 0.95))));
    d = min(d, sdSeg(p, GLYPH_P(0.3, 0.4), GLYPH_P(0.7, 0.4)));
    if (h.y > 0.4) d = min(d, sdSeg(p, GLYPH_P(0.3, 0.68), GLYPH_P(0.7, 0.68)));
    if (h.z > 0.4) d = min(d, sdSeg(p, GLYPH_P(0.5, 0.4), GLYPH_P(0.5, 0.92)));
  }
  return d;
}

float glyph_cjk(vec2 p, vec4 h, vec4 g) {
  // One body per glyph (kept to a single call: it is the expensive part to compile).
  vec2 o = vec2(0.0), s = vec2(1.0), pb = p;
  float extra = 1e3;
  if (h.x < 0.3) {
    // the body alone
  } else if (h.x < 0.68) {            // radical on the left
    o = vec2(0.4, 0.0); s = vec2(0.6, 1.0);
    extra = glyph_radical(p, vec2(0.0), vec2(0.3, 1.0), g.yzwx);
  } else if (h.x < 0.9) {             // lid on top
    o = vec2(0.0, 0.34); s = vec2(1.0, 0.66);
    extra = glyph_top(p, vec2(0.0), vec2(1.0, 0.25), g.zwxy);
  } else {                            // the same component twice, side by side
    s = vec2(0.45, 1.0);
    if (p.x > 0.5) pb.x -= 0.55;
  }
  return min(extra, glyph_body(pb, o, s, g));
}

// Latin-looking letters; p.x in 0..0.5, p.y in 0..1 (down), x-height band 0.4..0.8.
float glyph_latin(vec2 p, vec4 h) {
  float k = floor(h.x * 7.0);
  vec2 ctr = vec2(0.25, 0.6);
  float ring = abs(length(p - ctr) - 0.19);
  float top = h.y > 0.55 ? 0.08 : 0.4, bot = h.y < 0.15 ? 1.0 : 0.8;
  if (k < 1.0) return ring;
  if (k < 2.0) return min(ring, sdSeg(p, vec2(0.06, top), vec2(0.06, bot)));
  if (k < 3.0) return min(ring, sdSeg(p, vec2(0.44, top), vec2(0.44, bot)));
  if (k < 4.0) {   // stem and arch
    float arch = p.y < ctr.y ? ring : min(abs(p.x - 0.06), abs(p.x - 0.44)) + max(p.y - 0.8, 0.0);
    return min(arch, sdSeg(p, vec2(0.06, top), vec2(0.06, 0.8)));
  }
  if (k < 5.0) {   // a single stem, sometimes crossed
    float d = sdSeg(p, vec2(0.25, top), vec2(0.25, 0.8));
    return h.z > 0.5 ? min(d, sdSeg(p, vec2(0.08, 0.42), vec2(0.42, 0.42))) : d;
  }
  if (k < 6.0) {   // diagonals
    float d = min(sdSeg(p, vec2(0.06, 0.4), vec2(0.25, 0.8)), sdSeg(p, vec2(0.44, 0.4), vec2(h.y < 0.15 ? 0.15 : 0.25, bot)));
    return h.z > 0.6 ? min(d, sdSeg(p, vec2(0.06, 0.8), vec2(0.44, 0.4))) : d;
  }
  float open = (p.x > ctr.x + 0.05 && p.y > ctr.y) ? 1e3 : ring;   // an open bowl with a bar
  return min(open, h.z > 0.4 ? sdSeg(p, vec2(0.08, 0.6), vec2(0.42, 0.6)) : 1e3);
}
`;
