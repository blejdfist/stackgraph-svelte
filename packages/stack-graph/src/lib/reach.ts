import type { Diagram, Perspective } from './model';

export function nodesInPerspective(perspective: Perspective, diagram: Diagram): Set<string> {
  const nodes = new Set<string>();
  for (const relation of perspective.relations) {
    for (const fromId of relation.fromIds) {
      nodes.add(fromId);
    }
    for (const toId of relation.toIds) {
      nodes.add(toId);
    }
    for (const viaId of relation.viaIds) {
      nodes.add(viaId);
    }
  }

  const ancestorSeen = new Set<string>();
  for (const nodeId of [...nodes]) {
    let parentId = diagram.byId.get(nodeId)?.parentId;
    while (parentId && !ancestorSeen.has(parentId)) {
      ancestorSeen.add(parentId);
      nodes.add(parentId);
      parentId = diagram.byId.get(parentId)?.parentId;
    }
  }

  return nodes;
}

function collectAdjacency(
  perspective: Perspective
): {
  forward: Map<string, Set<string>>;
  reverse: Map<string, Set<string>>;
} {
  const forward = new Map<string, Set<string>>();
  const reverse = new Map<string, Set<string>>();

  const addEdge = (map: Map<string, Set<string>>, from: string, to: string): void => {
    const targets = map.get(from);
    if (targets) {
      targets.add(to);
      return;
    }

    map.set(from, new Set([to]));
  };

  for (const relation of perspective.relations) {
    for (const fromId of relation.fromIds) {
      for (const toId of relation.toIds) {
        const route = [fromId, ...relation.viaIds, toId];
        for (let index = 0; index < route.length - 1; index += 1) {
          addEdge(forward, route[index], route[index + 1]);
          addEdge(reverse, route[index + 1], route[index]);
        }
      }
    }
  }

  return { forward, reverse };
}

function walkReachable(
  startId: string,
  adjacency: Map<string, Set<string>>,
  visible: Set<string>
): void {
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      continue;
    }

    const neighbors = adjacency.get(current);
    if (!neighbors) {
      continue;
    }

    for (const next of neighbors) {
      if (visited.has(next)) {
        continue;
      }

      visited.add(next);
      visible.add(next);
      queue.push(next);
    }
  }
}

export function reachable(
  perspective: Perspective,
  focusedId: string,
  diagram: Diagram
): Set<string> {
  const focused = diagram.byId.get(focusedId);
  if (!focused) {
    return new Set();
  }

  const visible = new Set<string>([focused.id]);
  const { forward, reverse } = collectAdjacency(perspective);

  walkReachable(focused.id, forward, visible);
  walkReachable(focused.id, reverse, visible);

  const ancestorSeen = new Set<string>();
  for (const nodeId of [...visible]) {
    let parentId = diagram.byId.get(nodeId)?.parentId;
    while (parentId && !ancestorSeen.has(parentId)) {
      ancestorSeen.add(parentId);
      visible.add(parentId);
      parentId = diagram.byId.get(parentId)?.parentId;
    }
  }

  return visible;
}
