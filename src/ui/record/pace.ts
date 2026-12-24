/** Time in a recording. It stands still during a pause, so every file of a recording has the same pauses. */
export class Clock {
  /** Stretches that are recorded: from and to on the wall, in ms, and where they begin in the recording, in seconds. */
  private parts: { from: number; to: number; at: number }[] = [];
  get on() { return this.parts.at(-1)?.to === Infinity; }
  go(now: number) { if (!this.on) this.parts.push({ from: now, to: Infinity, at: this.length(now) }); }
  hold(now: number) { const p = this.parts.at(-1); if (p && this.on) p.to = Math.max(p.from, now); }
  /** Seconds recorded so far. */
  length(now: number) { const p = this.parts.at(-1); return p ? p.at + Math.max(0, Math.min(now, p.to) - p.from) / 1000 : 0; }
  /** Where a moment is in the recording, or null when nothing was recorded then. Sound arrives a little late, so this also knows the moments before the last pause. */
  at(wall: number): number | null { const p = this.parts.findLast(p => p.from <= wall); return p && wall < p.to ? p.at + (wall - p.from) / 1000 : null; }
}

/**
 * From the clock of a device to the one on the wall. Sound arrives a little after it was heard, and sometimes much later, so the shortest way counts.
 * Only the last second or two, though: devices often give wrong times when they start.
 */
export class Offset {
  private best = Infinity;
  private before = Infinity;
  private since = 0;
  /** When something was heard that has the time `own` and came at `now`, all in ms. */
  at(own: number, now: number) { if (now - this.since > 1000) { this.before = this.best; this.best = Infinity; this.since = now; } this.best = Math.min(this.best, now - own); return own + Math.min(this.best, this.before); }
}

/**
 * Gives every picture its place. A video shows a fixed number of pictures a second, but no camera is exactly on time.
 * Taking the newest one at every tick would show some twice and lose others, which looks like stutter.
 * So a new picture takes the next free place, as long as that is not more than one place off.
 */
export class Places {
  /** The first place that is still free. */
  next = 0;
  readonly rate: number;
  constructor(rate: number) { this.rate = rate; }
  /** A new picture came. `repeat` is how many places the one before it still has to fill. Faster cameras lose the pictures that have no place. */
  take(t: number) { const s = t * this.rate; return { repeat: Math.max(0, Math.ceil(s - 1 - this.next)), use: this.next <= s + 1 }; }
  /** Nothing new came, as on a screen where nothing moves: how many places the last picture has to fill. */
  late(t: number) { return Math.max(0, Math.ceil(t * this.rate - 2 - this.next)); }
  /** How many are missing at the end. */
  rest(t: number) { return Math.max(0, Math.round(t * this.rate) - this.next); }
}

/** Keeps sound in one piece. The clock of a microphone runs a little faster or slower than the one of the computer, and some sources send nothing while they are silent. */
export class Tape {
  /** Samples so far. */
  length = 0;
  readonly rate: number;
  constructor(rate: number) { this.rate = rate; }
  /** Sound for the moment `t` came: how much silence goes in front of it, or how much of it has to go. A small difference waits for a moment where nobody hears the correction. */
  fit(t: number, quiet: boolean) { const off = Math.round(t * this.rate) - this.length, far = Math.abs(off) > this.rate * (!this.length ? 0 : quiet ? 0.015 : 0.1); return { pad: far && off > 0 ? off : 0, skip: far && off < 0 ? -off : 0 }; }
  /** How much silence to add when nothing came for a while. */
  late(t: number) { return t * this.rate - this.length > this.rate ? Math.round((t - 0.5) * this.rate) - this.length : 0; }
  rest(t: number) { return Math.max(0, Math.round(t * this.rate) - this.length); }
}
