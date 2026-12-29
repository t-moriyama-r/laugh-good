// 笑いの判定に使う部品を public/lib に用意する。アプリは外から何も読み込まない
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const lib = new URL('../public/lib/', import.meta.url);
const wasm = new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url);
const model = {
  url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
};
const matches = (data) => createHash('sha256').update(data).digest('hex') === model.sha256;

await mkdir(lib, { recursive: true });
for (const name of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  await copyFile(new URL(name, wasm), new URL(name, lib));
}

const file = new URL('face_landmarker.task', lib);
const saved = await readFile(file).catch(() => null);
if (!saved || !matches(saved)) {
  const res = await fetch(model.url);
  if (!res.ok) throw new Error(`判定の部品を取れなかった: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!matches(data)) throw new Error('判定の部品の中身が、確かめたものと違う');
  await writeFile(file, data);
}
