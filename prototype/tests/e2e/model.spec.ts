import { expect, type Page, test } from '@playwright/test';

// 本物の判定の部品に、図形で描いた顔を見せる(人の顔はリポジトリに入れない)。絵は scripts/draw-face.py で作る。
// どの映像を流すかは、playwright.config.ts が題名の @ で決める
const start = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'カメラを使って始める' }).click();
};
const photo = (page: Page) => page.getByAltText('投稿の写真');
const lost = (page: Page) => page.getByText('笑ったら負け', { exact: true });

test('顔が無ければ知らせる', async ({ page }) => {
  await start(page);
  await expect(page.locator('#message')).toContainText('顔が見えません', { timeout: 45_000 });
});

test('真顔のまま8秒見ても、Good!は付かない @neutral', async ({ page }) => {
  await start(page);
  await expect(photo(page)).toBeVisible({ timeout: 45_000 });
  await page.waitForTimeout(8000);
  await expect(lost(page)).toBeHidden();
  await expect(page.locator('#goods')).toHaveText('0');
  await expect(page.locator('#message')).toHaveText('');
});

test('真顔から笑うと、Good!が付く @smile', async ({ page }) => {
  await start(page);
  await expect(photo(page)).toBeVisible({ timeout: 45_000 });
  await expect(lost(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#goods')).toHaveText('1');
});
