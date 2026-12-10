/** Keep the diagnostics readout at its old top-right position whenever possible.
 *  Positions are relative to the stage, not the viewport. The HUD never receives
 *  pointer events; when editing controls occupy both corners, hide it until free.
 *  Invoked only while FPS is enabled, after the interaction controller updates. */
export function placeFpsOverlay(meter: HTMLElement, stage: HTMLElement): void {
  const bounds = stage.getBoundingClientRect();
  const width = meter.offsetWidth, height = meter.offsetHeight;
  const y = bounds.top + 52;
  const right = bounds.right - 12 - width, left = bounds.left + 32;
  const inside = (x: number) => width > 0 && height > 0 && x >= bounds.left + 32 && x + width <= bounds.right - 12 && y + height <= bounds.bottom;
  let rightFree = inside(right), leftFree = inside(left);
  // The handle layer itself spans the whole stage; inspect its actual controls.
  // Use the same gap on each side, so a control cannot touch the readout border.
  if (rightFree || leftFree) {
    const controls = stage.querySelectorAll<HTMLElement>('.handles > .h, .stb, .lgrip, .tip, .pg-lock-note, .camera-view-picker, .minimap, .db-stage-bar, .sbar');
    for (const control of controls) {
      const r = control.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom + 4 <= y || r.top - 4 >= y + height) continue;
      const clear = (x: number) => r.right + 4 <= x || r.left - 4 >= x + width;
      rightFree = rightFree && clear(right);
      leftFree = leftFree && clear(left);
      if (!rightFree && !leftFree) break;
    }
  }
  const position = rightFree ? 'right' : leftFree ? 'left' : 'hidden';
  if (meter.dataset.position !== position) meter.dataset.position = position;
}
