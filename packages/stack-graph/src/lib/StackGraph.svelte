<script lang="ts">
  import type { Snippet } from 'svelte';
  import Relation from './Relation.svelte';
  import ResourceBox from './ResourceBox.svelte';
  import { DiagramState } from './diagram-state.svelte';
  import type { Diagram as DiagramModel } from './model';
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

  const diagramState = new DiagramState({
    yaml: () => yaml,
    suppliedDiagram: () => suppliedDiagram,
    perspectiveId: {
      get: () => perspectiveId,
      set: (value) => {
        perspectiveId = value;
      }
    },
    selectedResourceId: {
      set: (value) => {
        selectedResourceId = value;
      }
    },
    selectedRelationId: {
      set: (value) => {
        selectedRelationId = value;
      }
    },
    focusedId: {
      get: () => focusedId,
      set: (value) => {
        focusedId = value;
      }
    }
  });

  // Exported so the host can render its own Back control: `bind:this={graph}`, then `graph.goBack()`.
  export function goBack(): void {
    diagramState.goBack();
  }

  // Manual pan/zoom layered on top of the auto-fit viewBox; reset whenever focus changes since
  // the fitted box itself changes meaning then.
  // ponytail: wheel zoom + single-pointer drag pan only, no two-finger pinch; add a pointer-count
  // tracker in onPointerDown/onPointerMove if touch pinch-to-zoom is needed later.
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let dragging = $state(false);
  let dragged = false;
  let dragStart = { x: 0, y: 0 };

  $effect(() => {
    focusedId;
    zoom = 1;
    pan = { x: 0, y: 0 };
  });

  const appliedViewBox = $derived.by(() => {
    const { x, y, width, height } = diagramState.viewBox.current;
    const w = width / zoom;
    const h = height / zoom;
    const cx = x + width / 2 + pan.x;
    const cy = y + height / 2 + pan.y;
    return `${cx - w / 2} ${cy - h / 2} ${w} ${h}`;
  });

  function onWheel(event: WheelEvent): void {
    event.preventDefault();
    zoom = Math.min(4, Math.max(0.25, zoom * Math.exp(-event.deltaY * 0.001)));
  }

  function onPointerDown(event: PointerEvent): void {
    // Only the empty background pans: capturing the pointer on a resource/relation would
    // retarget its click to the svg and silently swallow selection.
    if (event.button !== 0 || event.target !== event.currentTarget) {
      return;
    }
    dragging = true;
    dragged = false;
    dragStart = { x: event.clientX, y: event.clientY };
    (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent): void {
    if (!dragging) {
      return;
    }
    const dx = event.clientX - dragStart.x;
    const dy = event.clientY - dragStart.y;
    if (!dragged && Math.hypot(dx, dy) < 3) {
      return;
    }
    dragged = true;
    const svg = event.currentTarget as SVGSVGElement;
    const scale = diagramState.viewBox.current.width / svg.clientWidth / zoom;
    pan = { x: pan.x - dx * scale, y: pan.y - dy * scale };
    dragStart = { x: event.clientX, y: event.clientY };
  }

  function onPointerUp(): void {
    dragging = false;
  }

  function clearFocus(event: MouseEvent): void {
    if (dragged) {
      dragged = false;
      return;
    }
    if (event.target === event.currentTarget) {
      diagramState.clearFocus();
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
    class={`h-auto w-full touch-none font-sans ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
    role="img"
    aria-label="Diagram"
    viewBox={appliedViewBox}
    onclick={clearFocus}
    onwheel={onWheel}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
  >
    {#if diagramState.laidOut}
      <g class="resource-backgrounds">
        {#each diagramState.laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="background"
            leaving={placed.leaving}
            dimmed={diagramState.hoveredIds !== undefined && !diagramState.hoveredIds.has(placed.id)}
            onSelect={diagramState.selectResource}
            onHover={diagramState.hoverResource}
            {icon}
          />
        {/each}
      </g>
      <g class="relations">
        {#each diagramState.laidOut.edges as edge (edge.id)}
          <Relation
            {edge}
            leaving={edge.leaving}
            idPrefix={instanceId}
            onHover={diagramState.hoverRelation}
            dimmed={diagramState.hoveredIds !== undefined &&
              !(diagramState.hoveredIds.has(edge.fromId) && diagramState.hoveredIds.has(edge.toId))}
          />
        {/each}
      </g>
      <g class="resources">
        {#each diagramState.laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="foreground"
            leaving={placed.leaving}
            focused={focusedId === placed.id}
            dimmed={diagramState.hoveredIds !== undefined && !diagramState.hoveredIds.has(placed.id)}
            onSelect={diagramState.selectResource}
            onHover={diagramState.hoverResource}
            {icon}
          />
        {/each}
      </g>
    {/if}
  </svg>

  {#if diagramState.problems.length > 0}
    <ul class="diagram-problems" aria-label="Diagram problems">
      {#each diagramState.problems as problem, index (`${problem.severity}-${problem.path ?? ''}-${problem.message}-${index}`)}
        <li class={problem.severity}>{problem.message}</li>
      {/each}
    </ul>
  {/if}
</div>
