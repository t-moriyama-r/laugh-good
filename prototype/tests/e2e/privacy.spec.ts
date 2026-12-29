import { expect, type Page, test } from '@playwright/test';

// 本物の判定の部品で最後まで通し、映像も写真も、外にも端末にも残らないことを見る。
// 許すものを並べ、それ以外の通信が1つでもあれば失敗にする
const allowed = [
  /^\/$/,
  /^\/assets\/[\w-]+\.(js|css)$/,
  /^\/pack\/manifest\.json$/,
  /^\/lib\/(vision_wasm_internal\.(js|wasm)|face_landmarker\.task)$/,
];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('映像も写真も、外に出ず、端末にも残らない @smile', async ({ page, context, baseURL }) => {
  const seen: string[] = [];
  context.on('request', (r) => {
    if (!/^(blob|data):/.test(r.url())) seen.push(`${r.method()} ${r.url()} ${r.postDataBuffer()?.length ?? 0}`);
  });
  page.on('websocket', (w) => seen.push(`WS ${w.url()}`));
  await page.addInitScript(() => {
    const w = window as unknown as { __rtc: number; __canvases: HTMLCanvasElement[] };
    w.__rtc = 0;
    w.__canvases = [];
    const create = document.createElement.bind(document);
    document.createElement = ((name: string, options?: ElementCreationOptions) => {
      const el = create(name, options);
      if (el instanceof HTMLCanvasElement) w.__canvases.push(el);
      return el;
    }) as typeof document.createElement;
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(target, args) {
        w.__rtc++;
        return Reflect.construct(target, args) as object;
      },
    });
  });
  await page.goto('/');
  await page.locator('#files').setInputFiles(['public/samples/cat.jpg', 'tests/fixtures/post.webm', 'public/samples/coffee.jpg']);
  await button(page, 'カメラを使って始める').click();

  // 写真で笑い、送る
  await button(page, 'この顔を送る').click({ timeout: 60_000 });
  await button(page, '笑った').click();
  // 動画を見る。笑っても、こらえてもよい
  await expect(page.getByLabel('投稿の動画')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(500);
  // 途中で画面を離れて、続ける
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
  await button(page, 'カメラを使って続ける').click();
  await button(page, '次へ').or(button(page, '送らずに次へ')).and(page.locator(':enabled')).click({ timeout: 30_000 });
  await button(page, '笑ってない').click();
  await button(page, '終える').click();
  // 録画に使ったものが、すべて消えている(判定の部品が使うものは大きさが違う)
  const frames = await page.evaluate(() => {
    const all = (window as unknown as { __canvases: HTMLCanvasElement[] }).__canvases.filter((c) => c.width === 240 && c.height === 320);
    const dirty = all.filter((c) => c.getContext('2d')!.getImageData(0, 0, 240, 320).data.some((v) => v !== 0));
    return { all: all.length, dirty: dirty.length };
  });
  expect(frames.all).toBeGreaterThan(10);
  expect(frames.dirty).toBe(0);
  await button(page, '結果をコピー').click();
  const result = await page.getByLabel('結果の文字').inputValue();
  await button(page, 'はじめに戻る').click();

  const left = await page.evaluate(async () => {
    const files: string[] = [];
    const root = (await navigator.storage.getDirectory()) as unknown as { keys(): AsyncIterable<string> };
    for await (const name of root.keys()) files.push(name);
    return {
      local: localStorage.length,
      session: sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      caches: (await caches.keys()).length,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      cookie: document.cookie,
      files,
      rtc: (window as unknown as { __rtc: number }).__rtc,
    };
  });
  await page.goto('about:blank');

  const unexpected = seen.filter((line) => {
    const [method, url, body] = line.split(' ');
    return method !== 'GET' || body !== '0' || !url!.startsWith(baseURL!) || !allowed.some((a) => a.test(url!.slice(baseURL!.length)));
  });
  expect(unexpected).toEqual([]);
  expect(seen.length).toBeGreaterThan(5);
  expect(left).toEqual({ local: 0, session: 0, databases: 0, caches: 0, workers: 0, cookie: '', files: [], rtc: 0 });
  expect(result).not.toMatch(/cat|coffee|post|jpg|webm/);
});
