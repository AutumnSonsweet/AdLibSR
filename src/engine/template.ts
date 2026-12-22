// What a texture template is. Each template lives in a file of its own under ./templates/ and is
// found there by the registry (./templates.ts): adding one is adding a file.
//
// A template is a GLSL function of position that returns detail in -1..1 (negative = darker),
// meant to average out to about zero. The pipeline decides where it grows (by `when`, and for made
// patterns only where the picture shows straight edges at right angles), scales it
// by the local contrast, keeps it off strong edges and away from skin, and adds it on top of the
// upscaled picture. Whatever mean is left is taken out again by the back-projection, which makes
// every input pixel's block average back to the input: templates only ever add high frequencies.

/** Region classes a template can ask for in `when`, each 0..1 per region. */
export const CLASSES = [
  'any', // always 1
  'flat', // little gradient energy
  'dir', // one clear direction (fabric, wood, hair)
  'busy', // much energy, no direction (foliage, clutter)
  'text', // looks like a sign board: strong two-tone contrast, edges every way
  'quiet', // skin, sky or soft shading: only templates that name it may grow there
  'skin',
  'sky',
  'soft', // a smooth ramp: shading, something out of focus
  'dark',
  'bright',
  'gray',
  'sat', // saturated colour
  'warm',
  'green',
  'blue',
  'mosaic', // inside a pixelated area
] as const;

export type RegionClass = (typeof CLASSES)[number];

/** A template that only comes up far below the result's own pixels: ./templates/deep/. */
export interface DeepTemplate {
  /** Identifier: [a-z][a-z0-9_]*. The GLSL must define `float T_<name>(Ctx c)`. */
  name: string;
  /**
   * [min, max] size of one pattern unit, in output pixels at 4x. The unit is what repeats: where
   * it would come out finer than MIN_PERIOD it is doubled.
   */
  unit: readonly [number, number];
  /** Noise without a repeat, which may be as fine as it likes. */
  aperiodic?: boolean;
  /** Amplitude relative to the other templates (default 1). */
  gain?: number;
  /**
   * GLSL source; `Ctx` and the helpers it may use are in ./glsl/lib.ts. A deep one may also set
   * the global `hue`, -1..1, to tell its parts apart by colour: towards the level's own, or away.
   */
  glsl: string;
}

export interface Template extends DeepTemplate {
  /**
   * Where it likes to grow: weights per class, summed; or a GLSL expression over f_<class>.
   * Sign boards and quiet places only take templates that name `text` / `quiet`.
   */
  when: Partial<Record<RegionClass, number>> | string;
  /** The one template used where no other applies. Exactly one template sets it. */
  fallback?: boolean;
  /**
   * Whether it reads as the fine detail of any surface (grain), and so may grow on skies, grass,
   * fur or rock. Every other template is a made pattern (bricks, letters, a weave) and only grows
   * where the picture itself shows built, printed or drawn structure.
   */
  natural?: boolean;
}

/** Finest repeat of a pattern, in output pixels: below this it looks like a compression defect. */
export const MIN_PERIOD = 9;

const NAME = /^[a-z][a-z0-9_]*$/;

/** Problems with a template library, empty when it is fine. */
export function checkTemplates(
  list: readonly Template[],
  deep: readonly DeepTemplate[] = [],
): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const t of [...list, ...deep]) {
    const at = `template "${t.name}"`;
    if (!NAME.test(t.name)) problems.push(`${at}: name must match ${NAME}`);
    if (names.has(t.name)) problems.push(`${at}: name used twice`);
    names.add(t.name);
    if (!new RegExp(`float\\s+T_${t.name}\\s*\\(\\s*(in\\s+)?Ctx\\s+c\\s*\\)`).test(t.glsl))
      problems.push(`${at}: glsl must define "float T_${t.name}(Ctx c)"`);
    const [lo, hi] = t.unit;
    if (!(lo > 0 && hi >= lo)) problems.push(`${at}: unit must be [min, max] with 0 < min <= max`);
    if (t.gain !== undefined && !(t.gain > 0)) problems.push(`${at}: gain must be positive`);
  }
  for (const t of list) {
    if (typeof t.when === 'string') continue;
    for (const k of Object.keys(t.when)) {
      if (!(CLASSES as readonly string[]).includes(k))
        problems.push(`template "${t.name}": unknown class "${k}" in when`);
    }
  }
  const fallbacks = list.filter((t) => t.fallback).length;
  if (fallbacks !== 1)
    problems.push(`exactly one template must be the fallback, found ${fallbacks}`);
  if (list.length > 255) problems.push('at most 255 templates');
  return problems;
}

/** GLSL float literal. */
export const glslFloat = (x: number): string => {
  const s = String(Number(x));
  return /[.e]/.test(s) ? s : `${s}.0`;
};

/** The template's affinity as a GLSL expression over the f_<class> values. */
export function whenExpr(t: Template): string {
  if (typeof t.when === 'string') return t.when;
  const terms = Object.entries(t.when).map(([k, v]) => `${glslFloat(v ?? 0)} * f_${k}`);
  return terms.join(' + ') || '0.0';
}

/** Whether a template names a class in its affinity. */
export const mentions = (t: Template, cls: RegionClass): boolean =>
  typeof t.when === 'string' ? t.when.includes(`f_${cls}`) : cls in t.when;
