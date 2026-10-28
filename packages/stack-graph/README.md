# stack-graph

Interactive architecture diagrams rendered from YAML specifications.

## Components

- **StackGraph** - Main component for rendering the diagram
- **DetailsPanel** - Shows details for selected resources
- **PerspectiveTabs** - Toggle between diagram perspectives

## Usage

```svelte
<script>
  import { StackGraph } from 'stack-graph';
</script>

<StackGraph yaml={yamlString} />
```

## Testing

```bash
pnpm test
```

## Building

```bash
pnpm build
```
