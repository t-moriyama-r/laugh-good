import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

const NEUTRAL = 0.05;
const SMILE = 0.8;
const face = (page: Page, score: number | null) => page.evaluate((s) => void (window.__score = s), score);
const photos = ['raccoon', 'cat', 'coffee'].map((n) => `public/samples/${n}.jpg`);

type Probe = { __tracks: MediaStreamTrack[]; __slow?: Promise<void>; __rtc: number };

/** 判定を手で動かせるようにし、開いたカメラを数える */
async function open(page: Page): Promise<void> {
  await page.addInitScript((s) => {
    window.__score = s;
    const w = window as unknown as Probe;
    w.__tracks = [];
    w.__rtc = 0;
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(target, args) {
        w.__rtc++;
        return Reflect.construct(target, args) as object;
      },
    });
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    media.getUserMedia = async (c) => {
      const stream = await original(c);
      w.__tracks.push(...stream.getTracks());
      await w.__slow;
      return stream;
    };
  }, NEUTRAL);
  await page.goto('/');
}
const begin = (page: Page) => page.getByRole('button', { name: 'カメラを使って始める' }).click();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const photo = (page: Page) => page.getByAltText('投稿の写真');
const liveTracks = (page: Page) =>
  page.evaluate(() => (window as unknown as Probe).__tracks.filter((t) => t.readyState === 'live').length);
const opened = (page: Page) => page.evaluate(() => (window as unknown as Probe).__tracks.length);

/** 次にカメラを開くとき、離すまで待たせる */
const slowCamera = (page: Page) => page.evaluate(() => {
  const w = window as unknown as Probe & { __release: () => void };
  w.__slow = new Promise((r) => (w.__release = r));
});
const releaseCamera = (page: Page) => page.evaluate(() => (window as unknown as { __release: () => void }).__release());
const leave = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});
const comeBack = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
});

/** こらえて次へ進み、感覚を答える */
async function resist(page: Page, feeling = '笑ってない'): Promise<void> {
  await expect(button(page, '次へ')).toBeEnabled();
  await page.waitForTimeout(400); // 見ている時間
  await button(page, '次へ').click();
  await button(page, feeling).click();
}

test('笑ったら負け、送るかを選び、こらえたら次へ進んで、結果が出る', async ({ page }) => {
  await open(page);
  await begin(page);
  await expect(page.locator('#message')).toContainText('真顔を覚えています');
  await expect(photo(page)).toHaveCount(0);
  await expect(photo(page)).toBeVisible();

  await face(page, SMILE);
  await expect(page.getByText('笑ったら負け', { exact: true })).toBeVisible();
  await expect(page.locator('#goods')).toHaveText('1');
  await expect(page.locator('#replay')).toBeVisible();
  await button(page, 'この顔を送る').click();
  await button(page, '笑った').click();

  // 笑ったままでは、次の投稿は出ない
  await expect(page.locator('#message')).toContainText('真顔に戻ると');
  await expect(photo(page)).toHaveCount(0);
  await face(page, NEUTRAL);
  await resist(page);
  await expect(page.locator('#streak')).toHaveText('1');
  await resist(page, 'ニヤッとした');

  await expect(page.getByRole('heading', { name: '結果' })).toBeVisible();
  await expect(page.locator('#lines tr').nth(0)).toContainText('67%');
  await expect(page.locator('#lines tr').nth(1)).toContainText('3枚で1枚');
  await expect(page.locator('#lines tr').nth(2)).toContainText('100%');
  await expect(page.locator('#lines')).not.toContainText('届');
  await expect(page.locator('#verdict')).toContainText('参考の値');
  await expect(page.getByLabel('結果の文字')).toHaveValue(
    /1,P,1,L,1,0\.75,[\d.]+,0\.05,100\n2,P,0,N,0,0\.00,[\d.]+,0\.05,100\n3,P,0,G,0,0\.00,[\d.]+,0\.05,100$/);

  // はじめに戻っても、結果は見直せる
  await button(page, 'はじめに戻る').click();
  await button(page, '前の結果を見る').click();
  await expect(page.getByLabel('結果の文字')).toHaveValue(/1,P,1,L,1/);
});

test('録画中の表示は、録画している間だけ出る', async ({ page }) => {
  await open(page);
  await begin(page);
  const badge = page.locator('#rec');
  await expect(photo(page)).toBeVisible();
  await expect(badge).toBeVisible();
  await face(page, SMILE);
  // 笑った後の少しの間も録画しているので、出たまま。再生が始まったら消える
  await expect(button(page, 'この顔を送る')).toBeVisible();
  await expect(badge).toBeVisible();
  await expect(page.locator('#replay')).toBeVisible();
  await expect(badge).toBeHidden();
});

test('続けて2回押しても、次のボタンを押したことにならない', async ({ page }) => {
  await open(page);
  await begin(page);
  await expect(button(page, '次へ')).toBeEnabled();
  const box = (await button(page, '次へ').boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect(button(page, 'ニヤッとした')).toBeEnabled();
  await expect(page.locator('#count')).toHaveText('1 / 3');
});

test('表示できない写真は飛ばし、見た枚数に入れない', async ({ page }) => {
  await open(page);
  await page.locator('#files').setInputFiles([
    { name: 'a.heic', mimeType: 'image/heic', buffer: Buffer.from('x') },
    { name: 'b.mov', mimeType: 'video/quicktime', buffer: Buffer.from('x') },
    { name: 'd.mp4', mimeType: 'video/mp4', buffer: readFileSync('tests/fixtures/sound-only.mp4') }, // 音だけ読める
    photos[0]!,
  ].map((f) => (typeof f === 'string' ? { name: 'c.jpg', mimeType: 'image/jpeg', buffer: readFileSync(f) } : f)));
  await begin(page);
  await resist(page);
  await expect(page.getByLabel('結果の文字')).toHaveValue(/見た枚数: 1\(表示できず飛ばした 3\)/);
});

test('真顔でも笑って見える人は、自分の合図で始められる', async ({ page }) => {
  await open(page);
  await page.evaluate(() => void (window.__score = 0.55));
  await begin(page);
  await expect(page.locator('#message')).toContainText('真顔に戻ると');
  await expect(button(page, 'これが真顔なので始める')).toBeHidden();
  await button(page, 'これが真顔なので始める').click({ timeout: 20_000 });
  await expect(photo(page)).toBeVisible();
  await expect(button(page, '次へ')).toBeEnabled();
  await page.waitForTimeout(600);
  await expect(page.locator('#goods')).toHaveText('0');
  await face(page, 0.95);
  await expect(page.locator('#goods')).toHaveText('1');
});

test.describe('カメラの止め忘れが無い', () => {
  test('画面を離れると止まり、戻って続けられる', async ({ page }) => {
    await open(page);
    await begin(page);
    await expect(photo(page)).toBeVisible();
    expect(await liveTracks(page)).toBe(1);
    await leave(page);
    expect(await liveTracks(page)).toBe(0);
    await expect(photo(page)).toHaveCount(0);
    await expect(page.locator('#rec')).toBeHidden();
    await comeBack(page);
    await button(page, 'カメラを使って続ける').click();
    await expect(photo(page)).toBeVisible();
    await expect(page.locator('#count')).toHaveText('1 / 3');
    await button(page, '終える').click();
    expect(await liveTracks(page)).toBe(0);
    await expect(page.getByRole('heading', { name: 'にらめっこの試作' })).toBeVisible();
  });

  test('始める途中で画面を離れたら、開いてもすぐ止める', async ({ page }) => {
    await open(page);
    await slowCamera(page);
    await begin(page);
    await expect.poll(() => opened(page)).toBe(1);
    await leave(page);
    await releaseCamera(page);
    await expect.poll(() => liveTracks(page)).toBe(0);
    await comeBack(page);
    await expect(page.getByRole('alert')).toContainText('画面を離れたので');
    await begin(page);
    await expect(photo(page)).toBeVisible();
  });

  test('続ける途中で終えたら、開いてもすぐ止める', async ({ page }) => {
    await open(page);
    await begin(page);
    await resist(page);
    await leave(page);
    await comeBack(page);
    await slowCamera(page);
    await button(page, 'カメラを使って続ける').click();
    await expect.poll(() => opened(page)).toBe(2);
    await button(page, '終える').click();
    await releaseCamera(page);
    await expect(page.getByRole('heading', { name: '結果' })).toBeVisible();
    await expect.poll(() => liveTracks(page)).toBe(0);
  });

  test('ほかのアプリにカメラを取られたら、止めて知らせる', async ({ page }) => {
    await open(page);
    await begin(page);
    await expect(photo(page)).toBeVisible();
    await page.evaluate(() => (window as unknown as Probe).__tracks[0]!.dispatchEvent(new Event('ended')));
    await expect(page.locator('#message')).toHaveText('カメラを止めました。');
    expect(await liveTracks(page)).toBe(0);
  });

  test('カメラを断られたら、理由を出してやり直せる', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
    });
    await page.goto('/');
    await begin(page);
    await expect(page.getByRole('alert')).toContainText('カメラを許可してから');
    await expect(page.getByRole('button', { name: 'カメラを使って始める' })).toBeEnabled();
  });
});

test('外の住所への通信は、ページの決まりでも断る', async ({ page }) => {
  await page.goto('/');
  const blocked = await page.evaluate(() => fetch('https://example.com/', { method: 'POST', body: 'x', mode: 'no-cors' }).then(() => 'sent', () => 'blocked'));
  expect(blocked).toBe('blocked');
});
