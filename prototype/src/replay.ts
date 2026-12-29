// 笑った前後の3秒。メモリの中だけに持ち、次の投稿へ進むときに消す
const WIDTH = 240;
const HEIGHT = 320;
const KEEP_MS = 3000;
const STEP_MS = 120;

export class Replay {
  private frames: { t: number; image: HTMLCanvasElement }[] = [];
  private timer = 0;

  capture(video: HTMLVideoElement, t: number): void {
    const last = this.frames.at(-1);
    if (last && t - last.t < STEP_MS) return;
    const image = document.createElement('canvas');
    image.width = WIDTH;
    image.height = HEIGHT;
    const w = Math.min(video.videoWidth, (video.videoHeight * WIDTH) / HEIGHT);
    const h = (w * HEIGHT) / WIDTH;
    const x = image.getContext('2d')!;
    x.translate(WIDTH, 0);
    x.scale(-1, 1);
    x.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, WIDTH, HEIGHT);
    this.frames.push({ t, image });
    while (this.frames[0] && t - this.frames[0].t > KEEP_MS) this.frames.shift();
  }

  play(canvas: HTMLCanvasElement): void {
    clearInterval(this.timer);
    const x = canvas.getContext('2d')!;
    let i = 0;
    this.timer = window.setInterval(() => {
      const f = this.frames[i++ % (this.frames.length || 1)];
      if (f) x.drawImage(f.image, 0, 0, canvas.width, canvas.height);
    }, STEP_MS);
  }

  clear(canvas?: HTMLCanvasElement): void {
    clearInterval(this.timer);
    this.frames = [];
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }
}
