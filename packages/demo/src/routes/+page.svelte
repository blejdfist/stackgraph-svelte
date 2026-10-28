<script lang="ts">
  import '../app.css';
  import Icon from '@iconify/svelte';
  import { StackGraph, parse } from 'stack-graph';
  import yaml from '../../../../docs/aws-serverless.yaml?raw';

  let selectedResourceId: string | null = null;
  let selectedRelationId: string | null = null;
  let perspectiveId: string | undefined;
  let focusedId: string | null = null;
  let graph: ReturnType<typeof StackGraph>;

  const parsed = parse(yaml);
  const diagram = parsed.diagram;

  $: selectedResource = selectedResourceId ? diagram.byId.get(selectedResourceId) : null;
  $: activePerspective =
    diagram.perspectives.find((perspective) => perspective.id === perspectiveId) ??
    diagram.perspectives[0];
  $: selectedRelation = selectedRelationId
    ? activePerspective?.relations.find((relation) => relation.id === selectedRelationId)
    : null;
</script>

<svelte:head>
  <title>StackGraph Component Demo</title>
  <meta
    name="description"
    content="An interactive architecture diagram rendered from an example YAML specification."
  />
</svelte:head>

<div class="flex min-h-screen flex-col bg-base-200 font-sans text-base-content">
  <header class="navbar gap-4 bg-base-100 px-6 shadow-sm">
    <h1 class="text-xl font-semibold">StackGraph component</h1>

    <!-- Fixed height so hovering resources does not make the header jump. -->
    <div class="flex h-12 min-w-0 flex-1 flex-col justify-center text-sm">
      {#if selectedResource}
        <p class="truncate font-semibold">
          {selectedResource.name}
          {#if selectedResource.subtitle}
            <span class="font-normal opacity-70">· {selectedResource.subtitle}</span>
          {/if}
        </p>
        {#if selectedResource.description}
          <p class="truncate opacity-80">{selectedResource.description}</p>
        {/if}
      {:else if selectedRelation}
        <p class="truncate font-semibold">
          {selectedRelation.label ?? 'Relation'}
        </p>
        {#if selectedRelation.description}
          <p class="truncate opacity-80">{selectedRelation.description}</p>
        {/if}
      {/if}
    </div>

    {#if diagram.perspectives.length > 1}
      <select bind:value={perspectiveId} class="select w-auto" aria-label="Perspective">
        {#each diagram.perspectives as perspective (perspective.id)}
          <option value={perspective.id}>{perspective.name}</option>
        {/each}
      </select>
    {/if}
  </header>

  <main class="flex-1 space-y-4 p-6">
    {#if focusedId}
      <button type="button" class="btn btn-sm" onclick={() => graph.goBack()}>
        ← Back
      </button>
    {/if}
    <details class="rounded-box bg-base-100 p-3 text-xs shadow-sm">
      <summary class="cursor-pointer font-semibold">Legend</summary>
      <dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <dt class="font-medium">Solid box</dt>
        <dd class="opacity-70">A single resource</dd>
        <dt class="font-medium">Stacked box</dt>
        <dd class="opacity-70">A collection (`plural` style)</dd>
        <dt class="font-medium">Dashed / outline box</dt>
        <dd class="opacity-70">A lighter container grouping</dd>
        <dt class="font-medium">Arrow</dt>
        <dd class="opacity-70">A relation; its color and label are set per diagram</dd>
      </dl>
    </details>
    <StackGraph
      {yaml}
      bind:selectedResourceId
      bind:selectedRelationId
      bind:perspectiveId
      bind:focusedId
      bind:this={graph}
    >
      {#snippet icon(name)}
        <Icon icon={name} width="100%" height="100%" />
      {/snippet}
    </StackGraph>
  </main>
</div>
