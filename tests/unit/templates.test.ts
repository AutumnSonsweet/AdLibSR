import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkTemplates, type Template } from '../../src/engine/template.ts';
import { TEMPLATES } from '../../src/engine/templates.ts';

const ok: Template = {
  name: 'dots',
  when: { flat: 1 },
  unit: [4, 6],
  fallback: true,
  glsl: 'float T_dots(Ctx c) { return 0.0; }',
};

describe('template library', () => {
  it('holds every file in the templates folder, the fallback first', () => {
    const files = readdirSync(new URL('../../src/engine/templates/', import.meta.url))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => f.replace(/\.ts$/, ''));
    expect(TEMPLATES.map((t) => t.name).sort()).toEqual(files.sort());
    expect(TEMPLATES[0].fallback).toBe(true);
    expect(checkTemplates(TEMPLATES)).toEqual([]);
  });

  it('keeps the fallback first and the others in name order', () => {
    const names = TEMPLATES.slice(1).map((t) => t.name);
    expect(names).toEqual([...names].sort());
  });

  it('rejects broken templates', () => {
    expect(checkTemplates([ok])).toEqual([]);
    expect(checkTemplates([{ ...ok, glsl: 'float T_other(Ctx c) { return 0.0; }' }])).toHaveLength(
      1,
    );
    expect(checkTemplates([{ ...ok, when: { lawn: 1 } as Template['when'] }])).toHaveLength(1);
    expect(checkTemplates([{ ...ok, name: 'Dots!' }]).length).toBeGreaterThan(0);
    expect(checkTemplates([{ ...ok, unit: [5, 2] }])).toHaveLength(1);
    expect(
      checkTemplates([ok, { ...ok, name: 'more', glsl: 'float T_more(Ctx c) { return 0.0; }' }]),
    ).toHaveLength(1);
    expect(checkTemplates([{ ...ok, fallback: false }])).toHaveLength(1);
    expect(checkTemplates([ok, ok]).some((p) => p.includes('twice'))).toBe(true);
  });
});
