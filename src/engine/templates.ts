// The template library: every file in ./templates/ that default-exports a Template, and every one
// in ./templates/deep/ that default-exports a DeepTemplate. The fallback comes first (it is what
// regions get when nothing else applies), the rest by name, so a seed always draws the same
// templates for the same library.

import { checkTemplates, type DeepTemplate, type Template } from './template.ts';

const plain = import.meta.glob<{ default: Template }>('./templates/*.ts', { eager: true });
const deep = import.meta.glob<{ default: DeepTemplate }>('./templates/deep/*.ts', { eager: true });

const collect = <T extends DeepTemplate>(
  modules: Record<string, { default: T }>,
  rank: (t: T) => string,
): T[] =>
  Object.values(modules)
    .map((m) => m.default)
    .sort((a, b) => (rank(a) < rank(b) ? -1 : 1));

export const TEMPLATES: readonly Template[] = collect(
  plain,
  (t) => `${t.fallback ? 0 : 1}${t.name}`,
);
export const DEEP_TEMPLATES: readonly DeepTemplate[] = collect(deep, (t) => t.name);

const problems = checkTemplates(TEMPLATES, DEEP_TEMPLATES);
if (problems.length) throw new Error(`template library: ${problems.join('; ')}`);
