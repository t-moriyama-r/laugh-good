import './style.css';
import { createDetector, type Detector } from './detector';
import { defaults, Judge } from './judge';
import { bundled, fromFiles, release, type Post } from './posts';
import { Replay } from './replay';
import { type Entry, type Feeling, passLine, report, summarize } from './session';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const camera = $<HTMLVideoElement>('camera');
const replayView = $<HTMLCanvasElement>('replay');
const goButton = $<HTMLButtonElement>('go');
const nextButton = $<HTMLButtonElement>('next');
const acceptButton = $('accept');

const SAMPLE_MS = 100;
const VIDEO_LIMIT_S = 15;
/** 笑った後も少し撮ってから見せる */
const TAIL_MS = 900;
/** ボタンが入れ替わった直後に押されたものは、前のボタンを押すつもりだったとみなす */
const GUARD_MS = 500;
const LOAD_LIMIT_MS = 15_000;

type Screen = 'start' | 'play' | 'result';
type Step = 'watch' | 'send' | 'feel' | 'pause';

// 投稿と、1回分の記録
let posts: Post[] = [];
let sample = true;
let entries: Entry[] = [];
let index = 0;
let skipped = 0;
let streak = 0;

// カメラと判定
let detector: Detector | null = null;
let preparing: Promise<Detector> | null = null;
let opening = false;
let stream: MediaStream | null = null;
/** カメラを開く、止めるたびに増やす。待っている間に変わっていたら、その続きはしない */
let turn = 0;
let judge = new Judge();
const replay = new Replay();
let lastSample = 0;
let costs: number[] = [];

// いまの投稿
let step: Step = 'watch';
let resumeTo: Exclude<Step, 'pause'> = 'watch';
let loading = false;
let detected = false;
let sent = false;
let watchFrom = 0;
let watched = 0;
let samples = 0;
let faces = 0;
let hint = '';
let tail = 0;
let guard = 0;

// 測るもの
let activeFrom = 0;
let activeMs = 0;
let batteryFrom: number | null = null;

const say = (text: string) => {
  if ($('message').textContent !== text) $('message').textContent = text;
};

/** 入れ替わったボタンを、少しの間だけ押せなくする */
function hold(area: HTMLElement): void {
  clearTimeout(guard);
  const buttons = [...area.querySelectorAll('button')];
  area.classList.add('wait');
  for (const b of buttons) b.disabled = true;
  guard = window.setTimeout(() => {
    area.classList.remove('wait');
    for (const b of buttons) b.disabled = false;
    guard = 0;
  }, GUARD_MS);
}

function show(screen: Screen): void {
  for (const s of ['start', 'play', 'result']) $(s).hidden = s !== screen;
  if (screen !== 'play') $(screen).querySelector('h1')?.focus();
}

function setStep(next: Step): void {
  step = next;
  const areas = { watch: 'on-watch', send: 'on-send', feel: 'on-feel', pause: 'on-pause' };
  for (const [s, id] of Object.entries(areas)) $(id).hidden = s !== next;
  showRecording();
  if (next === 'watch') return;
  hold($(areas[next]));
  $('message').focus({ preventScroll: true });
}

const recording = () => stream !== null && (step === 'watch' || tail !== 0);
function showRecording(): void {
  $('rec').hidden = !recording();
}

async function battery(): Promise<number | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
  // 充電しながらでは、減りが分からない
  return nav.getBattery ? nav.getBattery().then((b) => (b.charging ? null : b.level), () => null) : null;
}

function describeSet(): void {
  $('set').textContent = sample
    ? `見本の写真が${posts.length}枚あります。笑えるかを試すには、自分の写真や動画を${passLine.posts}枚まで選んでください。`
    : `${posts.length}枚を見ます。`;
  goButton.disabled = posts.length === 0 || opening;
}

function problem(text: string): void {
  $('problem').textContent = text;
  $('problem').hidden = text === '';
}

function stopCamera(): void {
  turn++;
  if (stream) activeMs += performance.now() - activeFrom;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  camera.srcObject = null;
  showRecording();
}

/** 判定の部品とカメラを用意する。だめなら理由を伝えて false。待つ間に止められたら、何も残さず false */
async function openCamera(tell: (text: string) => void): Promise<boolean> {
  const mine = ++turn;
  const cancelled = () => mine !== turn || document.hidden;
  try {
    if (!detector) tell('判定の部品（約15MB）を読み込んでいます。');
    preparing ??= createDetector();
    detector = await preparing;
  } catch (e) {
    console.error(e);
    preparing = null;
    if (mine === turn) tell('判定の部品を読み込めませんでした。通信を確かめて、もう一度押してください。');
    return false;
  }
  if (cancelled()) return false;
  tell('カメラを使えるようにしています。');
  let opened: MediaStream;
  try {
    opened = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
  } catch (e) {
    if (mine === turn) {
      tell(e instanceof DOMException && e.name === 'NotFoundError'
        ? 'カメラが見つかりませんでした。'
        : 'カメラを使えませんでした。ブラウザの設定でカメラを許可してから、もう一度押してください。');
    }
    return false;
  }
  const drop = () => opened.getTracks().forEach((t) => t.stop());
  if (cancelled()) {
    drop();
    return false;
  }
  try {
    camera.srcObject = opened;
    await camera.play();
  } catch (e) {
    console.error(e);
    drop();
    if (mine === turn) tell('カメラの映像を出せませんでした。もう一度押してください。');
    return false;
  }
  if (cancelled()) {
    drop();
    return false;
  }
  stream = opened;
  activeFrom = performance.now();
  watchTrack(opened);
  tell('');
  return true;
}

/** 電話や別のアプリにカメラを取られたら、止まった映像で判定を続けない */
function watchTrack(opened: MediaStream): void {
  const track = opened.getVideoTracks()[0];
  const lost = () => stream === opened && pause();
  track?.addEventListener('ended', lost);
  track?.addEventListener('mute', () => setTimeout(() => track.muted && lost(), 1000));
}

async function start(): Promise<void> {
  if (opening) return;
  opening = true;
  const lock = (on: boolean) => {
    for (const id of ['go', 'last', 'files']) $<HTMLButtonElement | HTMLInputElement>(id).disabled = on;
  };
  lock(true);
  problem('');
  activeMs = 0;
  batteryFrom = await battery();
  const ok = await openCamera(problem);
  opening = false;
  lock(false);
  if (!ok) return;
  judge = new Judge();
  entries = [];
  costs = [];
  index = 0;
  skipped = 0;
  streak = 0;
  show('play');
  open();
  requestAnimationFrame(tick);
}

function endTail(): void {
  clearTimeout(tail);
  tail = 0;
  showRecording();
}

/** いまの番号の投稿を出す用意をする。真顔に戻るまでは隠しておく */
function open(): void {
  detected = false;
  sent = false;
  loading = false;
  watchFrom = 0;
  watched = 0;
  samples = 0;
  faces = 0;
  hint = '';
  endTail();
  replay.clear(replayView);
  replayView.hidden = true;
  $('play').classList.remove('smiled');
  $('lost').hidden = true;
  $('count').textContent = `${index + 1} / ${posts.length}`;
  counts();
  $('stage').replaceChildren();
  nextButton.disabled = true;
  nextButton.hidden = false;
  acceptButton.hidden = true;
  if (posts[index]!.kind === 'photo') new Image().src = posts[index]!.src;
  setStep('watch');
  judge.next();
}

function counts(): void {
  $('goods').textContent = String(entries.filter((e) => e.detected).length + (detected ? 1 : 0));
  $('streak').textContent = String(streak);
}

/** 投稿を出す。見えるようになってから、判定と時間を始める */
function reveal(): void {
  const post = posts[index]!;
  const media = post.kind === 'photo' ? new Image() : document.createElement('video');
  loading = true;
  nextButton.hidden = false;
  acceptButton.hidden = true;
  say('読み込んでいます。');
  const current = () => media.isConnected && loading;
  const limit = window.setTimeout(() => failed(), LOAD_LIMIT_MS);
  const ready = () => {
    clearTimeout(limit);
    if (!current()) return;
    // 音だけ読めて、映像を出せない動画がある
    if (media instanceof HTMLVideoElement && !media.videoWidth) return failed();
    loading = false;
    watchFrom = performance.now();
    nextButton.disabled = false;
  };
  const failed = () => {
    clearTimeout(limit);
    if (current()) skip();
  };
  media.addEventListener(post.kind === 'photo' ? 'load' : 'loadeddata', ready, { once: true });
  media.addEventListener('error', failed, { once: true });
  if (media instanceof HTMLImageElement) media.alt = '投稿の写真';
  else {
    media.playsInline = true;
    media.preload = 'auto';
    media.setAttribute('aria-label', '投稿の動画');
    media.addEventListener('timeupdate', () => media.currentTime >= VIDEO_LIMIT_S && media.pause());
  }
  media.src = post.src;
  $('stage').replaceChildren(media);
  if (media instanceof HTMLVideoElement) {
    media.play().catch((e: unknown) => {
      if (!(e instanceof DOMException && e.name === 'NotAllowedError') || !media.isConnected || step !== 'watch') return;
      media.muted = true;
      hint = '画面を押すと、音が出ます。';
      media.play().catch(() => {});
    });
  }
}

/** 表示できない投稿は、見た枚数に入れない */
function skip(): void {
  skipped++;
  advance();
}

function advance(): void {
  index++;
  if (index < posts.length) open();
  else void finish();
}

function tick(now: number): void {
  if (!stream) return;
  requestAnimationFrame(tick);
  if (now - lastSample < SAMPLE_MS || camera.readyState < 2) return;
  lastSample = now;
  if (recording()) replay.capture(camera, now);
  if (step !== 'watch' || loading || !detector) return;

  const from = performance.now();
  const score = detector.score(camera, now);
  costs.push(performance.now() - from);
  if (watchFrom) {
    samples++;
    if (score !== null) faces++;
  }

  $('level').style.width = `${(score ?? 0) * 100}%`;
  const event = judge.feed(now, score);
  $('line').style.left = `${Math.min(98, (judge.baseline + defaults.threshold) * 100)}%`;
  if (event === 'ready') return reveal();
  if (event === 'smile') smiled();
  else if (score === null) say('顔が見えません。正面を向いて、明るい場所で見てください。');
  else if (judge.phase === 'calibrating') say('真顔を覚えています。そのまま2秒待ってください。');
  else if (judge.phase === 'settling') waitForNeutral();
  else say(hint);
}

function waitForNeutral(): void {
  nextButton.hidden = judge.stuck;
  acceptButton.hidden = !judge.stuck;
  say(judge.stuck ? 'まだ笑顔に見えています。真顔のつもりなら、下のボタンで始めてください。' : '真顔に戻ると、次が出ます。');
}

function stopWatching(): void {
  watched = (performance.now() - watchFrom) / 1000;
  $('stage').querySelector('video')?.pause();
}

function askToSend(): void {
  say('笑った顔を投稿者に送りますか？');
  setStep('send');
}

function smiled(): void {
  detected = true;
  stopWatching();
  streak = 0;
  counts();
  $('play').classList.add('smiled');
  $('lost').hidden = false;
  tail = window.setTimeout(() => {
    endTail();
    replayView.hidden = false;
    replay.play(replayView);
  }, TAIL_MS);
  askToSend();
}

function askFeeling(): void {
  $('lost').hidden = true;
  say('自分では、笑ったと思いますか？');
  setStep('feel');
}

/** こらえて次へ */
function pass(): void {
  if (step !== 'watch' || nextButton.disabled || judge.phase !== 'watching') return;
  stopWatching();
  streak++;
  counts();
  askFeeling();
}

function answer(feeling: Feeling): void {
  entries.push({
    kind: posts[index]!.kind,
    detected,
    feeling,
    sent,
    peak: Math.max(0, judge.peak),
    seconds: watched,
    baseline: judge.baseline,
    face: samples ? faces / samples : 0,
  });
  advance();
}

/** 画面を離れたり、カメラを取られたりしたら、カメラを止める */
function pause(): void {
  const playing = !$('play').hidden;
  if (!stream && !(playing && step === 'pause')) {
    // 始める前か、カメラを開いている途中。途中なら、開いてもすぐ止まる
    if (opening) problem('画面を離れたので止めました。もう一度押してください。');
    turn++;
    return;
  }
  stopCamera();
  if (!playing) return;
  $('stage').querySelector('video')?.pause();
  if (step !== 'pause') resumeTo = step;
  if (step === 'watch') {
    judge.recalibrate();
    loading = false;
    $('stage').replaceChildren();
    replay.clear(replayView);
  }
  say('カメラを止めました。');
  setStep('pause');
}

async function resume(): Promise<void> {
  const b = $<HTMLButtonElement>('resume');
  b.disabled = true;
  const ok = await openCamera(say);
  b.disabled = false;
  if (!ok) return;
  if (resumeTo === 'watch') open();
  else if (resumeTo === 'send') askToSend();
  else askFeeling();
  requestAnimationFrame(tick);
}

async function finish(): Promise<void> {
  stopCamera();
  endTail();
  loading = false;
  replay.clear(replayView);
  $('stage').replaceChildren();
  if (!entries.length) {
    if (skipped) problem('選んだ写真や動画を表示できませんでした。別のもので試してください。');
    show('start');
    return;
  }
  const done = entries;
  show('result');
  hold($('result'));
  $('last').hidden = false;
  fill(done, batteryFrom, await battery());
}

function device(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  return /Android/.test(ua) ? 'Android' : 'パソコン';
}

function fill(done: readonly Entry[], from: number | null, to: number | null): void {
  const s = summarize(done);
  const text = report(done, {
    threshold: defaults.threshold,
    skipped,
    device: device(),
    minutes: activeMs / 60_000,
    detectMs: [...costs].sort((a, b) => a - b)[Math.floor(costs.length / 2)] ?? null,
    battery: from === null || to === null ? null : Math.max(0, from - to),
  });

  const all = s.passed.agreement && s.passed.goods && s.passed.send;
  $('verdict').textContent = !s.enough
    ? `${s.posts}枚だけなので参考の値です。合格かどうかは${passLine.posts}枚で見ます。`
    : all ? '3つとも線を超えました。' : '線に届かないものがあります。';
  const pct = (x: number | null) => (x === null ? 'まだない' : `${Math.round(x * 100)}%`);
  const mark = (passed: boolean) => (s.enough ? [passed] : []);
  rows('lines', [
    ['判定と感覚が合う割合', '80%以上', pct(s.agreement), ...mark(s.passed.agreement)],
    ['Good!が付いた枚数', '30枚で3枚以上', `${s.posts}枚で${s.goods}枚`, ...mark(s.passed.goods)],
    ['笑って顔を送る割合', '10%以上', pct(s.sendRate), ...mark(s.passed.send)],
  ]);
  rows('cross', ([['laughed', '笑った'], ['grinned', 'ニヤッとした'], ['none', '笑ってない']] as const).map(
    ([k, name]) => [name, `${s.table.detected[k]}枚`, `${s.table.missed[k]}枚`]));
  $<HTMLTextAreaElement>('report').value = text;
  $('copy').textContent = '結果をコピー';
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

goButton.addEventListener('click', () => void start());
nextButton.addEventListener('click', pass);
acceptButton.addEventListener('click', () => {
  if (step !== 'watch' || !judge.stuck) return;
  judge.accept();
  reveal();
});
$('skip').addEventListener('click', askFeeling);
$('send').addEventListener('click', () => {
  sent = true;
  askFeeling();
});
$('on-feel').addEventListener('click', (e) => {
  const feeling = (e.target as HTMLElement).dataset.feel as Feeling | undefined;
  if (feeling && step === 'feel') answer(feeling);
});
$('resume').addEventListener('click', () => void resume());
$('quit').addEventListener('click', () => void finish());
$('again').addEventListener('click', () => show('start'));
$('last').addEventListener('click', () => show('result'));
$('stage').addEventListener('click', () => {
  const v = $('stage').querySelector('video');
  if (hint && v && step === 'watch') {
    v.muted = false;
    v.play().catch(() => {});
  }
  hint = '';
});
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
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = '';
  // 選び終わる前に始めていたら、見ている途中の投稿を入れ替えない
  if (opening || !$('play').hidden) return;
  const chosen = fromFiles(files);
  if (!chosen.length) return;
  release(posts);
  posts = chosen;
  sample = false;
  problem('');
  describeSet();
});

// 上にめくると次へ。笑った後なら、送らずに次へ
let touchFrom = 0;
$('play').addEventListener('touchstart', (e) => (touchFrom = e.touches[0]!.clientY), { passive: true });
$('play').addEventListener('touchend', (e) => {
  if (guard || touchFrom - e.changedTouches[0]!.clientY <= 60) return;
  if (step === 'send') askFeeling();
  else pass();
}, { passive: true });

document.addEventListener('visibilitychange', () => document.hidden && pause());
addEventListener('pagehide', pause);

void bundled().then((b) => {
  if (posts.length) return;
  ({ posts, sample } = b);
  describeSet();
});
