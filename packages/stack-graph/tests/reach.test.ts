import { describe, expect, it } from 'vitest';
import type { Diagram, Perspective, Relation, ResourceNode } from '../src/lib/model';
import { nodesInPerspective, reachable } from '../src/lib/reach';
import { parse } from '../src/lib/parse';

type NodeInit = Pick<ResourceNode, 'id' | 'sourceId' | 'path' | 'name'> &
  Partial<Omit<ResourceNode, 'id' | 'sourceId' | 'path' | 'name' | 'children'>> & {
    children?: ResourceNode[];
  };

function makeNode(init: NodeInit): ResourceNode {
  const { children = [], ...rest } = init;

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

function makeDiagram(resources: ResourceNode[], perspectives: Perspective[]): Diagram {
  const byId = new Map<string, ResourceNode>();

  const walk = (node: ResourceNode): void => {
    byId.set(node.id, node);
    for (const child of node.children) {
      child.parentId = node.id;
      walk(child);
    }
  };

  for (const resource of resources) {
    walk(resource);
  }

  return {
    resources,
    perspectives,
    byId
  };
}

function relation(id: string, from: string[], to: string[]): Relation {
  return {
    id,
    fromIds: from,
    toIds: to,
    viaIds: [],
    arrowDirection: 'forward',
    color: '#303030',
    secondary: false
  };
}

function idsOf(set: Set<string>): string[] {
  return [...set].sort();
}

describe('reachable', () => {
  it.each(['App', 'Hop', 'B'])('keeps via resources and their ancestors when focusing %s', (focus) => {
    const { diagram } = parse(`
resources:
  - name: App
  - name: Container
    children:
      - name: Hop
      - name: Hidden
  - name: B
  - name: Sibling
perspectives:
  - name: Main
    relations:
      - { from: App, via: Hop, to: B }
      - { from: App, to: Sibling }
`);

    const expected = focus === 'App'
      ? ['App', 'B', 'Container', 'Hop', 'Sibling']
      : ['App', 'B', 'Container', 'Hop'];
    expect(idsOf(reachable(diagram.perspectives[0], focus, diagram))).toEqual(expected);
  });

  it('includes only the focused resource when a relation starts at an ancestor', () => {
    const four = makeNode({ id: 'Four', sourceId: 'Four', path: 'App/Four', name: 'Four' });
    const b = makeNode({
      id: 'B',
      sourceId: 'B',
      path: 'App/B',
      name: 'B'
    });
    const app = makeNode({
      id: 'App',
      sourceId: 'App',
      path: 'App',
      name: 'App',
      children: [b, four]
    });
    const diagram = makeDiagram([app], [
      {
        id: 'ancestor-sibling',
        name: 'Ancestor sibling',
        color: 'royalblue',
        relations: [relation('ancestor-sibling:0', ['App'], ['Four'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'B', diagram))).toEqual(['App', 'B']);
  });

  it('reaches downstream nodes from the focused resource', () => {
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A', children: [b] });
    const diagram = makeDiagram([a], [
      {
        id: 'downstream',
        name: 'Downstream',
        color: 'royalblue',
        relations: [relation('downstream:0', ['A'], ['B'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'A', diagram))).toEqual(['A', 'B']);
  });

  it('includes a reachable target container without traversing from it', () => {
    const c = makeNode({ id: 'C', sourceId: 'C', path: 'App/C', name: 'C' });
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'App/B', name: 'B' });
    const app = makeNode({
      id: 'App',
      sourceId: 'App',
      path: 'App',
      name: 'App',
      children: [b, c]
    });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const diagram = makeDiagram([a, app], [
      {
        id: 'cross-container',
        name: 'Cross container',
        color: 'royalblue',
        relations: [relation('cross-container:0', ['A'], ['B']), relation('cross-container:1', ['App'], ['C'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'A', diagram))).toEqual(['A', 'App', 'B']);
  });

  it('reaches upstream nodes from the focused resource', () => {
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A', children: [b] });
    const diagram = makeDiagram([a], [
      {
        id: 'upstream',
        name: 'Upstream',
        color: 'royalblue',
        relations: [relation('upstream:0', ['A'], ['B'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'B', diagram))).toEqual(['A', 'B']);
  });

  it('walks both directions across a chain from the focused resource', () => {
    const c = makeNode({ id: 'C', sourceId: 'C', path: 'C', name: 'C' });
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'B', name: 'B', children: [c] });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A', children: [b] });
    const diagram = makeDiagram([a], [
      {
        id: 'chain',
        name: 'Chain',
        color: 'royalblue',
        relations: [relation('chain:0', ['A'], ['B']), relation('chain:1', ['B'], ['C'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'B', diagram))).toEqual(['A', 'B', 'C']);
  });

  it('includes every node in a diamond graph without looping', () => {
    const d = makeNode({ id: 'D', sourceId: 'D', path: 'D', name: 'D' });
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'B', name: 'B', children: [d] });
    const c = makeNode({ id: 'C', sourceId: 'C', path: 'C', name: 'C' });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A', children: [b, c] });
    const diagram = makeDiagram([a], [
      {
        id: 'diamond',
        name: 'Diamond',
        color: 'royalblue',
        relations: [
          relation('diamond:0', ['A'], ['B']),
          relation('diamond:1', ['A'], ['C']),
          relation('diamond:2', ['B'], ['D']),
          relation('diamond:3', ['C'], ['D'])
        ],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'D', diagram))).toEqual(['A', 'B', 'C', 'D']);
  });

  it('returns the focused node for a self-edge', () => {
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const diagram = makeDiagram([a], [
      {
        id: 'self',
        name: 'Self',
        color: 'royalblue',
        relations: [relation('self:0', ['A'], ['A'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'A', diagram))).toEqual(['A']);
  });

  it('terminates on a two-node cycle', () => {
    const b = makeNode({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const a = makeNode({ id: 'A', sourceId: 'A', path: 'A', name: 'A', children: [b] });
    const diagram = makeDiagram([a], [
      {
        id: 'cycle',
        name: 'Cycle',
        color: 'royalblue',
        relations: [relation('cycle:0', ['A'], ['B']), relation('cycle:1', ['B'], ['A'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'A', diagram))).toEqual(['A', 'B']);
  });

  it('returns only the focused resource for an isolated node', () => {
    const solo = makeNode({ id: 'Solo', sourceId: 'Solo', path: 'Solo', name: 'Solo' });
    const diagram = makeDiagram([solo], [
      {
        id: 'isolated',
        name: 'Isolated',
        color: 'royalblue',
        relations: [],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'Solo', diagram))).toEqual(['Solo']);
  });

  it('returns an empty set for an unknown focus id', () => {
    const solo = makeNode({ id: 'Solo', sourceId: 'Solo', path: 'Solo', name: 'Solo' });
    const diagram = makeDiagram([solo], [
      {
        id: 'unknown',
        name: 'Unknown',
        color: 'royalblue',
        relations: [relation('unknown:0', ['Solo'], ['Solo'])],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(reachable(diagram.perspectives[0], 'missing', diagram)).toEqual(new Set());
  });

  it('includes ancestor nodes for a deeply focused resource', () => {
    const leaf = makeNode({ id: 'Leaf', sourceId: 'Leaf', path: 'App/B/Leaf', name: 'Leaf' });
    const b = makeNode({
      id: 'B',
      sourceId: 'B',
      path: 'App/B',
      name: 'B',
      children: [leaf]
    });
    const app = makeNode({
      id: 'App',
      sourceId: 'App',
      path: 'App',
      name: 'App',
      children: [b]
    });
    const diagram = makeDiagram([app], [
      {
        id: 'ancestor',
        name: 'Ancestor',
        color: 'royalblue',
        relations: [],
        aliases: new Map(),
        options: {},
        orientation: 'leftToRight'
      }
    ]);

    expect(idsOf(reachable(diagram.perspectives[0], 'Leaf', diagram))).toEqual(['App', 'B', 'Leaf']);
  });
});

describe('nodesInPerspective', () => {
  it('includes all nodes referenced in perspective relations and their ancestors', () => {
    const { diagram } = parse(`
resources:
  - name: App
  - name: Container
    children:
      - name: Hop
      - name: Hidden
  - name: B
  - name: Sibling
perspectives:
  - name: Main
    relations:
      - { from: App, via: Hop, to: B }
      - { from: App, to: Sibling }
`);

    const nodes = nodesInPerspective(diagram.perspectives[0], diagram);
    expect(idsOf(nodes)).toEqual(['App', 'B', 'Container', 'Hop', 'Sibling']);
  });

  it('excludes nodes not in any relation', () => {
    const { diagram } = parse(`
resources:
  - name: A
  - name: B
  - name: C
  - name: D
perspectives:
  - name: Main
    relations:
      - { from: A, to: B }
`);

    const nodes = nodesInPerspective(diagram.perspectives[0], diagram);
    expect(idsOf(nodes)).toEqual(['A', 'B']);
  });

  it('returns empty set for perspective with no relations', () => {
    const { diagram } = parse(`
resources:
  - name: A
perspectives:
  - name: Main
    relations: []
`);

    const nodes = nodesInPerspective(diagram.perspectives[0], diagram);
    expect(idsOf(nodes)).toEqual([]);
  });
});
