// What each level of the endless zoom is made of. The first levels carry on with the templates of
// the result itself, made patterns only where the picture is built, printed or drawn; from there
// on every level is dealt a small hand from a shuffled pack, most of it templates that grow nowhere
// else, and two levels in a row never share one. Each level also leans towards a colour of its
// own. All of it depends on the level's number and the seed alone.

import { random } from '../core/random.ts';
import type { DeepTemplate, Template } from './template.ts';

/** Levels made of the result's own templates. */
const SURFACE = 2;
/**
 * The first level on which skin, sky and soft shading are treated like everything else; above it
 * they get nothing but grain. Its regions start to show at about 300x and are all there at 2000x.
 * Infinity keeps them quiet however deep.
 */
export const QUIET_UNTIL = 5;
/** Templates on a level: from the deep ones, and from the result's own. */
const DEEP_HAND = 3;
const PLAIN_HAND = 1;

/** Contrast of a level's patterns: near the surface, in quiet places, and deep down. */
const AMP = 0.14;
const AMP_QUIET = 0.05;
const AMP_DEEP = 0.34;
/**
 * How much of what is above a level gives way to it. Deep down most of it does: there is one
 * pattern to look at at any depth, with the next one showing in it and the last one fading away.
 */
const SINK = 0.14;
const SINK_DEEP = 0.72;
/** How far a level leans towards its colour. */
const TINT = 0.13;
/** Between neighbouring levels the colour turns by the golden angle, so it never comes round. */
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Share of a level's regions a template gets: [from, to) of a random number, 0..1. */
export type Share = readonly [from: number, to: number];
const NONE: Share = [0, 0];

export interface Depth {
  /**
   * For every template, its share of the ordinary regions, of the quiet ones, and of the natural
   * ones: neither quiet nor built, printed or drawn (fur, grass, rock).
   */
  shares: readonly { any: Share; quiet: Share; natural: Share }[];
  /** Contrast of the patterns in ordinary and in quiet places, and of grain in a quiet region. */
  amp: readonly [any: number, quiet: number];
  grain: number;
  /** How much of the levels above gives way to this one, 0..1. */
  sink: number;
  /** The colour the level leans towards, as an offset in RGB that leaves the brightness alone. */
  tint: readonly [number, number, number];
}

/** The level numbered `n` (1 is the first below the result's own pixels) of a guess. */
export function depthOf(
  n: number,
  seed: number,
  plain: readonly Template[],
  deep: readonly DeepTemplate[],
): Depth {
  const grain = plain.findIndex((t) => t.fallback);
  const others = plain.map((_, i) => i).filter((i) => i !== grain);
  const natural = plain.map((_, i) => i).filter((i) => plain[i].natural);
  const own = deep.map((_, i) => plain.length + i);
  const shallow = n <= SURFACE || !own.length;
  const hand = shallow
    ? others
    : [...dealt(own, DEEP_HAND, n, seed), ...dealt(others, PLAIN_HAND, n, seed + 1)];
  const quiet = n < QUIET_UNTIL;
  const total = hand.length + (shallow ? 0.6 : 0);
  const shares = [...plain, ...deep].map((_, i) => {
    const at = hand.indexOf(i);
    let any: Share = at < 0 ? NONE : [at / total, (at + 1) / total];
    // Near the surface some regions stay all but bare.
    if (i === grain && shallow) any = [hand.length / total, 1];
    const at1 = natural.indexOf(i);
    const own: Share = at1 < 0 ? NONE : [at1 / natural.length, (at1 + 1) / natural.length];
    return {
      any,
      quiet: quiet ? (i === grain ? ([0, 1] as const) : NONE) : any,
      natural: shallow ? own : any,
    };
  });
  return {
    shares,
    amp: shallow ? [AMP, quiet ? AMP_QUIET : AMP] : [AMP_DEEP, quiet ? AMP_QUIET : AMP_DEEP],
    grain: shallow || !quiet ? 1 : AMP / AMP_DEEP,
    sink: shallow ? SINK : SINK_DEEP,
    tint: shallow ? [0, 0, 0] : colour(random(seed ^ 0x5bd1e995)() * 2 * Math.PI + n * GOLDEN),
  };
}

/** The `n`th hand of `size` from a shuffled pack that is gone through again and again. */
function dealt(pack: readonly number[], size: number, n: number, seed: number): number[] {
  const next = random(seed);
  const order = [...pack];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const take = Math.min(size, order.length);
  return Array.from({ length: take }, (_, k) => order[(n * size + k) % order.length]);
}

/** A colour without brightness at an angle round the colour circle. */
function colour(angle: number): [number, number, number] {
  const third = (2 * Math.PI) / 3;
  const rgb = [0, 1, 2].map((i) => Math.cos(angle - i * third));
  const grey = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  return rgb.map((v) => (v - grey) * TINT) as [number, number, number];
}
