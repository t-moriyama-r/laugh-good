import { expect, type Page, test } from '@playwright/test';

const NEUTRAL = 0.05;
const SMILE = 0.8;
const face = (page: Page, score: number | null) => page.evaluate((s) => void (window.__score = s), score);
const photos = ['raccoon', 'cat', 'coffee'].map((n) => `public/samples/${n}.jpg`);

async function begin(page: Page): Promise<void> {
  await page.addInitScript((s) => {
    window.__score = s;
    const media = navigator.mediaDevices;
    const original = media.getUserMedia.bind(media);
    const tracks: MediaStreamTrack[] = [];
    Object.assign(window, { __tracks: tracks });
    media.getUserMedia = async (c) => {
      const stream = await original(c);
      tracks.push(...stream.getTracks());
      return stream;
    };
  }, NEUTRAL);
  await page.goto('/');
  await page.getByRole('button', { name: 'カメラを使って始める' }).click();
}
const liveTracks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.filter((t) => t.readyState === 'live').length);
const next = (page: Page) => page.getByRole('button', { name: '次へ', exact: true });
const photo = (page: Page) => page.getByAltText('投稿の写真');

/** 真顔のまま次へ進み、感覚を答える */
async function hold(page: Page, feeling = '笑ってない'): Promise<void> {
  await expect(photo(page)).toBeVisible();
  await next(page).click();
  await page.getByRole('button', { name: feeling, exact: true }).click();
}

test('笑ったら負け、送るかを選び、こらえたら次へ進んで、結果が出る', async ({ page }) => {
  await begin(page);
  await expect(page.locator('#message')).toContainText('真顔を覚えています');
  await expect(photo(page)).toHaveCount(0);
  await expect(photo(page)).toBeVisible();

  await face(page, SMILE);
  await expect(page.getByText('笑ったら負け', { exact: true })).toBeVisible();
  await expect(page.locator('#goods')).toHaveText('1');
  await expect(page.locator('#replay')).toBeVisible();
  await page.getByRole('button', { name: 'この顔を送る' }).click();
  await page.getByRole('button', { name: '笑った', exact: true }).click();

  // 笑ったままでは、次の投稿は出ない
  await expect(page.locator('#message')).toContainText('真顔に戻ると');
  await expect(photo(page)).toHaveCount(0);
  await face(page, NEUTRAL);
  await hold(page);
  await expect(page.locator('#streak')).toHaveText('1');
  await hold(page, 'ニヤッとした');

  await expect(page.getByRole('heading', { name: '結果' })).toBeVisible();
  await expect(page.locator('#lines tr').nth(0)).toContainText('67%（届かない）');
  await expect(page.locator('#lines tr').nth(1)).toContainText('3枚で1枚（届いた）');
  await expect(page.locator('#lines tr').nth(2)).toContainText('100%（届いた）');
  await expect(page.locator('#verdict')).toContainText('参考の値');
  await expect(page.getByLabel('結果の文字')).toHaveValue(/1,P,1,L,1,0\.75,[\d.]+\n2,P,0,N,0,0\.00,[\d.]+\n3,P,0,G,0,0\.00,[\d.]+$/);
});

test('録画も写真も外に出ない。送るを押しても出ない', async ({ page, baseURL }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('blob:') && !r.url().startsWith('data:')) requests.push(`${r.method()} ${r.url()}`);
  });
  const sockets: string[] = [];
  page.on('websocket', (w) => sockets.push(w.url()));
  await page.goto('/');
  await page.locator('#files').setInputFiles(photos.slice(0, 2));
  await expect(page.locator('#set')).toHaveText('2枚を見ます。');
  await page.evaluate((s) => void (window.__score = s), NEUTRAL);
  await page.getByRole('button', { name: 'カメラを使って始める' }).click();
  await expect(photo(page)).toBeVisible();
  const before = requests.length;

  await face(page, SMILE);
  await page.getByRole('button', { name: 'この顔を送る' }).click();
  await page.getByRole('button', { name: '笑った', exact: true }).click();
  await face(page, NEUTRAL);
  await hold(page);
  await expect(page.getByRole('heading', { name: '結果' })).toBeVisible();

  expect(requests.slice(before)).toEqual([]);
  expect(requests.filter((r) => !r.startsWith(`GET ${baseURL}/`))).toEqual([]);
  expect(sockets).toEqual([]);
  expect(await page.getByLabel('結果の文字').inputValue()).not.toMatch(/raccoon|cat|jpg/);
  // 端末にも残さない
  expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, document.cookie])).toEqual([0, 0, 0, '']);
});

test('外への通信は、ページの決まりでも断る', async ({ page }) => {
  await page.goto('/');
  const blocked = await page.evaluate(() => fetch('https://example.com/', { method: 'POST', body: 'x', mode: 'no-cors' }).then(() => 'sent', () => 'blocked'));
  expect(blocked).toBe('blocked');
});

test('画面を離れるとカメラが止まり、戻って続けられる', async ({ page }) => {
  await begin(page);
  await expect(photo(page)).toBeVisible();
  expect(await liveTracks(page)).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  });
  expect(await liveTracks(page)).toBe(0);
  await expect(photo(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'カメラを使って続ける' }).click();
  await expect(photo(page)).toBeVisible();
  await expect(page.locator('#count')).toHaveText('1 / 3');
  await page.getByRole('button', { name: '終える' }).click();
  expect(await liveTracks(page)).toBe(0);
  await expect(page.getByRole('heading', { name: 'にらめっこの試作' })).toBeVisible();
});

test('カメラを断られたら、理由を出してやり直せる', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'カメラを使って始める' }).click();
  await expect(page.getByRole('alert')).toContainText('カメラを許可してから');
  await expect(page.getByRole('button', { name: 'カメラを使って始める' })).toBeEnabled();
});
