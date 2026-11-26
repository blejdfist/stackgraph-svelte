// @vitest-environment jsdom
import { fireEvent, render, waitFor } from '@testing-library/svelte';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import DiagramComponent from '../src/lib/StackGraph.svelte';
import Relation from '../src/lib/Relation.svelte';
import ResourceBox from '../src/lib/ResourceBox.svelte';
import type { LaidOut, PlacedEdge, PlacedNode } from '../src/lib/layout';
import type { Diagram, Perspective, ResourceNode } from '../src/lib/model';
import { layoutWithEngine } from '../src/lib/layout';
import { elkTestEngine } from './elk-engine';
import { setReducedMotion } from './setup-dom';

const layoutMock = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/default-engine', () => ({ layout: layoutMock }));

const resource: ResourceNode = {
  id: 'service',
  sourceId: 'service',
  path: 'service',
  name: 'Service',
  subtitle: 'API',
  description: 'Safe **resource** <script>alert(1)</script><img src=x onerror="alert(1)">',
  color: '#111111',
  backgroundColor: '#eeeeee',
  style: 'default',
  icon: 'missing.svg',
  children: []
};

const placed: PlacedNode = {
  id: resource.id,
  node: resource,
  x: 10,
  y: 20,
  width: 160,
  height: 80
};

const edge: PlacedEdge = {
  id: 'service-to-client',
  relation: {
    id: 'relation',
    fromIds: ['service'],
    toIds: ['client'],
    viaIds: [],
    description: 'Safe **relation** <script>alert(1)</script><a href="#" onclick="alert(1)">link</a>',
    arrowDirection: 'forward',
    color: '#336699',
    secondary: false
  },
  fromId: 'Service',
  toId: 'Client',
  points: [{ x: 1, y: 2 }, { x: 15, y: 2 }, { x: 16, y: 40 }, { x: 30, y: 40 }]
};

describe('ResourceBox', () => {
  it.each([
    ['default', 'solid'],
    ['dashed', 'dashed'],
    ['outline', 'outline'],
    ['flat', 'flat'],
    ['plural', 'plural']
  ] as const)('renders %s resources with %s SVG treatment', (style, treatment) => {
    const { container } = render(ResourceBox, {
      placed: { ...placed, node: { ...resource, style, icon: undefined } },
      onSelect: vi.fn(),
      onHover: vi.fn()
    });

    expect(container.querySelector(`[data-treatment="${treatment}"]`)).not.toBeNull();
  });

  it.each([
    [undefined, 'panel', null],
    ['parent', 'group', '3 3']
  ] as const)('renders a default group with parent %s as a %s', (parentId, treatment, dash) => {
    const { container } = render(ResourceBox, {
      placed: { ...placed, node: { ...resource, parentId, children: [resource] } },
      onSelect: vi.fn(),
      onHover: vi.fn()
    });

    expect(container.querySelector(`[data-treatment="${treatment}"]`)).not.toBeNull();
    expect(container.querySelector('.resource-box')?.getAttribute('stroke-dasharray')).toBe(dash);
  });

  it('draws default leaves as unstroked cards', () => {
    const { container } = render(ResourceBox, { placed, onSelect: vi.fn(), onHover: vi.fn() });

    expect(container.querySelector('.resource-box')?.getAttribute('stroke')).toBe('none');
  });

  it('reports its internal id for click and pointer hover events', async () => {
    const onSelect = vi.fn();
    const onHover = vi.fn();
    const { getByRole } = render(ResourceBox, { placed, onSelect, onHover });
    const box = getByRole('button', { name: /service/i });

    await fireEvent.click(box);
    await fireEvent.pointerEnter(box);
    await fireEvent.pointerLeave(box);

    expect(onSelect).toHaveBeenCalledWith('service');
    expect(onHover).toHaveBeenNthCalledWith(1, 'service');
    expect(onHover).toHaveBeenNthCalledWith(2, null);
  });

  it('removes a missing icon after its image errors', async () => {
    const { container } = render(ResourceBox, {
      placed,
      onSelect: vi.fn(),
      onHover: vi.fn()
    });
    const icon = container.querySelector('image');

    expect(icon).not.toBeNull();
    await fireEvent.error(icon!);

    expect(container.querySelector('image')).toBeNull();
  });

  it('centres a leaf name and subtitle as one block in a tall slot', () => {
    const { container } = render(ResourceBox, {
      placed: { ...placed, height: 200 },
      onSelect: vi.fn(),
      onHover: vi.fn()
    });

    expect(container.querySelector('.resource-name')?.getAttribute('y')).toBe('96');
    expect(container.querySelector('.resource-subtitle')?.getAttribute('y')).toBe('114');
  });

  it.each<[string, ResourceNode[], string]>([
    ['leaves', [resource], 'text-sm'],
    ['groups', [{ ...resource, id: 'inner', children: [resource] }], 'text-xs']
  ])('sizes a group label by whether it holds %s', (_kind, children, size) => {
    const { container } = render(ResourceBox, {
      placed: { ...placed, node: { ...resource, children } },
      onSelect: vi.fn(),
      onHover: vi.fn()
    });

    expect(container.querySelector('.resource-name')?.classList.contains(size)).toBe(true);
  });

  it('jumps straight to a new position when reduced motion is preferred', async () => {
    const { container, rerender } = render(ResourceBox, { placed, onSelect: vi.fn(), onHover: vi.fn() });

    await rerender({ placed: { ...placed, x: 210 } });

    expect(container.querySelector('.resource-box')?.parentElement?.getAttribute('transform')).toBe('translate(210 20)');
  });

  it('tweens to a new position when motion is allowed', async () => {
    setReducedMotion(false);
    try {
      const { container, rerender } = render(ResourceBox, { placed, onSelect: vi.fn(), onHover: vi.fn() });
      const x = () => container.querySelector('.resource-box')?.parentElement?.getAttribute('transform');

      await rerender({ placed: { ...placed, x: 210 } });

      expect(x()).not.toBe('translate(210 20)');
      await waitFor(() => expect(x()).toBe('translate(210 20)'), { timeout: 3000 });
    } finally {
      setReducedMotion(true);
    }
  });
});

describe('Relation', () => {
  it.each([
    ['forward', false, true],
    ['backward', true, false],
    ['bidirectional', true, true]
  ] as const)('places and orients %s markers on the correct ends', (arrowDirection, start, end) => {
    const { container } = render(Relation, {
      edge: { ...edge, relation: { ...edge.relation, arrowDirection } },
      onHover: vi.fn()
    });
    const path = container.querySelector('[data-testid="relation-visible-path"]');
    const startMarker = container.querySelector('marker[id$="-start"]')!;
    const endMarker = container.querySelector('marker[id$="-end"]')!;

    expect(path?.getAttribute('marker-start')).toBe(start ? `url(#${startMarker.id})` : null);
    expect(path?.getAttribute('marker-end')).toBe(end ? `url(#${endMarker.id})` : null);
    expect(startMarker.getAttribute('orient')).toBe('auto-start-reverse');
    expect(startMarker.getAttribute('refX')).toBe('7');
    expect(startMarker.querySelector('path')?.getAttribute('d')).toBe('M 1 1 L 7 4 L 1 7');
    expect(endMarker.getAttribute('orient')).toBe('auto');
    expect(endMarker.querySelector('path')?.getAttribute('d')).toBe('M 1 1 L 7 4 L 1 7');
  });

  it('uses a textPath label and reports hover events', async () => {
    const onHover = vi.fn();
    const { container } = render(Relation, {
      edge: { ...edge, relation: { ...edge.relation, label: 'calls' } },
      onHover
    });
    const hitArea = container.querySelector('[data-testid="relation-hit-area"]')!;

    expect(container.querySelector('textPath')?.textContent?.trim()).toBe('calls*');
    await fireEvent.pointerEnter(hitArea);
    await fireEvent.pointerLeave(hitArea);

    expect(onHover).toHaveBeenNthCalledWith(1, 'service-to-client');
    expect(onHover).toHaveBeenNthCalledWith(2, null);
  });

  it('draws a cubic curve through its four points', () => {
    const { container } = render(Relation, { edge, onHover: vi.fn() });

    expect(container.querySelector('[data-testid="relation-visible-path"]')?.getAttribute('d'))
      .toBe('M 1 2 C 15 2 16 40 30 40');
    expect(container.querySelector('[data-testid="relation-hit-area"]')?.getAttribute('d'))
      .toBe('M 1 2 C 15 2 16 40 30 40');
  });

  it.each([
    ['calls', undefined, 'calls'],
    ['calls', 'has detail', 'calls*'],
    ['calls*', 'has detail', 'calls*']
  ])('renders label %s with description %s as %s', (label, description, shown) => {
    const { container } = render(Relation, {
      edge: { ...edge, relation: { ...edge.relation, label, description } },
      onHover: vi.fn()
    });

    expect(container.querySelector('textPath')?.textContent?.trim()).toBe(shown);
  });

  it('labels left-to-right edges on the visible path near the source', () => {
    const { container } = render(Relation, {
      edge: { ...edge, relation: { ...edge.relation, label: 'calls' } },
      onHover: vi.fn()
    });
    const path = container.querySelector('[data-testid="relation-visible-path"]')!;
    const textPath = container.querySelector('textPath')!;

    expect(textPath.getAttribute('href')).toBe(`#${path.id}`);
    expect(textPath.getAttribute('startOffset')).toBe('8');
    expect(textPath.getAttribute('text-anchor')).toBe('start');
    expect(container.querySelector('text')?.getAttribute('dx')).toBeNull();
  });

  it('labels right-to-left edges on a reversed copy so the text stays upright', () => {
    const reversed = { ...edge, points: [...edge.points].reverse(), relation: { ...edge.relation, label: 'calls' } };
    const { container } = render(Relation, { edge: reversed, onHover: vi.fn() });
    const textPath = container.querySelector('textPath')!;
    const labelPath = container.querySelector(textPath.getAttribute('href')!)!;

    expect(labelPath.getAttribute('data-testid')).toBeNull();
    expect(labelPath.getAttribute('d')).toBe('M 1 2 C 15 2 16 40 30 40');
    expect(textPath.getAttribute('startOffset')).toBe('100%');
    expect(textPath.getAttribute('text-anchor')).toBe('end');
    expect(container.querySelector('text')?.getAttribute('dx')).toBe('-8');
  });

  it('tweens its curve towards new points when motion is allowed', async () => {
    setReducedMotion(false);
    try {
      const { container, rerender } = render(Relation, { edge, onHover: vi.fn() });
      const d = () => container.querySelector('[data-testid="relation-visible-path"]')?.getAttribute('d');

      await rerender({ edge: { ...edge, points: edge.points.map(({ x, y }) => ({ x: x + 100, y })) } });

      expect(d()).not.toBe('M 101 2 C 115 2 116 40 130 40');
      await waitFor(() => expect(d()).toBe('M 101 2 C 115 2 116 40 130 40'), { timeout: 3000 });
    } finally {
      setReducedMotion(true);
    }
  });
});

function resourceNode(id: string): ResourceNode {
  return {
    id,
    sourceId: id,
    path: id,
    name: id,
    color: '#111111',
    backgroundColor: '#eeeeee',
    style: 'default',
    children: []
  };
}

const app = resourceNode('App');
const nodeA = resourceNode('A');
const nodeB = {
  ...resourceNode('B'),
  description: 'Focused **resource**'
};
const nodeC = resourceNode('C');
const nodeD = resourceNode('D');
const primaryPerspective: Perspective = {
  id: 'primary',
  name: 'Primary',
  color: 'royalblue',
  orientation: 'leftToRight',
  aliases: new Map(),
  options: {},
  relations: [{
    id: 'app-to-b',
    fromIds: ['App'],
    toIds: ['B'],
    viaIds: [],
    label: 'uses',
    description: 'Safe **relation** <script>alert(1)</script>',
    arrowDirection: 'forward',
    color: '#336699',
    secondary: false
  }, {
    id: 'c-to-d',
    fromIds: ['C'],
    toIds: ['D'],
    viaIds: [],
    arrowDirection: 'forward',
    color: '#336699',
    secondary: false
  }]
};
const secondaryPerspective: Perspective = {
  ...primaryPerspective,
  id: 'secondary',
  name: 'Secondary',
  relations: []
};
const integrationDiagram: Diagram = {
  resources: [app, nodeA, nodeB, nodeC, nodeD],
  perspectives: [primaryPerspective, secondaryPerspective],
  byId: new Map([app, nodeA, nodeB, nodeC, nodeD].map((node) => [node.id, node]))
};

function deterministicLayout(
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>
): Promise<LaidOut> {
  const visible = visibleIds ?? new Set(diagram.byId.keys());
  const nodes = [...visible]
    .map((id, index) => {
      const node = diagram.byId.get(id)!;
      return { id, node, x: index * 180, y: 20, width: 140, height: 52 };
    });
  const relation = diagram.perspectives.find(({ id }) => id === perspectiveId)?.relations[0];
  const edges = relation && visible.has('App') && visible.has('B') ? [{
    id: 'app-to-b:0',
    relation,
    fromId: 'App',
    toId: 'B',
    points: [{ x: 140, y: 46 }, { x: 160, y: 46 }, { x: 160, y: 46 }, { x: 180, y: 46 }]
  }] : [];
  return Promise.resolve({ nodes, edges, width: Math.max(1, nodes.length * 180), height: 100 });
}

describe('Diagram', () => {
  it('settles after one layout request and does not relayout on hover', async () => {
    layoutMock.mockClear();
    layoutMock.mockImplementation((...args: Parameters<typeof deterministicLayout>) =>
      layoutMock.mock.calls.length <= 2
        ? deterministicLayout(...args)
        : new Promise<LaidOut>(() => {})
    );
    const { findByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const button = await findByRole('button', { name: 'B' });
    await fireEvent.pointerEnter(button);
    await fireEvent.pointerLeave(button);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(layoutMock).toHaveBeenCalledTimes(1);
  });

  it('renders supplied diagrams without parsing YAML', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { findByRole, getByRole, queryByLabelText } = render(DiagramComponent, {
      diagram: integrationDiagram,
      yaml: 'resources: ['
    });

    expect(await findByRole('button', { name: 'App' })).toBeTruthy();
    expect(queryByLabelText('Diagram problems')).toBeNull();
  });

    it('uses whitespace-safe relation IDs scoped to each diagram instance', async () => {
      const engine = elkTestEngine();
      layoutMock.mockImplementation((...args: Parameters<typeof deterministicLayout>) =>
        layoutWithEngine(engine, ...args)
      );
      const yaml = `
resources: [{ name: A }, { name: B }]
perspectives:
    - name: View with spaces
      relations: [{ from: A, to: B, label: calls }]
`;
      const first = render(DiagramComponent, { yaml });
      const second = render(DiagramComponent, { yaml });
      await waitFor(() => {
        expect(first.container.querySelector('textPath')).not.toBeNull();
        expect(second.container.querySelector('textPath')).not.toBeNull();
      });
      const ids = [first, second].flatMap(({ container }) =>
        Array.from(container.querySelectorAll('[id]'), (element) => element.id)
      );

      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every((id) => /^[A-Za-z][A-Za-z0-9-]*$/.test(id))).toBe(true);
      for (const { container } of [first, second]) {
        const path = container.querySelector('[data-testid="relation-visible-path"]')!;
        const markerId = path.getAttribute('marker-end')!.slice(5, -1);
        expect(Array.from(container.querySelectorAll('marker')).find((marker) => marker.id === markerId)?.tagName).toBe('marker');
        expect(container.querySelector('textPath')?.getAttribute('href')).toBe(`#${path.id}`);
      }
    });

    it('paints container fills below relations and keeps resource foregrounds interactive above them', async () => {
      const engine = elkTestEngine();
      layoutMock.mockImplementation((...args: Parameters<typeof deterministicLayout>) =>
        layoutWithEngine(engine, ...args)
      );
      const { container, findByRole, getByRole } = render(DiagramComponent, { yaml: `
resources:
    - name: Parent
      backgroundColor: red
      children: [{ name: A }, { name: B }]
perspectives:
    - name: Main
      relations: [{ from: A, to: B }]
` });
      await findByRole('button', { name: 'Parent' });
      const backgrounds = container.querySelector('.resource-backgrounds')!;
      const relations = container.querySelector('.relations')!;
      const foregrounds = container.querySelector('.resources')!;

      expect(backgrounds).not.toBeNull();
      expect(backgrounds.compareDocumentPosition(relations) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(relations.compareDocumentPosition(foregrounds) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(backgrounds.querySelector('.resource-box')?.getAttribute('fill')).toBe('red');
      expect(foregrounds.querySelector('.resource-box')?.getAttribute('fill')).toBe('none');
      expect(foregrounds.querySelector('.resource-box')?.getAttribute('pointer-events')).toBe('stroke');
      await fireEvent.click(getByRole('button', { name: 'A' }));
      await waitFor(() => expect(getByRole('button', { name: 'A' }).getAttribute('aria-pressed')).toBe('true'));
    });

    it.each(['yaml', 'diagram'] as const)('resets invalid focus and hover when replacing %s with the same perspective id', async (input) => {
      layoutMock.mockImplementation(deterministicLayout);
      const initialYaml = 'resources: [{ name: B }]\nperspectives: [{ name: Primary, id: primary, relations: [] }]';
      const replacementYaml = 'resources: [{ name: Replacement }]\nperspectives: [{ name: Primary, id: primary, relations: [] }]';
      const replacement = resourceNode('Replacement');
      const nextDiagram: Diagram = {
        resources: [replacement],
        byId: new Map([[replacement.id, replacement]]),
        perspectives: [{ ...primaryPerspective, relations: [] }]
      };
      const { findByRole, rerender, queryByRole, container } = render(DiagramComponent,
        input === 'yaml' ? { yaml: initialYaml } : { diagram: integrationDiagram }
      );
      const button = await findByRole('button', { name: 'B' });
      await fireEvent.click(button);
      await fireEvent.pointerEnter(button);
      await rerender(input === 'yaml' ? { yaml: replacementYaml } : { diagram: nextDiagram });

      expect(await findByRole('button', { name: 'Replacement' })).toBeTruthy();
      expect(queryByRole('heading', { name: 'B' })).toBeNull();
      expect(container.querySelector('.dimmed')).toBeNull();
      expect(layoutMock).toHaveBeenLastCalledWith(
        expect.anything(), 'primary', undefined, undefined
      );
    });

  it('renders parsed YAML perspectives, resources, relations, and problems', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const yaml = `
resources:
  - name: App
  - name: B
perspectives:
  - name: Primary
    relations:
      - from: App
        to: B
  - name: Skipped
`;
    const { container, findByRole, getByRole, getByText } = render(DiagramComponent, { yaml });

    expect(await findByRole('button', { name: 'App' })).toBeTruthy();
    expect(container.querySelector('[data-testid="relation-visible-path"]')).not.toBeNull();
    expect(getByText(/relations must be an array/i)).toBeTruthy();
  });

  it('moves the viewBox to every new layout without an SVG animate element', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole, getByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const viewBox = () => container.querySelector('svg')?.getAttribute('viewBox');
    await findByRole('button', { name: 'App' });
    await waitFor(() => expect(viewBox()).toBe('-24 -24 768 148'));

    // Focusing B keeps the unfocused width and centres the smaller layout.
    await fireEvent.click(getByRole('button', { name: 'B' }));
    await waitFor(() => expect(viewBox()).toBe('-204 -24 768 148'));
    expect(container.querySelector('animate')).toBeNull();
  });

  it('focuses a resource with its reachable visible set', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { findByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const button = await findByRole('button', { name: 'B' });
    layoutMock.mockClear();

    await fireEvent.click(button);

    expect(layoutMock).toHaveBeenCalledWith(integrationDiagram, 'primary', new Set(['App', 'B']), expect.any(Map));
  });

  it('does not start a background drag when pressing down on a resource', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const svg = container.querySelector('svg')!;
    const button = await findByRole('button', { name: 'B' });
    layoutMock.mockClear();

    await fireEvent.pointerDown(button, { button: 0, clientX: 10, clientY: 10 });
    expect(svg.getAttribute('class')).not.toContain('cursor-grabbing');

    await fireEvent.click(button);
    expect(layoutMock).toHaveBeenCalledWith(integrationDiagram, 'primary', new Set(['App', 'B']), expect.any(Map));
  });

  it('restores the full graph when clicking the background', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    await fireEvent.click(await findByRole('button', { name: 'B' }));
    await waitFor(() => {
      expect(layoutMock).toHaveBeenLastCalledWith(
        integrationDiagram,
        'primary',
        new Set(['App', 'B']),
        expect.any(Map)
      );
    });
    layoutMock.mockClear();

    await fireEvent.click(container.querySelector('svg')!);
    await waitFor(() => {
      expect(layoutMock).toHaveBeenLastCalledWith(integrationDiagram, 'primary', new Set(['App', 'B', 'C', 'D']), undefined);
    });
  });

  it('steps back one focus level per background click, same as the Back button', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole, getByRole } = render(DiagramComponent, { diagram: integrationDiagram });

    await fireEvent.click(await findByRole('button', { name: 'App' }));
    await fireEvent.click(getByRole('button', { name: 'B' }));
    layoutMock.mockClear();

    await fireEvent.click(container.querySelector('svg')!);
    await waitFor(() => {
      expect(layoutMock).toHaveBeenLastCalledWith(integrationDiagram, 'primary', new Set(['App', 'B']), expect.any(Map));
    });

    await fireEvent.click(container.querySelector('svg')!);
    await waitFor(() => {
      expect(layoutMock).toHaveBeenLastCalledWith(integrationDiagram, 'primary', new Set(['App', 'B', 'C', 'D']), undefined);
    });
  });

  it('zooms the viewBox in on wheel and resets on focus change', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole, getByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const svg = container.querySelector('svg')!;
    await findByRole('button', { name: 'App' });
    const before = svg.getAttribute('viewBox');

    await fireEvent.wheel(svg, { deltaY: -100 });
    const zoomed = svg.getAttribute('viewBox');
    expect(zoomed).not.toBe(before);

    await fireEvent.click(getByRole('button', { name: 'B' }));
    await waitFor(() => expect(svg.getAttribute('viewBox')).not.toBe(zoomed));
  });

  it('dims unrelated resources while hovering', async () => {
    layoutMock.mockImplementation(deterministicLayout);
    const { container, findByRole, getByRole } = render(DiagramComponent, { diagram: integrationDiagram });
    const button = await findByRole('button', { name: 'B' });

    await fireEvent.pointerEnter(button);

    expect(container.querySelector('[aria-label="C"]')?.classList.contains('dimmed')).toBe(true);
    expect(container.querySelector('[aria-label="App"]')?.classList.contains('dimmed')).toBe(false);
  });

  it('reports layout failures while keeping the diagram mounted', async () => {
    layoutMock.mockRejectedValueOnce(new Error('worker unavailable'));
    const { findByRole, findByText } = render(DiagramComponent, { diagram: integrationDiagram });

    expect(await findByText(/worker unavailable/i)).toBeTruthy();
    expect(await findByRole('img', { name: /diagram/i })).toBeTruthy();
  });

  it('reports synchronous worker failures while keeping the diagram mounted', async () => {
    layoutMock.mockImplementationOnce(() => {
      throw new Error('worker startup failed');
    });
    const { findByRole, findByText } = render(DiagramComponent, { diagram: integrationDiagram });

    expect(await findByText(/worker startup failed/i)).toBeTruthy();
    expect(await findByRole('img', { name: /diagram/i })).toBeTruthy();
  });

  it('renders completed real-ELK content for the repository fixture', async () => {
    const engine = elkTestEngine();
    layoutMock.mockImplementation((...args: Parameters<typeof deterministicLayout>) =>
      layoutWithEngine(engine, ...args)
    );
    // A variable, not a literal: Vite rewrites `new URL('literal', import.meta.url)` into an asset URL.
    const fixture = 'aws-serverless.yaml';
    const yaml = await readFile(new URL(fixture, import.meta.url), 'utf8');
    const { container, findByRole } = render(DiagramComponent, { yaml });

    expect(await findByRole('button', { name: 'Get User' })).toBeTruthy();
    expect(container.querySelectorAll('.resources [role="button"]')).toHaveLength(14);
    expect(container.querySelectorAll('.resource-box')).toHaveLength(28);
    expect(container.querySelectorAll('[data-testid="relation-visible-path"]')).toHaveLength(15);
    expect(container.querySelectorAll('.diagram-problems li')).toHaveLength(0);
    expect(container.querySelector('.diagram-problems .error')).toBeNull();
  });
});
