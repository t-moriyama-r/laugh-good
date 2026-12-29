import './style.css';
import { createDetector, type Detector } from './detector';
import { defaults, Judge } from './judge';
import { bundled, fromFiles, release, type Post } from './posts';
import { Replay } from './replay';
import { type Entry, type Feeling, passLine, report, summarize } from './session';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const camera = $<HTMLVideoElement>('camera');
const replayView = $<HTMLCanvasElement>('replay');

const SAMPLE_MS = 100;
const VIDEO_LIMIT_S = 15;
/** 笑った後も少し撮ってから見せる */
const TAIL_MS = 900;

type Step = 'watch' | 'send' | 'feel' | 'pause';

let posts: Post[] = [];
let sample = true;
let detector: Detector | null = null;
let stream: MediaStream | null = null;
let judge = new Judge();
const replay = new Replay();
let entries: Entry[] = [];
let index = 0;
let step: Step = 'watch';
let streak = 0;
let detected = false;
let sent = false;
let watchFrom = 0;
let watched = 0;
let startedAt = 0;
let lastSample = 0;
let tail = 0;
let costs: number[] = [];
let batteryFrom: number | null = null;

const say = (text: string) => {
  if ($('message').textContent !== text) $('message').textContent = text;
};
const show = (id: 'start' | 'play' | 'result') => {
  for (const s of ['start', 'play', 'result']) $(s).hidden = s !== id;
};
const setStep = (next: Step) => {
  step = next;
  for (const [id, s] of [['on-watch', 'watch'], ['on-send', 'send'], ['on-feel', 'feel'], ['on-pause', 'pause']] as const) {
    $(id).hidden = s !== next;
  }
};
const battery = async (): Promise<number | null> => {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
  return nav.getBattery ? nav.getBattery().then((b) => b.level, () => null) : null;
};

function describeSet(): void {
  $('set').textContent = sample
    ? `見本の写真が${posts.length}枚あります。笑えるかを試すには、自分の写真や動画を${passLine.posts}枚まで選んでください。`
    : `${posts.length}枚を見ます。`;
  $<HTMLButtonElement>('go').disabled = posts.length === 0;
}

function problem(text: string): void {
  $('problem').textContent = text;
  $('problem').hidden = text === '';
}

function stopCamera(): void {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  camera.srcObject = null;
}

/** カメラと判定の部品を用意する。だめなら、理由を書いて false */
async function openCamera(tell: (text: string) => void): Promise<boolean> {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
  } catch (e) {
    tell(e instanceof DOMException && e.name === 'NotFoundError'
      ? 'カメラが見つかりませんでした。'
      : 'カメラを使えませんでした。ブラウザの設定でカメラを許可してから、もう一度押してください。');
    return false;
  }
  try {
    if (!detector) tell('判定の部品（約15MB）を読み込んでいます。');
    detector ??= await createDetector();
    camera.srcObject = stream;
    await camera.play();
  } catch (e) {
    console.error(e);
    stopCamera();
    tell('判定の部品を読み込めませんでした。通信を確かめて、もう一度押してください。');
    return false;
  }
  return true;
}

async function start(): Promise<void> {
  const go = $<HTMLButtonElement>('go');
  go.disabled = true;
  problem('');
  const ok = await openCamera(problem);
  go.disabled = false;
  if (!ok) return;
  problem('');
  judge = new Judge();
  entries = [];
  costs = [];
  index = 0;
  streak = 0;
  startedAt = performance.now();
  batteryFrom = await battery();
  show('play');
  open();
  requestAnimationFrame(tick);
}

/** いまの番号の投稿を出す */
function open(): void {
  detected = false;
  sent = false;
  watchFrom = 0;
  watched = 0;
  clearTimeout(tail);
  replay.clear(replayView);
  replayView.hidden = true;
  $('play').classList.remove('smiled');
  $('lost').hidden = true;
  $('count').textContent = `${index + 1} / ${posts.length}`;
  counts();
  // 真顔に戻るまでは、次の投稿を隠しておく
  $('stage').replaceChildren();
  $<HTMLButtonElement>('next').disabled = true;
  if (posts[index]!.kind === 'photo') new Image().src = posts[index]!.src;
  setStep('watch');
  judge.next();
}

function counts(): void {
  $('goods').textContent = String(entries.filter((e) => e.detected).length + (detected ? 1 : 0));
  $('streak').textContent = String(streak);
}

function reveal(): void {
  const post = posts[index]!;
  if (post.kind === 'photo') {
    const img = new Image();
    img.alt = '投稿の写真';
    img.src = post.src;
    $('stage').replaceChildren(img);
  } else {
    const v = document.createElement('video');
    v.playsInline = true;
    v.src = post.src;
    v.addEventListener('timeupdate', () => v.currentTime >= VIDEO_LIMIT_S && v.pause());
    $('stage').replaceChildren(v);
    v.play().catch(() => {
      v.muted = true;
      return v.play();
    }).catch(() => v.setAttribute('controls', ''));
  }
  watchFrom = performance.now();
  $<HTMLButtonElement>('next').disabled = false;
  say('');
}

function tick(now: number): void {
  if (!stream) return;
  requestAnimationFrame(tick);
  if (now - lastSample < SAMPLE_MS || camera.readyState < 2) return;
  lastSample = now;
  if (step === 'watch' || tail) replay.capture(camera, now);
  if (step !== 'watch' || !detector) return;

  const from = performance.now();
  const score = detector.score(camera, now);
  costs.push(performance.now() - from);

  $('level').style.width = `${(score ?? 0) * 100}%`;
  const event = judge.feed(now, score);
  if (event === 'calibrated') $('line').style.left = `${Math.min(98, (judge.baseline + defaults.threshold) * 100)}%`;
  if (event === 'ready') reveal();
  if (event === 'smile') return smiled();
  if (score === null) say('顔が見えません。正面を向いて、明るい場所で見てください。');
  else if (judge.phase === 'calibrating') say('真顔を覚えています。そのまま2秒待ってください。');
  else if (judge.phase === 'settling') say('真顔に戻ると、次が出ます。');
  else say('');
}

const elapsed = () => (watchFrom ? (performance.now() - watchFrom) / 1000 : 0);

function smiled(): void {
  detected = true;
  watched = elapsed();
  streak = 0;
  counts();
  $('stage').querySelector('video')?.pause();
  $('play').classList.add('smiled');
  $('lost').hidden = false;
  say('笑った顔を投稿者に送りますか？');
  setStep('send');
  tail = window.setTimeout(() => {
    tail = 0;
    replayView.hidden = false;
    replay.play(replayView);
  }, TAIL_MS);
}

function ask(): void {
  $('stage').querySelector('video')?.pause();
  $('lost').hidden = true;
  say('自分では、笑ったと思いますか？');
  setStep('feel');
}

function pass(): void {
  if (step !== 'watch' || judge.phase !== 'watching') return;
  watched = elapsed();
  streak++;
  counts();
  ask();
}

function answer(feeling: Feeling): void {
  entries.push({ kind: posts[index]!.kind, detected, feeling, sent, peak: Math.max(0, judge.peak), seconds: watched });
  index++;
  if (index < posts.length) open();
  else void finish();
}

/** 画面を離れたら、カメラを止める */
function pause(): void {
  if (!stream || $('play').hidden) return;
  stopCamera();
  $('stage').querySelector('video')?.pause();
  if (step === 'watch') {
    judge.recalibrate();
    $('stage').replaceChildren();
    replay.clear(replayView);
  }
  say('カメラを止めました。');
  resumeTo = step === 'pause' ? resumeTo : step;
  setStep('pause');
}
let resumeTo: Step = 'watch';

async function resume(): Promise<void> {
  const b = $<HTMLButtonElement>('resume');
  b.disabled = true;
  const ok = await openCamera(say);
  b.disabled = false;
  if (!ok) return;
  if (resumeTo === 'watch') open();
  else if (resumeTo === 'send') {
    say('笑った顔を投稿者に送りますか？');
    setStep('send');
  } else ask();
  requestAnimationFrame(tick);
}

async function finish(): Promise<void> {
  stopCamera();
  clearTimeout(tail);
  tail = 0;
  replay.clear(replayView);
  $('stage').replaceChildren();
  if (!entries.length) {
    show('start');
    return;
  }
  const to = await battery();
  const s = summarize(entries);
  const cost = [...costs].sort((a, b) => a - b)[Math.floor(costs.length / 2)] ?? null;
  const ua = navigator.userAgent;
  const text = report(entries, {
    device: /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : 'パソコン',
    minutes: (performance.now() - startedAt) / 60000,
    detectMs: cost,
    battery: batteryFrom === null || to === null ? null : Math.max(0, batteryFrom - to),
  });

  const all = s.passed.agreement && s.passed.goods && s.passed.send;
  $('verdict').textContent = !s.enough
    ? `${s.posts}枚だけなので参考の値です。合格かどうかは${passLine.posts}枚で見ます。`
    : all ? '3つとも線を超えました。' : '線に届かないものがあります。';
  const pct = (x: number | null) => (x === null ? 'まだない' : `${Math.round(x * 100)}%`);
  rows('lines', [
    ['判定と感覚が合う割合', '80%以上', pct(s.agreement), s.passed.agreement],
    ['Good!が付いた枚数', '30枚で3枚以上', `${s.posts}枚で${s.goods}枚`, s.passed.goods],
    ['笑って顔を送る割合', '10%以上', pct(s.sendRate), s.passed.send],
  ]);
  rows('cross', ([['laughed', '笑った'], ['grinned', 'ニヤッとした'], ['none', '笑ってない']] as const).map(
    ([k, name]) => [name, `${s.table.detected[k]}枚`, `${s.table.missed[k]}枚`]));
  $<HTMLTextAreaElement>('report').value = text;
  $('copy').textContent = '結果をコピー';
  show('result');
}

/** 表の行を作る。最後が真偽なら、線を超えたかを色と文字で足す */
function rows(id: string, data: readonly (readonly (string | boolean)[])[]): void {
  $(id).replaceChildren(...data.map((cells) => {
    const tr = document.createElement('tr');
    cells.forEach((c, i) => {
      if (typeof c === 'boolean') {
        const td = tr.lastElementChild!;
        td.className = c ? 'ok' : 'ng';
        td.append(c ? '（届いた）' : '（届かない）');
        return;
      }
      const el = document.createElement(i ? 'td' : 'th');
      el.textContent = c;
      tr.append(el);
    });
    return tr;
  }));
}

$('go').addEventListener('click', () => void start());
$('next').addEventListener('click', pass);
$('skip').addEventListener('click', ask);
$('send').addEventListener('click', () => {
  sent = true;
  ask();
});
$('on-feel').addEventListener('click', (e) => {
  const feeling = (e.target as HTMLElement).dataset.feel as Feeling | undefined;
  if (feeling && step === 'feel') answer(feeling);
});
$('resume').addEventListener('click', () => void resume());
$('quit').addEventListener('click', () => void finish());
$('again').addEventListener('click', () => show('start'));
$('copy').addEventListener('click', async () => {
  const box = $<HTMLTextAreaElement>('report');
  try {
    await navigator.clipboard.writeText(box.value);
    $('copy').textContent = 'コピーしました';
  } catch {
    box.select();
    $('copy').textContent = '文字を選びました。長押しでコピーしてください';
  }
});
$<HTMLInputElement>('files').addEventListener('change', (e) => {
  const chosen = fromFiles([...((e.target as HTMLInputElement).files ?? [])]);
  if (!chosen.length) return;
  release(posts);
  posts = chosen;
  sample = false;
  describeSet();
});

let touchFrom = 0;
$('play').addEventListener('touchstart', (e) => (touchFrom = e.touches[0]!.clientY), { passive: true });
$('play').addEventListener('touchend', (e) => {
  if (touchFrom - e.changedTouches[0]!.clientY > 60) pass();
}, { passive: true });

document.addEventListener('visibilitychange', () => document.hidden && pause());
addEventListener('pagehide', pause);

void bundled().then((b) => {
  if (posts.length) return;
  ({ posts, sample } = b);
  describeSet();
});
