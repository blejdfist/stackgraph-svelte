import { parseDocument } from 'yaml';
import type {
  ArrowDirection,
  Diagram,
  Orientation,
  ParseResult,
  Perspective,
  PerspectiveOptions,
  Problem,
  Relation,
  ResourceNode,
  ResourceStyle
} from './model';
import { buildDiagram } from './model';
import { resolve } from './refs';

const RESOURCE_DEFAULTS = {
  color: 'gray-700',
  backgroundColor: 'white',
  style: 'default' as ResourceStyle
};
const PERSPECTIVE_DEFAULTS = {
  color: 'royalblue',
  orientation: 'leftToRight' as Orientation
};
const RELATION_DEFAULTS = {
  color: 'gray-400',
  arrowDirection: 'forward' as ArrowDirection,
  secondary: false
};

const TAILWIND_COLOR_PATTERN = /^[a-z]+-\d{2,3}$/;
const RESTRICTED_CHAR_PATTERN = /[\/^*\[\],]/;
const MAX_RESOURCE_DEPTH = 128;
const MAX_RESOURCES = 10_000;
const ROOT_KEYS = new Set(['description', 'styles', 'resources', 'perspectives']);
const RESOURCE_KEYS = new Set([
  'name',
  'id',
  'subtitle',
  'description',
  'color',
  'backgroundColor',
  'style',
  'icon',
  'url',
  'children',
  'layout'
]);
const PERSPECTIVE_KEYS = new Set([
  'name',
  'id',
  'color',
  'notes',
  'relations',
  'aliases',
  'orientation',
  'options'
]);
const ALIAS_KEYS = new Set(['alias', 'for']);
const OPTIONS_KEYS = new Set(['defaultArrowColor', 'defaultArrowLabel']);
const RELATION_KEYS = new Set([
  'from',
  'to',
  'via',
  'label',
  'description',
  'arrowDirection',
  'color',
  'secondary'
]);

function emptyDiagram(): Diagram {
  return {
    resources: [],
    perspectives: [],
    byId: new Map()
  };
}

function warn(message: string, path?: string): Problem {
  return { severity: 'warn', message, path };
}

function error(message: string, path?: string): Problem {
  return { severity: 'error', message, path };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function readStringField(
  input: Record<string, unknown>,
  key: string,
  problems: Problem[],
  path: string,
  fallbackMessage: string
): string | undefined {
  if (!(key in input)) {
    return undefined;
  }

  const value = input[key];
  if (typeof value === 'string') {
    return value;
  }

  problems.push(warn(fallbackMessage, path));
  return undefined;
}

function readEnumField<T extends string>(
  input: Record<string, unknown>,
  key: string,
  problems: Problem[],
  path: string,
  allowed: readonly T[],
  fallbackMessage: string
): T | undefined {
  if (!(key in input)) {
    return undefined;
  }

  const value = input[key];
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }

  problems.push(warn(fallbackMessage, path));
  return undefined;
}

function readBooleanField(
  input: Record<string, unknown>,
  key: string,
  problems: Problem[],
  path: string,
  fallbackMessage: string
): boolean | undefined {
  if (!(key in input)) {
    return undefined;
  }

  const value = input[key];
  if (typeof value === 'boolean') {
    return value;
  }

  problems.push(warn(fallbackMessage, path));
  return undefined;
}

function pushUnknownKeys(
  problems: Problem[],
  keys: Iterable<string>,
  allowedKeys: Set<string>,
  path?: string
): void {
  for (const key of keys) {
    if (!allowedKeys.has(key)) {
      problems.push(warn(`Unknown key "${key}" ignored`, path));
    }
  }
}

function uniqueId(baseId: string, counts: Map<string, number>, usedIds: Set<string>): string {
  let next = (counts.get(baseId) ?? 0) + 1;
  let id = next === 1 ? baseId : `${baseId}#${next}`;
  while (usedIds.has(id)) {
    next += 1;
    id = `${baseId}#${next}`;
  }
  counts.set(baseId, next);
  usedIds.add(id);
  return id;
}

function hasRestrictedCharacters(value: string): boolean {
  return RESTRICTED_CHAR_PATTERN.test(value);
}

function parseResource(
  input: unknown,
  context: {
    parentId?: string;
    parentPath?: string;
    counts: Map<string, number>;
    usedIds: Set<string>;
    ancestors: Set<object>;
    problems: Problem[];
  }
): ResourceNode | undefined {
  if (!isPlainObject(input)) {
    context.problems.push(warn('Resource entry must be a mapping', context.parentPath));
    return undefined;
  }

  if (context.ancestors.has(input)) {
    throw new Error('Cyclic resource alias is not supported');
  }
  if (context.ancestors.size >= MAX_RESOURCE_DEPTH) {
    throw new Error(`Resource nesting exceeds maximum depth ${MAX_RESOURCE_DEPTH}`);
  }
  if (context.usedIds.size >= MAX_RESOURCES) {
    throw new Error(`Resource expansion exceeds ${MAX_RESOURCES} nodes`);
  }

  const keys = Object.keys(input);
  pushUnknownKeys(context.problems, keys, RESOURCE_KEYS, context.parentPath);

  const name = toStringValue(input.name);
  if (!name) {
    context.problems.push(warn('Resource is missing required name', context.parentPath));
    return undefined;
  }

  const explicitId = toStringValue(input.id);
  const sourceId = explicitId ?? name;
  const restricted = hasRestrictedCharacters(sourceId);
  const sourcePath = context.parentPath ? `${context.parentPath}/${sourceId}` : sourceId;

  if (sourceId === 'none' || name === 'none') {
    context.problems.push(error('Resource cannot be named or identified "none"; it is reserved and would be unreachable', sourcePath));
    return undefined;
  }

  if (!explicitId && hasRestrictedCharacters(name)) {
    context.problems.push(warn(`Resource "${name}" uses restricted reference characters`, sourcePath));
    return undefined;
  }

  if (explicitId && restricted) {
    context.problems.push(warn(`Resource "${sourceId}" uses restricted reference characters`, sourcePath));
    return undefined;
  }

  if (explicitId && hasRestrictedCharacters(name)) {
    context.problems.push(warn(`Resource "${name}" uses restricted reference characters`, sourcePath));
  }

  const id = uniqueId(sourceId, context.counts, context.usedIds);
  const path = context.parentPath ? `${context.parentPath}/${id}` : id;

  if (id !== sourceId) {
    context.problems.push(warn(`Duplicate resource id "${sourceId}" preserved as "${id}"`));
  }

  const layout = readEnumField(input, 'layout', context.problems, path, ['grid'], 'Resource layout must be grid');

  const children: ResourceNode[] = [];
  const node: ResourceNode = {
    id,
    sourceId,
    path,
    name,
    subtitle: toStringValue(input.subtitle),
    description: toStringValue(input.description),
    color: themeColor(toStringValue(input.color) ?? RESOURCE_DEFAULTS.color),
    backgroundColor: themeColor(toStringValue(input.backgroundColor) ?? RESOURCE_DEFAULTS.backgroundColor),
    style: normalizeStyle(input.style),
    icon: toStringValue(input.icon),
    url: toStringValue(input.url),
    ...(layout && { layout }),
    parentId: context.parentId,
    children
  };

  context.ancestors.add(input);

  if (Array.isArray(input.children)) {
    for (const child of input.children) {
      const childNode = parseResource(child, {
        parentId: id,
        parentPath: path,
        counts: context.counts,
        usedIds: context.usedIds,
        ancestors: context.ancestors,
        problems: context.problems
      });
      if (childNode) {
        children.push(childNode);
      }
    }
  } else if ('children' in input && input.children !== undefined) {
    context.problems.push(warn('children must be an array', path));
  }

  context.ancestors.delete(input);
  return node;
}

// Tailwind palette names (`violet-600`) become theme variables; any other CSS color passes through.
function themeColor(value: string): string {
  return TAILWIND_COLOR_PATTERN.test(value) ? `var(--color-${value})` : value;
}

function normalizeStyle(value: unknown): ResourceStyle {
  switch (value) {
    case 'plural':
    case 'dashed':
    case 'outline':
    case 'flat':
    case 'default':
      return value;
    default:
      return RESOURCE_DEFAULTS.style;
  }
}

function normalizeOrientation(value: unknown): Orientation {
  return value === 'topToBottom' ? 'topToBottom' : PERSPECTIVE_DEFAULTS.orientation;
}

function normalizeArrowDirection(value: unknown): ArrowDirection {
  switch (value) {
    case 'backward':
    case 'bidirectional':
    case 'forward':
      return value;
    default:
      return RELATION_DEFAULTS.arrowDirection;
  }
}

function parsePerspectiveOptions(
  input: unknown,
  problems: Problem[],
  path: string
): PerspectiveOptions {
  if (input === undefined) {
    return {};
  }

  if (!isPlainObject(input)) {
    problems.push(warn('options must be a mapping', path));
    return {};
  }

  pushUnknownKeys(problems, Object.keys(input), OPTIONS_KEYS, path);

  return {
    defaultArrowColor: readStringField(
      input,
      'defaultArrowColor',
      problems,
      `${path}.defaultArrowColor`,
      'options.defaultArrowColor must be a string'
    ),
    defaultArrowLabel: readStringField(
      input,
      'defaultArrowLabel',
      problems,
      `${path}.defaultArrowLabel`,
      'options.defaultArrowLabel must be a string'
    )
  };
}

function parseAliases(
  input: unknown,
  problems: Problem[],
  path: string
): Map<string, string> {
  const aliases = new Map<string, string>();

  if (input === undefined) {
    return aliases;
  }

  if (!Array.isArray(input)) {
    problems.push(warn('aliases must be an array', path));
    return aliases;
  }

  input.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isPlainObject(entry)) {
      problems.push(warn('Alias entry must be a mapping', entryPath));
      return;
    }

    pushUnknownKeys(problems, Object.keys(entry), ALIAS_KEYS, entryPath);

    const alias = toStringValue(entry.alias);
    const target = toStringValue(entry.for);
    if (!alias || !target) {
      problems.push(warn('Alias entry requires string alias and for values', entryPath));
      return;
    }

    aliases.set(alias, target);
  });

  return aliases;
}

function parseRelation(
  input: unknown,
  context: {
    diagram: Diagram;
    perspectiveId: string;
    relationIndex: number;
    aliases: Map<string, string>;
    options: PerspectiveOptions;
    problems: Problem[];
    path: string;
  }
): Relation | undefined {
  if (!isPlainObject(input)) {
    context.problems.push(warn('Relation entry must be a mapping', context.path));
    return undefined;
  }

  pushUnknownKeys(context.problems, Object.keys(input), RELATION_KEYS, context.path);

  const fromRef = toStringValue(input.from);
  const toRef = toStringValue(input.to);
  if (!fromRef || !toRef) {
    context.problems.push(warn('Relation requires string from and to references', context.path));
    return undefined;
  }

  const from = resolve(fromRef, {
    diagram: context.diagram,
    aliases: context.aliases
  });
  const to = resolve(toRef, {
    diagram: context.diagram,
    aliases: context.aliases
  });

  context.problems.push(...from.problems, ...to.problems);

  const viaRef = toStringValue(input.via);
  if ('via' in input && viaRef === undefined) {
    context.problems.push(warn('Relation via must be a string', context.path));
  }
  const via = viaRef
    ? resolve(viaRef, {
        diagram: context.diagram,
        aliases: context.aliases
      })
    : { ids: [], problems: [] as Problem[] };
  context.problems.push(...via.problems);

  if (from.ids.length === 0 || to.ids.length === 0) {
    context.problems.push(
      warn(
        `Relation "${context.perspectiveId}:${context.relationIndex}" skipped because an endpoint could not be resolved`,
        context.path
      )
    );
    return undefined;
  }

  return {
    id: `${context.perspectiveId}:${context.relationIndex}`,
    fromIds: from.ids,
    toIds: to.ids,
    viaIds: via.ids,
    label: readStringField(
      input,
      'label',
      context.problems,
      `${context.path}.label`,
      'Relation label must be a string'
    ) ?? context.options.defaultArrowLabel,
    description: readStringField(
      input,
      'description',
      context.problems,
      `${context.path}.description`,
      'Relation description must be a string'
    ),
    arrowDirection:
      readEnumField(
        input,
        'arrowDirection',
        context.problems,
        `${context.path}.arrowDirection`,
        ['forward', 'backward', 'bidirectional'] as const,
        'Relation arrowDirection must be forward, backward, or bidirectional'
      ) ?? RELATION_DEFAULTS.arrowDirection,
    color: themeColor(
      readStringField(
        input,
        'color',
        context.problems,
        `${context.path}.color`,
        'Relation color must be a string'
      ) ?? context.options.defaultArrowColor ?? RELATION_DEFAULTS.color
    ),
    secondary:
      readBooleanField(
        input,
        'secondary',
        context.problems,
        `${context.path}.secondary`,
        'Relation secondary must be a boolean'
      ) ?? RELATION_DEFAULTS.secondary
  };
}

function parsePerspective(
  input: unknown,
  context: {
    diagram: Diagram;
    index: number;
    problems: Problem[];
  }
): Perspective | undefined {
  const path = `perspectives[${context.index}]`;
  if (!isPlainObject(input)) {
    context.problems.push(warn('Perspective entry must be a mapping', path));
    return undefined;
  }

  pushUnknownKeys(context.problems, Object.keys(input), PERSPECTIVE_KEYS, path);

  const name = toStringValue(input.name);
  if (!name) {
    context.problems.push(warn('Perspective is missing required name', path));
    return undefined;
  }

  if (!Array.isArray(input.relations)) {
    context.problems.push(warn(`Perspective "${name}" skipped because relations must be an array`, path));
    return undefined;
  }

  const aliases = parseAliases(input.aliases, context.problems, `${path}.aliases`);
  const options = parsePerspectiveOptions(input.options, context.problems, `${path}.options`);
  const perspectiveId = toStringValue(input.id) ?? name;
  const relations: Relation[] = [];

  input.relations.forEach((relationInput, relationIndex) => {
    const relation = parseRelation(relationInput, {
      diagram: context.diagram,
      perspectiveId,
      relationIndex,
      aliases,
      options,
      problems: context.problems,
      path: `${path}.relations[${relationIndex}]`
    });

    if (relation) {
      relations.push(relation);
    }
  });

  return {
    id: perspectiveId,
    name,
    notes: readStringField(
      input,
      'notes',
      context.problems,
      `${path}.notes`,
      'Perspective notes must be a string'
    ),
    color: themeColor(
      readStringField(
        input,
        'color',
        context.problems,
        `${path}.color`,
        'Perspective color must be a string'
      ) ?? PERSPECTIVE_DEFAULTS.color
    ),
    relations,
    aliases,
    options,
    orientation:
      readEnumField(
        input,
        'orientation',
        context.problems,
        `${path}.orientation`,
        ['leftToRight', 'topToBottom'] as const,
        'Perspective orientation must be leftToRight or topToBottom'
      ) ?? PERSPECTIVE_DEFAULTS.orientation
  };
}

// Resolves an already-parsed YAML/JSON document (e.g. from `parseDocument(text).toJS()`)
// into a Diagram, without re-parsing text. Exported so diagrams can be built programmatically.
export function resolveDiagram(root: unknown): ParseResult {
  if (!isPlainObject(root)) {
    return { diagram: emptyDiagram(), problems: [] };
  }

  const problems: Problem[] = [];
  pushUnknownKeys(problems, Object.keys(root), ROOT_KEYS);

  const counts = new Map<string, number>();
  const usedIds = new Set<string>();
  const ancestors = new Set<object>();
  const resources: ResourceNode[] = [];

  if (Array.isArray(root.resources)) {
    for (const resource of root.resources) {
      const node = parseResource(resource, {
        counts,
        usedIds,
        ancestors,
        problems
      });
      if (node) {
        resources.push(node);
      }
    }
  } else if ('resources' in root && root.resources !== undefined) {
    problems.push(warn('resources must be an array'));
  }

  const diagram = buildDiagram(resources, [], toStringValue(root.description));

  if (Array.isArray(root.perspectives)) {
    root.perspectives.forEach((perspective, index) => {
      const parsedPerspective = parsePerspective(perspective, {
        diagram,
        index,
        problems
      });
      if (parsedPerspective) {
        diagram.perspectives.push(parsedPerspective);
      }
    });
  } else if ('perspectives' in root && root.perspectives !== undefined) {
    problems.push(warn('perspectives must be an array'));
  }

  return { diagram, problems };
}

export function parse(yamlText: string): ParseResult {
  try {
    const document = parseDocument(yamlText, { merge: true });
    if (document.errors.length > 0) {
      return {
        diagram: emptyDiagram(),
        problems: [error(document.errors[0].message)]
      };
    }

    return resolveDiagram(document.toJS({ maxAliasCount: 100 }));
  } catch (cause) {
    return {
      diagram: emptyDiagram(),
      problems: [error(cause instanceof Error ? cause.message : 'Failed to parse YAML')]
    };
  }
}
