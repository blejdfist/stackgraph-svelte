<script lang="ts">
  import type { Snippet } from 'svelte';
  import Relation from './Relation.svelte';
  import ResourceBox from './ResourceBox.svelte';
  import { layout, type LaidOut } from './layout';
  import type { Diagram as DiagramModel, Problem } from './model';
  import { motion } from './motion';
  import { parse } from './parse';
  import { nodesInPerspective, reachable } from './reach';
  import { Tween } from 'svelte/motion';
  import styles from './stack-graph.css?inline';

  type Props = {
    yaml?: string;
    diagram?: DiagramModel;
    perspectiveId?: string;
    selectedResourceId?: string | null;
    selectedRelationId?: string | null;
    focusedId?: string | null;
    class?: string;
    // Renders each resource's `icon` value; without it, icons load as image URLs.
    icon?: Snippet<[string]>;
  };

  type ViewBox = { x: number; y: number; width: number; height: number };

  function emptyDiagram(): DiagramModel {
    return { resources: [], perspectives: [], byId: new Map() };
  }

  // `minWidth` keeps the scale of a wider earlier view: the smaller layout is centred instead of zoomed in.
  function viewBoxFor(result: LaidOut | null, minWidth = 0): ViewBox {
    if (!result) {
      return { x: 0, y: 0, width: 1, height: 1 };
    }
    const width = Math.max(result.width + 48, minWidth);
    return { x: -24 - (width - result.width - 48) / 2, y: -24, width, height: result.height + 48 };
  }

  let {
    yaml,
    diagram: suppliedDiagram,
    perspectiveId = $bindable(),
    selectedResourceId = $bindable<string | null>(null),
    selectedRelationId = $bindable<string | null>(null),
    focusedId = $bindable<string | null>(null),
    class: className = '',
    icon
  }: Props = $props();
  const instanceId = $props.id();

  // Earlier focuses, most recent last, so Back can step out one click at a time.
  let focusHistory = $state<(string | null)[]>([]);
  let hoveredResourceId = $state<string | null>(null);
  let activeResourceId = $state<string | null>(null);
  let activeRelationId = $state<string | null>(null);
  let laidOut = $state<LaidOut | null>(null);
  let layoutProblems = $state<Problem[]>([]);
  let requestToken = 0;
  let previousPerspectiveId: string | undefined;
  let previousModel: DiagramModel | undefined;
  // The first layout jumps into place; every later one animates from what is on screen.
  let hasLayout = false;
  // ViewBox width of the unfocused perspective, so focusing never changes the text size.
  let unfocusedWidth = 0;
  const viewBox = new Tween(viewBoxFor(null), motion);
  const renderedViewBox = $derived(
    `${viewBox.current.x} ${viewBox.current.y} ${viewBox.current.width} ${viewBox.current.height}`
  );

  const parsed = $derived(suppliedDiagram ? null : parse(yaml ?? ''));
  const model = $derived(suppliedDiagram ?? parsed?.diagram ?? emptyDiagram());
  const inputProblems = $derived(parsed?.problems ?? []);
  const activePerspective = $derived(
    model.perspectives.find((perspective) => perspective.id === perspectiveId) ??
      model.perspectives[0]
  );
  const perspectiveNodes = $derived(
    activePerspective ? nodesInPerspective(activePerspective, model) : new Set<string>()
  );
  const visibleIds = $derived(
    activePerspective && focusedId
      ? reachable(activePerspective, focusedId, model)
      : perspectiveNodes.size > 0
        ? perspectiveNodes
        : undefined
  );
  const hoveredIds = $derived(
    activePerspective && hoveredResourceId
      ? reachable(activePerspective, hoveredResourceId, model)
      : undefined
  );
  const resourceDetail = $derived(
    activeResourceId && !activeRelationId ? model.byId.get(activeResourceId) : undefined
  );
  const relationDetail = $derived(
    activeRelationId
      ? laidOut?.edges.find((edge) => edge.id === activeRelationId)
      : undefined
  );
  const problems = $derived([...inputProblems, ...layoutProblems]);

  $effect(() => {
    const perspective = activePerspective;
    if (perspective && perspectiveId !== perspective.id) {
      perspectiveId = perspective.id;
    }
  });

  $effect(() => {
    selectedResourceId = activeResourceId;
    selectedRelationId = activeRelationId;
  });

  $effect(() => {
    const currentModel = model;
    const activeId = activePerspective?.id;
    if (previousModel !== currentModel || previousPerspectiveId !== activeId) {
      focusedId = null;
      focusHistory = [];
      hoveredResourceId = null;
      activeResourceId = null;
      activeRelationId = null;
    }
    previousModel = currentModel;
    previousPerspectiveId = activeId;
  });

  $effect(() => {
    const currentModel = model;
    const perspective = activePerspective;
    const visible = visibleIds;
    const focused = focusedId !== null;
    const token = ++requestToken;
    layoutProblems = [];

    if (!perspective) {
      laidOut = null;
      hasLayout = false;
      void viewBox.set(viewBoxFor(null), { duration: 0 });
      return;
    }

    void Promise.resolve().then(() => layout(currentModel, perspective.id, visible)).then(
      (result) => {
        if (token !== requestToken) {
          return;
        }
        laidOut = result;
        if (!focused) {
          unfocusedWidth = result.width + 48;
        }
        void viewBox.set(viewBoxFor(result, unfocusedWidth), hasLayout ? undefined : { duration: 0 });
        hasLayout = true;
      },
      (reason: unknown) => {
        if (token !== requestToken) {
          return;
        }
        const message = reason instanceof Error ? reason.message : String(reason);
        laidOut = null;
        layoutProblems = [{ severity: 'error', message: `Layout failed: ${message}` }];
      }
    );
  });

  function selectPerspective(id: string): void {
    perspectiveId = id;
  }

  // Focusing a container is not supported yet: clicking or hovering one neither focuses nor dims.
  function isContainer(id: string): boolean {
    return (model.byId.get(id)?.children.length ?? 0) > 0;
  }

  function selectResource(id: string): void {
    if (isContainer(id)) {
      return;
    }
    // Re-clicking the focused node keeps it; stepping out is the Back button's job.
    if (focusedId !== id) {
      focusHistory.push(focusedId);
      focusedId = id;
    }
    hoveredResourceId = null;
    activeResourceId = id;
    activeRelationId = null;
  }

  function hoverResource(id: string | null): void {
    hoveredResourceId = id && !isContainer(id) ? id : null;
    if (id) {
      activeResourceId = id;
      activeRelationId = null;
    }
  }

  function hoverRelation(id: string | null): void {
    if (id) {
      hoveredResourceId = null;
      activeResourceId = null;
      activeRelationId = id;
    }
  }

  // Exported so the host can render its own Back control: `bind:this={graph}`, then `graph.goBack()`.
  export function goBack(): void {
    focusedId = focusHistory.pop() ?? null;
  }

  function clearFocus(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      focusedId = null;
      focusHistory = [];
      hoveredResourceId = null;
      activeResourceId = null;
      activeRelationId = null;
    }
  }
</script>

<svelte:head>
  {@html `<style>${styles}</style>`}
</svelte:head>

<div class={`diagram ${className}`.trim()}>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <svg
    class="h-auto w-full font-sans"
    role="img"
    aria-label="Diagram"
    viewBox={renderedViewBox}
    onclick={clearFocus}
  >
    {#if laidOut}
      <g class="resource-backgrounds">
        {#each laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="background"
            dimmed={hoveredIds !== undefined && !hoveredIds.has(placed.id)}
            onSelect={selectResource}
            onHover={hoverResource}
            {icon}
          />
        {/each}
      </g>
      <g class="relations">
        {#each laidOut.edges as edge (edge.id)}
          <Relation
            {edge}
            idPrefix={instanceId}
            onHover={hoverRelation}
            dimmed={hoveredIds !== undefined && !(hoveredIds.has(edge.fromId) && hoveredIds.has(edge.toId))}
          />
        {/each}
      </g>
      <g class="resources">
        {#each laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="foreground"
            focused={focusedId === placed.id}
            dimmed={hoveredIds !== undefined && !hoveredIds.has(placed.id)}
            onSelect={selectResource}
            onHover={hoverResource}
            {icon}
          />
        {/each}
      </g>
    {/if}
  </svg>

  {#if problems.length > 0}
    <ul class="diagram-problems" aria-label="Diagram problems">
      {#each problems as problem, index (`${problem.severity}-${problem.path ?? ''}-${problem.message}-${index}`)}
        <li class={problem.severity}>{problem.message}</li>
      {/each}
    </ul>
  {/if}
</div>
