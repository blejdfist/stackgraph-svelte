# stack-graph

Interactive architecture diagrams rendered from YAML specifications. This is a monorepo containing the reusable `stack-graph` library and a demo application.

## Project Structure

```
packages/
├── stack-graph/   # Reusable Svelte component library (publishable to npm)
└── demo/          # Reference application using the library (workspace-only)
docs/              # Example diagrams and the YAML JSON schema
```

## Building

Install dependencies:

```bash
pnpm install
```

| Command | Purpose |
|---------|---------|
| `pnpm dev` | Run the demo with hot-reload at `http://localhost:5173/` |
| `pnpm lib:build` | Build the library into `packages/stack-graph/dist/` |
| `pnpm lib:test` | Run library tests |
| `pnpm lib:check` | Type check and lint the library |
| `pnpm demo:build` | Build the demo app |
| `pnpm demo:preview` | Preview the built demo |

## Library documentation

See [packages/stack-graph/README.md](packages/stack-graph/README.md) for usage, the YAML format and the API.
