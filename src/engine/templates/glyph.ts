import { GLYPHS } from '../glsl/glyphs.ts';
import type { Template } from '../template.ts';

// Fine print for sign boards: patches of small text in lines of pseudo-characters (shapes in
// ../glsl/glyphs.ts). The lettering a sign already has is redrawn by the compositor instead
// (../glsl/redraw.ts).
export default {
  name: 'glyph',
  when: { text: 1.0, any: 0.02 },
  unit: [13, 19], // one character cell
  gain: 1.6,
  glsl: /* glsl */ `
${GLYPHS}
float T_glyph(Ctx c) {
  bool latin = c.rnd.x > 0.75;
  bool vertical = !latin && c.rnd.z > 0.6;
  vec2 u = vertical ? c.a.yx : c.a;                 // u.x runs along the line of text
  const float LEAD = 1.35;                          // line spacing
  float adv = latin ? 0.5 : 1.0;
  float line = floor(u.y / LEAD), y = fract(u.y / LEAD) * LEAD;
  float along = u.x / adv + floor(h21(vec2(line, 7.0) + c.salt) * 8.0) + (latin ? 0.0 : 0.5 * h21(vec2(line, 9.0) + c.salt));
  vec2 cell = vec2(floor(along), line);
  vec4 h = h24(cell + c.salt), g = h24(cell + c.salt + 57.0);
  float dist = 1.0;                                 // units to the nearest stroke
  bool written = vnoise(vec2(u.x * 0.13, line * 0.37) + c.salt) > 0.5;    // paragraphs, not wallpaper
  if (written && y < 1.0 && h.w > (latin ? 0.17 : 0.07)) {               // otherwise a space
    vec2 f = vec2(fract(along), y);
    if (vertical) f = f.yx;                         // glyphs stay upright
    dist = latin
      ? glyph_latin((vec2(f.x * 0.5, f.y) - vec2(0.035, 0.07)) / 0.86, h) * 0.86
      : glyph_cjk((f - 0.1) / 0.8, h, g) * 0.8;
  }
  float ink = stroke(dist, max(0.5 * c.w, 0.04), c.px);
  return c.ground * (0.06 - ink);
}`,
} satisfies Template;
