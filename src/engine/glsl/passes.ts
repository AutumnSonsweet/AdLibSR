// GLSL for the fixed passes, and the builders that splice the template library into the passes
// that depend on it (seed selection, synthesis).
import { glslFloat as f, MIN_PERIOD, mentions, type Template, whenExpr } from '../template.ts';
import { LIB } from './lib.ts';
import { REDRAW } from './redraw.ts';

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

// --- low-res analysis -------------------------------------------------------

/**
 * Structure tensor of the luma gradient: (Jxx-Jyy, 2Jxy, Jxx+Jyy, |g|), and the
 * gradient itself. Blurred, the second tells a ramp (soft shading, a blurred
 * outline: the gradients all point one way and survive the blur) from texture
 * (they cancel).
 */
export const TENSOR_FS = `${HEAD}
uniform sampler2D u_src;
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 oGrad;
float L(ivec2 i, ivec2 mx) { vec3 c = texelFetch(u_src, clamp(i, ivec2(0), mx), 0).rgb; return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_src, 0) - 1;
  float a = L(i + ivec2(-1, -1), mx), b = L(i + ivec2(0, -1), mx), c = L(i + ivec2(1, -1), mx);
  float d = L(i + ivec2(-1, 0), mx), f = L(i + ivec2(1, 0), mx);
  float g = L(i + ivec2(-1, 1), mx), h = L(i + ivec2(0, 1), mx), k = L(i + ivec2(1, 1), mx);
  // Scharr, normalised to luma per pixel.
  float gx = (3.0 * (c - a) + 10.0 * (f - d) + 3.0 * (k - g)) / 32.0;
  float gy = (3.0 * (g - a) + 10.0 * (h - b) + 3.0 * (k - c)) / 32.0;
  o = vec4(gx * gx - gy * gy, 2.0 * gx * gy, gx * gx + gy * gy, length(vec2(gx, gy)));
  oGrad = vec4(gx, gy, 0.0, 1.0);
}`;

/** Half the size: the mean of 2x2 pixels; mosaic if any of them is. */
export const HALVE_FS = `${HEAD}
uniform sampler2D u_src;
out vec4 o;
void main() {
  ivec2 i = 2 * ivec2(gl_FragCoord.xy), mx = textureSize(u_src, 0) - 1;
  vec4 a = texelFetch(u_src, min(i, mx), 0), b = texelFetch(u_src, min(i + ivec2(1, 0), mx), 0);
  vec4 c = texelFetch(u_src, min(i + ivec2(0, 1), mx), 0), d = texelFetch(u_src, min(i + 1, mx), 0);
  o = vec4((a.rgb + b.rgb + c.rgb + d.rgb) * 0.25, max(max(a.a, b.a), max(c.a, d.a)));
}`;

/** 5x5 binomial blur (used for the tensor and for the colour image). */
export const BLUR5_FS = `${HEAD}
uniform sampler2D u_tex;
out vec4 o;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_tex, 0) - 1;
  const float W[5] = float[5](1.0, 4.0, 6.0, 4.0, 1.0);
  vec4 s = vec4(0.0);
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++)
    s += texelFetch(u_tex, clamp(i + ivec2(x, y), ivec2(0), mx), 0) * (W[x + 2] * W[y + 2]);
  o = s / 256.0;
}`;

/** Local dark / bright colour: the pixels with the lowest and highest luma in 3x3. */
export const RANGE_FS = `${HEAD}
uniform sampler2D u_src;
layout(location = 0) out vec4 oLo;
layout(location = 1) out vec4 oHi;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_src, 0) - 1;
  vec4 lo = vec4(0.0, 0.0, 0.0, 9.0), hi = vec4(0.0, 0.0, 0.0, -9.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = texelFetch(u_src, clamp(i + ivec2(x, y), ivec2(0), mx), 0).rgb;
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    if (l < lo.a) lo = vec4(c, l);
    if (l > hi.a) hi = vec4(c, l);
  }
  oLo = lo; oHi = hi;
}`;

/**
 * Evidence of built, printed or drawn structure, per pixel, to be summed over regions (its mips;
 * see MADE, the GLSL that reads it).
 *
 * oEdge: straight edges in two directions at right angles, as on a facade, a sign board or a brick
 * wall. The gradient's double- and quadruple-angle terms (g^2 cos 2a, g^2 sin 2a, g^2 cos 4a,
 * g^2 sin 4a), counted only where the edge runs on straight for a few pixels either way. Over a
 * region, edges of one direction (hair, grass, a tree trunk, the horizon) add up in both pairs
 * alike, edges at right angles only in the second.
 *
 * oInk: print and screen too small for straight runs (text, pixel art): two tones, ink and paper.
 * Of the 3x3 around, the share within 15% of the darkest or the lightest, weighted by how far
 * those two are apart: (share x weight, weight). Photographs, even of fur, have tones in between.
 * In zw the 4a terms of every edge, straight or not.
 */
export const MADE_FS = `${HEAD}
uniform sampler2D u_tensor;   // TENSOR_FS before blurring
uniform sampler2D u_feat;     // and after
uniform sampler2D u_src;
layout(location = 0) out vec4 oEdge;
layout(location = 1) out vec4 oInk;
const int RUN = 3;

void at(ivec2 i, out vec4 edge, out vec4 ink) {
  ivec2 mx = textureSize(u_src, 0) - 1;
  i = min(i, mx);
  float l[9];
  float lo = 9.0, hi = -9.0;
  for (int k = 0; k < 9; k++) {
    l[k] = dot(texelFetch(u_src, clamp(i + ivec2(k % 3 - 1, k / 3 - 1), ivec2(0), mx), 0).rgb, vec3(0.299, 0.587, 0.114));
    lo = min(lo, l[k]);
    hi = max(hi, l[k]);
  }
  float ends = 0.0;
  for (int k = 0; k < 9; k++) {
    float t = (l[k] - lo) / max(hi - lo, 1e-3);
    ends += min(t, 1.0 - t) < 0.15 ? 1.0 : 0.0;
  }
  float weight = smoothstep(0.1, 0.25, hi - lo);
  vec4 t = texelFetch(u_tensor, i, 0);
  vec2 quad = vec2(t.x * t.x - t.y * t.y, 2.0 * t.x * t.y) / max(t.z, 1e-9);
  ink = vec4(ends / 9.0 * weight, weight, quad);

  vec2 size = vec2(textureSize(u_feat, 0));
  vec4 f = texelFetch(u_feat, i, 0);
  float len = length(f.xy), E = sqrt(max(f.z, 0.0));
  vec2 dbl = f.xy / max(len, 1e-9);
  // Along the edge: the gradient turned a quarter.
  vec2 g = vec2(sqrt(max(0.0, 0.5 + 0.5 * dbl.x)), sqrt(max(0.0, 0.5 - 0.5 * dbl.x)));
  if (dbl.y < 0.0) g.y = -g.y;
  vec2 along = vec2(-g.y, g.x);
  // Steps either way over which the edge keeps its direction (within 15 degrees) and strength.
  int run = 0;
  for (int s = -1; s <= 1; s += 2) {
    bool alive = len > 0.5 * (f.z + 3e-4) && E > 0.02;
    for (int k = 1; k <= RUN; k++) {
      vec4 n = textureLod(u_feat, (vec2(i) + 0.5 + float(s * k) * along) / size, 0.0);
      float nl = length(n.xy);
      alive = alive && dot(n.xy, dbl) > 0.866 * nl && n.z > 0.25 * f.z && nl > 0.4 * (n.z + 3e-4);
      run += alive ? 1 : 0;
    }
  }
  float straight = smoothstep(float(2 * RUN) - 3.0, float(2 * RUN) - 0.5, float(run));
  edge = straight * vec4(t.xy, quad);
}

// At half the analysis resolution: only regions are ever asked about (MADE_LEVEL).
void main() {
  ivec2 i = 2 * ivec2(gl_FragCoord.xy);
  oEdge = vec4(0.0);
  oInk = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    vec4 edge, ink;
    at(i + ivec2(k & 1, k >> 1), edge, ink);
    oEdge += 0.25 * edge;
    oInk += 0.25 * ink;
  }
}`;

/**
 * Whether a region is built, printed or drawn, 0..1, from the mips of MADE_FS (edge, ink) and of
 * the blurred tensor (feat); lod spans a seed's spacing. Looked for within about two spacings, so
 * that the flat inside of a sign or a wall counts too.
 *
 * Of the edges around, how many are straight (S over the energy), and how much of S runs at right
 * angles: the 4a sum over S less what one direction alone gives. At right angles the 4a sum is S
 * itself, so S is taken as the larger of the two sums. But not where the region itself is texture
 * with hardly any of it in straight edges (grass or fur next to a fence). Or, nearly all of the
 * contrast around is between two tones.
 */
export const MADE = `
const float MADE_LEVEL = 1.0;   // the made and ink textures start at half the analysis size
float madeAt(sampler2D made, sampler2D ink, sampler2D feat, vec2 uv, float lod) {
  vec4 m = textureLod(made, uv, lod + 1.0 - MADE_LEVEL);
  float energy = textureLod(feat, uv, lod + 1.0).z;
  float z2 = length(m.xy), z4 = length(m.zw);
  float straight = max(max(z2, z4), 1e-7);
  float right = z4 / straight - z2 * z2 / (straight * straight);
  float evidence = smoothstep(0.15, 0.35, right) * smoothstep(0.1, 0.25, straight / (energy + 1e-5))
                 * smoothstep(0.02, 0.05, sqrt(max(energy, 0.0)));
  vec4 near = textureLod(made, uv, lod - MADE_LEVEL), nearFt = textureLod(feat, uv, lod);
  float nearEnergy = nearFt.z + 1e-5;
  float textured = smoothstep(0.035, 0.07, sqrt(max(nearEnergy, 0.0)))
                 * (1.0 - smoothstep(0.06, 0.15, max(length(near.xy), length(near.zw)) / nearEnergy));
  vec2 two = textureLod(ink, uv, lod + 1.0 - MADE_LEVEL).xy;
  float printed = smoothstep(0.65, 0.85, two.x / max(two.y, 1e-6)) * smoothstep(0.1, 0.3, two.y);
  return smoothstep(0.2, 0.5, max(evidence * (1.0 - textured), printed));
}
`;

/** 3x3 binomial blur of the lo/hi pair. */
export const RANGE_BLUR_FS = `${HEAD}
uniform sampler2D u_a;
uniform sampler2D u_b;
layout(location = 0) out vec4 oA;
layout(location = 1) out vec4 oB;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_a, 0) - 1;
  const float W[3] = float[3](1.0, 2.0, 1.0);
  vec4 a = vec4(0.0), b = vec4(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 j = clamp(i + ivec2(x, y), ivec2(0), mx);
    float w = W[x + 1] * W[y + 1];
    a += texelFetch(u_a, j, 0) * w;
    b += texelFetch(u_b, j, 0) * w;
  }
  oA = a / 16.0; oB = b / 16.0;
}`;

// --- the enlargement ---------------------------------------------------------

const FLOW_COMMON = `
// Local structure from the smoothed tensor: tangent as a double-angle unit vector,
// coherence 0..1 and rms gradient.
void flowAt(vec4 ft, out vec2 dblT, out float coh, out float E) {
  E = sqrt(max(ft.z, 0.0));
  float len = length(ft.xy);
  coh = len / (ft.z + 3e-4);
  dblT = len > 1e-7 ? -ft.xy / len : vec2(1.0, 0.0);
}
`;

/**
 * The enlargement itself, as a function of the position p in input pixels. Needs u_src, u_coef,
 * u_feat and u_lrSize.
 *
 * steered(): an edge-steered Gaussian over the 4x4 neighbourhood, long along the local structure
 * and narrow across it, so diagonals come out without staircases. It reads u_coef, not the
 * picture: values worked out by PREFILTER_FS so that the enlargement averages back to the picture.
 * warped(): where to read for p. A little further from the middle of the nearest edge, which
 * narrows the edge without overshooting it (warp sharpening). Only on an edge: in texture (fur,
 * grass, foliage) every little patch would be pushed towards its own middle and the surface would
 * set into flat facets. An edge is where the structure runs one way, or anywhere in what is built,
 * printed or drawn (letters are all corners). Also needs u_made and u_madeLod (see MADE).
 * enlarged(): both, kept between the darkest and brightest input pixels around (no ringing); and
 * where the picture has hard steps and no in-between values (pixel art, the rules and boxes of a
 * screenshot) its pixels as they are: any smoothing there would only blur them.
 */
const STEER = `${MADE}
uniform sampler2D u_made;
uniform sampler2D u_ink;
uniform float u_madeLod;
const float WARP_GAIN = 2.0, WARP_REACH = 0.6;

/** ft: u_feat at p. */
vec3 steered(vec2 p, vec4 ft) {
  vec2 dblT; float coh, E;
  flowAt(ft, dblT, coh, E);
  vec2 tang = vec2(sqrt(max(0.0, 0.5 + 0.5 * dblT.x)), sqrt(max(0.0, 0.5 - 0.5 * dblT.x)));
  if (dblT.y < 0.0) tang.y = -tang.y;
  float aniso = smoothstep(0.3, 0.8, coh) * smoothstep(0.02, 0.06, E);
  ivec2 mx = textureSize(u_coef, 0) - 1;
  vec2 b = floor(p - 0.5);
  float su = mix(0.62, 1.5, aniso), sv = mix(0.62, 0.42, aniso);
  vec2 nrm = vec2(-tang.y, tang.x);
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
    vec2 t = b + vec2(i, j) + 0.5;
    vec2 d = t - p;
    float u = dot(d, tang) / su, v = dot(d, nrm) / sv;
    // (Fading out towards the border of the 4x4, or pixels would drop in and out with a seam.)
    vec2 fade = max(1.0 - 0.25 * d * d, 0.0);
    float w = exp(-0.5 * (u * u + v * v)) * fade.x * fade.y;
    acc += texelFetch(u_coef, clamp(ivec2(t), ivec2(0), mx), 0).rgb * w;
    wsum += w;
  }
  return acc / wsum;
}

/** ft: u_feat at p. Also gives the contrast around p (the blurred gradient magnitude). */
vec2 warped(vec2 p, vec4 ft, out float m) {
  // The blurred gradient magnitude peaks on the middle of an edge: its slope points there.
  vec2 e = vec2(0.5, 0.0);
  float x0 = textureLod(u_feat, (p - e.xy) / u_lrSize, 0.0).w, x1 = textureLod(u_feat, (p + e.xy) / u_lrSize, 0.0).w;
  float y0 = textureLod(u_feat, (p - e.yx) / u_lrSize, 0.0).w, y1 = textureLod(u_feat, (p + e.yx) / u_lrSize, 0.0).w;
  m = 0.25 * (x0 + x1 + y0 + y1);
  vec2 n = vec2(x1 - x0, y1 - y0) / (m + 0.01);
  float len = max(length(n), 1e-4);
  float edge = max(smoothstep(0.5, 0.85, length(ft.xy) / (ft.z + 3e-4)), madeAt(u_made, u_ink, u_feat, p / u_lrSize, u_madeLod));
  // As far as the edge is steep, and never further than WARP_REACH input pixels.
  return p - n / len * WARP_REACH * tanh(WARP_GAIN / WARP_REACH * len) * smoothstep(0.015, 0.05, m) * edge;
}

vec3 enlarged(vec2 p) {
  ivec2 mx = textureSize(u_src, 0) - 1;
  float hard = texture(u_coef, p / u_lrSize).a;
  vec3 near = hard > 0.0 ? texelFetch(u_src, clamp(ivec2(floor(p)), ivec2(0), mx), 0).rgb : vec3(0.0);
  if (hard > 0.999) return near;
  // Only near an edge is there anything to narrow or to ring: elsewhere neither the warp nor the
  // bounds are worth their reads. (Both fade in above this contrast, so nothing shows where.)
  vec4 ft = textureLod(u_feat, p / u_lrSize, 0.0);
  float m = ft.w;
  vec2 q = p;
  if (m > 0.008) {
    q = warped(p, ft, m);
    ft = textureLod(u_feat, q / u_lrSize, 0.0);
  }
  vec3 c = steered(q, ft);
  float bound = smoothstep(0.01, 0.03, m);
  if (bound > 0.0) {
    // The darkest and brightest of the 3x3 pixels around each of the four nearest, blended like
    // the four themselves: bounds without a seam where the nearest pixels change.
    ivec2 b = ivec2(floor(q - 0.5));
    vec2 f = q - 0.5 - vec2(b);
    vec3 lo[2], hi[2], rowLo[8], rowHi[8];
    for (int j = 0; j < 4; j++) {
      vec3 c0 = texelFetch(u_src, clamp(b + ivec2(-1, j - 1), ivec2(0), mx), 0).rgb;
      vec3 c1 = texelFetch(u_src, clamp(b + ivec2(0, j - 1), ivec2(0), mx), 0).rgb;
      vec3 c2 = texelFetch(u_src, clamp(b + ivec2(1, j - 1), ivec2(0), mx), 0).rgb;
      vec3 c3 = texelFetch(u_src, clamp(b + ivec2(2, j - 1), ivec2(0), mx), 0).rgb;
      vec3 l = min(c1, c2), h = max(c1, c2);
      rowLo[j * 2] = min(c0, l); rowLo[j * 2 + 1] = min(l, c3);
      rowHi[j * 2] = max(c0, h); rowHi[j * 2 + 1] = max(h, c3);
    }
    for (int j = 0; j < 2; j++) {
      vec3 l0 = min(min(rowLo[j * 2], rowLo[j * 2 + 2]), rowLo[j * 2 + 4]), l1 = min(min(rowLo[j * 2 + 1], rowLo[j * 2 + 3]), rowLo[j * 2 + 5]);
      vec3 h0 = max(max(rowHi[j * 2], rowHi[j * 2 + 2]), rowHi[j * 2 + 4]), h1 = max(max(rowHi[j * 2 + 1], rowHi[j * 2 + 3]), rowHi[j * 2 + 5]);
      lo[j] = mix(l0, l1, f.x); hi[j] = mix(h0, h1, f.x);
    }
    c = mix(c, clamp(c, mix(lo[0], lo[1], f.y), mix(hi[0], hi[1], f.y)), bound);
  }
  return mix(c, near, hard);
}
`;

/**
 * Where the picture is made of hard steps: 1 where neighbours are either the same or clearly
 * apart, no pixel lies between those on either side of it (an anti-aliased edge, a photograph's
 * shading) and the same few values keep coming back (in the noise of a photograph every pixel is
 * its own); 0 otherwise. Also the start for PREFILTER_FS: the picture itself.
 */
export const HARD_FS = `${HEAD}
uniform sampler2D u_src;
out vec4 o;
const float SAME = 0.6 / 255.0, APART = 2.5 / 255.0;
// Between two neighbours and clear of both.
bool between(float a, float c, float b) { return (c - a) * (b - c) > 0.0 && min(abs(c - a), abs(b - c)) > APART; }
bool slight(float a, float b) { return abs(a - b) >= SAME && abs(a - b) <= APART; }
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_src, 0) - 1;
  float l[25];
  for (int y = 0; y < 5; y++) for (int x = 0; x < 5; x++)
    l[y * 5 + x] = dot(texelFetch(u_src, clamp(i + ivec2(x, y) - 2, ivec2(0), mx), 0).rgb, vec3(0.299, 0.587, 0.114));
  // (A step anywhere the enlargement reads from counts: next to one, a flat is still part of it.)
  bool soft = false, step = false;
  for (int k = 1; k < 25; k++) step = step || abs(l[k] - l[0]) > APART;
  int alone = 0;
  for (int y = 1; y <= 3; y++) for (int x = 1; x <= 3; x++) {
    int k = y * 5 + x;
    soft = soft || between(l[k - 1], l[k], l[k + 1]) || between(l[k - 5], l[k], l[k + 5])
      || slight(l[k], l[k + 1]) || slight(l[k], l[k + 5]);
    bool twin = false;
    for (int v = 1; v <= 3; v++) for (int u = 1; u <= 3; u++) {
      int n = v * 5 + u;
      twin = twin || (n != k && abs(l[n] - l[k]) < SAME);
    }
    if (!twin) alone++;
  }
  o = vec4(texelFetch(u_src, i, 0).rgb, step && !soft && alone <= 2 ? 1.0 : 0.0);
}`;

/**
 * One round of working out what steered() should read. Enlarging blurs a little, and averaging
 * the result back over each input pixel blurs again; so the values are pushed, round by round,
 * by what the average still lacks. The average is taken at 2x2 points, the pixels of a result
 * twice the size: more of them change little (measured), and the back-projection of every tile
 * takes care of the rest.
 */
export const PREFILTER_FS = `${HEAD}${FLOW_COMMON}
uniform sampler2D u_src;
uniform sampler2D u_feat;
uniform sampler2D u_coef;
uniform vec2 u_lrSize;
uniform float u_gain;
${STEER}
out vec4 o;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy);
  vec4 was = texelFetch(u_coef, i, 0);
  vec3 back = vec3(0.0);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++)
    back += enlarged(gl_FragCoord.xy + vec2(x, y) * 0.5 - 0.25);
  o = vec4(was.rgb + u_gain * (texelFetch(u_src, i, 0).rgb - 0.25 * back), was.a);
}`;

// --- more analysis --------------------------------------------------------------

/**
 * "Mush": contrast that the resolution failed to resolve, i.e. pixels sitting
 * between the local dark and bright colour (small print, fine pattern). Two
 * passes, blurred afterwards. MID_FS marks the in-between pixels; MUSH_FS keeps
 * those whose in-between neighbourhood extends in every direction, which drops
 * the one-pixel line of such values along the clean edge of a large shape.
 * Two more marks ride along in the other channels and are blurred with it: g where the picture
 * is drawn in flat colours, b where it has outlines it resolved.
 */
export const MID_FS = `${HEAD}${FLOW_COMMON}
uniform sampler2D u_pic;   // the picture at the resolution of the analysis
uniform sampler2D u_lo;
uniform sampler2D u_hi;
uniform sampler2D u_src;
uniform sampler2D u_coef;
uniform sampler2D u_feat;
uniform vec2 u_lrSize;
${STEER}
out vec4 o;
float Y(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_pic, 0) - 1;
  float lo = texelFetch(u_lo, i, 0).a, hi = texelFetch(u_hi, i, 0).a;
  vec3 c = texelFetch(u_pic, i, 0).rgb;
  float t = clamp((Y(c) - lo) / max(hi - lo, 1e-3), 0.0, 1.0);
  // Drawn, not photographed: exactly the colour of the pixels to the right and below.
  bool same = c == texelFetch(u_pic, min(i + ivec2(1, 0), mx), 0).rgb && c == texelFetch(u_pic, min(i + ivec2(0, 1), mx), 0).rgb;
  // How fast the enlargement goes from dark to bright here, in local ranges per input pixel: an
  // outline the picture resolved does so within a pixel.
  vec2 at = gl_FragCoord.xy * u_lrSize / vec2(mx + 1);
  float a = Y(enlarged(at + vec2(-0.25, -0.25))), b = Y(enlarged(at + vec2(0.25, -0.25)));
  float d = Y(enlarged(at + vec2(-0.25, 0.25))), e = Y(enlarged(at + vec2(0.25, 0.25)));
  float steep = length(vec2(b + e - a - d, d + e - a - b)) / max(hi - lo, 0.02);
  o = vec4(4.0 * t * (1.0 - t) * smoothstep(0.08, 0.2, hi - lo), same ? 1.0 : 0.0, steep, 0.0);
}`;

export const MUSH_FS = `${HEAD}
uniform sampler2D u_mid;
out vec4 o;
float M(ivec2 i, ivec2 mx) { return texelFetch(u_mid, clamp(i, ivec2(0), mx), 0).r; }
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_mid, 0) - 1;
  float c = M(i, mx);
  float a = M(i + ivec2(1, 0), mx) + M(i - ivec2(1, 0), mx);
  float b = M(i + ivec2(0, 1), mx) + M(i - ivec2(0, 1), mx);
  float d = M(i + ivec2(1, 1), mx) + M(i - ivec2(1, 1), mx);
  float e = M(i + ivec2(1, -1), mx) + M(i - ivec2(1, -1), mx);
  o = vec4((c + min(min(a, b), min(d, e))) / 3.0, texelFetch(u_mid, i, 0).gb, 0.0);
}`;

// --- shared by seeds + synth ------------------------------------------------

const REGION_COMMON = `
uniform float u_G;       // seed spacing, low-res pixels
uniform float u_S;       // rendered pixels per low-res pixel
uniform float u_D;       // the chosen output scale (u_S = u_D * viewer zoom): pattern sizes follow this one
uniform float u_half;    // 1 when the analysis was done at half resolution: one mip level fewer to the same size
vec2 seedPos(ivec2 c) { return (vec2(c) + 0.5 + (h22(vec2(c) + 91.0) - 0.5) * 0.7) * u_G; }
`;

// 0..1: how much the gradients around here all point the same way (a ramp), given
// the blurred gradient and the blurred gradient magnitude. 0 where there is no gradient to speak of.
export const RAMP = `
float rampness(vec2 g, float mag) { return clamp(length(g) / (mag + 1e-4), 0.0, 1.0) * smoothstep(0.006, 0.016, mag); }
`;

/**
 * How patterns vary inside a region, at half the input's resolution: xy moves the pattern, z is
 * the weight of its lines, w its contrast. The shift wanders slowly and leans with the shading, so
 * a pattern bends over what it lies on instead of running across it like a printed sheet.
 */
export const DRIFT_FS = `${HEAD}${LIB}
uniform sampler2D u_smooth;
uniform vec2 u_lrSize;
uniform vec2 u_driftSize;
uniform float u_G;
uniform float u_half;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_driftSize;
  vec2 q = uv * u_lrSize / (u_G * 1.25);
  vec2 wander = vec2(vnoise(q + 211.0), vnoise(q + 467.0)) - 0.5;
  float relief = luma(textureLod(u_smooth, uv, 1.5 - u_half).rgb) - luma(textureLod(u_smooth, uv, 3.5 - u_half).rgb);
  o = vec4(wander * u_G * 0.2 + vec2(relief, -0.6 * relief) * 5.0,
           mix(0.7, 1.7, vnoise(q * 1.3 + 701.0)),
           mix(0.4, 1.6, smoothstep(0.25, 0.7, fbm2(q * 0.9 + 907.0))));
}`;

/** Seed pass: one texel per seed; classifies the neighbourhood and draws a template. */
export function buildSeedsFS(templates: readonly Template[]): string {
  const n = templates.length;
  const weights = templates
    .map((t, i) => `  w[${i}] = max(0.0, ${whenExpr(t)}); // ${t.name}`)
    .join('\n');
  const flags = (cls: 'text' | 'quiet') =>
    templates.map((t) => (mentions(t, cls) ? '1.0' : '0.0')).join(', ');
  return `${HEAD}${LIB}${REGION_COMMON}${RAMP}${MADE}
uniform sampler2D u_feat;
uniform sampler2D u_grad;
uniform sampler2D u_made;
uniform sampler2D u_ink;
uniform sampler2D u_smooth;
uniform sampler2D u_lo;
uniform sampler2D u_hi;
uniform vec2 u_lrSize;
uniform float u_lodG;
uniform float u_gray;    // 1 for a greyscale picture: no colour to tell skin by
uniform int u_only;      // debug: force one template everywhere (-1 = off)
layout(location = 0) out vec4 oA;  // rgb seed colour, a template id
layout(location = 1) out vec4 oB;  // xy pattern origin, z reference angle, w unit size (low-res px), negative on dark ground
layout(location = 2) out vec4 oC;  // region randoms
layout(location = 3) out vec4 oD;  // classes: text (read by the compositor), quiet (skin, sky, soft), made

const int N = ${n};
const float UNIT_LO[N] = float[N](${templates.map((t) => f(t.unit[0])).join(', ')});
const float UNIT_HI[N] = float[N](${templates.map((t) => f(t.unit[1])).join(', ')});
const bool PERIODIC[N] = bool[N](${templates.map((t) => String(!t.aperiodic)).join(', ')});
const bool NATURAL[N] = bool[N](${templates.map((t) => String(Boolean(t.natural))).join(', ')});
// Sign boards, and the quiet places (skin, sky, soft shading), only take templates that ask for them by name.
const float FOR_TEXT[N] = float[N](${flags('text')});
const float FOR_QUIET[N] = float[N](${flags('quiet')});

// Skin: skin-coloured, or a pale warm patch (a highlight) in skin-coloured surroundings.
float skinAt(vec2 uv) {
  vec4 sm = textureLod(u_smooth, uv, u_lodG);
  float E = sqrt(max(textureLod(u_feat, uv, u_lodG).z, 0.0));
  float Y = luma(sm.rgb);
  float mxc = max(sm.r, max(sm.g, sm.b)), sat = (mxc - min(sm.r, min(sm.g, sm.b))) / (mxc + 0.05);
  vec3 wide = textureLod(u_smooth, uv, u_lodG + 1.5).rgb;
  float pale = step(sm.b, sm.g + 0.02) * step(sm.g, sm.r + 0.01) * (1.0 - smoothstep(0.3, 0.45, sat)) * smoothstep(0.3, 0.5, Y);
  float skin = max(skinness(sm.rgb), skinness(wide) * pale) * (1.0 - smoothstep(0.05, 0.09, E));
  // In a greyscale picture anything smooth might be a face, its shaded side and the eyes included.
  return max(skin, u_gray * (1.0 - smoothstep(0.05, 0.09, E)) * smoothstep(0.02, 0.08, Y));
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 sp = seedPos(c);
  vec2 uv = sp / u_lrSize;
  vec3 col = textureLod(u_smooth, uv, 0.5 - u_half).rgb;
  vec4 sm = textureLod(u_smooth, uv, u_lodG);
  vec4 ft = textureLod(u_feat, uv, u_lodG);
  float rangeR = textureLod(u_hi, uv, u_lodG).a - textureLod(u_lo, uv, u_lodG).a;

  // --- soft classes -------------------------------------------------------
  float E = sqrt(max(ft.z, 0.0));        // rms gradient
  float cohR = length(ft.xy) / (ft.z + 1e-4);   // region-scale coherence
  float Y = luma(sm.rgb);
  float mxc = max(sm.r, max(sm.g, sm.b)), mnc = min(sm.r, min(sm.g, sm.b));
  float sat = (mxc - mnc) / (mxc + 0.05);
  float f_any = 1.0;
  float f_flat = 1.0 - smoothstep(0.010, 0.035, E);
  // Soft: one smooth ramp (shading, something out of focus) rather than texture.
  float lodR = min(u_lodG, 2.0 - u_half);
  float f_soft = rampness(textureLod(u_grad, uv, lodR).xy, textureLod(u_feat, uv, lodR).w) * (1.0 - smoothstep(0.05, 0.09, E));
  float f_dir = smoothstep(0.02, 0.06, E) * smoothstep(0.25, 0.6, cohR) * (1.0 - f_soft);
  float f_busy = smoothstep(0.035, 0.09, E) * (1.0 - smoothstep(0.2, 0.55, cohR));
  float f_dark = 1.0 - smoothstep(0.10, 0.28, Y);
  float f_bright = smoothstep(0.62, 0.85, Y);
  float f_gray = 1.0 - smoothstep(0.08, 0.25, sat);
  float f_sat = smoothstep(0.35, 0.6, sat) * smoothstep(0.2, 0.4, mxc);
  float f_warm = smoothstep(0.05, 0.18, sm.r - sm.b) * step(sm.b, sm.g + 0.03) * step(sm.g, sm.r);
  float f_green = smoothstep(0.02, 0.10, sm.g - max(sm.r, sm.b));
  float f_blue = smoothstep(0.03, 0.14, sm.b - sm.r) * step(sm.g * 0.85, sm.b);
  // Sky, or what passes for it: smooth, light, blue or grey, in the upper part of the picture.
  float f_sky = (1.0 - smoothstep(0.02, 0.06, E)) * smoothstep(0.4, 0.6, Y) * max(f_blue, f_gray) * (1.0 - smoothstep(0.45, 0.7, uv.y));
  // What borders on skin counts as skin: eyes, lips, a cheek with glitter on it.
  vec3 wide = textureLod(u_smooth, uv, u_lodG + 1.5).rgb;
  float f_skin = skinAt(uv);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++)
    f_skin = max(f_skin, smoothstep(0.3, 0.8, skinAt(clamp(uv + vec2(i, j) * u_G / u_lrSize, 0.0, 1.0))));
  // Built, printed or drawn: straight edges at right angles. Made patterns grow nowhere else.
  float f_made = madeAt(u_made, u_ink, u_feat, uv, u_lodG);
  // How much of the contrast here runs at right angles, straight or not (as in MADE): letters
  // and frames do, fur and leaves go every which way.
  vec4 ftG = textureLod(u_feat, uv, u_lodG);
  float a2 = length(ftG.xy) / (ftG.z + 1e-5);
  float rightAngles = length(textureLod(u_ink, uv, u_lodG - MADE_LEVEL).zw) / (ftG.z + 1e-5) - a2 * a2;
  // Sign boards: strong local contrast throughout, edges in more than one direction, not foliage
  // or a face; and made, or lettering at right angles (fur, too, has contrast and edges).
  float f_text = smoothstep(0.22, 0.38, rangeR) * smoothstep(0.045, 0.09, E) * (1.0 - smoothstep(0.5, 0.85, cohR))
               * (1.0 - f_green) * (1.0 - skinness(wide)) * max(f_made, smoothstep(0.15, 0.3, rightAngles));

  // --- region key: seeds that look alike inside one coarse cell share everything
  vec2 warp = (vec2(vnoise(sp / (u_G * 4.0)), vnoise(sp / (u_G * 4.0) + 37.0)) - 0.5) * u_G * 3.0;
  float CG = u_G * 3.2;
  vec2 cc = floor((sp + warp) / CG);
  vec2 jit = h22(cc + 5.0);
  bool isText = f_text > 0.5;
  float f_quiet = max(f_skin, max(f_sky, f_soft));
  bool isQuiet = !isText && f_quiet > 0.5;
  float qY = floor(Y * 5.0 + jit.x);
  vec2 qC = floor(vec2(sm.r - sm.g, sm.b - 0.5 * (sm.r + sm.g)) / 0.13 + jit);
  float qK = floor(f_flat * 1.99) + 2.0 * floor(f_dir * 1.99) + (isText ? 4.0 : 0.0)
           + (isQuiet ? 16.0 : 0.0) + (f_made > 0.5 ? 32.0 : 0.0);
  uint key = hash2u(ivec2(cc));
  key = hashu(key ^ (uint(int(qY) + 64) * 0x9E3779B1U));
  key = hashu(key ^ (uint(int(qC.x) + 64) * 0x85EBCA6BU));
  key = hashu(key ^ (uint(int(qC.y) + 64) * 0xC2B2AE35U));
  key = hashu(key ^ (uint(int(qK)) * 0x27D4EB2FU));
  uint k1 = hashu(key + 1U), k2 = hashu(key + 2U), k3 = hashu(key + 3U);
  vec4 rnd = vec4(float(k1 & 0xffffU), float(k1 >> 16), float(k2 & 0xffffU), float(k2 >> 16)) / 65536.0;
  float rPick = float(k3 & 0xffffU) / 65536.0, rUnit = float(k3 >> 16) / 65536.0;

  // --- weighted draw ------------------------------------------------------
  float w[N];
${weights}
  float tot = 0.0;
  for (int i = 0; i < N; i++) {
    if (isText) w[i] *= FOR_TEXT[i];
    else if (isQuiet) w[i] *= FOR_QUIET[i];
    if (!NATURAL[i]) w[i] *= f_made;
    w[i] = w[i] * w[i];
    tot += w[i];
  }
  int id = 0;
  float acc = 0.0, target = rPick * tot;
  for (int i = 0; i < N; i++) { acc += w[i]; if (target < acc) { id = i; break; } }
  if (u_only >= 0) id = u_only;

  // --- reference direction: the coarse cell's dominant structure
  vec2 origin = clamp((cc + 0.5) * CG - warp, vec2(0.0), u_lrSize);
  vec4 fc = textureLod(u_feat, origin / u_lrSize, u_lodG + 1.5);
  float cohC = length(fc.xy) / (fc.z + 1e-4);
  // (else about upright, like most of what people build)
  float theta = cohC > 0.2 && fc.z > 2e-4 ? 0.5 * atan(-fc.y, -fc.x) : (rnd.w - 0.5) * 0.4;

  // A repeat finer than a few output pixels reads as a defect, not as a material: such a
  // pattern is drawn an octave larger.
  float unitPx = mix(UNIT_LO[id], UNIT_HI[id], rUnit) * sqrt(u_D / 4.0);
  if (PERIODIC[id]) unitPx *= exp2(ceil(max(0.0, log2(${f(MIN_PERIOD)} / unitPx))));
  float unit = unitPx / u_D;
  // Line work is dark on a light ground and light on a dark one.
  oA = vec4(col, float(id));
  oB = vec4(origin, theta, unit * (Y > 0.3 ? 1.0 : -1.0));
  oC = rnd;
  oD = vec4(f_text, f_quiet, f_made, 0.0);
}`;
}

// --- per-tile synthesis -------------------------------------------------------
// Three steps so that no shader ever contains more than one template:
//   base      upscale + which two seeds own each pixel        (one pass)
//   template  one small program per template, drawn only where its regions are,
//             adding its detail into a float buffer             (two cheap passes per template in use)
//   compose   base + detail -> image                           (one pass)

/** Base pass: edge-steered upscale and region assignment for one output tile. */
export function buildBaseFS(templates: readonly Template[]): string {
  const n = templates.length;
  return `${HEAD}${LIB}${REGION_COMMON}${FLOW_COMMON}
uniform sampler2D u_src;
uniform sampler2D u_feat;
uniform sampler2D u_coef;
uniform sampler2D u_smooth;
uniform sampler2D u_lo;
uniform sampler2D u_hi;
uniform sampler2D u_seedA;
uniform sampler2D u_seedC;
uniform vec2 u_lrSize;
uniform vec2 u_tileOrg;   // output-pixel position of this tile texture's corner
${STEER}
layout(location = 0) out vec4 oBase;    // rgb upscaled colour, a tone (0..1 between local dark and bright)
layout(location = 1) out vec4 oAssign;  // r,g template ids of the two nearest seeds, b runner-up weight * 2, a packed cell offsets

const int N = ${n};
// Templates that read c.q need a cross-fade between seeds even inside one region.
const bool FLOW[N] = bool[N](${templates.map((t) => (/\bc\.q\b/.test(t.glsl) ? 'true' : 'false')).join(', ')});

void main() {
  vec2 p = (gl_FragCoord.xy + u_tileOrg) / u_S;   // low-res coordinates
  vec2 uv = p / u_lrSize;
  vec3 base = enlarged(p);
  vec4 lo = textureLod(u_lo, uv, 0.0), hi = textureLod(u_hi, uv, 0.0);
  float tone = clamp((luma(base) - lo.a) / max(hi.a - lo.a, 1e-3), 0.0, 1.0);
  oBase = vec4(base, tone);

  // Nearest two seeds by position + colour distance (SLIC-style), so region
  // borders run along image edges rather than along the seed lattice. Across an
  // edge the pixel is compared by the colour of the side it is on, not by the
  // in-between colour, or every edge would become a sliver region of its own.
  vec3 col = mix(textureLod(u_smooth, uv, 0.0).rgb, tone > 0.5 ? hi.rgb : lo.rgb, smoothstep(0.08, 0.2, hi.a - lo.a));
  ivec2 grid = textureSize(u_seedA, 0);
  ivec2 gc = ivec2(floor(p / u_G));
  // Where colour does not decide, borders would be straight Voronoi edges: wobble them.
  vec2 pw = p + (vec2(vnoise(p * 3.0 / u_G), vnoise(p * 3.0 / u_G + 19.0)) - 0.5) * u_G * 0.45;
  float d1 = 1e9, d2 = 1e9;
  int k1 = 4, k2 = 4;
  float id1 = 0.0, id2 = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec2 c = gc + ivec2(i, j);
    if (c.x >= 0 && c.y >= 0 && c.x < grid.x && c.y < grid.y) {
      vec4 A = texelFetch(u_seedA, c, 0);
      vec2 dd = (pw - seedPos(c)) / u_G;
      vec3 dc = col - A.rgb;
      float id = A.a;
      float D = dot(dd, dd) + min(25.0 * dot(dc, dc), 2.5);
      int k = (i + 1) + 3 * (j + 1);
      if (D < d1) { d2 = d1; k2 = k1; id2 = id1; d1 = D; k1 = k; id1 = id; }
      else if (D < d2) { d2 = D; k2 = k; id2 = id; }
    }
  }
  float wB = d2 < 1e8 ? 0.5 - 0.5 * smoothstep(0.0, 0.22, d2 - d1) : 0.0;
  ivec2 c1 = gc + ivec2(k1 % 3, k1 / 3) - 1, c2 = gc + ivec2(k2 % 3, k2 / 3) - 1;
  // Two seeds of the same region draw the same rigid pattern: no blend needed.
  if (id1 == id2 && !FLOW[int(id1 + 0.5)] && texelFetch(u_seedC, c1, 0) == texelFetch(u_seedC, c2, 0)) wB = 0.0;
  oAssign = vec4(id1 / 255.0, id2 / 255.0, wB * 2.0, float(k1 + 9 * k2) / 255.0);
}`;
}

/** One template's program: evaluates it for the pixels of one seed slot and adds into the detail buffer. */
export function buildTemplateFS(t: Template, id: number): string {
  return `${HEAD}${LIB}${REGION_COMMON}${FLOW_COMMON}
uniform sampler2D u_base;
uniform sampler2D u_assign;
uniform sampler2D u_feat;
uniform sampler2D u_seedB;
uniform sampler2D u_seedC;
uniform sampler2D u_drift;
uniform vec2 u_lrSize;
uniform vec2 u_tileOrg;
uniform int u_slot;       // 0: pixels whose nearest seed drew this template, 1: runner-up seed
out vec4 o;               // r: detail times weight (added up over templates)

${t.glsl}

void main() {
  ivec2 it = ivec2(gl_FragCoord.xy);
  vec4 asg = texelFetch(u_assign, it, 0);
  float wB = asg.b * 0.5;
  int id = int((u_slot == 0 ? asg.r : asg.g) * 255.0 + 0.5);
  float w = u_slot == 0 ? 1.0 - wB : wB;
  if (id != ${id} || w < 0.004) discard;

  vec2 p = (gl_FragCoord.xy + u_tileOrg) / u_S;
  int pk = int(asg.a * 255.0 + 0.5);
  if (u_slot == 1) pk /= 9;
  ivec2 cell = ivec2(floor(p / u_G)) + ivec2(pk % 3, (pk / 3) % 3) - 1;
  vec4 B = texelFetch(u_seedB, cell, 0), C = texelFetch(u_seedC, cell, 0);
  vec2 dblT; float coh, E;
  flowAt(textureLod(u_feat, p / u_lrSize, 0.0), dblT, coh, E);
  float flowW = smoothstep(0.25, 0.6, coh) * smoothstep(0.015, 0.04, E);
  // Angle of the local flow relative to the region's reference, unwrapped so
  // the 180-degree ambiguity only shows where the flow is perpendicular to it.
  float th = B.z, unit = abs(B.w);
  vec2 e = vec2(cos(2.0 * th), sin(2.0 * th));
  vec2 rel = vec2(dblT.x * e.x + dblT.y * e.y, dblT.y * e.x - dblT.x * e.y);
  float ang = th + 0.5 * atan(rel.y, rel.x) * flowW;
  vec4 bs = texelFetch(u_base, it, 0);
  vec4 drift = textureLod(u_drift, p / u_lrSize, 0.0);
  vec2 pd = p + drift.xy;
  Ctx c;
  c.q = rot(-ang) * (pd - seedPos(cell)) / unit;
  c.r = rot(-th) * (pd - B.xy) / unit;
  c.a = rot((C.x - 0.5) * -0.12) * (p + 0.5 * drift.xy - B.xy) / unit;
  c.px = 1.0 / (u_S * unit);
  c.w = drift.z / (u_D * unit);
  c.tone = bs.a;
  c.luma = luma(bs.rgb);
  c.coh = coh * smoothstep(0.015, 0.04, E);
  float along = 0.5 * atan(rel.y, rel.x);
  c.flow = vec2(cos(along), sin(along));
  c.rnd = C;
  c.salt = floor(C.yz * 4096.0);
  c.ground = sign(B.w);
  // Some regions speak up, some mumble.
  float d = clamp(T_${t.name}(c), -1.0, 1.0) * mix(0.6, 1.2, fract(C.z * 7.0)) * drift.w;
${t.aperiodic ? '' : '  // Shrunk to a few pixels a repeat, a pattern averages out, as it would in a smaller copy.\n  d *= smoothstep(2.5, 6.0, 1.0 / c.px);'}
  o = vec4(d * ${f(t.gain ?? 1)} * w, 0.0, 0.0, 0.0);
}`;
}

/** Compose: redraw unresolved lettering, then add the templates' detail. */
export const COMPOSE_FS = `${HEAD}${LIB}${REDRAW}${RAMP}
uniform sampler2D u_grad;
uniform sampler2D u_coef;
uniform sampler2D u_base;
uniform sampler2D u_assign;
uniform sampler2D u_detail;
uniform sampler2D u_smooth;
uniform sampler2D u_feat;
uniform sampler2D u_lo;
uniform sampler2D u_hi;
uniform sampler2D u_mush;
uniform sampler2D u_seedD;
uniform sampler2D u_drift;
uniform float u_half;
uniform vec2 u_lrSize;
uniform vec2 u_tileOrg;
uniform float u_G;
uniform float u_S;
uniform float u_D;
uniform float u_strength;
uniform float u_flat;     // 1 for a picture drawn in flat colours: a screenshot, a cartoon
uniform int u_debug;      // 0 normal, 1 region overlay, 2 detail only, 3 base only, 4 text/mush/edge, 5 tone/range/field, 6 soft, 7 how much the patterns show, 8 made/text
out vec4 o;

vec3 idColor(float id) {
  float h = fract(id * 0.61803398875 + 0.13);
  return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0) * 0.8 + 0.2;
}

void main() {
  ivec2 it = ivec2(gl_FragCoord.xy);
  vec2 p = (gl_FragCoord.xy + u_tileOrg) / u_S;
  vec2 uv = p / u_lrSize;
  vec4 bs = texelFetch(u_base, it, 0);
  float d = texelFetch(u_detail, it, 0).r;
  vec3 base = bs.rgb;
  float tone = bs.a;
  float Y = luma(base);
  float lo = textureLod(u_lo, uv, 0.0).a, hi = textureLod(u_hi, uv, 0.0).a;
  float rng = max(hi - lo, 0.0);
  vec4 sm = textureLod(u_smooth, uv, 0.0);
  float skin = skinness(sm.rgb);
  vec4 ft = textureLod(u_feat, uv, 0.0);
  float coh = length(ft.xy) / (ft.z + 3e-4);
  // The ramp of a strong edge (not the flat ground on either side of it): detail
  // keeps off it, so outlines stay clean and stay where they are.
  float edge = smoothstep(0.10, 0.30, rng) * smoothstep(0.04, 0.25, min(tone, 1.0 - tone))
             * mix(0.5, 1.0, smoothstep(0.3, 0.7, coh));

  // 1. Redraw. On sign boards, where the image has two-tone contrast it could
  // not resolve, a field of strokes shifts each pixel's place between the local
  // dark and bright colour and a steep curve snaps it to one of them: mush
  // becomes strokes, as heavy as the mush was dark. Clean large shapes only
  // get crisper.
  vec3 wide = textureLod(u_smooth, uv, 3.0 - u_half).rgb;
  float text = texture(u_seedD, p / (u_G * vec2(textureSize(u_seedD, 0)))).r
             * (1.0 - max(skin, skinness(textureLod(u_smooth, uv, 4.5 - u_half).rgb)))   // not on a face, eyes included
             * (1.0 - smoothstep(0.0, 0.04, wide.g - max(wide.r, wide.b)));   // nor foliage
  // Hard-edged drawings (pixel art, the rules of a screenshot) are left as they are.
  float hard = texture(u_coef, uv).a;
  // So is a drawing in flat colours (a screenshot, a cartoon), outlines and all: there any
  // pattern looks like dirt, and things only grow once someone zooms in.
  vec4 marks = textureLod(u_mush, uv, 0.0);
  float clean = max(hard, u_flat * smoothstep(0.1, 0.3, marks.g));
  float has = smoothstep(0.35, 0.6, text) * smoothstep(0.07, 0.22, rng) * (1.0 - clean);
  float mush = smoothstep(0.2, 0.4, marks.r);
  float mid = smoothstep(0.02, 0.3, min(tone, 1.0 - tone));
  // Ink is whichever of the two local colours there is less of.
  float gLo = textureLod(u_lo, uv, 2.0 - u_half).a, gHi = textureLod(u_hi, uv, 2.0 - u_half).a;
  float ground = clamp(((luma(textureLod(u_smooth, uv, 2.0 - u_half).rgb) - gLo) / max(gHi - gLo, 1e-3) - 0.5) * 8.0, -1.0, 1.0);
  float pitch = 6.5 * sqrt(u_D / 4.0) / u_D;   // stroke spacing, low-res px
  vec4 drift = textureLod(u_drift, uv, 0.0);
  // An outline the picture resolved is drawn as it is: strokes are made up only where the tone
  // hangs in between.
  float resolved = smoothstep(0.25, 0.5, marks.b);
  float field = has * mush < 0.01 ? 0.0
    : ground * redrawField(p + 0.7 * drift.xy, pitch) * (1.0 - resolved);
  float tt = tone + u_strength * 0.7 * field * mid * mush;
  float g = mix(1.0, 5.0, has);
  float s = 0.5 + 0.5 * tanh(g * (tt - 0.5)) / tanh(0.5 * g);
  float Y2 = Y + has * rng * (s - tone);

  // 2. Additive detail. Its amplitude follows how busy the surroundings are
  // (a wall gets a little, foliage a lot), drops in the dark and on skin, and
  // makes way for the redraw.
  float act = sqrt(max(textureLod(u_feat, uv, 2.5 - u_half).z, 0.0));
  float soft = rampness(textureLod(u_grad, uv, 1.0 - u_half).xy, textureLod(u_feat, uv, 1.0 - u_half).w);
  float border = texelFetch(u_assign, it, 0).b;   // 1 where one region gives way to another
  float amp = (0.04 + 0.9 * min(act, 0.1)) * mix(0.5, 1.0, smoothstep(0.0, 0.5, Y))
            * (1.0 - edge) * (1.0 - 0.6 * border) * (1.0 - 0.7 * skin) * (1.0 - 0.6 * soft) * (1.0 - has * mush) * (1.0 - clean);

  // Per channel, detail may not ask for much more than the headroom to black or
  // white: a zero-mean pattern cannot exist on a saturated colour, and what would
  // clip here comes back as a brightness error after back-projection.
  // (The redraw moves between two colours the image already has, so it is exempt.)
  vec3 tint = mix(vec3(1.0), base / max(Y, 0.05), 0.5);
  vec3 rgb = clamp(base + (Y2 - Y) * tint, 0.0, 1.0);
  vec3 room = min(rgb, 1.0 - rgb) + 0.30;
  rgb += room * tanh(u_strength * amp * d * tint / room);

  if (u_debug == 1) {
    vec4 asg = texelFetch(u_assign, it, 0);
    rgb = mix(mix(vec3(Y), idColor(asg.r * 255.0), 0.55), vec3(0.0), smoothstep(0.55, 1.0, asg.b));
  } else if (u_debug == 2) {
    rgb = vec3(0.5 + 4.0 * (luma(rgb) - Y));
  } else if (u_debug == 3) {
    rgb = base;
  } else if (u_debug == 4) {
    rgb = vec3(text, mush, edge);
  } else if (u_debug == 5) {
    rgb = vec3(tone, rng * 2.0, 0.5 + 0.5 * field);
  } else if (u_debug == 6) {
    rgb = vec3(soft, act * 8.0, skin);
  } else if (u_debug == 8) {
    // Where the picture is built, printed or drawn (red) and where text is (green), over its brightness.
    vec4 cls = texture(u_seedD, p / (u_G * vec2(textureSize(u_seedD, 0))));
    rgb = mix(vec3(Y), vec3(1.0, 0.0, 0.0), 0.6 * cls.z) + vec3(0.0, 0.5 * cls.x, 0.0);
  } else if (u_debug == 7) {
    // Patterns are lost on the eye where a lot is going on anyway, and grain is not one.
    float pattern = texelFetch(u_assign, it, 0).r * 255.0 > 0.5 ? 1.0 : 0.1;
    rgb = vec3(0.35 * u_strength * pattern * amp * abs(d) / pow(act + 0.03, 1.5));
  }
  o = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}`;

// --- back-projection ----------------------------------------------------------

/**
 * Residual per low-res pixel, in 8-bit levels: source minus the box average of
 * the output tile. Computed on integers so the last round can be exact.
 */
export const RESID_FS = `${HEAD}
uniform sampler2D u_hr;
uniform sampler2D u_src;
uniform ivec2 u_tileLr;  // low-res pixel of the tile texture's corner
uniform int u_S;
uniform int u_exact;     // 1: residual for the per-block rounds (scatter, exact)
out vec4 o;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy);
  vec3 acc = vec3(0.0);
  for (int y = 0; y < u_S; y++) for (int x = 0; x < u_S; x++)
    acc += floor(texelFetch(u_hr, i * u_S + ivec2(x, y), 0).rgb * 255.0 + 0.5);
  ivec2 g = clamp(i + u_tileLr, ivec2(0), textureSize(u_src, 0) - 1);
  float n2 = float(u_S * u_S);
  vec3 r = floor(texelFetch(u_src, g, 0).rgb * 255.0 + 0.5) - acc / n2;
  if (u_exact == 1) {
    // Only pixels that are not already at black/white can take the correction:
    // share the block's residual among those.
    vec3 room = vec3(0.0);
    for (int y = 0; y < u_S; y++) for (int x = 0; x < u_S; x++) {
      vec3 c = texelFetch(u_hr, i * u_S + ivec2(x, y), 0).rgb * 255.0;
      room += mix(step(0.5, c), step(c, vec3(254.5)), step(0.0, r));
    }
    r *= n2 / max(room, 1.0);
  }
  o = vec4(r, 1.0);
}`;

/**
 * One smoothing round, worked out on the residuals alone: adding `gain` times the residual back
 * smoothly (bilinear) takes its block average off what is left, and that average is a fixed 3x3
 * filter. So the rounds cost a few hundred texels each, not the tile. Keeps what is left, and the
 * sum to add.
 */
export const SOLVE_FS = `${HEAD}
uniform sampler2D u_left;
uniform sampler2D u_sum;
uniform float u_gain;
uniform float u_first;      // 1: the sum starts here
uniform int u_S;
layout(location = 0) out vec4 oLeft;
layout(location = 1) out vec4 oSum;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy), mx = textureSize(u_left, 0) - 1;
  // Block average of a bilinear interpolation: 1/8, 3/4, 1/8 (a little less spread for an odd S).
  float side = 0.125 * (1.0 - float(u_S & 1) / float(u_S * u_S));
  vec3 w = vec3(side, 1.0 - 2.0 * side, side);
  vec3 avg = vec3(0.0);
  for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++)
    avg += w[x] * w[y] * texelFetch(u_left, clamp(i + ivec2(x, y) - 1, ivec2(0), mx), 0).rgb;
  vec4 r = texelFetch(u_left, i, 0);
  oLeft = vec4(r.rgb - u_gain * avg, 1.0);
  oSum = vec4(u_gain * r.rgb + (u_first > 0.5 ? vec3(0.0) : texelFetch(u_sum, i, 0).rgb), 1.0);
}`;

/**
 * Add the residual back. The smooth rounds' sum goes first (bilinear). What they
 * leave behind (the source's own pixel noise, mostly) is then given to each
 * block unevenly, pixel by pixel, so that it shows as grain and not as a grid
 * of squares. The last round adds each block's remaining fraction of a level
 * with an ordered dither, so the 8-bit output box-averages back to the source
 * exactly (barring clipping).
 */
export const CORRECT_FS = `${HEAD}
uniform sampler2D u_hr;
uniform sampler2D u_resid;
uniform int u_S;
uniform int u_bits;       // log2(S) when S is a power of two, else 0
uniform int u_mode;       // 0 smooth, 1 exact, 2 none (debug views), 3 scatter
uniform vec2 u_tileOrg;   // position of the tile texture's corner in the target drawn to
uniform ivec2 u_blkOrg;   // input pixel of the tile texture's corner (so the scatter is the same in any tile)
out vec4 o;

// A permutation of 0..S*S-1 over the block: Bayer order for powers of two.
float ditherRank(ivec2 b) {
  if (u_bits == 0) return float(b.y * u_S + (b.x + 2 * b.y) % u_S);
  int v = 0;
  for (int k = 0; k < u_bits; k++) {
    int x = (b.x >> k) & 1, y = (b.y >> k) & 1;
    v = (v << 2) | ((x ^ y) << 1) | y;
  }
  return float(v);
}

void main() {
  vec2 t = gl_FragCoord.xy - u_tileOrg;   // position inside the tile texture
  ivec2 it = ivec2(floor(t));
  vec3 c = texelFetch(u_hr, it, 0).rgb;
  if (u_mode == 0) {
    // Bilinear by hand, with weights that depend only on the position inside the block: the
    // sampler's own sub-texel rounding would depend on where the tile starts.
    ivec2 blk = it / u_S;
    vec2 fr = (vec2(it - blk * u_S) + 0.5) / float(u_S) - 0.5;
    ivec2 b0 = blk + ivec2(floor(fr)), mx = textureSize(u_resid, 0) - 1;
    vec2 w = fr - floor(fr);
    vec3 r00 = texelFetch(u_resid, clamp(b0, ivec2(0), mx), 0).rgb;
    vec3 r10 = texelFetch(u_resid, clamp(b0 + ivec2(1, 0), ivec2(0), mx), 0).rgb;
    vec3 r01 = texelFetch(u_resid, clamp(b0 + ivec2(0, 1), ivec2(0), mx), 0).rgb;
    vec3 r11 = texelFetch(u_resid, clamp(b0 + ivec2(1, 1), ivec2(0), mx), 0).rgb;
    c += mix(mix(r00, r10, w.x), mix(r01, r11, w.x), w.y) / 255.0;
  } else if (u_mode == 3) {
    // Weights 0..2 over the block's pixels, in a dither order shifted at random per block; they sum to S*S.
    ivec2 blk = it / u_S, g = blk + u_blkOrg;
    uint h = uint(g.x) * 0x9E3779B1U ^ uint(g.y) * 0x85EBCA6BU;
    h ^= h >> 15; h *= 0x2C1B3C6DU; h ^= h >> 12;
    float n = float(u_S * u_S);
    float w = 2.0 * (mod(ditherRank(it % u_S) + float(h % uint(u_S * u_S)), n) + 0.5) / n;
    vec3 c8 = c * 255.0;
    vec3 r = texelFetch(u_resid, blk, 0).rgb;
    vec3 canTake = mix(step(0.5, c8), step(c8, vec3(254.5)), step(0.0, r));
    c = (c8 + r * w * canTake) / 255.0;
  } else if (u_mode == 1) {
    float th = (ditherRank(it % u_S) + 0.5) / float(u_S * u_S);
    vec3 c8 = floor(c * 255.0 + 0.5);
    vec3 r = texelFetch(u_resid, it / u_S, 0).rgb;
    vec3 canTake = mix(step(0.5, c8), step(c8, vec3(254.5)), step(0.0, r));   // not already clipped that way
    c = (c8 + floor(r + th) * canTake) / 255.0;
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// --- measuring and showing ------------------------------------------------------

/**
 * Consistency of a finished tile with the input, per input pixel: the output block averaged and
 * rounded to 8 bits (in integers, so the rounding is exact) against the input pixel.
 * r: mean difference over the channels, g: largest, b: 1 if all equal, a: 1 if counted (mosaic
 * pixels are not: their blocks are meant to change).
 */
export const CHECK_FS = `${HEAD}
uniform sampler2D u_out;
uniform sampler2D u_src;
uniform ivec2 u_outOrg;   // texel of the tile's first output pixel in u_out
uniform ivec2 u_srcOrg;   // input pixel of the tile's first block
uniform int u_S;
out vec4 o;
void main() {
  ivec2 i = ivec2(gl_FragCoord.xy);
  ivec3 acc = ivec3(0);
  for (int y = 0; y < u_S; y++) for (int x = 0; x < u_S; x++)
    acc += ivec3(texelFetch(u_out, u_outOrg + i * u_S + ivec2(x, y), 0).rgb * 255.0 + 0.5);
  int n = u_S * u_S;
  ivec3 mean = (2 * acc + n) / (2 * n);
  vec4 s = texelFetch(u_src, u_srcOrg + i, 0);
  ivec3 d = abs(mean - ivec3(s.rgb * 255.0 + 0.5));
  o = vec4(float(d.r + d.g + d.b) / 3.0, float(max(d.r, max(d.g, d.b))),
           d == ivec3(0) ? 1.0 : 0.0, s.a > 0.5 ? 0.0 : 1.0);
}`;

/**
 * Draw part of a texture onto the canvas. Coordinates are top-left based in both. Minifying (up
 * to 2 texels per pixel, more with u_lod) takes four bilinear taps over the pixel's footprint;
 * mode 1 shows texels as squares, mode 2 is one flat colour. A disc (centre, radius > 0) keeps
 * only what is inside it: a loupe.
 */
export const PRESENT_FS = `${HEAD}
uniform sampler2D u_tex;
uniform vec4 u_src;       // source rect in texels: x, y, w, h
uniform vec4 u_dst;       // destination rect in canvas pixels
uniform float u_canvasH;
uniform int u_mode;
uniform vec3 u_disc;
out vec4 o;
void main() {
  vec2 fc = vec2(gl_FragCoord.x, u_canvasH - gl_FragCoord.y);
  vec2 t = (fc - u_dst.xy) / u_dst.zw;
  if (u_disc.z > 0.0 && length(fc - u_disc.xy) > u_disc.z) discard;
  if (u_mode == 2) {
    o = vec4(u_src.rgb, 1.0);
    return;
  }
  vec2 size = vec2(textureSize(u_tex, 0));
  vec2 s = u_src.xy + t * u_src.zw;
  if (u_mode == 1) {
    o = vec4(texelFetch(u_tex, clamp(ivec2(floor(s)), ivec2(0), ivec2(size) - 1), 0).rgb, 1.0);
    return;
  }
  vec2 r = u_src.zw / u_dst.zw;   // texels per pixel
  vec2 lo = u_src.xy + 0.5, hi = u_src.xy + u_src.zw - 0.5;
  // One sample enlarging; shrinking, enough to miss no texel (each reads two across).
  float most = max(r.x, r.y);
  int n = most > 1.01 ? clamp(int(ceil(most * 0.5)), 2, 8) : 1;
  vec3 c = vec3(0.0);
  for (int y = 0; y < n; y++) for (int x = 0; x < n; x++)
    c += texture(u_tex, clamp(s + ((vec2(x, y) + 0.5) / float(n) - 0.5) * r, lo, hi) / size).rgb;
  o = vec4(c / float(n * n), 1.0);
}`;
