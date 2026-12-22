// GLSL for zooming past the result's own pixels: the template library on ever finer levels
// (core/levels.ts, ../depths.ts). One small program per template fills up to four levels at once, one to a
// channel; the last pass puts the levels on top of the enlarged result, coarse to fine.

import { type DeepTemplate, glslFloat as f } from '../template.ts';
import { LIB } from './lib.ts';
import { HEAD, RAMP } from './passes.ts';

/** Levels evaluated by one program run, one per channel. */
export const LEVELS_PER_RUN = 4;
/** Runs the last pass can put together: one at full resolution, the rest at a quarter. */
export const MAX_RUNS = 5;

/** Side of a level-0 region over the template's unit: units across a region on any level. */
const REGION = 110;

/** A program that draws one template's regions on up to four levels: detail, and what colour. */
export function buildLevelFS(t: DeepTemplate): string {
  const unit = (t.unit[0] + t.unit[1]) / 2;
  return `${HEAD}${LIB}
uniform ivec2 u_cell[${LEVELS_PER_RUN}];   // region at the corner of the view
uniform vec4 u_level[${LEVELS_PER_RUN}];   // xy where the corner is in it, z regions per rendered pixel (0: no such level), w side in low-res px
uniform uint u_depth[${LEVELS_PER_RUN}];   // a number of its own for every level
uniform vec4 u_share[${LEVELS_PER_RUN}];   // which regions are this template's: xy of the ordinary ones, zw of the quiet ones
uniform vec2 u_shareNatural[${LEVELS_PER_RUN}];   // and of the natural ones (neither quiet nor made)
uniform vec2 u_corner;    // low-res position of the corner
uniform float u_bare;     // contrast of the faintest regions
uniform vec4 u_grain;     // contrast of grain, by level
uniform vec2 u_lrSize;
uniform float u_G;
uniform sampler2D u_smooth;
uniform sampler2D u_seedD;
layout(location = 0) out vec4 oDetail;
layout(location = 1) out vec4 oHue;

float hue;   // -1..1: away from the level's own colour, or towards it

${t.glsl}

void main() {
  vec4 sum = vec4(0.0), hues = vec4(0.0);
  bool drawn = false;
  for (int i = 0; i < ${LEVELS_PER_RUN}; i++) {
    float step1 = u_level[i].z;
    vec4 share = u_share[i];
    vec2 shareN = u_shareNatural[i];
    if (step1 == 0.0 || max(max(share.y, share.w), shareN.y) == 0.0) continue;
    // Region borders are bent by waves that repeat every 16 regions, so they need no large numbers.
    ivec2 low = u_cell[i] & 15;
    vec2 v = vec2(low) + u_level[i].xy + gl_FragCoord.xy * step1;
    const float W = 6.28318531 / 16.0;
    v += 0.26 * sin(W * (2.0 * v.yx + vec2(1.0, 3.0) * v.xy) + vec2(0.7, 2.9))
       + 0.10 * sin(W * 5.0 * v.yx + vec2(4.1, 1.3));
    ivec2 rel = ivec2(floor(v));
    vec2 at = v - vec2(rel);
    ivec2 cell = (u_cell[i] & ~15) + rel;
    // Nearly half of the two-by-two blocks are one region, so that no grid shows.
    ivec2 block = cell >> 1;
    uint h = hashu(uint(block.x) * 0x85EBCA6BU + hashu(uint(block.y) ^ u_seed ^ u_depth[i]));
    float size = (h & 255U) < 115U ? 2.0 : 1.0;
    if (size > 1.5) {
      at = (at + vec2(cell & 1)) * 0.5;
      rel = (rel >> 1) << 1;
    } else h = hashu(uint(cell.x) * 0x9E3779B1U + hashu(uint(cell.y) ^ u_seed ^ u_depth[i]));
    uint h1 = hashu(h + 1U), h2 = hashu(h + 2U), h3 = hashu(h + 3U);
    float pick = float(h >> 8) / 16777216.0;
    bvec3 mine = bvec3(pick >= share.x && pick < share.y, pick >= share.z && pick < share.w,
                       pick >= shareN.x && pick < shareN.y);
    if (!any(mine)) continue;
    // Skin, sky and soft shading take nothing but the quiet templates, and what is not built,
    // printed or drawn the natural ones, judged once per region (see the seed table's seedD).
    vec2 centre = clamp(u_corner + (vec2(rel - low) + 0.5 * size - u_level[i].xy) * u_level[i].w, vec2(0.0), u_lrSize);
    vec4 cls = textureLod(u_seedD, centre / (u_G * vec2(textureSize(u_seedD, 0))), 0.0);
    if (cls.y > 0.35 ? !mine.y : cls.z < 0.5 ? !mine.z : !mine.x) continue;
    drawn = true;

    vec4 rnd = vec4(float(h1 & 0xffffU), float(h1 >> 16), float(h2 & 0xffffU), float(h2 >> 16)) / 65536.0;
    float units = ${f(REGION / unit)} * mix(0.75, 1.3, rnd.y) * size;
    vec2 x = (at - 0.5) * units;
    // Line weight and contrast drift across the region, and the pattern gives way at its border.
    float drift = sin(at.x * 5.0 + rnd.x * 40.0) * cos(at.y * 4.0 + rnd.z * 40.0);
    vec2 e = min(at, 1.0 - at);
    float border = ${t.aperiodic ? '1.0' : 'smoothstep(0.0, 0.08, min(e.x, e.y) * size)'};
    Ctx c;
    c.r = rot((rnd.w - 0.5) * 1.2) * x;
    c.q = c.r;
    c.a = rot((rnd.x - 0.5) * 0.2) * x;
    // Edges stop sharpening a few levels on; by then they are wider than the window.
    c.px = max(units / size * step1, 1.0 / 4096.0);
    c.w = ${f(1 / unit)} * mix(0.8, 1.7, 0.5 + 0.5 * drift);
    c.luma = luma(textureLod(u_smooth, (u_corner + gl_FragCoord.xy * step1 * u_level[i].w) / u_lrSize, 0.0).rgb);
    c.tone = 0.5;
    c.coh = 0.0;
    c.flow = vec2(1.0, 0.0);
    c.rnd = rnd;
    c.salt = vec2(float(h3 & 4095U), float((h3 >> 12) & 4095U));
    c.ground = c.luma > 0.35 ? 1.0 : -1.0;
    hue = ${t.aperiodic ? '0.0' : 'rnd.z * 2.0 - 1.0'};
    float d = clamp(T_${t.name}(c), -1.0, 1.0) * ${f(t.gain ?? 1)};
    hues[i] = 0.5 + 0.5 * clamp(hue, -1.0, 1.0);
    ${
      t.aperiodic
        ? 'sum[i] = d * 0.8 * u_grain[i];'
        : `// Some regions speak up, some are all but bare.
    sum[i] = d * border * mix(0.75, 1.1, 0.5 - 0.5 * drift) * mix(u_bare, 1.2, float(h1 >> 24) / 255.0);`
    }
  }
  if (!drawn) discard;
  oDetail = sum;
  oHue = hues;
}`;
}

const RUNS = Array.from({ length: MAX_RUNS }, (_, i) => i);

/** The enlarged result with the levels on top. */
export const DEEP_FS = `${HEAD}${LIB}${RAMP}
uniform sampler2D u_result;   // part of the result, rendered as finely as it gets
uniform ivec2 u_texel;        // its texel at the corner of the view
uniform vec4 u_at;            // xy where in that texel the corner is, z texels per rendered pixel, w low-res px per rendered pixel
uniform ivec2 u_resultSize;
${RUNS.map((i) => `uniform sampler2D u_run${i};`).join('\n')}
${RUNS.map((i) => `uniform sampler2D u_hue${i};`).join('\n')}
uniform int u_runs;
uniform vec4 u_fade[${MAX_RUNS}];
uniform vec4 u_amp[${MAX_RUNS}];        // contrast of each level
uniform vec4 u_ampQuiet[${MAX_RUNS}];   // the same on skin, sky and soft shading
uniform vec4 u_tint[${MAX_RUNS * LEVELS_PER_RUN}];        // rgb the colour each level leans towards, a how much of what is above gives way to it
uniform vec2 u_corner;
uniform vec2 u_lrSize;
uniform sampler2D u_smooth;
uniform sampler2D u_grad;
uniform sampler2D u_feat;
uniform float u_half;
out vec4 o;

vec3 texel(ivec2 i) { return texelFetch(u_result, clamp(i, ivec2(0), u_resultSize - 1), 0).rgb; }

// Catmull-Rom: passes through the texels, so nothing changes where they are pixels, and has no
// corners between them however far it is stretched.
vec3 enlarge(vec2 t) {
  t -= 0.5;
  ivec2 b = ivec2(floor(t));
  vec2 w = t - floor(t);
  b += u_texel;
  vec4 wx = vec4(((-0.5 * w.x + 1.0) * w.x - 0.5) * w.x, (1.5 * w.x - 2.5) * w.x * w.x + 1.0,
                 ((-1.5 * w.x + 2.0) * w.x + 0.5) * w.x, (0.5 * w.x - 0.5) * w.x * w.x);
  vec4 wy = vec4(((-0.5 * w.y + 1.0) * w.y - 0.5) * w.y, (1.5 * w.y - 2.5) * w.y * w.y + 1.0,
                 ((-1.5 * w.y + 2.0) * w.y + 0.5) * w.y, (0.5 * w.y - 0.5) * w.y * w.y);
  vec3 s = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    ivec2 r = b + ivec2(0, j - 1);
    s += wy[j] * (wx.x * texel(r + ivec2(-1, 0)) + wx.y * texel(r) + wx.z * texel(r + ivec2(1, 0)) + wx.w * texel(r + ivec2(2, 0)));
  }
  return clamp(s, 0.0, 1.0);
}

void main() {
  vec4 d[${MAX_RUNS}], hue[${MAX_RUNS}];
  ivec2 it = ivec2(gl_FragCoord.xy);
  vec2 quarter = gl_FragCoord.xy * 0.25;
  d[0] = texelFetch(u_run0, it, 0);
  hue[0] = texelFetch(u_hue0, it, 0);
${RUNS.slice(1)
  .map(
    (i) =>
      `  if (u_runs > ${i}) {
    vec2 at = quarter / vec2(textureSize(u_run${i}, 0));
    d[${i}] = textureLod(u_run${i}, at, 0.0);
    hue[${i}] = textureLod(u_hue${i}, at, 0.0);
  }`,
  )
  .join('\n')}
  vec2 uv = (u_corner + gl_FragCoord.xy * u_at.w) / u_lrSize;

  // The outlines of the level above are roughened by the levels on top of it.
  vec2 rough = vec2(dot(d[0] * u_fade[0], vec4(1.0, -0.6, 0.5, -0.4)), dot(d[0] * u_fade[0], vec4(-0.5, 1.0, -0.6, 0.5)));
  vec3 c0 = enlarge(u_at.xy + gl_FragCoord.xy * u_at.z + rough * 1.1 * clamp(0.5 / u_at.z - 0.5, 0.0, 1.0));

  vec4 sm = textureLod(u_smooth, uv, 0.0);
  float soft = rampness(textureLod(u_grad, uv, 1.0 - u_half).xy, textureLod(u_feat, uv, 1.0 - u_half).w) * (1.0 - sm.a);
  float quiet = max(skinness(sm.rgb), soft);
  vec3 tint = mix(vec3(1.0), c0 / max(luma(c0), 0.08), 0.6);
  // What the deep levels sink back to: the colour here, but neither black nor white, where there
  // is no room for contrast.
  float y0 = luma(c0);
  vec3 ground = (c0 + 0.04) * (mix(0.32, 0.68, y0) / (y0 + 0.04));
  vec3 c = c0;
  for (int r = u_runs - 1; r >= 0; r--) for (int k = 0; k < 4; k++) {
    float fade = u_fade[r][k];
    // Each level moves within the room left to black and white, and the ones above it sink back
    // as it comes up: depth after depth, there is always contrast left for the next.
    vec3 room = min(c, 1.0 - c) + 0.30;
    float amp = mix(u_amp[r][k], u_ampQuiet[r][k], quiet);
    vec4 look = u_tint[r * 4 + k];
    float share = amp / max(u_amp[r][k], 0.01);   // less of everything in quiet places
    vec3 lean = look.rgb * (hue[r][k] * 2.0 - 1.0) * share;
    c += fade * (room * tanh((amp * d[r][k] * tint + lean) / room) + mix(0.14, look.a, share) * (mix(c0, ground, share * step(0.2, look.a)) - c));
  }
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
