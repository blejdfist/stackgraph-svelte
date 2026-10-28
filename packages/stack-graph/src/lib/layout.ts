import ELK, { type ElkExtendedEdge, type ElkNode as ElkGraphNode } from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { Diagram, Orientation, Relation, ResourceNode } from './model';

export type ElkNode = ElkGraphNode;

export interface Point {
  x: number;
  y: number;
}

export interface PlacedNode {
  id: string;
  node: ResourceNode;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedEdge {
  id: string;
  relation: Relation;
  fromId: string;
  toId: string;
  points: Point[];
}

export interface LaidOut {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

export interface LayoutEngine {
  layout(graph: ElkNode): Promise<ElkNode>;
}

type EdgeDescriptor = {
  id: string;
  relation: Relation;
  fromId: string;
  toId: string;
};

const LEAF_MIN_WIDTH = 140;
const LEAF_MAX_WIDTH = 300;
const LEAF_HEIGHT = 52;
const GROUP_PADDING = { top: 28, left: 20, bottom: 20, right: 20 };
const NODE_GAP = 40;
const LAYER_GAP = 100;

let elk: LayoutEngine | undefined;

function leafSize(resource: ResourceNode): { width: number; height: number } {
  const longestLine = Math.max(resource.name.length, resource.subtitle?.length ?? 0);
  // Text is centred, so the left icon's room is reserved on both sides.
  const padding = resource.icon ? 72 : 32;
  return {
    width: Math.min(LEAF_MAX_WIDTH, Math.max(LEAF_MIN_WIDTH, padding + longestLine * 8)),
    height: resource.subtitle ? LEAF_HEIGHT + 18 : LEAF_HEIGHT
  };
}

function resourceIds(resources: ResourceNode[]): Set<string> {
  const ids = new Set<string>();
  const walk = (resource: ResourceNode): void => {
    ids.add(resource.id);
    resource.children.forEach(walk);
  };
  resources.forEach(walk);
  return ids;
}

function shown(resource: ResourceNode, visibleIds: Set<string>): boolean {
  return visibleIds.has(resource.id) || resource.children.some((child) => shown(child, visibleIds));
}

type Size = { width: number; height: number };

// ponytail: one fixed width:height target for every grid; make it a resource setting if diagrams need other shapes.
const GRID_ASPECT = 1.5;

function members(resource: ResourceNode, visibleIds: Set<string>): ResourceNode[] {
  return resource.children.filter((child) => shown(child, visibleIds));
}

// Each row is as tall as its tallest member.
function rowHeights(heights: number[], columns: number): number[] {
  const rows: number[] = [];
  heights.forEach((height, index) => {
    const row = Math.floor(index / columns);
    rows[row] = Math.max(rows[row] ?? 0, height);
  });
  return rows;
}

function gridBox(columns: number, cellWidth: number, rows: number[]): Size {
  return {
    width: GROUP_PADDING.left + GROUP_PADDING.right + columns * cellWidth + (columns - 1) * NODE_GAP,
    height: GROUP_PADDING.top + GROUP_PADDING.bottom + rows.reduce((sum, height) => sum + height, 0) + (rows.length - 1) * NODE_GAP
  };
}

// Every leaf anywhere inside a grid gets the size of the largest one, hidden ones included,
// so focusing or switching perspectives does not resize the boxes.
function gridLeafSize(resource: ResourceNode): Size {
  const sizes = resource.children.length === 0 ? [leafSize(resource)] : resource.children.map(gridLeafSize);
  return {
    width: Math.max(...sizes.map(({ width }) => width)),
    height: Math.max(...sizes.map(({ height }) => height))
  };
}

type Grid = { columns: number; cellWidth: number; rows: number[]; size: Size; childColumns: number };

// Measure a grid: equal-width cells, rows as tall as their tallest member, and the column count whose
// box comes closest to GRID_ASPECT unless the parent fixes it. Nested containers share the
// column count their largest sibling would pick, so sibling boxes line up without gaps.
// Containers inside a grid are gridded too, since edges inside a grid do not take part in the layout.
function grid(resource: ResourceNode, leaf: Size, visibleIds: Set<string>, columns?: number): Grid | undefined {
  const inner = members(resource, visibleIds);
  if (inner.length === 0) {
    return undefined;
  }
  const largest = inner.reduce<ResourceNode | undefined>((best, child) => {
    const count = members(child, visibleIds).length;
    return count > 0 && count > (best ? members(best, visibleIds).length : 0) ? child : best;
  }, undefined);
  const childColumns = largest ? grid(largest, leaf, visibleIds)!.columns : 1;
  const sizes = inner.map((child) =>
    grid(child, leaf, visibleIds, Math.min(childColumns, members(child, visibleIds).length))?.size ?? leaf
  );
  const cellWidth = Math.max(...sizes.map(({ width }) => width));
  const heights = sizes.map(({ height }) => height);
  const score = (count: number): number => {
    const { width, height } = gridBox(count, cellWidth, rowHeights(heights, count));
    return Math.abs(Math.log(width / height / GRID_ASPECT));
  };
  const chosen = columns ?? Array.from({ length: inner.length }, (_, index) => index + 1)
    .reduce((best, count) => (score(count) < score(best) ? count : best));
  const rows = rowHeights(heights, chosen);
  return { columns: chosen, cellWidth, rows, size: gridBox(chosen, cellWidth, rows), childColumns };
}

// Place the cells inside the grid's final box: containers grow to the cell so sibling boxes
// line up, leaves keep the shared leaf size, and spare width is split evenly on both sides.
function gridChildren(resource: ResourceNode, box: Size, leaf: Size, visibleIds: Set<string>, columns?: number): ElkNode[] {
  const measured = grid(resource, leaf, visibleIds, columns);
  if (!measured) {
    return [];
  }
  const { cellWidth, rows, size, childColumns } = measured;
  const left = GROUP_PADDING.left + Math.max(0, box.width - size.width) / 2;
  const tops = rows.map((_, row) =>
    GROUP_PADDING.top + rows.slice(0, row).reduce((sum, height) => sum + height + NODE_GAP, 0)
  );
  return members(resource, visibleIds).map((child, index) => {
    const count = members(child, visibleIds).length;
    const row = Math.floor(index / measured.columns);
    const placed = count > 0 ? { width: cellWidth, height: rows[row] } : leaf;
    return {
      id: child.id,
      x: left + (index % measured.columns) * (cellWidth + NODE_GAP) + (cellWidth - placed.width) / 2,
      y: tops[row],
      ...placed,
      children: gridChildren(child, placed, leaf, visibleIds, Math.min(childColumns, count))
    };
  });
}

// After ELK and stretching, fill every grid box with its cells.
function placeGrids(graph: ElkNode, diagram: Diagram, visibleIds: Set<string>): ElkNode {
  const resource = diagram.byId.get(graph.id);
  if (resource?.layout === 'grid') {
    const box = { width: finite(graph.width), height: finite(graph.height) };
    return { ...graph, children: gridChildren(resource, box, gridLeafSize(resource), visibleIds) };
  }
  return { ...graph, children: graph.children?.map((child) => placeGrids(child, diagram, visibleIds)) };
}

function graphNode(resource: ResourceNode, visibleIds: Set<string>): ElkNode | undefined {
  if (!shown(resource, visibleIds)) {
    return undefined;
  }

  // ELK sees a grid as one fixed-size box; placeGrids fills it in afterwards.
  if (resource.layout === 'grid') {
    const leaf = gridLeafSize(resource);
    return { id: resource.id, ...(grid(resource, leaf, visibleIds)?.size ?? leaf) };
  }

  if (resource.children.length > 0) {
    return {
      id: resource.id,
      children: resource.children
        .map((child) => graphNode(child, visibleIds))
        .filter((child): child is ElkNode => child !== undefined),
      layoutOptions: {
        'elk.padding': `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.left},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.right}]`,
        'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP),
        'elk.spacing.nodeNode': String(NODE_GAP)
      }
    };
  }

  return { id: resource.id, ...leafSize(resource) };
}

// A grid is a single box to ELK, so an endpoint inside one is attached to the outermost
// grid around it instead.
function layoutEndpoint(diagram: Diagram, id: string): string {
  let endpoint = id;
  for (let node = diagram.byId.get(id); node; node = node.parentId ? diagram.byId.get(node.parentId) : undefined) {
    if (node.layout === 'grid' && node.id !== id) {
      endpoint = node.id;
    }
  }
  return endpoint;
}

function relationEdges(
  diagram: Diagram,
  relations: Relation[],
  visibleIds: Set<string>,
  allIds: Set<string>
): { descriptors: EdgeDescriptor[]; graphEdges: ElkExtendedEdge[] } {
  const descriptors: EdgeDescriptor[] = [];

  for (const relation of relations) {
    for (const fromId of relation.fromIds) {
      for (const toId of relation.toIds) {
        const route = [fromId, ...relation.viaIds, toId];
        if (!route.every((id) => allIds.has(id) && visibleIds.has(id))) {
          continue;
        }

        for (let index = 0; index < route.length - 1; index += 1) {
          descriptors.push({
            id: `${relation.id}:${descriptors.length}`,
            relation,
            fromId: route[index],
            toId: route[index + 1]
          });
        }
      }
    }
  }

  return {
    descriptors,
    graphEdges: descriptors
      .filter(({ relation }) => !relation.secondary)
      .map(({ id, fromId, toId }) => ({
        id,
        sources: [layoutEndpoint(diagram, fromId)],
        targets: [layoutEndpoint(diagram, toId)]
      }))
      .filter(({ sources, targets }) => sources[0] !== targets[0])
  };
}

function finite(value: number | undefined): number {
  return Number.isFinite(value) ? (value as number) : 0;
}

function flattenNodes(
  graph: ElkNode,
  diagram: Diagram,
  visibleIds: Set<string>,
  parent: Point = { x: 0, y: 0 },
  nodes: PlacedNode[] = []
): PlacedNode[] {
  for (const child of graph.children ?? []) {
    const x = parent.x + finite(child.x);
    const y = parent.y + finite(child.y);
    const node = diagram.byId.get(child.id);

    if (node && visibleIds.has(child.id)) {
      nodes.push({
        id: child.id,
        node,
        x,
        y,
        width: finite(child.width),
        height: finite(child.height)
      });
    }
    flattenNodes(child, diagram, visibleIds, { x, y }, nodes);
  }
  return nodes;
}

type Box = Pick<PlacedNode, 'x' | 'y' | 'width' | 'height'>;

const swapBox = ({ x, y, width, height }: Box): Box => ({ x: y, y: x, width: height, height: width });
const swapPoint = ({ x, y }: Point): Point => ({ x: y, y: x });

function overlaps(start1: number, length1: number, start2: number, length2: number): boolean {
  return Math.max(start1, start2) < Math.min(start1 + length1, start2 + length2);
}

// Both ends meet mid-way along a shared range (a straight edge), otherwise each side's centre.
function anchors(start1: number, length1: number, start2: number, length2: number): [number, number] {
  const low = Math.max(start1, start2);
  const high = Math.min(start1 + length1, start2 + length2);
  if (low < high) {
    return [(low + high) / 2, (low + high) / 2];
  }
  return [start1 + length1 / 2, start2 + length2 / 2];
}

type Span = { top: number; bottom: number };

function swapAxes(graph: ElkNode): ElkNode {
  return {
    ...graph,
    x: graph.y,
    y: graph.x,
    width: graph.height,
    height: graph.width,
    children: graph.children?.map(swapAxes)
  };
}

function isContainer(node: ElkNode): boolean {
  return (node.children?.length ?? 0) > 0;
}

// Children whose x ranges overlap share a column; ELK places each layer at one x.
function columns(children: ElkNode[]): ElkNode[][] {
  const result: ElkNode[][] = [];
  let right = -Infinity;
  for (const child of [...children].sort((a, b) => finite(a.x) - finite(b.x))) {
    const x = finite(child.x);
    const current = result.at(-1);
    if (current && x < right) {
      current.push(child);
      right = Math.max(right, x + finite(child.width));
    } else {
      result.push([child]);
      right = x + finite(child.width);
    }
  }
  return result;
}

// Every column spans [top, top + height]: a lone member fills it, all-leaf columns split it
// equally, and other columns keep their heights with the spare space spread between them.
function fill(node: ElkNode, top: number, height: number, padding: Span): ElkNode {
  const children = node.children ?? [];
  const resized = new Map<string, ElkNode>();

  for (const column of columns(children)) {
    const left = Math.min(...column.map((child) => finite(child.x)));
    const width = Math.max(...column.map((child) => finite(child.width)));
    const ordered = [...column].sort((a, b) => finite(a.y) - finite(b.y));
    const count = ordered.length;
    const equalHeight = (height - NODE_GAP * (count - 1)) / count;
    const allLeaves = ordered.every((child) => !isContainer(child));
    const tallest = Math.max(...ordered.map((child) => finite(child.height)));
    const heights = count === 1
      ? [height]
      : allLeaves && equalHeight >= tallest
        ? ordered.map(() => equalHeight)
        : ordered.map((child) => finite(child.height));
    const spare = height - heights.reduce((sum, value) => sum + value, 0);
    const gap = count > 1 && spare >= 0 ? spare / (count - 1) : NODE_GAP;

    let y = top;
    ordered.forEach((child, index) => {
      const placed = { ...child, x: left, y, width, height: heights[index] };
      resized.set(
        child.id,
        isContainer(placed)
          ? fill(placed, padding.top, heights[index] - padding.top - padding.bottom, padding)
          : placed
      );
      y += heights[index] + gap;
    });
  }

  return { ...node, children: children.map((child) => resized.get(child.id)!) };
}

// Stretch the laid-out ELK tree so every column shares its container's top and bottom edge.
export function stretch(graph: ElkNode, orientation: Orientation): ElkNode {
  const flipped = orientation === 'topToBottom';
  const padding = flipped
    ? { top: GROUP_PADDING.left, bottom: GROUP_PADDING.right }
    : { top: GROUP_PADDING.top, bottom: GROUP_PADDING.bottom };
  const input = flipped ? swapAxes(graph) : graph;
  const children = input.children ?? [];
  if (children.length === 0) {
    return graph;
  }

  const top = Math.min(...children.map((child) => finite(child.y)));
  const bottom = Math.max(...children.map((child) => finite(child.y) + finite(child.height)));
  const result = fill(input, top, bottom - top, padding);
  return flipped ? swapAxes(result) : result;
}

// Cubic Bézier `[start, c1, c2, end]` between the facing sides of two final boxes.
export function curve(from: Box, to: Box, orientation: Orientation): Point[] {
  const flipped = orientation === 'topToBottom';
  const a = flipped ? swapBox(from) : from;
  const b = flipped ? swapBox(to) : to;
  let points: Point[];

  if (!overlaps(a.x, a.width, b.x, b.width)) {
    const forward = b.x >= a.x + a.width;
    const startX = forward ? a.x + a.width : a.x;
    const endX = forward ? b.x : b.x + b.width;
    const [startY, endY] = anchors(a.y, a.height, b.y, b.height);
    const bend = (endX - startX) / 2;
    points = [
      { x: startX, y: startY },
      { x: startX + bend, y: startY },
      { x: endX - bend, y: endY },
      { x: endX, y: endY }
    ];
  } else {
    const down = b.y + b.height / 2 >= a.y + a.height / 2;
    const startY = down ? a.y + a.height : a.y;
    const endY = down ? b.y : b.y + b.height;
    const [startX, endX] = anchors(a.x, a.width, b.x, b.width);
    const bend = (endY - startY) / 2;
    points = [
      { x: startX, y: startY },
      { x: startX, y: startY + bend },
      { x: endX, y: endY - bend },
      { x: endX, y: endY }
    ];
  }

  return flipped ? points.map(swapPoint) : points;
}

export async function layoutWithEngine(
  engine: LayoutEngine,
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>
): Promise<LaidOut> {
  const perspective = diagram.perspectives.find(({ id }) => id === perspectiveId);
  if (!perspective) {
    throw new Error(`Unknown perspective: ${perspectiveId}`);
  }

  const allIds = resourceIds(diagram.resources);
  const visible = visibleIds ?? allIds;
  const { descriptors, graphEdges } = relationEdges(diagram, perspective.relations, visible, allIds);
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': perspective.orientation === 'topToBottom' ? 'DOWN' : 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': String(NODE_GAP),
      'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP)
    },
    children: diagram.resources
      .map((resource) => graphNode(resource, visible))
      .filter((node): node is ElkNode => node !== undefined),
    edges: graphEdges
  };
  const laidOutGraph = placeGrids(stretch(await engine.layout(graph), perspective.orientation), diagram, visible);
  const nodes = flattenNodes(laidOutGraph, diagram, visible);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = descriptors.flatMap((descriptor): PlacedEdge[] => {
    const from = byId.get(descriptor.fromId);
    const to = byId.get(descriptor.toId);
    if (!from || !to) {
      return [];
    }

    return [{ ...descriptor, points: curve(from, to, perspective.orientation) }];
  });
  const width = Math.max(1, finite(laidOutGraph.width), ...nodes.map((node) => node.x + node.width));
  const height = Math.max(1, finite(laidOutGraph.height), ...nodes.map((node) => node.y + node.height));

  return { nodes, edges, width, height };
}

export function createWorkerLayoutEngine(
  workerFactory: (url: string) => Worker = (url) => new Worker(url)
): LayoutEngine {
  let engine: LayoutEngine | undefined;

  function start(): LayoutEngine {
    const worker = workerFactory(workerUrl);
    const pending = new Set<(reason: unknown) => void>();
    let failure: Error | undefined;

    function cleanup(): void {
      worker.removeEventListener('error', fail);
      worker.removeEventListener('messageerror', fail);
      worker.terminate();
    }

    function fail(event: Event): void {
      event.preventDefault();
      failure = new Error(
        'message' in event && typeof event.message === 'string' && event.message
          ? event.message
          : `ELK worker ${event.type}`
      );
      engine = undefined;
      for (const reject of pending) reject(failure);
      pending.clear();
      cleanup();
    }

    worker.addEventListener('error', fail);
    worker.addEventListener('messageerror', fail);
    let api: LayoutEngine;
    try {
      api = new ELK({ workerUrl, workerFactory: () => worker });
    } catch (reason) {
      cleanup();
      throw reason;
    }

    return {
      layout(graph) {
        if (failure) return Promise.reject(failure);
        return new Promise((resolve, reject) => {
          pending.add(reject);
          try {
            void api.layout(graph).then(resolve, reject).finally(() => pending.delete(reject));
          } catch (reason) {
            pending.delete(reject);
            reject(reason);
          }
        });
      }
    };
  }

  return {
    layout(graph) {
      try {
        engine ??= start();
        return engine.layout(graph);
      } catch (reason) {
        return Promise.reject(reason);
      }
    }
  };
}

export function layout(
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>
): Promise<LaidOut> {
  elk ??= createWorkerLayoutEngine();
  return layoutWithEngine(elk, diagram, perspectiveId, visibleIds);
}
