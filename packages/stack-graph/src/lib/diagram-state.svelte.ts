import { Tween } from 'svelte/motion';
import { layout } from './default-engine';
import { withLeaving } from './leaving';
import type { LaidOut, OrderHint } from './layout';
import { motion } from './motion';
import type { Diagram as DiagramModel, Problem } from './model';
import { parse } from './parse';
import { nodesInPerspective, reachable } from './reach';

type ViewBox = { x: number; y: number; width: number; height: number };

function emptyDiagram(): DiagramModel {
  return { resources: [], perspectives: [], byId: new Map() };
}

// `minWidth` keeps the scale of a wider earlier view: the smaller layout is centred instead of zoomed in.
function viewBoxFor(result: LaidOut | null, minWidth = 0): ViewBox {
  if (!result) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const width = Math.max(result.width + 48, minWidth);
  return { x: -24 - (width - result.width - 48) / 2, y: -24, width, height: result.height + 48 };
}

// Accessors for the host-bindable props the component owns, so this class can read and
// update them without owning the `$bindable` declarations itself.
export interface DiagramStateIO {
  yaml: () => string | undefined;
  suppliedDiagram: () => DiagramModel | undefined;
  perspectiveId: { get: () => string | undefined; set: (value: string | undefined) => void };
  selectedResourceId: { set: (value: string | null) => void };
  selectedRelationId: { set: (value: string | null) => void };
  focusedId: { get: () => string | null; set: (value: string | null) => void };
}

// Owns parsing, perspective/focus/hover selection, and async layout orchestration for
// StackGraph.svelte, so the component itself stays a thin binding/render layer.
export class DiagramState {
  #io: DiagramStateIO;

  focusHistory = $state<(string | null)[]>([]);
  hoveredResourceId = $state<string | null>(null);
  activeResourceId = $state<string | null>(null);
  activeRelationId = $state<string | null>(null);
  laidOut = $state<LaidOut | null>(null);
  layoutProblems = $state<Problem[]>([]);
  viewBox: Tween<ViewBox>;

  #requestToken = 0;
  #leavingTimer: ReturnType<typeof setTimeout> | undefined;
  #previousPerspectiveId: string | undefined;
  #previousModel: DiagramModel | undefined;
  // The first layout jumps into place; every later one animates from what is on screen.
  #hasLayout = false;
  // ViewBox width of the unfocused perspective, so focusing never changes the text size.
  #unfocusedWidth = 0;
  // Sibling order of the unfocused layout, so focusing keeps resources where they were.
  #unfocusedOrder: OrderHint | undefined;

  parsed = $derived.by(() => (this.#io.suppliedDiagram() ? null : parse(this.#io.yaml() ?? '')));
  model = $derived.by(() => this.#io.suppliedDiagram() ?? this.parsed?.diagram ?? emptyDiagram());
  inputProblems = $derived.by(() => this.parsed?.problems ?? []);
  activePerspective = $derived.by(() => {
    const id = this.#io.perspectiveId.get();
    return this.model.perspectives.find((perspective) => perspective.id === id) ?? this.model.perspectives[0];
  });
  perspectiveNodes = $derived.by(() =>
    this.activePerspective ? nodesInPerspective(this.activePerspective, this.model) : new Set<string>()
  );
  visibleIds = $derived.by(() => {
    const focusedId = this.#io.focusedId.get();
    return this.activePerspective && focusedId
      ? reachable(this.activePerspective, focusedId, this.model)
      : this.perspectiveNodes.size > 0
        ? this.perspectiveNodes
        : undefined;
  });
  hoveredIds = $derived.by(() =>
    this.activePerspective && this.hoveredResourceId
      ? reachable(this.activePerspective, this.hoveredResourceId, this.model)
      : undefined
  );
  problems = $derived.by(() => [...this.inputProblems, ...this.layoutProblems]);
  renderedViewBox = $derived.by(() => {
    const { x, y, width, height } = this.viewBox.current;
    return `${x} ${y} ${width} ${height}`;
  });

  constructor(io: DiagramStateIO) {
    this.#io = io;
    this.viewBox = new Tween(viewBoxFor(null), motion);

    $effect(() => {
      const perspective = this.activePerspective;
      if (perspective && this.#io.perspectiveId.get() !== perspective.id) {
        this.#io.perspectiveId.set(perspective.id);
      }
    });

    $effect(() => {
      this.#io.selectedResourceId.set(this.activeResourceId);
      this.#io.selectedRelationId.set(this.activeRelationId);
    });

    $effect(() => {
      const currentModel = this.model;
      const activeId = this.activePerspective?.id;
      if (this.#previousModel !== currentModel || this.#previousPerspectiveId !== activeId) {
        this.#io.focusedId.set(null);
        this.focusHistory = [];
        this.hoveredResourceId = null;
        this.activeResourceId = null;
        this.activeRelationId = null;
      }
      this.#previousModel = currentModel;
      this.#previousPerspectiveId = activeId;
    });

    $effect(() => {
      const currentModel = this.model;
      const perspective = this.activePerspective;
      const visible = this.visibleIds;
      const focused = this.#io.focusedId.get() !== null;
      const token = ++this.#requestToken;
      this.layoutProblems = [];

      if (!perspective) {
        this.laidOut = null;
        this.#hasLayout = false;
        void this.viewBox.set(viewBoxFor(null), { duration: 0 });
        return;
      }

      const orderHint = focused ? this.#unfocusedOrder : undefined;
      void Promise.resolve().then(() => layout(currentModel, perspective.id, visible, orderHint)).then(
        (result) => {
          if (token !== this.#requestToken) {
            return;
          }
          this.#showWithLeaving(result);
          if (!focused) {
            this.#unfocusedWidth = result.width + 48;
            this.#unfocusedOrder = new Map(result.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
          }
          void this.viewBox.set(viewBoxFor(result, this.#unfocusedWidth), this.#hasLayout ? undefined : { duration: 0 });
          this.#hasLayout = true;
        },
        (reason: unknown) => {
          if (token !== this.#requestToken) {
            return;
          }
          const message = reason instanceof Error ? reason.message : String(reason);
          this.laidOut = null;
          this.layoutProblems = [{ severity: 'error', message: `Layout failed: ${message}` }];
        }
      );
    });
  }

  // Resources that dropped out fade where they were, carried along by their group, and are
  // removed once faded.
  #showWithLeaving(result: LaidOut): void {
    clearTimeout(this.#leavingTimer);
    const shown = withLeaving(this.laidOut, result);
    this.laidOut = shown;
    if (shown !== result) {
      this.#leavingTimer = setTimeout(() => {
        if (this.laidOut === shown) {
          this.laidOut = result;
        }
      }, motion.duration);
    }
  }

  // Focusing a container is not supported yet: clicking or hovering one neither focuses nor dims.
  isContainer = (id: string): boolean => {
    return (this.model.byId.get(id)?.children.length ?? 0) > 0;
  };

  selectResource = (id: string): void => {
    if (this.isContainer(id)) {
      return;
    }
    // Re-clicking the focused node keeps it; stepping out is the Back button's job.
    const focusedId = this.#io.focusedId.get();
    if (focusedId !== id) {
      this.focusHistory.push(focusedId);
      this.#io.focusedId.set(id);
    }
    this.hoveredResourceId = null;
    this.activeResourceId = id;
    this.activeRelationId = null;
  };

  hoverResource = (id: string | null): void => {
    this.hoveredResourceId = id && !this.isContainer(id) ? id : null;
    if (id) {
      this.activeResourceId = id;
      this.activeRelationId = null;
    }
  };

  hoverRelation = (id: string | null): void => {
    if (id) {
      this.hoveredResourceId = null;
      this.activeResourceId = null;
      this.activeRelationId = id;
    }
  };

  goBack = (): void => {
    this.#io.focusedId.set(this.focusHistory.pop() ?? null);
  };

  // Clicking empty canvas steps back exactly one level, same as the Back button, instead of
  // jumping straight to the top: the two gestures used to disagree about what "back" means.
  clearFocus = (): void => {
    this.goBack();
    this.hoveredResourceId = null;
    this.activeResourceId = null;
    this.activeRelationId = null;
  };
}
