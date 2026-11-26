// The only Vite-specific piece of the layout pipeline: the worker URL import below requires
// a bundler that understands `?url`. `layout.ts` itself stays bundler-agnostic.
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import {
  createWorkerLayoutEngine,
  layoutWithEngine,
  type LaidOut,
  type LayoutEngine,
  type OrderHint,
  type TitleMeasure
} from './layout';
import type { Diagram, ResourceNode } from './model';

let elk: LayoutEngine | undefined;

// Measures container headers with the browser's own text layout, in an off-screen SVG that
// carries the same classes as ResourceBox's header so fonts and sizes match.
const measureTitle: TitleMeasure | undefined =
  typeof document === 'undefined'
    ? undefined
    : (resource: ResourceNode, small: boolean) => {
        const svgNs = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNs, 'svg');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:absolute;left:-9999px;top:0;width:0;height:0;overflow:hidden';
        const text = document.createElementNS(svgNs, 'text');
        text.setAttribute('class', `resource-name ${small ? 'text-xs' : 'text-sm'}`);
        text.textContent = resource.name;
        if (resource.subtitle) {
          const tspan = document.createElementNS(svgNs, 'tspan');
          tspan.setAttribute('class', 'resource-subtitle');
          tspan.setAttribute('dx', '6');
          tspan.textContent = resource.subtitle;
          text.append(tspan);
        }
        svg.append(text);
        document.body.append(svg);
        // getComputedTextLength() leaves out the tspan's dx gap, so the end of the text is measured instead.
        const width = text.getBBox().x + text.getBBox().width;
        svg.remove();
        return width > 0 ? width : resource.name.length * 8;
      };

export function layout(
  diagram: Diagram,
  perspectiveId: string,
  visibleIds?: Set<string>,
  orderHint?: OrderHint
): Promise<LaidOut> {
  elk ??= createWorkerLayoutEngine(workerUrl);
  return layoutWithEngine(elk, diagram, perspectiveId, visibleIds, orderHint, measureTitle);
}
