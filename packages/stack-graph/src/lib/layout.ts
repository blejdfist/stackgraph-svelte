import ELK, { type ElkExtendedEdge, type ElkNode as ElkGraphNode } from 'elkjs/lib/elk-api.js';
import type { Diagram, Orientation, Relation, ResourceNode } from './model';
import { walkAncestors } from './model';
import { curves, type Point } from './geometry';

export type ElkNode = ElkGraphNode;
export type { Point } from './geometry';

export interface PlacedNode {
  id: string;
  node: ResourceNode;
  x: number;
  y: number;
  width: number;
  height: number;
  // Set while a node that is no longer part of the layout fades out.
  leaving?: boolean;
}

export interface PlacedEdge {
  id: string;
  relation: Relation;
  fromId: string;
  toId: string;
  points: Point[];
  leaving?: boolean;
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
// Between top-level groups, and between the members inside a group.
const NODE_GAP = 40;
const MEMBER_GAP = 20;
const LAYER_GAP = 100;

function leafSize(resource: ResourceNode): { width: number; height: number } {
  const longestLine = Math.max(resource.name.length, resource.subtitle?.length ?? 0);
  // Text is centred, so the left icon's room is reserved on both sides.
  const padding = resource.icon ? 72 : 32;
  return {
    width: Math.min(LEAF_MAX_WIDTH, Math.max(LEAF_MIN_WIDTH, padding + longestLine * 8)),
    height: resource.subtitle ? LEAF_HEIGHT + 18 : LEAF_HEIGHT
  };
}

// Measures the rendered header text of a container (name plus subtitle) in pixels; `small` is
// the text-xs variant used by containers that hold other groups.
export type TitleMeasure = (resource: ResourceNode, small: boolean) => number;

// Fallback when no browser is available to measure real text.
const estimateTitle: TitleMeasure = (resource) =>
  resource.name.length * 8 + (resource.subtitle ? 6 + resource.subtitle.length * 7 : 0);

// Width of a container's header: icon, text and margins.
function titleWidth(resource: ResourceNode, cache: GridCache): number {
  const small = resource.children.some((child) => child.children.length > 0);
  return Math.ceil(16 + (resource.icon ? 18 : 0) + cache.measure(resource, small));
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
    width: GROUP_PADDING.left + GROUP_PADDING.right + columns * cellWidth + (columns - 1) * MEMBER_GAP,
    height: GROUP_PADDING.top + GROUP_PADDING.bottom + rows.reduce((sum, height) => sum + height, 0) + (rows.length - 1) * MEMBER_GAP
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

type Grid = { columns: number; cellWidth: number; rows: number[]; size: Size; contentWidth: number; childColumns: number };

// Grid measurements only depend on (resource, columns) within one layout call, but graphNode
// and placeGrids each walk every grid independently; this cache lets the second pass (and
// repeated ancestor lookups within either pass) reuse the first pass's work instead of
// re-measuring the same subtree.
type GridCache = Map<string, Grid | undefined> & { measure: TitleMeasure };

function newGridCache(measure: TitleMeasure): GridCache {
  return Object.assign(new Map<string, Grid | undefined>(), { measure });
}

// Measure a grid: equal-width cells, rows as tall as their tallest member, and the column count whose
// box comes closest to GRID_ASPECT unless the parent fixes it. Nested containers share the
// column count their largest sibling would pick, so sibling boxes line up without gaps.
// Containers inside a grid are gridded too, since edges inside a grid do not take part in the layout.
function grid(
  resource: ResourceNode,
  leaf: Size,
  visibleIds: Set<string>,
  cache: GridCache,
  columns?: number
): Grid | undefined {
  const key = `${resource.id}:${columns ?? 'auto'}`;
  if (cache.has(key)) {
    return cache.get(key);
  }

  const inner = members(resource, visibleIds);
  if (inner.length === 0) {
    cache.set(key, undefined);
    return undefined;
  }
  const largest = inner.reduce<ResourceNode | undefined>((best, child) => {
    const count = members(child, visibleIds).length;
    return count > 0 && count > (best ? members(best, visibleIds).length : 0) ? child : best;
  }, undefined);
  const childColumns = largest ? grid(largest, leaf, visibleIds, cache)!.columns : 1;
  const sizes = inner.map((child) =>
    grid(child, leaf, visibleIds, cache, Math.min(childColumns, members(child, visibleIds).length))?.size ?? leaf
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
  const content = gridBox(chosen, cellWidth, rows);
  const size = { ...content, width: Math.max(content.width, titleWidth(resource, cache)) };
  const result = { columns: chosen, cellWidth, rows, size, contentWidth: content.width, childColumns };
  cache.set(key, result);
  return result;
}

// Place the cells inside the grid's final box: containers grow to the cell so sibling boxes
// line up, and leaves keep the shared leaf size unless the box is wider than its cells.
function gridChildren(
  resource: ResourceNode,
  box: Size,
  leaf: Size,
  visibleIds: Set<string>,
  cache: GridCache,
  columns?: number
): ElkNode[] {
  const measured = grid(resource, leaf, visibleIds, cache, columns);
  if (!measured) {
    return [];
  }
  const { cellWidth, rows, contentWidth, childColumns } = measured;
  // Width beyond the cells (a long title widens the group) is shared out so cells still fill the box.
  const extra = Math.max(0, box.width - contentWidth) / measured.columns;
  const left = GROUP_PADDING.left;
  const tops = rows.map((_, row) =>
    GROUP_PADDING.top + rows.slice(0, row).reduce((sum, height) => sum + height + MEMBER_GAP, 0)
  );
  return members(resource, visibleIds).map((child, index) => {
    const count = members(child, visibleIds).length;
    const row = Math.floor(index / measured.columns);
    const placed =
      count > 0 ? { width: cellWidth + extra, height: rows[row] } : { width: leaf.width + extra, height: leaf.height };
    return {
      id: child.id,
      x: left + (index % measured.columns) * (cellWidth + extra + MEMBER_GAP) + (count > 0 ? 0 : (cellWidth - leaf.width) / 2),
      y: tops[row],
      ...placed,
      children: gridChildren(child, placed, leaf, visibleIds, cache, Math.min(childColumns, count))
    };
  });
}

// After ELK and stretching, fill every grid box with its cells.
function placeGrids(graph: ElkNode, diagram: Diagram, visibleIds: Set<string>, cache: GridCache): ElkNode {
  const resource = diagram.byId.get(graph.id);
  if (resource?.layout === 'grid') {
    const box = { width: finite(graph.width), height: finite(graph.height) };
    return { ...graph, children: gridChildren(resource, box, gridLeafSize(resource), visibleIds, cache) };
  }
  return { ...graph, children: graph.children?.map((child) => placeGrids(child, diagram, visibleIds, cache)) };
}

// Where each resource sat in an earlier layout.
export type OrderHint = ReadonlyMap<string, Point>;

// ELK reorders siblings to minimise crossings, so a filtered subgraph would otherwise shuffle
// them (and arrows would cross while animating from the old layout). Siblings that share a
// layer (a row for topToBottom, a column for leftToRight) are put back in their hinted order,
// reusing the same slots and gaps; their descendants move with them.
function reorder(children: ElkNode[], hint: OrderHint, orientation: Orientation): ElkNode[] {
  const layerAxis = orientation === 'topToBottom' ? 'y' : 'x';
  const laneAxis = layerAxis === 'y' ? 'x' : 'y';
  const size = (child: ElkNode, axis: 'x' | 'y') => finite(axis === 'x' ? child.width : child.height);
  const start = (child: ElkNode, axis: 'x' | 'y') => finite(child[axis]);

  const lanes: ElkNode[][] = [];
  let laneEnd = -Infinity;
  for (const child of [...children].sort((a, b) => start(a, layerAxis) - start(b, layerAxis))) {
    if (lanes.length > 0 && start(child, layerAxis) < laneEnd) {
      lanes[lanes.length - 1].push(child);
      laneEnd = Math.max(laneEnd, start(child, layerAxis) + size(child, layerAxis));
    } else {
      lanes.push([child]);
      laneEnd = start(child, layerAxis) + size(child, layerAxis);
    }
  }

  const moved = new Map<ElkNode, ElkNode>();
  for (const lane of lanes) {
    const spots = lane.map((child) => hint.get(child.id));
    if (lane.length < 2 || spots.some((spot) => spot === undefined)) {
      continue;
    }
    const current = [...lane].sort((a, b) => start(a, laneAxis) - start(b, laneAxis));
    const wanted = [...lane].sort((a, b) => hint.get(a.id)![laneAxis] - hint.get(b.id)![laneAxis]);
    let cursor = start(current[0], laneAxis);
    wanted.forEach((child, index) => {
      moved.set(child, { ...child, [laneAxis]: cursor });
      const next = current[index + 1];
      cursor += size(child, laneAxis) + (next ? start(next, laneAxis) - start(current[index], laneAxis) - size(current[index], laneAxis) : 0);
    });
  }
  return children.map((child) => moved.get(child) ?? child);
}

function applyOrder(node: ElkNode, hint: OrderHint, orientation: Orientation): ElkNode {
  if (!node.children) {
    return node;
  }
  return {
    ...node,
    children: reorder(node.children.map((child) => applyOrder(child, hint, orientation)), hint, orientation)
  };
}

function graphNode(
  resource: ResourceNode,
  visibleIds: Set<string>,
  cache: GridCache,
  orientation: Orientation
): ElkNode | undefined {
  if (!shown(resource, visibleIds)) {
    return undefined;
  }

  // ELK sees a grid as one fixed-size box; placeGrids fills it in afterwards.
  if (resource.layout === 'grid') {
    const leaf = gridLeafSize(resource);
    return { id: resource.id, ...(grid(resource, leaf, visibleIds, cache)?.size ?? leaf) };
  }

  if (resource.children.length > 0) {
    return {
      id: resource.id,
      children: resource.children
        .map((child) => graphNode(child, visibleIds, cache, orientation))
        .filter((child): child is ElkNode => child !== undefined),
      layoutOptions: {
        'elk.nodeSize.constraints': 'MINIMUM_SIZE',
        // For topToBottom ELK measures the minimum in its pre-rotation axes, so width is the second value.
        'elk.nodeSize.minimum': orientation === 'topToBottom' ? `(0, ${titleWidth(resource, cache)})` : `(${titleWidth(resource, cache)}, 0)`,
        'elk.padding': `[top=${GROUP_PADDING.top},left=${GROUP_PADDING.left},bottom=${GROUP_PADDING.bottom},right=${GROUP_PADDING.right}]`,
        'elk.layered.spacing.nodeNodeBetweenLayers': String(LAYER_GAP),
        'elk.spacing.nodeNode': String(MEMBER_GAP)
      }
    };
  }

  return { id: resource.id, ...leafSize(resource) };
}

// A grid is a single box to ELK, so an endpoint inside one is attached to the outermost
// grid around it instead.
function layoutEndpoint(diagram: Diagram, id: string): string {
  const gridAncestors = walkAncestors(diagram, id).filter((node) => node.layout === 'grid');
  return gridAncestors.length > 0 ? gridAncestors[gridAncestors.length - 1].id : id;
}

function relationEdges(
  diagram: Diagram,
  relations: Relation[],
  visibleIds: Set<string>,
  allIds: Set<string>
): { descriptors: EdgeDescriptor[]; graphEdges: ElkExtendedEdge[] } {
  const descriptors: EdgeDescriptor[] = [];
  const seen = new Map<string, number>();

  for (const relation of relations) {
    for (const fromId of relation.fromIds) {
      for (const toId of relation.toIds) {
        const route = [fromId, ...relation.viaIds, toId];
        if (!route.every((id) => allIds.has(id) && visibleIds.has(id))) {
          continue;
        }

        for (let index = 0; index < route.length - 1; index += 1) {
          // Stable across filtering (focus), so surviving edges keep their element and animate.
          const base = `${relation.id}:${route[index]}>${route[index + 1]}:${index}`;
          const copies = seen.get(base) ?? 0;
          seen.set(base, copies + 1);
          descriptors.push({
            id: copies === 0 ? base : `${base}#${copies}`,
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

type Span = { top: number; bottom: number; left: number; right: number };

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
// A nested container wider than its columns (e.g. because of a long title) shares the spare
// width out among them, so its members still fill it.
function fill(node: ElkNode, top: number, height: number, padding: Span, nested = false): ElkNode {
  const children = node.children ?? [];
  const resized = new Map<string, ElkNode>();
  const grouped = columns(children);
  const extents = children.map((child) => [finite(child.x), finite(child.x) + finite(child.width)]);
  const span = extents.length > 0
    ? Math.max(...extents.map(([, end]) => end)) - Math.min(...extents.map(([start]) => start))
    : 0;
  const extra = nested ? Math.max(0, finite(node.width) - padding.left - padding.right - span) / grouped.length : 0;

  const gapBetween = nested ? MEMBER_GAP : NODE_GAP;

  grouped.forEach((column, columnIndex) => {
    const left = Math.min(...column.map((child) => finite(child.x))) + extra * columnIndex;
    const width = Math.max(...column.map((child) => finite(child.width))) + extra;
    const ordered = [...column].sort((a, b) => finite(a.y) - finite(b.y));
    const count = ordered.length;
    const equalHeight = (height - gapBetween * (count - 1)) / count;
    const allLeaves = ordered.every((child) => !isContainer(child));
    const tallest = Math.max(...ordered.map((child) => finite(child.height)));
    const heights = count === 1
      ? [height]
      : allLeaves && equalHeight >= tallest
        ? ordered.map(() => equalHeight)
        : ordered.map((child) => finite(child.height));
    const spare = height - heights.reduce((sum, value) => sum + value, 0);
    const gap = count > 1 && spare >= 0 ? spare / (count - 1) : gapBetween;

    let y = top;
    ordered.forEach((child, index) => {
      const placed = { ...child, x: left, y, width, height: heights[index] };
      resized.set(
        child.id,
        isContainer(placed)
          ? fill(placed, padding.top, heights[index] - padding.top - padding.bottom, padding, true)
          : placed
      );
      y += heights[index] + gap;
    });
  });

  return { ...node, children: children.map((child) => resized.get(child.id)!) };
}

// Stretch the laid-out ELK tree so every column shares its container's top and bottom edge.
export function stretch(graph: ElkNode, orientation: Orientation): ElkNode {
  const flipped = orientation === 'topToBottom';
  const padding = flipped
    ? { top: GROUP_PADDING.left, bottom: GROUP_PADDING.right, left: GROUP_PADDING.top, right: GROUP_PADDING.bottom }
    : { top: GROUP_PADDING.top, bottom: GROUP_PADDING.bottom, left: GROUP_PADDING.left, right: GROUP_PADDING.right };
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

export async function layoutWithEngine(
  engine: LayoutEngine,
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>,
  orderHint?: OrderHint,
  measureTitle: TitleMeasure = estimateTitle
): Promise<LaidOut> {
  const perspective = diagram.perspectives.find(({ id }) => id === perspectiveId);
  if (!perspective) {
    throw new Error(`Unknown perspective: ${perspectiveId}`);
  }

  const allIds = resourceIds(diagram.resources);
  const visible = visibleIds ?? allIds;
  const { descriptors, graphEdges } = relationEdges(diagram, perspective.relations, visible, allIds);
  const gridCache = newGridCache(measureTitle);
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
      .map((resource) => graphNode(resource, visible, gridCache, perspective.orientation))
      .filter((node): node is ElkNode => node !== undefined),
    edges: graphEdges
  };
  const elkResult = await engine.layout(graph);
  const laidOutGraph = placeGrids(
    stretch(orderHint ? applyOrder(elkResult, orderHint, perspective.orientation) : elkResult, perspective.orientation),
    diagram,
    visible,
    gridCache
  );
  const nodes = flattenNodes(laidOutGraph, diagram, visible);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const placed = descriptors.flatMap((descriptor) => {
    const from = byId.get(descriptor.fromId);
    const to = byId.get(descriptor.toId);
    return from && to ? [{ descriptor, from, to }] : [];
  });
  const paths = curves(
    placed.map(({ descriptor, from, to }) => ({
      id: descriptor.id,
      from: { id: from.id, box: from },
      to: { id: to.id, box: to }
    })),
    perspective.orientation
  );
  const edges = placed.map(({ descriptor }, index): PlacedEdge => ({ ...descriptor, points: paths[index] }));
  const width = Math.max(1, finite(laidOutGraph.width), ...nodes.map((node) => node.x + node.width));
  const height = Math.max(1, finite(laidOutGraph.height), ...nodes.map((node) => node.y + node.height));

  return { nodes, edges, width, height };
}

export function createWorkerLayoutEngine(
  workerUrl: string,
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
