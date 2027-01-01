/**
 * Watches two things apart: how long the game itself thinks, and how long the picture takes to be drawn.
 * Each has its own ladder, because drawing less never helps a game that thinks too long. One slow frame means nothing:
 * only lateness that lasts counts, and as soon as it is over the steps are taken back.
 */
export class Lane {
  /** How many steps of work are given up, 0 to most. */ step = 0;
  private late = 0; private calm = 0; private since = 1e9; private wait = 3;
  constructor(readonly most: number) {}
  /** dt: seconds this frame counts for. Returns whether the step changed. */
  feed(dt: number, late: boolean, easy: boolean) {
    const was = this.step; this.since += dt; if (this.since > 30) this.wait = 3;
    this.late = late ? this.late + dt : Math.max(0, this.late - dt * 0.5); this.calm = late ? Math.max(0, this.calm - dt * 1.5) : easy ? this.calm + dt : this.calm;
    if (this.late > 0.6) { this.late = this.calm = 0; if (this.step < this.most) { if (this.since < 4) this.wait = Math.min(24, this.wait * 2); this.step++; } } // taken back too early: wait longer next time
    else if (this.calm > this.wait && this.step) { this.calm = this.late = 0; this.since = 0; this.step--; }
    return this.step !== was;
  }
}
export class Pace {
  readonly cpu = new Lane(4); readonly gpu = new Lane(3); private before = 0;
  /** raw: seconds since the last frame. cpu: milliseconds the game and the drawing calls took. target: milliseconds there are for a frame. */
  feed(raw: number, cpu: number, target: number) {
    // The gap reported now belongs to the frame before. A freeze of half a second is one late frame, not half a second of them
    const dt = Math.min(raw, 0.05), busy = Math.max(cpu, this.before), slow = raw * 1000 > target * 1.12; this.before = cpu;
    const a = this.cpu.feed(dt, cpu > target * 0.9, cpu < target * 0.75), b = this.gpu.feed(dt, slow && busy < target * 0.7, !slow); return a || b;
  }
}
