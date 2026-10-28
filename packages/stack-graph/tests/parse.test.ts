import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, resolveDiagram } from '../src/lib/parse';

const fixtureYaml = readFileSync(new URL('./aws-serverless.yaml', import.meta.url), 'utf8');

describe('parse', () => {
  it('resolves a diagram from an already-parsed object, without touching YAML text', () => {
    const resolved = resolveDiagram({ resources: [{ name: 'A' }] });

    expect(resolved.diagram.resources).toMatchObject([{ name: 'A' }]);
    expect(resolved.problems).toEqual([]);
  });

  it('returns an empty diagram for empty and resource-less YAML', () => {
    expect(parse('').diagram.resources).toEqual([]);
    expect(parse('{}').problems).toEqual([]);
    expect(parse('resources: []').diagram.byId.size).toBe(0);
  });

  it('applies defaults and YAML merge keys to resources', () => {
    const parsed = parse(`
styles:
  module: &module
    backgroundColor: "#4285F4"
    color: white
resources:
  - name: A
    <<: *module
`);

    expect(parsed.diagram.resources[0]).toMatchObject({
      name: 'A',
      color: 'white',
      backgroundColor: '#4285F4',
      style: 'default'
    });
  });

  it('resolves Tailwind palette names to theme variables and passes other colors through', () => {
    const { diagram } = parse(`
resources:
  - name: A
    color: violet-600
    backgroundColor: "#fff"
  - name: B
perspectives:
  - name: Main
    color: sky-50
    options: { defaultArrowColor: orange-950 }
    relations:
      - { from: A, to: B }
      - { from: B, to: A, color: red }
`);

    expect(diagram.resources[0]).toMatchObject({
      color: 'var(--color-violet-600)',
      backgroundColor: '#fff'
    });
    expect(diagram.resources[1]).toMatchObject({
      color: 'var(--color-gray-700)',
      backgroundColor: 'white'
    });
    const [perspective] = diagram.perspectives;
    expect(perspective.color).toBe('var(--color-sky-50)');
    expect(perspective.relations.map((relation) => relation.color))
      .toEqual(['var(--color-orange-950)', 'red']);
  });

  it('respects explicit overrides after merge keys', () => {
    const parsed = parse(`
styles:
  module: &module
    backgroundColor: "#4285F4"
    color: white
resources:
  - name: A
    <<: *module
    backgroundColor: "#fff"
`);

    expect(parsed.diagram.resources[0].backgroundColor).toBe('#fff');
  });

  it('reports malformed YAML as an error', () => {
    const malformed = parse('resources: [');

    expect(malformed.problems[0].severity).toBe('error');
  });

  it('converts cyclic resource aliases into a bounded parse error', () => {
    const result = parse('resources: [&loop { name: Loop, children: [*loop] }]');

    expect(result.diagram.byId.size).toBe(0);
    expect(result.problems).toEqual([
      expect.objectContaining({ severity: 'error', message: expect.stringMatching(/cycl/i) })
    ]);
  });

  it('limits alias amplification instead of expanding an unbounded resource tree', () => {
    const result = parse(`
styles:
  a: &a { name: A }
  b: &b { name: B, children: [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a] }
  c: &c { name: C, children: [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b] }
resources: [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]
`);

    expect(result.diagram.byId.size).toBe(0);
    expect(result.problems).toContainEqual(expect.objectContaining({ severity: 'error' }));
  });

  it('rejects excessively deep resource nesting before recursion overflows', () => {
    const nested = '{ name: Nested, children: ['.repeat(150) + '{ name: Leaf }' + '] }'.repeat(150);
    const result = parse(`resources: [${nested}]`);

    expect(result.diagram.byId.size).toBe(0);
    expect(result.problems).toContainEqual(
      expect.objectContaining({ severity: 'error', message: expect.stringMatching(/depth/i) })
    );
  });

  it('allows repeated non-cyclic resource aliases while ignoring unsupported cyclic content', () => {
    const result = parse(`
styles:
  shared: &shared { name: Shared }
resources: [*shared, *shared]
perspectives:
  - name: Main
    relations: []
    sequence: &ignored { recursive: *ignored }
`);

    expect(result.diagram.byId.size).toBe(2);
    expect(result.problems.every((problem) => problem.severity === 'warn')).toBe(true);
  });

  it.each([
    ['a', 'a', 'a#2'],
    ['a#2', 'a', 'a'],
    ['a', 'a#2', 'a', 'a#3', 'a#2']
  ])('never overwrites resources when authored IDs resemble generated suffixes: %j', (...ids) => {
    const result = parse(`
resources:
${ids.map((id, index) => `  - { name: Resource ${index}, id: '${id}' }`).join('\n')}
perspectives:
  - name: Main
    relations: [{ from: 'a#2', to: a }]
`);
    const nodes = result.diagram.resources;

    expect(result.diagram.byId.size).toBe(ids.length);
    expect(new Set(nodes.map((node) => node.id)).size).toBe(ids.length);
    for (const node of nodes) expect(result.diagram.byId.get(node.id)).toBe(node);
    const relation = result.diagram.perspectives[0].relations[0];
    expect(relation.fromIds.map((id) => result.diagram.byId.get(id)?.sourceId))
      .toEqual(ids.filter((id) => id === 'a#2'));
  });

  it('preserves duplicate authored ids with deterministic internal ids', () => {
    const duplicate = parse(`
resources:
  - name: A
    id: shared
  - name: B
    id: shared
`);

    expect(duplicate.problems).toContainEqual(expect.objectContaining({ severity: 'warn' }));
    expect(duplicate.diagram.byId.size).toBe(2);
    expect(duplicate.diagram.resources[0].id).not.toBe(duplicate.diagram.resources[1].id);
    expect(duplicate.diagram.resources[0].sourceId).toBe('shared');
    expect(duplicate.diagram.resources[1].sourceId).toBe('shared');
  });

  it('warns on unknown resource keys without throwing', () => {
    const parsed = parse(`
resources:
  - name: Safe
    unknownKey: yes
`);

    expect(parsed.problems.length).toBeGreaterThan(0);
    expect(parsed.problems.every((problem) => problem.severity === 'warn')).toBe(true);
  });

  it('rejects a resource named or identified "none" as reserved', () => {
    const byName = parse('resources: [{ name: none }]');
    expect(byName.diagram.resources).toEqual([]);
    expect(byName.problems).toContainEqual(expect.objectContaining({ severity: 'error' }));

    const byId = parse('resources: [{ name: Safe, id: none }]');
    expect(byId.diagram.resources).toEqual([]);
    expect(byId.problems).toContainEqual(expect.objectContaining({ severity: 'error' }));
  });

  it.each(['/','^','*','[',']',','])('skips restricted names without an explicit valid id: %s', (char) => {
    const parsed = parse(`
resources:
  - name: bad${char}name
`);

    expect(parsed.diagram.resources).toEqual([]);
    expect(parsed.problems).toContainEqual(
      expect.objectContaining({
        severity: 'warn'
      })
    );
  });

  it.each(['/','^','*','[',']',','])('skips restricted explicit ids: %s', (char) => {
    const parsed = parse(`
resources:
  - name: Safe
    id: bad${char}id
`);

    expect(parsed.diagram.resources).toEqual([]);
    expect(parsed.problems).toContainEqual(
      expect.objectContaining({
        severity: 'warn'
      })
    );
  });

  it('keeps a restricted name when an explicit valid id is present', () => {
    const parsed = parse(`
resources:
  - name: bad/name
    id: safe-id
`);

    expect(parsed.diagram.resources).toHaveLength(1);
    expect(parsed.diagram.resources[0]).toMatchObject({
      id: 'safe-id',
      sourceId: 'safe-id',
      name: 'bad/name'
    });
    expect(parsed.problems).toContainEqual(
      expect.objectContaining({
        severity: 'warn'
      })
    );
  });

  it('can parse the repository fixture without throwing', () => {
    const parsed = parse(fixtureYaml);

    expect(parsed.diagram.resources.length).toBeGreaterThan(0);
  });

  it('builds relation perspectives, resolves aliases, and skips missing endpoints', () => {
    const parsed = parse(`
resources:
  - name: Parent
    children:
      - name: A
      - name: B
      - name: Hop
      - name: C
perspectives:
  - name: Main
    id: main
    aliases:
      - alias: START
        for: Parent/A
      - alias: TARGETS
        for: Parent/B, Parent/C
      - alias: HOP
        for: Parent/Hop
    options:
      defaultArrowColor: "#123456"
      defaultArrowLabel: fallback label
    relations:
      - from: START
        to: TARGETS
        via: HOP
      - from: Parent/A
        to: missing
      - from: Parent/A
        to: Parent/B
        color: "#abcdef"
        label: explicit label
        arrowDirection: backward
        secondary: true
  - name: Sequence Only
    sequence:
      start: Parent
`);

    expect(parsed.diagram.perspectives).toHaveLength(1);
    const perspective = parsed.diagram.perspectives[0];
    expect(perspective).toMatchObject({
      id: 'main',
      name: 'Main',
      color: 'royalblue',
      orientation: 'leftToRight',
      options: {
        defaultArrowColor: '#123456',
        defaultArrowLabel: 'fallback label'
      }
    });
    expect(Array.from(perspective.aliases.entries())).toEqual([
      ['START', 'Parent/A'],
      ['TARGETS', 'Parent/B, Parent/C'],
      ['HOP', 'Parent/Hop']
    ]);
    expect(perspective.relations).toHaveLength(2);
    expect(perspective.relations[0]).toMatchObject({
      id: 'main:0',
      fromIds: ['A'],
      toIds: ['B', 'C'],
      viaIds: ['Hop'],
      label: 'fallback label',
      arrowDirection: 'forward',
      color: '#123456',
      secondary: false
    });
    expect(perspective.relations[1]).toMatchObject({
      id: 'main:2',
      fromIds: ['A'],
      toIds: ['B'],
      viaIds: [],
      label: 'explicit label',
      arrowDirection: 'backward',
      color: '#abcdef',
      secondary: true
    });
    expect(perspective.relations[0]).toMatchObject({
      arrowDirection: 'forward',
      color: '#123456',
      secondary: false
    });
    expect(parsed.problems).toContainEqual(
      expect.objectContaining({
        severity: 'warn',
        message: expect.stringContaining('missing')
      })
    );
    expect(parsed.problems).toContainEqual(
      expect.objectContaining({
        severity: 'warn',
        message: expect.stringContaining('Sequence Only')
      })
    );
  });

  it('skips perspectives without a relations array and warns instead of reading sequence content', () => {
    const sequenceOnly = parse(`
resources:
  - name: A
perspectives:
  - name: Sequence Only
    sequence:
      start: A
`);

    expect(sequenceOnly.diagram.perspectives).toEqual([]);
    expect(sequenceOnly.problems).toContainEqual(
      expect.objectContaining({ severity: 'warn' })
    );
  });

  it('defaults bare relations without inheriting perspective color', () => {
    const parsed = parse(`
resources:
  - name: A
perspectives:
  - name: Main
    color: "#ff00ff"
    relations:
      - from: A
        to: A
`);

    expect(parsed.diagram.perspectives[0].relations[0]).toMatchObject({
      arrowDirection: 'forward',
      color: 'var(--color-gray-400)',
      secondary: false
    });
  });

  it('preserves top-level description and perspective notes as markdown', () => {
    const { diagram } = parse(`
description: "**Overview**"
perspectives:
  - name: Main
    notes: "*View notes*"
    relations: []
`);

    expect(diagram.description).toBe('**Overview**');
    expect(diagram.perspectives[0]).toMatchObject({ notes: '*View notes*' });
  });

  it('warns on malformed known perspective and relation values while preserving defaults', () => {
    const parsed = parse(`
resources:
  - name: A
perspectives:
  - name: Main
    color: 123
    orientation: diagonal
    options:
      defaultArrowColor: 123
      defaultArrowLabel: 456
    relations:
      - from: A
        to: A
        color: 789
        label: 123
        description: 456
        arrowDirection: sideways
        secondary: "true"
        via: 123
`);

    const perspective = parsed.diagram.perspectives[0];
    expect(perspective).toMatchObject({
      color: 'royalblue',
      orientation: 'leftToRight',
      options: {}
    });
    expect(perspective.relations[0]).toMatchObject({
      arrowDirection: 'forward',
      color: 'var(--color-gray-400)',
      secondary: false
    });
    expect(parsed.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('color') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('orientation') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('defaultArrowColor') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('defaultArrowLabel') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('arrowDirection') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('secondary') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('via') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('label') }),
        expect.objectContaining({ severity: 'warn', message: expect.stringContaining('description') })
      ])
    );
  });

  it('drops relations when an endpoint resolves to no ids', () => {
    const missingEndpoint = parse(`
resources:
  - name: A
  - name: B
perspectives:
  - name: Main
    relations:
      - from: A
        to: missing
`);

    expect(missingEndpoint.diagram.perspectives[0].relations).toEqual([]);
  });

  it('parses relation perspectives from the repository fixture', () => {
    const fixture = parse(fixtureYaml);

    expect(fixture.diagram.perspectives.map((perspective) => perspective.name)).toEqual([
      'Full Stack',
      'API Only'
    ]);
    expect(fixture.diagram.byId.size).toBe(14);
    expect(fixture.diagram.byId.get('GetUser')?.name).toBe('Get User');
    expect(fixture.diagram.perspectives.map((perspective) => perspective.relations.length))
      .toEqual([5, 2]);
    expect(fixture.diagram.perspectives[0].relations[0].fromIds)
      .toEqual(['Frontend Web App', 'Mobile App']);
    expect(fixture.diagram.perspectives[0].relations[0].toIds)
      .toEqual(['GetUser', 'ListOrders', 'UploadDocument', 'ExportReport']);
    expect(fixture.problems).toEqual([]);
  });
});
