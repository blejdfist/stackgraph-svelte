# stack-graph

Interactive architecture diagrams rendered from YAML specifications.

## Components

- **StackGraph** - renders the diagram from `yaml` or an already-parsed `diagram`. It does not
  render its own perspective tabs or details panel; the host builds those from the component's
  bindable props (`perspectiveId`, `selectedResourceId`, `selectedRelationId`, `focusedId`) and
  the exported `parse()`/model types. See `packages/demo` for a working example.

## Usage

```svelte
<script>
  import { StackGraph } from 'stack-graph';

  let selectedResourceId = null;
  let selectedRelationId = null;
</script>

<StackGraph yaml={yamlString} bind:selectedResourceId bind:selectedRelationId>
  {#snippet icon(name)}
    <!-- render `name` with your own icon set -->
  {/snippet}
</StackGraph>
```

## Testing

```bash
pnpm test
```

## Building

```bash
pnpm build
```
