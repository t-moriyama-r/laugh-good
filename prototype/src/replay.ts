// 笑った前後の3秒。メモリの中だけに持ち、次の投稿へ進むときに消す
const WIDTH = 240;
const HEIGHT = 320;
const KEEP_MS = 3000;
/** 使い回す枚数。毎回作ると、iPhoneのブラウザの上限に当たることがある */
const FRAMES = 30;
const LOOP_GAP_MS = 400;

interface Frame {
  t: number;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
}

export class Replay {
  private readonly pool: Frame[] = [];
  private frames: Frame[] = [];
  private timer = 0;

  capture(video: HTMLVideoElement, t: number): void {
    while (this.frames[0] && t - this.frames[0].t > KEEP_MS) this.pool.push(this.frames.shift()!);
    const frame = this.pool.pop() ?? (this.frames.length < FRAMES ? this.create() : this.frames.shift());
    if (!frame) return;
    const w = Math.min(video.videoWidth, (video.videoHeight * WIDTH) / HEIGHT);
    const h = (w * HEIGHT) / WIDTH;
    frame.t = t;
    frame.context.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, WIDTH, HEIGHT);
    this.frames.push(frame);
  }

  /** 撮ったときと同じ速さで、くり返し見せる */
  play(canvas: HTMLCanvasElement): void {
    clearTimeout(this.timer);
    const x = canvas.getContext('2d');
    if (!x) return;
    const step = (i: number) => {
      const f = this.frames[i];
      if (!f) return;
      x.drawImage(f.canvas, 0, 0, canvas.width, canvas.height);
      const next = this.frames[i + 1];
      this.timer = window.setTimeout(() => step(next ? i + 1 : 0), next ? next.t - f.t : LOOP_GAP_MS);
    };
    step(0);
  }

  clear(canvas: HTMLCanvasElement): void {
    clearTimeout(this.timer);
    this.pool.push(...this.frames);
    this.frames = [];
    // 3秒を過ぎて使い回しに戻したものにも、映像が残っている
    for (const f of this.pool) f.context.clearRect(0, 0, WIDTH, HEIGHT);
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }

  private create(): Frame | undefined {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.translate(WIDTH, 0);
    context.scale(-1, 1);
    return { t: 0, canvas, context };
  }
}
