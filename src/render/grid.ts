/** World-space grid coverage for the current orthographic viewport, in diagram px. */
export function gridSpanForView(width: number, height: number, zoom: number, elevation: number) {
  // The projected ground is shorter in a tilted camera. Leave a margin so
  // panning and camera easing cannot reveal the finite edge of the helper.
  const groundScale = Math.max(.35, Math.sin(elevation));
  const needed = Math.max(width, height) * 2.5 / Math.max(.08, zoom) / groundScale;
  // Power-of-two bands avoid rebuilding GPU geometry on every wheel event.
  return 4000 * 2 ** Math.max(0, Math.ceil(Math.log2(needed / 4000)));
}
