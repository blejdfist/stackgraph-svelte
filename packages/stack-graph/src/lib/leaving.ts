import type { LaidOut, PlacedNode, Point } from './layout';

type Rect = { x: number; y: number; width: number; height: number };

// Maps positions from where `from` was to where `to` is now, so something that sat inside a
// box keeps its relative place inside it while the box moves and resizes.
function mapping(from: Rect | undefined, to: Rect | undefined) {
  if (!from || !to) {
    return { point: (point: Point): Point => point, rect: (rect: Rect): Rect => rect };
  }
  const scaleX = from.width > 0 ? to.width / from.width : 1;
  const scaleY = from.height > 0 ? to.height / from.height : 1;
  const point = ({ x, y }: Point): Point => ({
    x: to.x + (x - from.x) * scaleX,
    y: to.y + (y - from.y) * scaleY
  });
  return {
    point,
    rect: (rect: Rect): Rect => ({
      ...point(rect),
      width: rect.width * scaleX,
      height: rect.height * scaleY
    })
  };
}

// The next layout plus whatever dropped out of it, flagged `leaving` and carried along with the
// nearest box that stays, so it can fade out in place instead of staying behind at its old spot.
export function withLeaving(previous: LaidOut | null, next: LaidOut): LaidOut {
  if (!previous) {
    return next;
  }
  const before = new Map(previous.nodes.filter((n) => !n.leaving).map((n) => [n.id, n]));
  const after = new Map(next.nodes.map((n) => [n.id, n]));

  // The nearest box, this one or an ancestor, that exists both before and after.
  const anchor = (node: PlacedNode | undefined) => {
    let current = node;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      const now = after.get(current.id);
      if (now) {
        return mapping(current, now);
      }
      current = current.node.parentId ? before.get(current.node.parentId) : undefined;
    }
    return mapping(undefined, undefined);
  };

  const leavingNodes = [...before.values()]
    .filter((node) => !after.has(node.id))
    .map((node): PlacedNode => ({ ...node, ...anchor(node).rect(node), leaving: true }));

  const nextEdgeIds = new Set(next.edges.map((edge) => edge.id));
  const leavingEdges = previous.edges
    .filter((edge) => !edge.leaving && !nextEdgeIds.has(edge.id))
    .map((edge) => {
      const start = anchor(before.get(edge.fromId)).point;
      const end = anchor(before.get(edge.toId)).point;
      const [p0, c1, c2, p3] = edge.points;
      return { ...edge, points: [start(p0), start(c1), end(c2), end(p3)], leaving: true };
    });

  if (leavingNodes.length === 0 && leavingEdges.length === 0) {
    return next;
  }
  return {
    ...next,
    nodes: [...next.nodes, ...leavingNodes],
    edges: [...next.edges, ...leavingEdges]
  };
}
