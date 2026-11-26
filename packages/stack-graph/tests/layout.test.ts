import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Diagram, Perspective, Relation, ResourceNode } from '../src/lib/model';
import { layoutWithEngine, stretch, type ElkNode, type LayoutEngine } from '../src/lib/layout';
import { curve, curves } from '../src/lib/geometry';
import { parse } from '../src/lib/parse';
import { reachable } from '../src/lib/reach';
import { elkTestEngine } from './elk-engine';

type NodeInit = Pick<ResourceNode, 'id' | 'sourceId' | 'path' | 'name'> &
  Partial<Omit<ResourceNode, 'id' | 'sourceId' | 'path' | 'name' | 'children'>> & {
    children?: ResourceNode[];
  };

function node(init: NodeInit): ResourceNode {
  const { children = [], ...rest } = init;
  return {
    color: 'dimgray',
    backgroundColor: 'white',
    style: 'default',
    ...rest,
    children
  };
}

function relation(
  id: string,
  fromIds: string[],
  toIds: string[],
  options: Partial<Relation> = {}
): Relation {
  return {
    id,
    fromIds,
    toIds,
    viaIds: [],
    arrowDirection: 'forward',
    color: '#303030',
    secondary: false,
    ...options
  };
}

function diagram(
  resources: ResourceNode[],
  relations: Relation[],
  orientation: Perspective['orientation'] = 'leftToRight'
): Diagram {
  const byId = new Map<string, ResourceNode>();
  const add = (resource: ResourceNode, parentId?: string): void => {
    resource.parentId = parentId;
    byId.set(resource.id, resource);
    resource.children.forEach((child) => add(child, resource.id));
  };
  resources.forEach((resource) => add(resource));

  return {
    resources,
    byId,
    perspectives: [
      {
        id: 'main',
        name: 'Main',
        color: 'royalblue',
        relations,
        aliases: new Map(),
        options: {},
        orientation
      }
    ]
  };
}

function copyWithCoordinates(graph: ElkNode): ElkNode {
  const place = (item: ElkNode, index: number): ElkNode => ({
    ...item,
    x: index * 100 + 10,
    y: index * 100 + 20,
    width: item.width ?? 100,
    height: item.height ?? 50,
    children: item.children?.map((child, childIndex) => place(child, childIndex)),
    edges: item.edges?.map((edge) => ({
      ...edge,
      sections: [
        {
          id: `${edge.id}:section`,
          startPoint: { x: 0, y: 0 },
          endPoint: { x: 50, y: 25 }
        }
      ]
    }))
  });

  return place(graph, 0);
}

function fakeEngine(): { engine: LayoutEngine; inputs: ElkNode[] } {
  const inputs: ElkNode[] = [];
  return {
    inputs,
    engine: {
      async layout(graph) {
        inputs.push(graph);
        return copyWithCoordinates(graph);
      }
    }
  };
}

describe('layoutWithEngine', () => {
  it('lays out all fixture resources inside their containers', async () => {
    const { diagram } = parse(readFileSync(new URL('aws-serverless.yaml', import.meta.url), 'utf8'));
    const engine = elkTestEngine();
    for (const perspective of diagram.perspectives) {
      const result = await layoutWithEngine(engine, diagram, perspective.id);
      expect(result.nodes).toHaveLength(14);
      for (const node of result.nodes) {
        expect([node.x, node.y, node.width, node.height].every((value) =>
          Number.isFinite(value) && value >= 0
        )).toBe(true);
        const parent = result.nodes.find((placed) => placed.id === node.node.parentId);
        if (parent) {
          expect(node.x).toBeGreaterThanOrEqual(parent.x);
          expect(node.y).toBeGreaterThanOrEqual(parent.y);
          expect(node.x + node.width).toBeLessThanOrEqual(parent.x + parent.width);
          expect(node.y + node.height).toBeLessThanOrEqual(parent.y + parent.height);
        }
      }
    }
  });

  it('keeps every leaf at its natural height', async () => {
    const { diagram } = parse(readFileSync(new URL('aws-serverless.yaml', import.meta.url), 'utf8'));
    const engine = elkTestEngine();
    for (const perspective of diagram.perspectives) {
      const result = await layoutWithEngine(engine, diagram, perspective.id);
      for (const placed of result.nodes) {
        if (placed.node.children.length === 0) {
          expect(placed.height).toBeGreaterThanOrEqual(placed.node.subtitle ? 70 : 52);
        }
      }
    }
  });

  it('connects nested resources with a four-point curve between their final boxes', async () => {
    const { diagram } = parse(`
resources:
  - name: Outer
    children:
      - name: Inner
        children:
          - name: A
          - name: B
perspectives:
  - name: Main
    relations: [{ from: A, to: B }]
`);
    const result = await layoutWithEngine(elkTestEngine(), diagram, 'Main');
    const a = result.nodes.find((node) => node.id === 'A')!;
    const b = result.nodes.find((node) => node.id === 'B')!;
    const points = result.edges[0].points;

    expect(points).toHaveLength(4);
    expect(points[0].x).toBe(a.x + a.width);
    expect(points[3].x).toBe(b.x);
  });

  it('packs grid children into rows and keeps edges that cross into the grid', async () => {
    const { diagram, problems } = parse(`
resources:
  - name: Client
  - name: Core
    layout: grid
    children:
      - name: Group
        layout: grid
        children: [{ name: A }, { name: B, subtitle: Taller }, { name: C }, { name: A much longer name, id: D }]
      - name: Other
        children: [{ name: E }]
perspectives:
  - name: Main
    orientation: topToBottom
    relations: [{ from: Client, to: A }, { from: B, to: E }]
`);
    const result = await layoutWithEngine(elkTestEngine(), diagram, 'Main');
    const at = (id: string) => result.nodes.find((node) => node.id === id)!;

    expect(problems).toEqual([]);
    expect(['A', 'B', 'C', 'D'].map((id) => [at(id).x - at('A').x, at(id).y - at('A').y])).toEqual([
      [0, 0], [at('A').width + 20, 0], [0, at('A').height + 20], [at('A').width + 20, at('A').height + 20]
    ]);
    expect(new Set(['A', 'B', 'C', 'D'].map((id) => `${at(id).width}x${at(id).height}`)).size).toBe(1);
    expect(at('Group').width).toBe(at('Other').width);
    expect(at('Core').y).toBeGreaterThan(at('Client').y + at('Client').height);
    expect(result.edges.map((edge) => [edge.fromId, edge.toId])).toEqual([['Client', 'A'], ['B', 'E']]);
  });

  it.each(['A', 'Via', 'B'])('preserves every via hop in a focused layout of %s', async (focus) => {
    const { diagram } = parse(`
resources:
  - name: A
  - name: Container
    children: [{ name: Via }]
  - name: B
  - name: Hidden
perspectives:
  - name: Main
    relations: [{ from: A, via: Via, to: B }]
`);
    const result = await layoutWithEngine(
      elkTestEngine(), diagram, 'Main', reachable(diagram.perspectives[0], focus, diagram)
    );

    expect(result.nodes.map((node) => node.id).sort()).toEqual(['A', 'B', 'Container', 'Via']);
    expect(result.edges.map((edge) => [edge.fromId, edge.toId])).toEqual([['A', 'Via'], ['Via', 'B']]);
  });

  it('maps nested visible resources and non-secondary relations to ELK', async () => {
    const child = node({ id: 'Child', sourceId: 'Child', path: 'App/Child', name: 'Child' });
    const app = node({ id: 'App', sourceId: 'App', path: 'App', name: 'App', children: [child] });
    const target = node({ id: 'Target', sourceId: 'Target', path: 'Target', name: 'Target' });
    const primary = relation('primary', ['Child'], ['Target']);
    const secondary = relation('secondary', ['Target'], ['Child'], { secondary: true });
    const { engine, inputs } = fakeEngine();

    const result = await layoutWithEngine(engine, diagram([app, target], [primary, secondary]), 'main');
    const input = inputs[0];

    expect(input.layoutOptions?.['elk.algorithm']).toBe('layered');
    expect(input.layoutOptions?.['elk.direction']).toBe('RIGHT');
    expect(input.layoutOptions?.['elk.hierarchyHandling']).toBe('INCLUDE_CHILDREN');
    expect(input.edges?.some((edge) => edge.id.startsWith('secondary'))).toBe(false);
    expect(result.nodes.every((placed) =>
      [placed.x, placed.y, placed.width, placed.height].every(Number.isFinite)
    )).toBe(true);
    expect(input.layoutOptions?.['elk.layered.spacing.nodeNodeBetweenLayers']).toBe('100');
    expect(input.children?.find((child) => child.id === 'App')?.layoutOptions?.['elk.spacing.nodeNode']).toBe('20');
    // App fills the root's 152px span, and Child fills App below the 28px label band.
    expect(result.nodes.find((placed) => placed.id === 'Child')).toMatchObject({ x: 20, y: 48, height: 104 });
    expect(result.edges).toContainEqual(expect.objectContaining({ relation: secondary }));
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });

  it('maps top-to-bottom perspectives to DOWN', async () => {
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const b = node({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const { engine, inputs } = fakeEngine();

    await layoutWithEngine(engine, diagram([a, b], [relation('r', ['A'], ['B'])], 'topToBottom'), 'main');

    expect(inputs[0].layoutOptions?.['elk.direction']).toBe('DOWN');
  });

  it('expands via hops and fan-out endpoint pairs', async () => {
    const resources = ['A', 'B', 'Via', 'C', 'D'].map((id) =>
      node({ id, sourceId: id, path: id, name: id })
    );
    const { engine, inputs } = fakeEngine();

    const result = await layoutWithEngine(
      engine,
      diagram(resources, [relation('route', ['A', 'B'], ['C', 'D'], { viaIds: ['Via'] })]),
      'main'
    );

    expect(inputs[0].edges).toHaveLength(8);
    expect(result.edges).toHaveLength(8);
    expect(result.edges.map((edge) => [edge.fromId, edge.toId])).toContainEqual(['A', 'Via']);
    expect(result.edges.map((edge) => [edge.fromId, edge.toId])).toContainEqual(['Via', 'D']);
  });

  it('keeps sibling order when focusing, given the unfocused layout as a hint', async () => {
    const { diagram } = parse(readFileSync(new URL('aws-serverless.yaml', import.meta.url), 'utf8'));
    const perspective = diagram.perspectives[0];
    const engine = elkTestEngine();
    const clients = ['Frontend Web App', 'Mobile App', 'Other App'].map(
      (name) => [...diagram.byId.values()].find((r) => r.name === name)!.id
    );
    const order = (result: Awaited<ReturnType<typeof layoutWithEngine>>) =>
      clients
        .map((id) => result.nodes.find((n) => n.id === id)!)
        .sort((a, b) => a.y - b.y || a.x - b.x)
        .map((n) => n.id);

    const full = await layoutWithEngine(engine, diagram, perspective.id);
    const hint = new Map(full.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const focus = [...diagram.byId.values()].find((r) => r.name === 'Export Report')!.id;
    const visible = reachable(perspective, focus, diagram);

    const focused = await layoutWithEngine(engine, diagram, perspective.id, visible, hint);

    expect(order(focused)).toEqual(order(full));
  });

  it('keeps an edge id when other edges are filtered out', async () => {
    const resources = ['A', 'B', 'C'].map((id) => node({ id, sourceId: id, path: id, name: id }));
    const d = diagram(resources, [relation('r', ['A'], ['B', 'C'])]);

    const all = await layoutWithEngine(fakeEngine().engine, d, 'main');
    const focused = await layoutWithEngine(fakeEngine().engine, d, 'main', new Set(['A', 'C']));

    const ids = (result: typeof all) => result.edges.filter((e) => e.toId === 'C').map((e) => e.id);
    expect(ids(focused)).toEqual(ids(all));
  });

  it('keeps edge ids unique when a relation repeats an endpoint pair', async () => {
    const resources = ['A', 'B'].map((id) => node({ id, sourceId: id, path: id, name: id }));

    const result = await layoutWithEngine(
      fakeEngine().engine,
      diagram(resources, [relation('r', ['A', 'A'], ['B'])]),
      'main'
    );

    expect(new Set(result.edges.map((e) => e.id)).size).toBe(result.edges.length);
  });

  it('filters hidden nodes and relations while retaining a focused isolated node', async () => {
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const b = node({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const { engine, inputs } = fakeEngine();

    const result = await layoutWithEngine(
      engine,
      diagram([a, b], [relation('r', ['A'], ['B'])]),
      'main',
      new Set(['A'])
    );

    expect(inputs[0].children?.map((child) => child.id)).toEqual(['A']);
    expect(inputs[0].edges).toEqual([]);
    expect(result.nodes.map((placed) => placed.id)).toEqual(['A']);
    expect(result.edges).toEqual([]);
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
  });

  it('keeps structural ancestors in ELK input but omits hidden ancestors from output nodes', async () => {
    const child = node({ id: 'Child', sourceId: 'Child', path: 'App/Child', name: 'Child' });
    const app = node({ id: 'App', sourceId: 'App', path: 'App', name: 'App', children: [child] });
    const sibling = node({ id: 'Sibling', sourceId: 'Sibling', path: 'Sibling', name: 'Sibling' });
    const { engine, inputs } = fakeEngine();

    const result = await layoutWithEngine(
      engine,
      diagram([app, sibling], []),
      'main',
      new Set(['Child'])
    );

    expect(inputs[0].children).toHaveLength(1);
    expect(inputs[0].children?.[0]).toMatchObject({
      id: 'App',
      children: [{ id: 'Child' }]
    });
    expect(result.nodes.map((placed) => placed.id)).toEqual(['Child']);
  });

  it('handles cyclic and self relations', async () => {
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const b = node({ id: 'B', sourceId: 'B', path: 'B', name: 'B' });
    const { engine } = fakeEngine();

    const result = await layoutWithEngine(
      engine,
      diagram([a, b], [relation('self', ['A'], ['A']), relation('cycle', ['A'], ['B']), relation('back', ['B'], ['A'])]),
      'main'
    );

    expect(result.edges).toHaveLength(3);
  });

  it('keeps a container wide enough for its title when focus hides most children', async () => {
    const { diagram } = parse(readFileSync(new URL('aws-serverless.yaml', import.meta.url), 'utf8'));
    const lambdas = diagram.byId.get('Lambda Functions') ?? [...diagram.byId.values()].find((n) => n.name === 'Lambda Functions')!;
    const result = await layoutWithEngine(
      elkTestEngine(), diagram, diagram.perspectives[0].id, new Set([lambdas.id, 'AddAdmin'])
    );
    const box = result.nodes.find((n) => n.id === lambdas.id)!;
    expect(box.width).toBeGreaterThanOrEqual(16 + lambdas.name.length * 8 + 6 + lambdas.subtitle!.length * 7);
  });
});

describe('layout', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => vi.unstubAllGlobals());

  class ControlledWorker extends EventTarget {
    onmessage: ((event: MessageEvent) => void) | null = null;
    terminate = vi.fn();
    constructor(readonly url: string) { super(); }
    postMessage(message: { id: number; cmd: string; graph?: ElkNode }): void {
      if (message.cmd === 'register' || message.graph) {
        queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
          data: { id: message.id, data: message.graph ? copyWithCoordinates(message.graph) : undefined }
        })));
      }
    }
  }

  it('uses the imported worker URL and returns completed worker layouts', async () => {
    const workers: ControlledWorker[] = [];
    vi.stubGlobal('Worker', class extends ControlledWorker {
      constructor(url: string) { super(url); workers.push(this); }
    });
    const { default: workerUrl } = await import('elkjs/lib/elk-worker.min.js?url');
    const { layout } = await import('../src/lib/default-engine');
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });

    expect((await layout(diagram([a], []), 'main')).nodes[0].id).toBe('A');
    expect(workers[0].url).toBe(workerUrl);
  });

  it('preserves rejected ELK responses rather than leaving requests pending', async () => {
    const failure = new Error('invalid graph');
    vi.stubGlobal('Worker', class extends ControlledWorker {
      postMessage(message: Parameters<ControlledWorker['postMessage']>[0]): void {
        if (message.cmd === 'register') {
          super.postMessage(message);
        } else {
          queueMicrotask(() => this.onmessage?.(new MessageEvent('message', {
            data: { id: message.id, error: failure }
          })));
        }
      }
    });
    const { layout } = await import('../src/lib/default-engine');
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });

    await expect(layout(diagram([a], []), 'main')).rejects.toBe(failure);
  });

  it('allows an injected worker factory to recover from construction failure', async () => {
    const { createWorkerLayoutEngine } = await import('../src/lib/layout');
    let attempts = 0;
    const engine = createWorkerLayoutEngine('elk-worker.js', (url) => {
      if (attempts++ === 0) throw new Error('worker startup failed');
      return new ControlledWorker(url) as unknown as Worker;
    });
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const input = diagram([a], []);

    await expect(layoutWithEngine(engine, input, 'main')).rejects.toThrow('worker startup failed');
    expect((await layoutWithEngine(engine, input, 'main')).nodes[0].id).toBe('A');
  });

  it.each(['error', 'messageerror'])('rejects all pending requests and recreates the worker after %s', async (type) => {
    const workers: ControlledWorker[] = [];
    vi.stubGlobal('Worker', class extends ControlledWorker {
      constructor(url: string) { super(url); workers.push(this); }
      postMessage(message: Parameters<ControlledWorker['postMessage']>[0]): void {
        if (workers.length > 1 || message.cmd === 'register') super.postMessage(message);
      }
    });
    const { layout } = await import('../src/lib/default-engine');
    const a = node({ id: 'A', sourceId: 'A', path: 'A', name: 'A' });
    const input = diagram([a], []);
    const pending = Promise.allSettled([layout(input, 'main'), layout(input, 'main')]);
    workers[0].dispatchEvent(new Event(type));
    const result = await Promise.race([
      pending,
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 100))
    ]);

    expect(result).not.toBe('hung');
    expect(result).toEqual([
      { status: 'rejected', reason: expect.any(Error) },
      { status: 'rejected', reason: expect.any(Error) }
    ]);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect((await layout(input, 'main')).nodes[0].id).toBe('A');
    expect(workers).toHaveLength(2);
  });
});

describe('curve', () => {
  const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

  it('runs straight across columns when the vertical ranges overlap', () => {
    expect(curve(box(0, 0), box(200, 20), 'leftToRight')).toEqual([
      { x: 100, y: 35 }, { x: 150, y: 35 }, { x: 150, y: 35 }, { x: 200, y: 35 }
    ]);
  });

  it('bends between side centres when the vertical ranges do not overlap', () => {
    expect(curve(box(0, 0), box(200, 100), 'leftToRight')).toEqual([
      { x: 100, y: 25 }, { x: 150, y: 25 }, { x: 150, y: 125 }, { x: 200, y: 125 }
    ]);
  });

  it('leaves from the facing side for right-to-left edges', () => {
    expect(curve(box(200, 0), box(0, 0), 'leftToRight')).toEqual([
      { x: 200, y: 25 }, { x: 150, y: 25 }, { x: 150, y: 25 }, { x: 100, y: 25 }
    ]);
  });

  it('uses bottom and top sides within one column', () => {
    expect(curve(box(0, 0), box(0, 100), 'leftToRight')).toEqual([
      { x: 50, y: 50 }, { x: 50, y: 75 }, { x: 50, y: 75 }, { x: 50, y: 100 }
    ]);
  });

  it('swaps axes for top-to-bottom perspectives', () => {
    expect(curve(box(0, 0), box(200, 0), 'topToBottom')).toEqual([
      { x: 100, y: 25 }, { x: 150, y: 25 }, { x: 150, y: 25 }, { x: 200, y: 25 }
    ]);
    expect(curve(box(0, 0), box(0, 100), 'topToBottom')).toEqual([
      { x: 50, y: 50 }, { x: 50, y: 75 }, { x: 50, y: 75 }, { x: 50, y: 100 }
    ]);
  });

  it.each([
    ['a self relation', box(0, 0), box(0, 0)],
    ['a container to its own child', box(0, 0, 300, 200), box(20, 28)]
  ])('returns four finite points for %s', (_name, from, to) => {
    const points = curve(from, to, 'leftToRight');

    expect(points).toHaveLength(4);
    expect(points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });
});

describe('curves', () => {
  const end = (id: string, y: number, x = 0) => ({ id, box: { x, y, width: 100, height: 50 } });

  it('spreads edges entering one side evenly, without crossing', () => {
    const s3 = { id: 'S3', box: { x: 300, y: 0, width: 100, height: 100 } };
    const [fromLow, fromUp] = curves(
      [
        { id: 'low', from: end('Low', 300), to: s3 },
        { id: 'up', from: end('Up', -300), to: s3 }
      ],
      'leftToRight'
    );

    expect(fromUp[3].y).toBeCloseTo(100 / 3);
    expect(fromLow[3].y).toBeCloseTo(200 / 3);
  });

  it('spreads edges leaving one side apart', () => {
    const from = { id: 'App', box: { x: 0, y: 0, width: 100, height: 90 } };
    const paths = curves(
      [
        { id: 'a', from, to: end('B', 200, 300) },
        { id: 'b', from, to: end('C', -200, 300) }
      ],
      'leftToRight'
    );

    expect(paths.map(([start]) => start.y)).toEqual([60, 30]);
  });
});

describe('straight curves', () => {
  it('draws edges straight when the boxes overlap and the spread leaves room', () => {
    const tall = { id: 'Tall', box: { x: 0, y: 0, width: 100, height: 200 } };
    const paths = curves(
      [
        { id: 'a', from: tall, to: { id: 'A', box: { x: 300, y: 0, width: 100, height: 80 } } },
        { id: 'b', from: tall, to: { id: 'B', box: { x: 300, y: 120, width: 100, height: 80 } } }
      ],
      'leftToRight'
    );

    for (const [start, , , end] of paths) {
      expect(start.y).toBe(end.y);
    }
    expect(paths[0][0].y).toBeLessThan(paths[1][0].y);
  });

  it('draws top-to-bottom edges straight too', () => {
    const [[start, , , end]] = curves(
      [
        {
          id: 'a',
          from: { id: 'A', box: { x: 0, y: 0, width: 200, height: 50 } },
          to: { id: 'B', box: { x: 100, y: 200, width: 200, height: 50 } }
        }
      ],
      'topToBottom'
    );

    expect(start.x).toBe(end.x);
  });
});

describe('stretch', () => {
  const box = (id: string, x: number, y: number, width: number, height: number, children?: ElkNode[]): ElkNode =>
    ({ id, x, y, width, height, ...(children ? { children } : {}) });
  const find = (graph: ElkNode, id: string): ElkNode => {
    const stack = [graph];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (next.id === id) return next;
      stack.push(...(next.children ?? []));
    }
    throw new Error(`missing ${id}`);
  };
  const root = (children: ElkNode[]): ElkNode => ({ id: 'root', children });

  it('splits a leaf column equally and lets a lone leaf fill its column', () => {
    const result = stretch(root([
      box('G', 0, 0, 200, 300, [box('a', 20, 28, 160, 52), box('b', 20, 120, 160, 52)]),
      box('L', 300, 100, 140, 52)
    ]), 'leftToRight');

    expect(find(result, 'a')).toMatchObject({ y: 28, height: 116 });
    expect(find(result, 'b')).toMatchObject({ y: 164, height: 116 });
    expect(find(result, 'L')).toMatchObject({ y: 0, height: 300 });
  });

  it('keeps member heights and spreads gaps when the equal split would shrink the tallest leaf', () => {
    const result = stretch(root([
      box('G', 0, 0, 200, 100, [box('a', 20, 28, 160, 52), box('b', 20, 120, 160, 70)]),
      box('L', 300, 0, 140, 150)
    ]), 'leftToRight');

    expect(find(result, 'a')).toMatchObject({ y: 28, height: 52 });
    expect(find(result, 'b')).toMatchObject({ y: 100, height: 70 });
  });

  it('falls back to 20px gaps when leaf members are taller than the inner height (spare < 0)', () => {
    const result = stretch(root([
      box('G', 0, 0, 200, 100, [box('a', 20, 28, 160, 52), box('b', 20, 120, 160, 70)])
    ]), 'leftToRight');

    expect(find(result, 'a')).toMatchObject({ y: 28, height: 52 });
    expect(find(result, 'b')).toMatchObject({ y: 100, height: 70 });
  });

  it('keeps group heights in mixed columns and spreads spare space as gaps', () => {
    const result = stretch(root([
      box('G1', 0, 0, 200, 100, [box('c', 20, 28, 160, 52)]),
      box('G2', 0, 140, 180, 100, [box('d', 20, 28, 140, 52)]),
      box('T', 300, 0, 100, 400)
    ]), 'leftToRight');

    expect(find(result, 'G1')).toMatchObject({ x: 0, y: 0, width: 200, height: 100 });
    expect(find(result, 'G2')).toMatchObject({ x: 0, y: 300, width: 200, height: 100 });
    expect(find(result, 'd')).toMatchObject({ y: 28, width: 160, height: 52 });
  });

  it('widens members to fill a container that is wider than they need', () => {
    const result = stretch(root([box('G', 0, 0, 300, 100, [box('c', 20, 28, 140, 52)])]), 'leftToRight');

    expect(find(result, 'c')).toMatchObject({ x: 20, width: 260 });
  });

  it('re-runs nested containers against their stretched size', () => {
    const result = stretch(root([
      box('Outer', 0, 0, 300, 200, [box('Inner', 20, 28, 260, 100, [box('e', 20, 28, 220, 52)])]),
      box('T', 400, 0, 100, 500)
    ]), 'leftToRight');

    expect(find(result, 'Outer')).toMatchObject({ y: 0, height: 500 });
    expect(find(result, 'Inner')).toMatchObject({ y: 28, height: 452 });
    expect(find(result, 'e')).toMatchObject({ y: 28, height: 404 });
  });

  it('stretches widths instead of heights for top-to-bottom perspectives', () => {
    const result = stretch(root([
      box('A', 0, 0, 100, 52),
      box('B', 150, 0, 100, 52),
      box('C', 0, 100, 400, 52)
    ]), 'topToBottom');

    expect(find(result, 'A')).toMatchObject({ x: 0, y: 0, width: 180, height: 52 });
    expect(find(result, 'B')).toMatchObject({ x: 220, y: 0, width: 180, height: 52 });
    expect(find(result, 'C')).toMatchObject({ x: 0, width: 400 });
  });

  it('treats a container with no visible children as a leaf without producing NaN', () => {
    const result = stretch(root([box('G', 12, 12, 100, 80, []), box('L', 200, 12, 100, 150)]), 'leftToRight');
    const g = find(result, 'G');

    expect(g).toMatchObject({ y: 12, height: 150 });
    expect([g.x, g.y, g.width, g.height].every(Number.isFinite)).toBe(true);
  });

  it('does not mutate its input', () => {
    const input = root([box('G', 0, 0, 200, 100, [box('a', 20, 28, 160, 52)]), box('T', 300, 0, 100, 400)]);
    const snapshot = structuredClone(input);

    stretch(input, 'leftToRight');

    expect(input).toEqual(snapshot);
  });
});

