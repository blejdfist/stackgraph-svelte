// @vitest-environment jsdom
import { render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { expect, it, vi } from 'vitest';
import ResourceBox from '../src/lib/ResourceBox.svelte';
import type { PlacedNode } from '../src/lib/layout';

const placed: PlacedNode = {
  id: 'fn',
  node: {
    id: 'fn', sourceId: 'fn', path: 'fn', name: 'Fn', color: '#111', backgroundColor: '#eee',
    style: 'default', icon: 'logos:aws-lambda', children: []
  },
  x: 0, y: 0, width: 160, height: 80
};

it('renders icons through the icon snippet instead of an image URL', () => {
  const icon = createRawSnippet((name: () => string) => ({
    render: () => `<circle data-icon="${name()}"></circle>`
  }));
  const { container } = render(ResourceBox, { placed, icon, onSelect: vi.fn(), onHover: vi.fn() });

  expect(container.querySelector('image')).toBeNull();
  expect(container.querySelector('svg[width="20"] [data-icon="logos:aws-lambda"]')).not.toBeNull();
});
