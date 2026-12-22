// GLSL helpers shared by the pipeline passes and by every template. Everything here was written
// for this project except `hashu`, the "lowbias32" integer hash by Chris Wellons
// (hash-prospector, public domain).

export const LIB = /* glsl */ `
uniform uint u_seed;

uint hashu(uint x) {
  x ^= x >> 16; x *= 0x7feb352dU;
  x ^= x >> 15; x *= 0x846ca68bU;
  x ^= x >> 16;
  return x;
}
uint hash2u(ivec2 i) { return hashu(uint(i.x) * 0x9E3779B1U + hashu(uint(i.y) ^ u_seed)); }

// Lattice hashes: one value per integer cell, 0..1.
float h21(vec2 p) { return float(hash2u(ivec2(floor(p)))) * (1.0 / 4294967296.0); }
vec2 h22(vec2 p) {
  uint h = hash2u(ivec2(floor(p)));
  return vec2(float(h & 0xffffU), float(h >> 16)) * (1.0 / 65536.0);
}
vec4 h24(vec2 p) {
  uint h = hash2u(ivec2(floor(p)));
  uint g = hashu(h ^ 0x68bc21ebU);
  return vec4(float(h & 0xffffU), float(h >> 16), float(g & 0xffffU), float(g >> 16)) * (1.0 / 65536.0);
}
float h11(float x) { return float(hashu(uint(int(floor(x))) ^ 0x2545f491U ^ u_seed)) * (1.0 / 4294967296.0); }

// Value noise, 0..1.
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
}
float fbm2(vec2 p) { return vnoise(p) * 0.65 + vnoise(p * 2.03 + 17.3) * 0.35; }
float fbm3(vec2 p) { return vnoise(p) * 0.55 + vnoise(p * 2.03 + 17.3) * 0.3 + vnoise(p * 4.1 + 5.1) * 0.15; }

// Voronoi. Returns (distance to the nearest cell border, distance to the nearest site, cell hash).
vec3 voro(vec2 p) {
  vec2 n = floor(p), f = fract(p);
  vec2 best = vec2(0.0), bestCell = vec2(0.0);
  float d1 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j);
    vec2 r = g + h22(n + g) - f;
    float d = dot(r, r);
    if (d < d1) { d1 = d; best = r; bestCell = g; }
  }
  float edge = 8.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = bestCell + vec2(i, j);
    vec2 r = g + h22(n + g) - f;
    vec2 dr = r - best;
    if (dot(dr, dr) > 1e-5) edge = min(edge, dot(0.5 * (best + r), normalize(dr)));
  }
  return vec3(edge, sqrt(d1), h21(n + bestCell + 31.7));
}

// Cheaper Voronoi: (F2 - F1, F1, cell hash). F2 - F1 is ~0 on cell borders.
vec3 voroFast(vec2 p) {
  vec2 n = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  vec2 bestCell = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j);
    vec2 r = g + h22(n + g) - f;
    float d = length(r);
    if (d < d1) { d2 = d1; d1 = d; bestCell = g; } else if (d < d2) { d2 = d; }
  }
  return vec3(d2 - d1, d1, h21(n + bestCell + 31.7));
}

// Antialiased coverage of a stroke with half-width w at distance d; px = one rendered pixel.
float stroke(float d, float w, float px) { return clamp((w - d) / px + 0.5, 0.0, 1.0); }
// Distance to segment a-b.
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float sdBox(vec2 p, vec2 c, vec2 halfSize) {
  vec2 d = abs(p - c) - halfSize;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// How skin-coloured a colour is, 0..1: the usual hand-set chroma box (Cb 77..127, Cr 133..173
// in 8-bit YCbCr), minus saturated reds and anything not ordered R > G > B.
float skinness(vec3 c) {
  float cb = -0.169 * c.r - 0.331 * c.g + 0.5 * c.b, cr = 0.5 * c.r - 0.419 * c.g - 0.081 * c.b;
  float sat = (c.r - min(c.g, c.b)) / (c.r + 0.02);
  return smoothstep(-0.215, -0.185, cb) * (1.0 - smoothstep(-0.03, 0.0, cb))
       * smoothstep(0.015, 0.045, cr) * (1.0 - smoothstep(0.15, 0.19, cr))
       * smoothstep(0.06, 0.14, sat) * (1.0 - smoothstep(0.52, 0.62, sat))
       * smoothstep(0.15, 0.3, luma(c)) * step(c.b, c.g + 0.02) * step(c.g, c.r);
}

// What a template sees. All lengths are in "units": one unit is the template's own cell size
// (template.unit output pixels at 4x), already randomised per region.
struct Ctx {
  vec2 q;     // flow coordinates: x runs along the local image structure (hair, edges)
  vec2 r;     // rigid region coordinates: one rotation for the whole region
  vec2 a;     // near-upright coordinates (a few degrees of tilt), for text and facades
  float px;   // size of one rendered pixel in units: the antialiasing footprint
  float w;    // size of one output pixel at the chosen scale, in units: the basis for line widths
              // (px < w while the viewer is zoomed in; lines keep their width and get crisper)
  float tone; // 0..1, where this pixel sits between the local dark and bright colour
  float luma; // 0..1, brightness of the upscaled base image here
  float coh;  // 0..1, how strongly directional the image is here
  vec2 flow;  // unit vector along the local image structure, in r's frame
  float ground; // +1 where the surroundings are the bright colour (dark ink on light), -1 on dark ground
  vec4 rnd;   // four random numbers shared by the whole region
  vec2 salt;  // add to integer lattice coordinates before hashing, so regions differ
};
`;
