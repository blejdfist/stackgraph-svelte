// The only Vite-specific piece of the layout pipeline: the worker URL import below requires
// a bundler that understands `?url`. `layout.ts` itself stays bundler-agnostic.
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import {
  createWorkerLayoutEngine,
  layoutWithEngine,
  type LaidOut,
  type LayoutEngine,
  type OrderHint
} from './layout';
import type { Diagram } from './model';

let elk: LayoutEngine | undefined;

export function layout(
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>,
  orderHint?: OrderHint
): Promise<LaidOut> {
  elk ??= createWorkerLayoutEngine(workerUrl);
  return layoutWithEngine(elk, diagram, perspectiveId, visibleIds, orderHint);
}
