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

  const state = new DiagramState({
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
    state.goBack();
  }

  function clearFocus(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      state.clearFocus();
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
    viewBox={state.renderedViewBox}
    onclick={clearFocus}
  >
    {#if state.laidOut}
      <g class="resource-backgrounds">
        {#each state.laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="background"
            dimmed={state.hoveredIds !== undefined && !state.hoveredIds.has(placed.id)}
            onSelect={state.selectResource}
            onHover={state.hoverResource}
            {icon}
          />
        {/each}
      </g>
      <g class="relations">
        {#each state.laidOut.edges as edge (edge.id)}
          <Relation
            {edge}
            idPrefix={instanceId}
            onHover={state.hoverRelation}
            dimmed={state.hoveredIds !== undefined && !(state.hoveredIds.has(edge.fromId) && state.hoveredIds.has(edge.toId))}
          />
        {/each}
      </g>
      <g class="resources">
        {#each state.laidOut.nodes as placed (placed.id)}
          <ResourceBox
            {placed}
            layer="foreground"
            focused={focusedId === placed.id}
            dimmed={state.hoveredIds !== undefined && !state.hoveredIds.has(placed.id)}
            onSelect={state.selectResource}
            onHover={state.hoverResource}
            {icon}
          />
        {/each}
      </g>
    {/if}
  </svg>

  {#if state.problems.length > 0}
    <ul class="diagram-problems" aria-label="Diagram problems">
      {#each state.problems as problem, index (`${problem.severity}-${problem.path ?? ''}-${problem.message}-${index}`)}
        <li class={problem.severity}>{problem.message}</li>
      {/each}
    </ul>
  {/if}
</div>
