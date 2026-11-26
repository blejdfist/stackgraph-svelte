import type { Orientation } from './model';

export interface Point {
  x: number;
  y: number;
}

export type Box = { x: number; y: number; width: number; height: number };

const swapBox = ({ x, y, width, height }: Box): Box => ({ x: y, y: x, width: height, height: width });
const swapPoint = ({ x, y }: Point): Point => ({ x: y, y: x });

function overlaps(start1: number, length1: number, start2: number, length2: number): boolean {
  return Math.max(start1, start2) < Math.min(start1 + length1, start2 + length2);
}

// Both ends meet mid-way along a shared range (a straight edge), otherwise each side's centre.
function anchors(start1: number, length1: number, start2: number, length2: number): [number, number] {
  const low = Math.max(start1, start2);
  const high = Math.min(start1 + length1, start2 + length2);
  if (low < high) {
    return [(low + high) / 2, (low + high) / 2];
  }
  return [start1 + length1 / 2, start2 + length2 / 2];
}

// Where an edge leaves and enters, in the leftToRight frame: `horizontal` edges join the facing
// left/right sides (anchors are y values), the others join top and bottom (anchors are x values).
type Plan = {
  horizontal: boolean;
  start: number;
  end: number;
  startSide: string;
  endSide: string;
  anchors: [number, number];
};

function plan(a: Box, b: Box): Plan {
  if (!overlaps(a.x, a.width, b.x, b.width)) {
    const forward = b.x >= a.x + a.width;
    return {
      horizontal: true,
      start: forward ? a.x + a.width : a.x,
      end: forward ? b.x : b.x + b.width,
      startSide: forward ? 'right' : 'left',
      endSide: forward ? 'left' : 'right',
      anchors: anchors(a.y, a.height, b.y, b.height)
    };
  }
  const down = b.y + b.height / 2 >= a.y + a.height / 2;
  return {
    horizontal: false,
    start: down ? a.y + a.height : a.y,
    end: down ? b.y : b.y + b.height,
    startSide: down ? 'bottom' : 'top',
    endSide: down ? 'top' : 'bottom',
    anchors: anchors(a.x, a.width, b.x, b.width)
  };
}

// Cubic Bézier `[start, c1, c2, end]` between the facing sides, leaving and entering at `anchors`.
function bezier({ horizontal, start, end }: Plan, [from, to]: [number, number]): Point[] {
  const bend = (end - start) / 2;
  return horizontal
    ? [
        { x: start, y: from },
        { x: start + bend, y: from },
        { x: end - bend, y: to },
        { x: end, y: to }
      ]
    : [
        { x: from, y: start },
        { x: from, y: start + bend },
        { x: to, y: end - bend },
        { x: to, y: end }
      ];
}

// Cubic Bézier `[start, c1, c2, end]` between the facing sides of two final boxes.
export function curve(from: Box, to: Box, orientation: Orientation): Point[] {
  return curves([{ id: '', from: { id: 'from', box: from }, to: { id: 'to', box: to } }], orientation)[0];
}

export type Endpoint = { id: string; box: Box };
export type CurveRequest = { id: string; from: Endpoint; to: Endpoint };

const SIDE_MARGIN = 10;
const MIN_SLOT_GAP = 16;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

// Positions for the edges attached to one side, in order along it. Each edge gets as close to
// its preferred position as possible, at least a gap away from its neighbours and off the corners.
function resolveSlots(preferred: number[], low: number, length: number): number[] {
  const margin = Math.min(SIDE_MARGIN, length / 4);
  const first = low + margin;
  const last = low + length - margin;
  const gap = preferred.length > 1 ? Math.min(MIN_SLOT_GAP, (last - first) / (preferred.length - 1)) : 0;
  const slots = preferred.map((value) => clamp(value, first, last));
  for (let index = 1; index < slots.length; index += 1) {
    slots[index] = Math.max(slots[index], slots[index - 1] + gap);
  }
  for (let index = slots.length - 2; index >= 0; index -= 1) {
    slots[index] = Math.min(slots[index], slots[index + 1] - gap);
  }
  return slots;
}

// Curves for several edges at once. Edges sharing one side of a box are spread out along it,
// ordered by where their other end sits so they do not cross each other. An edge whose two
// boxes overlap along the side axis is drawn straight whenever the spreading leaves room.
export function curves(requests: CurveRequest[], orientation: Orientation): Point[][] {
  const flipped = orientation === 'topToBottom';
  const boxOf = ({ box }: Endpoint): Box => (flipped ? swapBox(box) : box);
  const plans = requests.map(({ from, to }) => plan(boxOf(from), boxOf(to)));

  type Attachment = { edge: number; end: 0 | 1; other: number };
  const sides = new Map<string, { low: number; length: number; attached: Attachment[] }>();
  // Where the two boxes overlap along the axis the anchors slide on, if they do.
  const shared = requests.map(({ from, to }, edge): [number, number] | undefined => {
    const [a, b] = [boxOf(from), boxOf(to)];
    const [low, high] = plans[edge].horizontal
      ? [Math.max(a.y, b.y), Math.min(a.y + a.height, b.y + b.height)]
      : [Math.max(a.x, b.x), Math.min(a.x + a.width, b.x + b.width)];
    return low < high ? [low, high] : undefined;
  });

  requests.forEach((request, edge) => {
    const { horizontal, startSide, endSide } = plans[edge];
    ([[request.from, request.to, startSide, 0], [request.to, request.from, endSide, 1]] as const).forEach(
      ([own, other, side, end]) => {
        const box = boxOf(own);
        const far = boxOf(other);
        const key = `${own.id}:${side}`;
        const entry = sides.get(key) ?? {
          low: horizontal ? box.y : box.x,
          length: horizontal ? box.height : box.width,
          attached: []
        };
        entry.attached.push({
          edge,
          end,
          other: horizontal ? far.y + far.height / 2 : far.x + far.width / 2
        });
        sides.set(key, entry);
      }
    );
  });

  const order = (a: Attachment, b: Attachment): number =>
    a.other - b.other || requests[a.edge].id.localeCompare(requests[b.edge].id);

  // First an even spread on every side, so each edge knows where it would naturally attach.
  const even = plans.map(({ anchors: pair }) => [...pair] as [number, number]);
  for (const { low, length, attached } of sides.values()) {
    if (attached.length > 1) {
      attached.sort(order).forEach(({ edge, end }, index) => {
        even[edge][end] = low + (length * (index + 1)) / (attached.length + 1);
      });
    }
  }

  // Then both ends of an edge that can run straight prefer one shared position inside the overlap.
  const slots = even.map((pair) => [...pair] as [number, number]);
  const preferred = even.map(([start, end], edge): [number, number] => {
    const overlap = shared[edge];
    if (!overlap) {
      return [start, end];
    }
    const [low, high] = overlap;
    const margin = Math.min(SIDE_MARGIN, (high - low) / 4);
    const straight = clamp((start + end) / 2, low + margin, high - margin);
    return [straight, straight];
  });
  for (const { low, length, attached } of sides.values()) {
    attached.sort(order);
    resolveSlots(
      attached.map(({ edge, end }) => preferred[edge][end]),
      low,
      length
    ).forEach((position, index) => {
      slots[attached[index].edge][attached[index].end] = position;
    });
  }

  return plans.map((edgePlan, edge) => {
    const points = bezier(edgePlan, slots[edge]);
    return flipped ? points.map(swapPoint) : points;
  });
}
