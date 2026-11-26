<script lang="ts">
  import { Tween } from 'svelte/motion';
  import { fade } from 'svelte/transition';
  import type { PlacedEdge, Point } from './layout';
  import { motion } from './motion';

  type Props = {
    edge: PlacedEdge;
    idPrefix?: string;
    dimmed?: boolean;
    // Fading out: the relation is no longer part of the layout.
    leaving?: boolean;
    onHover: (id: string | null) => void;
  };

  let { edge, idPrefix, dimmed = false, leaving = false, onHover }: Props = $props();
  const instanceId = $props.id();

  function encodeId(value: string): string {
    return Array.from(value, (char) => char.codePointAt(0)!.toString(16)).join('-');
  }

  const baseId = $derived(`relation-${encodeId(idPrefix ?? instanceId)}-edge-${encodeId(edge.id)}`);
  const pathId = $derived(`${baseId}-path`);
  const startMarkerId = $derived(`${baseId}-start`);
  const endMarkerId = $derived(`${baseId}-end`);

  function curvePath([start, c1, c2, end]: Point[]): string {
    return `M ${start.x} ${start.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${end.x} ${end.y}`;
  }

  const tween = Tween.of(() => edge.points, motion);
  const points = $derived(tween.current);
  const dimOpacity = Tween.of(() => (leaving ? 0 : dimmed ? 0.3 : 1), motion);
  const opacity = $derived(dimOpacity.current);
  const pathData = $derived(curvePath(points));
  // Text on a right-to-left path reads upside down, so label a reversed copy instead.
  const reversed = $derived(points[3].x < points[0].x);
  const labelPathId = $derived(`${baseId}-label`);
  const labelPathData = $derived(curvePath([...points].reverse()));
  const label = $derived(
    edge.relation.label && edge.relation.description && !edge.relation.label.endsWith('*')
      ? `${edge.relation.label}*`
      : edge.relation.label
  );
  const hasStartMarker = $derived(
    edge.relation.arrowDirection === 'backward' || edge.relation.arrowDirection === 'bidirectional'
  );
  const hasEndMarker = $derived(
    edge.relation.arrowDirection === 'forward' || edge.relation.arrowDirection === 'bidirectional'
  );
</script>

<g class="relation" opacity={opacity} pointer-events={leaving ? 'none' : undefined} transition:fade={motion}>
  <defs>
    <marker
      id={startMarkerId}
      markerWidth="8"
      markerHeight="8"
      refX="7"
      refY="4"
      orient="auto-start-reverse"
    >
      <path d="M 1 1 L 7 4 L 1 7" fill="none" stroke={edge.relation.color} />
    </marker>
    <marker id={endMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M 1 1 L 7 4 L 1 7" fill="none" stroke={edge.relation.color} />
    </marker>
  </defs>
  <path
    id={pathId}
    data-testid="relation-visible-path"
    d={pathData}
    fill="none"
    stroke={edge.relation.color}
    marker-start={hasStartMarker ? `url(#${startMarkerId})` : undefined}
    marker-end={hasEndMarker ? `url(#${endMarkerId})` : undefined}
  />
  <path
    class="cursor-pointer"
    data-testid="relation-hit-area"
    role="button"
    tabindex="0"
    aria-label={edge.relation.label ?? 'Relation'}
    d={pathData}
    fill="none"
    stroke="transparent"
    stroke-width="16"
    onpointerenter={() => onHover(edge.id)}
    onpointerleave={() => onHover(null)}
    onfocus={() => onHover(edge.id)}
    onblur={() => onHover(null)}
  />
  {#if label}
    {#if reversed}
      <path id={labelPathId} d={labelPathData} fill="none" stroke="none" pointer-events="none" />
    {/if}
    <text class="fill-gray-500 text-xs" dy="-4" dx={reversed ? '-8' : undefined} pointer-events="none">
      <textPath
        href={`#${reversed ? labelPathId : pathId}`}
        startOffset={reversed ? '100%' : '8'}
        text-anchor={reversed ? 'end' : 'start'}
      >
        {label}
      </textPath>
    </text>
  {/if}
</g>
