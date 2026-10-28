import { createRequire } from 'node:module';
import ELK from 'elkjs/lib/elk-api.js';
import type { LayoutEngine } from '../src/lib/layout';

// Run the actual bundled ELK algorithms in-process only in node/jsdom tests.
export function elkTestEngine(): LayoutEngine {
  const { Worker } = createRequire(import.meta.url)('elkjs/lib/elk-worker.min.js');
  return new ELK({ workerFactory: () => new Worker() });
}
