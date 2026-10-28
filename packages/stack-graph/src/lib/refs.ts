import type { Diagram, Problem, ResourceNode } from './model';

export interface RefScope {
  diagram: Diagram;
  aliases: Map<string, string>;
}

const ALIAS_DEPTH_LIMIT = 8;

function warn(message: string): Problem {
  return { severity: 'warn', message };
}

function error(message: string): Problem {
  return { severity: 'error', message };
}

function dedupeNodes(nodes: ResourceNode[]): ResourceNode[] {
  const seen = new Set<string>();
  const deduped: ResourceNode[] = [];

  for (const node of nodes) {
    if (seen.has(node.id)) {
      continue;
    }
    seen.add(node.id);
    deduped.push(node);
  }

  return deduped;
}

function collectDescendants(roots: ResourceNode[]): ResourceNode[] {
  const collected: ResourceNode[] = [];

  const visit = (node: ResourceNode): void => {
    collected.push(node);
    for (const child of node.children) {
      visit(child);
    }
  };

  for (const root of roots) {
    visit(root);
  }

  return collected;
}

function matchesBySourceId(nodes: ResourceNode[], ref: string): ResourceNode[] {
  return nodes.filter((node) => node.sourceId === ref);
}

function matchesByName(nodes: ResourceNode[], ref: string): ResourceNode[] {
  return nodes.filter((node) => node.name === ref);
}

function bareMatches(nodes: ResourceNode[], ref: string): ResourceNode[] {
  const sourceIdMatches = matchesBySourceId(nodes, ref);
  return sourceIdMatches.length > 0 ? sourceIdMatches : matchesByName(nodes, ref);
}

function directChildMatches(nodes: ResourceNode[], ref: string): ResourceNode[] {
  const sourceIdMatches = nodes.filter((node) => node.sourceId === ref);
  return sourceIdMatches.length > 0 ? sourceIdMatches : nodes.filter((node) => node.name === ref);
}

type ResolveResult = {
  nodes: ResourceNode[];
  problems: Problem[];
};

function resolveBare(ref: string, roots: ResourceNode[]): ResolveResult {
  const nodes = bareMatches(collectDescendants(roots), ref);
  const problems: Problem[] = [];

  if (nodes.length === 0) {
    problems.push(warn(`Reference "${ref}" could not be resolved`));
  } else if (nodes.length > 1) {
    problems.push(error(`Reference "${ref}" is ambiguous (${nodes.length} matches)`));
  }

  return { nodes, problems };
}

function resolveChain(
  ref: string,
  roots: ResourceNode[],
  aliases: Map<string, string>,
  aliasDepth: number
): ResolveResult {
  const segments = ref.split('/').map((segment) => segment.trim()).filter(Boolean);
  if (segments.length === 0) {
    return { nodes: [], problems: [] };
  }

  const firstSegment = resolveExpression(segments[0], roots, aliases, aliasDepth);
  const problems = [...firstSegment.problems];
  let current = firstSegment.nodes;

  for (let index = 1; index < segments.length; index += 1) {
    const segment = segments[index];
    const next: ResourceNode[] = [];

    for (const node of current) {
      next.push(...directChildMatches(node.children, segment));
    }

    current = dedupeNodes(next);
    if (current.length === 0) {
      break;
    }
  }

  if (current.length === 0 && problems.length === 0) {
    problems.push(warn(`Reference "${ref}" could not be resolved`));
  }

  return { nodes: current, problems };
}

function resolveExpression(
  ref: string,
  roots: ResourceNode[],
  aliases: Map<string, string>,
  aliasDepth: number
): ResolveResult {
  const trimmed = ref.trim();
  if (!trimmed) {
    return { nodes: [], problems: [] };
  }

  const parts = trimmed.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1) {
    const combined: ResourceNode[] = [];
    const problems: Problem[] = [];

    for (const part of parts) {
      const resolved = resolveExpression(part, roots, aliases, aliasDepth);
      combined.push(...resolved.nodes);
      problems.push(...resolved.problems);
    }

    return { nodes: dedupeNodes(combined), problems };
  }

  const aliasTarget = aliases.get(trimmed);
  if (aliasTarget !== undefined) {
    if (aliasDepth >= ALIAS_DEPTH_LIMIT) {
      return {
        nodes: [],
        problems: [warn(`Alias resolution exceeded depth ${ALIAS_DEPTH_LIMIT} for "${trimmed}"`)]
      };
    }

    return resolveExpression(aliasTarget, roots, aliases, aliasDepth + 1);
  }

  if (trimmed === 'none') {
    return {
      nodes: [],
      problems: [warn('Reference "none" is reserved and resolves to nothing')]
    };
  }

  const descendantIndex = trimmed.indexOf('//');
  if (descendantIndex !== -1) {
    const ancestorRef = trimmed.slice(0, descendantIndex).trim();
    const descendantRef = trimmed.slice(descendantIndex + 2).trim();
    if (!ancestorRef || !descendantRef) {
      return { nodes: [], problems: [] };
    }

    const ancestors = resolveExpression(ancestorRef, roots, aliases, aliasDepth);
    const combined: ResourceNode[] = [];
    const problems: Problem[] = [...ancestors.problems];

    for (const ancestor of ancestors.nodes) {
      const descendants = resolveExpression(descendantRef, ancestor.children, aliases, aliasDepth);
      combined.push(...descendants.nodes);
      problems.push(...descendants.problems);
    }

    const nodes = dedupeNodes(combined);
    if (nodes.length === 0 && problems.length === 0) {
      problems.push(warn(`Reference "${trimmed}" could not be resolved`));
    }

    return { nodes, problems };
  }

  if (trimmed.includes('/')) {
    return resolveChain(trimmed, roots, aliases, aliasDepth);
  }

  return resolveBare(trimmed, roots);
}

export function resolve(ref: string, scope: RefScope): { ids: string[]; problems: Problem[] } {
  const resolved = resolveExpression(ref, scope.diagram.resources, scope.aliases, 0);
  const nodes = dedupeNodes(resolved.nodes);
  const problems = [...resolved.problems];

  if (nodes.length === 0 && problems.length === 0) {
    problems.push(warn(`Reference "${ref.trim()}" could not be resolved`));
  }

  return { ids: nodes.map((node) => node.id), problems };
}
