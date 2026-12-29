// 笑ったかどうかを決める。入力は、時刻と笑顔の強さ(0〜1。顔が見えなければ null)だけ
export type Phase = 'calibrating' | 'settling' | 'watching' | 'smiled';
export type JudgeEvent = 'calibrated' | 'ready' | 'smile';

export interface JudgeOptions {
  /** 真顔からどれだけ上がったら笑いとみなすか */
  threshold: number;
  /** 真顔を覚える時間 */
  calibrateMs: number;
  /** 笑いとみなすまでに、続けて上回る時間 */
  holdMs: number;
  /** 真顔に戻ったとみなすまでの時間 */
  settleMs: number;
  /** 真顔に少し足りないまま落ち着いたとき、いまの顔を真顔として覚え直すまでの時間 */
  settleLimitMs: number;
}

export const defaults: JudgeOptions = {
  threshold: 0.3,
  calibrateMs: 2000,
  holdMs: 250,
  settleMs: 300,
  settleLimitMs: 5000,
};

/** 笑いながら始めた人の基準が高くなりすぎると、その後の笑いを拾えない */
const MAX_BASELINE = 0.35;
/** 顔が見えない間が空いたら、続いていたとはみなさない */
const MAX_GAP_MS = 500;
const MIN_SAMPLES = 3;
/** 1秒続けてこれより低ければ、基準を下げる(高い基準のままだと、その後の笑いを拾えない) */
const DROP = 0.1;

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

export class Judge {
  phase: Phase = 'calibrating';
  baseline = 0;
  /** 真顔からいちばん上がった幅。笑いと決めたら、そこで止める */
  peak = 0;

  private readonly o: JudgeOptions;
  private recent: { t: number; score: number }[] = [];
  private since: number | null = null;
  private count = 0;
  private settleFrom: number | null = null;
  private last: number | null = null;

  constructor(options: Partial<JudgeOptions> = {}) {
    this.o = { ...defaults, ...options };
  }

  /** 次の投稿へ。真顔に戻るまでは判定を始めない(前の笑いを次の投稿に数えないため) */
  next(): void {
    if (this.phase === 'calibrating') return;
    this.phase = 'settling';
    this.peak = 0;
    this.settleFrom = null;
    this.breakRun();
  }

  /** 真顔を覚え直す */
  recalibrate(): void {
    this.phase = 'calibrating';
    this.recent = [];
    this.last = null;
    this.breakRun();
  }

  feed(t: number, score: number | null): JudgeEvent | null {
    if (score === null) return null;
    if (this.last !== null && t - this.last > MAX_GAP_MS) {
      this.breakRun();
      if (this.phase === 'calibrating') this.recent = [];
    }
    this.last = t;
    this.recent.push({ t, score });

    if (this.phase === 'calibrating') {
      if (t - this.recent[0]!.t < this.o.calibrateMs || this.recent.length < MIN_SAMPLES) return null;
      this.learn();
      this.phase = 'settling';
      this.settleFrom = null;
      this.peak = 0;
      return 'calibrated';
    }

    this.recent = this.recent.filter((s) => t - s.t <= 1000);
    if (t - this.recent[0]!.t >= 800 && this.middle() < this.baseline - DROP) this.learn();
    const rise = score - this.baseline;

    if (this.phase === 'settling') {
      this.settleFrom ??= t;
      if (this.held(t, rise < this.o.threshold / 2, this.o.settleMs)) return this.watch();
      // 笑い続けている間は、待っても始めない。覚え直しても次の投稿をすぐ笑いに数えてしまうため
      const settled = this.recent.length >= MIN_SAMPLES && this.middle() < MAX_BASELINE + this.o.threshold / 2;
      if (settled && t - this.settleFrom >= this.o.settleLimitMs) {
        this.learn();
        return this.watch();
      }
      return null;
    }

    if (this.phase === 'watching') {
      this.peak = Math.max(this.peak, rise);
      if (this.held(t, rise > this.o.threshold, this.o.holdMs)) {
        this.phase = 'smiled';
        return 'smile';
      }
    }
    return null;
  }

  private watch(): JudgeEvent {
    this.phase = 'watching';
    this.breakRun();
    return 'ready';
  }

  private learn(): void {
    this.baseline = Math.min(MAX_BASELINE, this.middle());
  }

  private middle(): number {
    return median(this.recent.map((s) => s.score));
  }

  private breakRun(): void {
    this.since = null;
    this.count = 0;
  }

  private held(t: number, on: boolean, ms: number): boolean {
    if (!on) {
      this.breakRun();
      return false;
    }
    this.since ??= t;
    this.count++;
    return t - this.since >= ms && this.count >= MIN_SAMPLES;
  }
}
