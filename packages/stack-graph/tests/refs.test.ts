import { describe, expect, it } from 'vitest';
import type { Diagram, ResourceNode } from '../src/lib/model';
import { resolve } from '../src/lib/refs';

type NodeInit = Pick<ResourceNode, 'id' | 'sourceId' | 'path' | 'name'> &
  Partial<Omit<ResourceNode, 'id' | 'sourceId' | 'path' | 'name' | 'children'>> & {
    children?: ResourceNode[];
  };

function makeNode(init: NodeInit): ResourceNode {
  const {
    children = [],
    ...rest
  } = init;

  return {
    subtitle: undefined,
    description: undefined,
    color: 'dimgray',
    backgroundColor: 'white',
    style: 'default',
    icon: undefined,
    url: undefined,
    parentId: undefined,
    ...rest,
    children
  };
}

function makeDiagram(resources: ResourceNode[]): Diagram {
  const byId = new Map<string, ResourceNode>();

  const walk = (node: ResourceNode): void => {
    byId.set(node.id, node);
    for (const child of node.children) {
      walk(child);
    }
  };

  for (const resource of resources) {
    walk(resource);
  }

  return {
    resources,
    perspectives: [],
    byId
  };
}

const sharedOne = makeNode({
  id: 'shared-one',
  sourceId: 'shared-one',
  path: 'shared-one',
  name: 'Shared'
});

const sharedTwo = makeNode({
  id: 'shared-two',
  sourceId: 'shared-two',
  path: 'shared-two',
  name: 'Shared'
});

const namedA = makeNode({
  id: 'named-a',
  sourceId: 'named-a',
  path: 'named-a',
  name: 'A'
});

const sourceA = makeNode({
  id: 'A',
  sourceId: 'A',
  path: 'A',
  children: [
    makeNode({
      id: 'B',
      sourceId: 'B',
      path: 'A/B',
      name: 'B',
      children: [
        makeNode({
          id: 'C',
          sourceId: 'C',
          path: 'A/B/C',
          name: 'C'
        })
      ]
    })
  ],
  name: 'Alpha'
});

const parent = makeNode({
  id: 'Parent',
  sourceId: 'Parent',
  path: 'Parent',
  name: 'Parent',
  children: [
    makeNode({
      id: 'Child',
      sourceId: 'Child',
      path: 'Parent/Child',
      name: 'Child'
    })
  ]
});

const ancestor = makeNode({
  id: 'Ancestor',
  sourceId: 'Ancestor',
  path: 'Ancestor',
  name: 'Ancestor',
  children: [
    makeNode({
      id: 'Branch',
      sourceId: 'Branch',
      path: 'Ancestor/Branch',
      name: 'Branch',
      children: [
        makeNode({
          id: 'Leaf',
          sourceId: 'Leaf',
          path: 'Ancestor/Branch/Leaf',
          name: 'Leaf'
        })
      ]
    })
  ]
});

describe('resolve', () => {
  it.each([
    ['A', ['A'], []],
    ['Parent/Child', ['Child'], []],
    ['Ancestor//Leaf', ['Leaf'], []],
    ['A/B/C', ['C'], []],
    ['A, B', ['A', 'B'], []],
    ['ALIAS', ['A'], []],
    ['none', [], ['Reference "none" is reserved and resolves to nothing']],
    ['missing', [], ['Reference "missing" could not be resolved']]
  ])('resolves %s', (ref, ids, messages) => {
    const diagram = makeDiagram([
      sourceA,
      namedA,
      parent,
      ancestor,
      sharedOne,
      sharedTwo
    ]);
    const aliases = new Map<string, string>([
      ['ALIAS', 'A']
    ]);

    const result = resolve(ref as string, { diagram, aliases });

    expect(result.ids).toEqual(ids);
    expect(result.problems.map((problem) => problem.message)).toEqual(messages);
  });

  it('resolves comma-list parts independently through aliases, misses, and none', () => {
    const diagram = makeDiagram([sourceA, namedA, parent, ancestor, sharedOne, sharedTwo]);

    const result = resolve('ALIAS, missing, none', {
      diagram,
      aliases: new Map<string, string>([['ALIAS', 'A']])
    });

    expect(result.ids).toEqual(['A']);
    expect(result.problems.map((problem) => problem.message)).toEqual([
      'Reference "missing" could not be resolved',
      'Reference "none" is reserved and resolves to nothing'
    ]);
  });

  it('expands an alias named none before the reserved sentinel', () => {
    const diagram = makeDiagram([sourceA]);

    const result = resolve('none', {
      diagram,
      aliases: new Map<string, string>([['none', 'A']])
    });

    expect(result.ids).toEqual(['A']);
    expect(result.problems).toEqual([]);
  });

  it('prefers exact source ids over names', () => {
    const diagram = makeDiagram([sourceA, namedA]);

    const result = resolve('A', { diagram, aliases: new Map() });

    expect(result.ids).toEqual(['A']);
    expect(result.problems).toEqual([]);
  });

  it('fans out ambiguous bare names in tree order', () => {
    const diagram = makeDiagram([sharedOne, sharedTwo]);

    const result = resolve('Shared', { diagram, aliases: new Map() });

    expect(result.ids).toEqual(['shared-one', 'shared-two']);
    expect(result.problems).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: 'Reference "Shared" is ambiguous (2 matches)'
      })
    ]);
  });

  it('errors once for an alias to an ambiguous target', () => {
    const diagram = makeDiagram([sharedOne, sharedTwo]);
    const aliases = new Map<string, string>([['AMBIG', 'Shared']]);

    const result = resolve('AMBIG', { diagram, aliases });

    expect(result.ids).toEqual(['shared-one', 'shared-two']);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toEqual(
      expect.objectContaining({
        severity: 'error',
        message: 'Reference "Shared" is ambiguous (2 matches)'
      })
    );
  });

  it('resolves an alias used as the first segment of a slash chain', () => {
    const diagram = makeDiagram([sourceA]);
    const aliases = new Map<string, string>([['ALIAS', 'A']]);

    const result = resolve('ALIAS/B/C', { diagram, aliases });

    expect(result.ids).toEqual(['C']);
    expect(result.problems).toEqual([]);
  });

  it('resolves alias chains', () => {
    const diagram = makeDiagram([sourceA]);
    const aliases = new Map<string, string>([
      ['CHAIN', 'ALIAS'],
      ['ALIAS', 'A']
    ]);

    const result = resolve('CHAIN', { diagram, aliases });

    expect(result.ids).toEqual(['A']);
    expect(result.problems).toEqual([]);
  });

  it('stops alias cycles at depth 8 with a warning', () => {
    const diagram = makeDiagram([sourceA]);
    const aliases = new Map<string, string>([
      ['LOOP', 'LOOP2'],
      ['LOOP2', 'LOOP']
    ]);

    const result = resolve('LOOP', { diagram, aliases });

    expect(result.ids).toEqual([]);
    expect(result.problems).toEqual([
      expect.objectContaining({
        severity: 'warn',
        message: 'Alias resolution exceeded depth 8 for "LOOP"'
      })
    ]);
  });
});
