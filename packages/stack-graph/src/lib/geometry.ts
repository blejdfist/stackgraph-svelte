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

// Cubic Bézier `[start, c1, c2, end]` between the facing sides of two final boxes.
export function curve(from: Box, to: Box, orientation: Orientation): Point[] {
  const flipped = orientation === 'topToBottom';
  const a = flipped ? swapBox(from) : from;
  const b = flipped ? swapBox(to) : to;
  let points: Point[];

  if (!overlaps(a.x, a.width, b.x, b.width)) {
    const forward = b.x >= a.x + a.width;
    const startX = forward ? a.x + a.width : a.x;
    const endX = forward ? b.x : b.x + b.width;
    const [startY, endY] = anchors(a.y, a.height, b.y, b.height);
    const bend = (endX - startX) / 2;
    points = [
      { x: startX, y: startY },
      { x: startX + bend, y: startY },
      { x: endX - bend, y: endY },
      { x: endX, y: endY }
    ];
  } else {
    const down = b.y + b.height / 2 >= a.y + a.height / 2;
    const startY = down ? a.y + a.height : a.y;
    const endY = down ? b.y : b.y + b.height;
    const [startX, endX] = anchors(a.x, a.width, b.x, b.width);
    const bend = (endY - startY) / 2;
    points = [
      { x: startX, y: startY },
      { x: startX, y: startY + bend },
      { x: endX, y: endY - bend },
      { x: endX, y: endY }
    ];
  }

  return flipped ? points.map(swapPoint) : points;
}
