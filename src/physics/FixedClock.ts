export const FIXED_DT = 1 / 60

/** Keep the fractional step across long frames, but never accumulate catch-up debt. */
export class FixedClock {
  private remainder = 0

  get alpha() { return this.remainder / FIXED_DT }

  advance(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return 0
    this.remainder += Math.min(.1, dt)
    const available = Math.floor((this.remainder + 1e-10) / FIXED_DT)
    const ticks = Math.min(4, available)
    // A stalled tab is allowed four catch-up steps. Drop any additional whole
    // ticks so the interpolation fraction remains in [0, 1) and never
    // extrapolates a render pose beyond the latest physics state.
    this.remainder = available > ticks
      ? this.remainder - Math.floor(this.remainder / FIXED_DT) * FIXED_DT
      : Math.max(0, this.remainder - ticks * FIXED_DT)
    return ticks
  }

  reset() { this.remainder = 0 }
}
