export type Problem = {
  severity: 'warn' | 'error';
  message: string;
  path?: string;
};

export type ResourceStyle = 'default' | 'plural' | 'dashed' | 'outline' | 'flat';
export type Orientation = 'leftToRight' | 'topToBottom';
export type ArrowDirection = 'forward' | 'backward' | 'bidirectional';

export interface ResourceNode {
  id: string;
  sourceId: string;
  path: string;
  name: string;
  subtitle?: string;
  description?: string;
  color: string;
  backgroundColor: string;
  style: ResourceStyle;
  icon?: string;
  url?: string;
  layout?: 'grid';
  parentId?: string;
  children: ResourceNode[];
}

export interface Relation {
  id: string;
  fromIds: string[];
  toIds: string[];
  viaIds: string[];
  label?: string;
  description?: string;
  arrowDirection: ArrowDirection;
  color: string;
  secondary: boolean;
}

export interface PerspectiveOptions {
  defaultArrowColor?: string;
  defaultArrowLabel?: string;
}

export interface Perspective {
  id: string;
  name: string;
  notes?: string;
  color: string;
  relations: Relation[];
  aliases: Map<string, string>;
  options: PerspectiveOptions;
  orientation: Orientation;
}

export interface Diagram {
  resources: ResourceNode[];
  perspectives: Perspective[];
  description?: string;
  byId: Map<string, ResourceNode>;
}

export interface ParseResult {
  diagram: Diagram;
  problems: Problem[];
}

export function walkDescendants(roots: ResourceNode[]): ResourceNode[] {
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

// `seen` lets callers walking ancestors of many starting nodes skip chains already visited.
export function walkAncestors(
  diagram: Diagram,
  id: string,
  seen?: Set<string>
): ResourceNode[] {
  const ancestors: ResourceNode[] = [];
  let parentId = diagram.byId.get(id)?.parentId;

  while (parentId && !seen?.has(parentId)) {
    const parent = diagram.byId.get(parentId);
    if (!parent) {
      break;
    }
    seen?.add(parentId);
    ancestors.push(parent);
    parentId = parent.parentId;
  }

  return ancestors;
}

export function buildDiagram(
  resources: ResourceNode[],
  perspectives: Perspective[],
  description?: string
): Diagram {
  const byId = new Map<string, ResourceNode>();
  for (const node of walkDescendants(resources)) {
    byId.set(node.id, node);
  }

  return { resources, perspectives, description, byId };
}
