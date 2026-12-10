/** Local input state: a wheel burst must not repeatedly lift a 3D block or
 * switch from table scrolling to canvas zoom when its projected face moves. */
export class WheelGesture {
  private lastAt = -Infinity;
  private x = 0;
  private y = 0;
  private mode = '';
  private blocked = false;
  private target: string | null | undefined;
  static readonly quietMs = 180;
  get suppressHoverLift() { return this.blocked; }
  get scrollTarget() { return this.target; }
  noteWheel(x: number, y: number, now: number, mode: string) {
    const fresh = now - this.lastAt > WheelGesture.quietMs || mode !== this.mode || Math.hypot(x - this.x, y - this.y) > 4;
    if (fresh) this.target = undefined;
    this.lastAt = now; this.x = x; this.y = y; this.mode = mode;
    this.blocked = true;
    return fresh;
  }
  notePointerMove(x: number, y: number, now: number) {
    // Synthetic/near-stationary pointer moves from scrolling or projection
    // changes must not re-arm the lift. A new intentional hover does.
    if (this.blocked && now - this.lastAt > WheelGesture.quietMs && Math.hypot(x - this.x, y - this.y) > 2) {
      this.blocked = false; this.target = undefined;
    }
  }
  setScrollTarget(id: string | null) { this.target = id; }
  reset() { this.lastAt = -Infinity; this.blocked = false; this.target = undefined; this.mode = ''; }
}
