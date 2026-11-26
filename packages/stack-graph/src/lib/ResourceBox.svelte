<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Tween } from 'svelte/motion';
  import { fade } from 'svelte/transition';
  import { motion } from './motion';
  import type { PlacedNode } from './layout';

  type Props = {
    placed: PlacedNode;
    focused?: boolean;
    dimmed?: boolean;
    // Fading out: the resource is no longer part of the layout.
    leaving?: boolean;
    layer?: 'all' | 'background' | 'foreground';
    onSelect: (id: string) => void;
    onHover: (id: string | null) => void;
    // Renders `node.icon` itself (e.g. an icon-set name) instead of loading it as an image URL.
    icon?: Snippet<[string]>;
  };

  let {
    placed,
    focused = false,
    dimmed = false,
    leaving = false,
    layer = 'all',
    onSelect,
    onHover,
    icon
  }: Props = $props();

  let showIcon = $state(true);

  const isContainer = $derived(placed.node.children.length > 0);
  // Default-styled containers follow the style guide: top-level panels, nested dashed groups.
  const treatment = $derived(
    placed.node.style !== 'default'
      ? placed.node.style
      : !isContainer
        ? 'solid'
        : placed.node.parentId
          ? 'group'
          : 'panel'
  );
  const hasIcon = $derived(showIcon && !!placed.node.icon);
  const tween = Tween.of(
    () => ({ x: placed.x, y: placed.y, width: placed.width, height: placed.height }),
    motion
  );
  const box = $derived(tween.current);
  const dimOpacity = Tween.of(() => (leaving ? 0 : dimmed ? 0.3 : 1), motion);
  const opacity = $derived(dimOpacity.current);
  const hasGroupChild = $derived(placed.node.children.some((child) => child.children.length > 0));
  // Everything below is laid out relative to the box origin, which a single group transform
  // moves, so a position tween costs one DOM write per frame instead of one per child.
  const primaryX = $derived(placed.node.style === 'plural' ? 4 : 0);
  const primaryY = $derived(placed.node.style === 'plural' ? 4 : 0);
  const middleY = $derived(primaryY + box.height / 2);
  const fill = $derived(
    layer === 'foreground' || treatment === 'outline' || treatment === 'group'
      ? 'none'
      : placed.node.backgroundColor
  );
  const stroke = $derived(
    treatment === 'group'
      ? undefined
      : layer === 'background' || ['flat', 'solid', 'panel'].includes(treatment)
        ? 'none'
        : placed.node.color
  );
  const dash = $derived(treatment === 'dashed' ? '6 4' : treatment === 'group' ? '3 3' : undefined);
  const shadowed = $derived(layer !== 'foreground' && (treatment === 'solid' || treatment === 'panel'));

  function select(): void {
    onSelect(placed.id);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      select();
    }
  }
</script>

<g
  class:focused
  class:dimmed
  class:plural={placed.node.style === 'plural'}
  class:cursor-pointer={!isContainer}
  class:cursor-default={isContainer}
  opacity={opacity}
  data-treatment={treatment}
  role="button"
  tabindex={layer === 'background' || leaving ? undefined : 0}
  aria-hidden={layer === 'background' || leaving ? true : undefined}
  pointer-events={leaving ? 'none' : undefined}
  aria-label={placed.node.name}
  aria-pressed={layer === 'background' ? undefined : focused}
  onclick={select}
  onkeydown={keydown}
  onpointerenter={() => onHover(placed.id)}
  onpointerleave={() => onHover(null)}
  onfocus={() => onHover(placed.id)}
  onblur={() => onHover(null)}
  transition:fade={motion}
>
  <g transform={`translate(${box.x} ${box.y})`}>
  {#if placed.node.style === 'plural'}
    <rect
      class="resource-back"
      x="0"
      y="0"
      width={box.width}
      height={box.height}
      fill={layer === 'foreground' ? 'none' : placed.node.backgroundColor}
      stroke={layer === 'background' ? 'none' : placed.node.color}
      pointer-events={layer === 'foreground' ? 'stroke' : undefined}
    />
  {/if}
  <rect
    class:resource-box={true}
    class:dashed={treatment === 'dashed'}
    class:outline={treatment === 'outline'}
    class:flat={treatment === 'flat'}
    class:stroke-gray-300={treatment === 'group' && layer !== 'background'}
    class:drop-shadow-sm={shadowed}
    x={primaryX}
    y={primaryY}
    width={box.width}
    height={box.height}
    {fill}
    {stroke}
    pointer-events={layer === 'foreground' ? 'stroke' : 'all'}
    stroke-dasharray={dash}
  />
  {#if layer !== 'background'}
    {#if isContainer}
      {#if hasIcon}
        {#if icon}
          <svg x={primaryX + 8} y={primaryY + 7} width="14" height="14">
            {@render icon(placed.node.icon!)}
          </svg>
        {:else}
          <image
            href={placed.node.icon}
            x={primaryX + 8}
            y={primaryY + 7}
            width="14"
            height="14"
            onerror={() => showIcon = false}
          />
        {/if}
      {/if}
      <text
        class={`resource-name ${hasGroupChild ? 'text-xs' : 'text-sm'}`}
        x={primaryX + (hasIcon ? 26 : 8)}
        y={primaryY + 18}
        fill={placed.node.color}
      >
        {placed.node.name}
        {#if placed.node.subtitle}
          <tspan class="resource-subtitle fill-gray-500" dx="6">{placed.node.subtitle}</tspan>
        {/if}
      </text>
    {:else}
      {#if hasIcon}
        {#if icon}
          <svg x={primaryX + 10} y={middleY - 10} width="20" height="20">
            {@render icon(placed.node.icon!)}
          </svg>
        {:else}
          <image
            href={placed.node.icon}
            x={primaryX + 10}
            y={middleY - 10}
            width="20"
            height="20"
            onerror={() => showIcon = false}
          />
        {/if}
      {/if}
      <text
        class="resource-name text-sm"
        x={primaryX + box.width / 2}
        y={placed.node.subtitle ? middleY - 4 : middleY + 5}
        text-anchor="middle"
        fill={placed.node.color}
      >
        {placed.node.name}
      </text>
      {#if placed.node.subtitle}
        <text
          class="resource-subtitle text-xs"
          x={primaryX + box.width / 2}
          y={middleY + 14}
          text-anchor="middle"
          fill={placed.node.color}
        >
          {placed.node.subtitle}
        </text>
      {/if}
    {/if}
  {/if}
  </g>
</g>
