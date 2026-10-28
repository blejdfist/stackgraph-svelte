import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import pkg from './package.json' with { type: 'json' };

const deps = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies });

export default defineConfig({
	plugins: [tailwindcss(), svelte()],
	resolve: {
		conditions: ['browser']
	},
	build: {
		lib: {
			entry: 'src/lib/index.ts',
			formats: ['es'],
			fileName: 'stack-graph'
		},
		rollupOptions: {
			// Leave runtime deps (and svelte/* subpaths) for the consumer's bundler.
			external: (id) => deps.some((dep) => id === dep || id.startsWith(`${dep}/`))
		}
	},
	test: {
		environment: 'node',
		environmentMatchGlobs: [['tests/component.test.ts', 'jsdom']],
		include: ['tests/**/*.test.ts'],
		globals: true,
		setupFiles: ['tests/setup-dom.ts']
	}
});
