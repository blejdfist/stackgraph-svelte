import { describe, expect, it } from 'vitest';
import { withLeaving } from '../src/lib/leaving';
import type { LaidOut, PlacedNode } from '../src/lib/layout';

const placed = (id: string, parentId: string | undefined, x: number, y: number, w: number, h: number) =>
  ({ id, node: { parentId }, x, y, width: w, height: h }) as unknown as PlacedNode;

describe('withLeaving', () => {
  it('keeps a removed node inside its resized group, flagged leaving', () => {
    const previous = {
      nodes: [placed('g', undefined, 0, 0, 200, 100), placed('a', 'g', 100, 50, 100, 50)],
      edges: []
    } as unknown as LaidOut;
    const next = { nodes: [placed('g', undefined, 10, 0, 100, 100)], edges: [] } as unknown as LaidOut;
    const result = withLeaving(previous, next);
    const a = result.nodes.find((n) => n.id === 'a')!;
    expect(a.leaving).toBe(true);
    expect([a.x, a.y, a.width, a.height]).toEqual([60, 50, 50, 50]);
  });

  it('returns the next layout untouched when nothing leaves', () => {
    const layout = { nodes: [placed('g', undefined, 0, 0, 1, 1)], edges: [] } as unknown as LaidOut;
    expect(withLeaving(layout, layout)).toBe(layout);
  });
});
