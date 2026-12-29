import { describe, expect, it } from 'vitest';
import { Judge, type JudgeEvent } from '../../src/judge';

/** 100ミリ秒ごとに点を渡し、起きたことを時刻つきで返す */
class Feeder {
  t = 0;
  readonly events: [number, JudgeEvent][] = [];
  constructor(readonly judge: Judge) {}
  run(ms: number, score: number | null): this {
    for (let i = 0; i < ms / 100; i++) {
      const e = this.judge.feed(this.t, score);
      if (e) this.events.push([this.t, e]);
      this.t += 100;
    }
    return this;
  }
  names(): JudgeEvent[] {
    return this.events.map(([, e]) => e);
  }
}
const started = (neutral = 0.05) => new Feeder(new Judge()).run(2500, neutral);

describe('真顔を覚える', () => {
  it('2秒続けて見えたら覚え、真顔なら始まる', () => {
    const f = started();
    expect(f.names()).toEqual(['calibrated', 'ready']);
    expect(f.events[0]![0]).toBe(2000);
    expect(f.judge.baseline).toBeCloseTo(0.05);
  });
  it('途中で顔が見えなくなったら、数え直す', () => {
    const f = new Feeder(new Judge()).run(1500, 0.05).run(800, null).run(1500, 0.05);
    expect(f.names()).toEqual([]);
  });
  it('一瞬だけ高くても、基準は上がらない', () => {
    const f = new Feeder(new Judge()).run(400, 0.9).run(2100, 0.05);
    expect(f.judge.baseline).toBeCloseTo(0.05);
  });
  it('笑いながら始めても、基準は0.35までにする', () => {
    const f = new Feeder(new Judge()).run(2100, 0.8);
    expect(f.judge.baseline).toBe(0.35);
  });
});

describe('笑ったと決める', () => {
  it('真顔から0.3より上がった状態が続いたら、笑い', () => {
    const f = started().run(500, 0.4);
    expect(f.names().at(-1)).toBe('smile');
    expect(f.judge.phase).toBe('smiled');
  });
  it('続かなければ、笑いにしない', () => {
    const f = started().run(200, 0.9).run(300, 0.05).run(200, 0.9).run(300, 0.05);
    expect(f.names()).not.toContain('smile');
    expect(f.judge.peak).toBeCloseTo(0.85);
  });
  it('上がり方が足りなければ、笑いにしない', () => {
    expect(started().run(3000, 0.34).names()).not.toContain('smile');
  });
  it('もともと口角が高い人は、そこからの変化で決める', () => {
    expect(started(0.3).run(2000, 0.55).names()).not.toContain('smile');
    expect(started(0.3).run(500, 0.65).names()).toContain('smile');
  });
  it('間が空いたら、続いていたとはみなさない', () => {
    const f = started().run(200, 0.9).run(1000, null).run(200, 0.9).run(100, 0.05);
    expect(f.names()).not.toContain('smile');
  });
  it('1枚につき、笑いは1回だけ', () => {
    expect(started().run(3000, 0.9).names().filter((e) => e === 'smile')).toHaveLength(1);
  });
});

describe('次の投稿へ', () => {
  it('笑ったままなら始めない。真顔に戻ってから始める', () => {
    const f = started().run(500, 0.9);
    f.judge.next();
    f.run(2000, 0.9);
    expect(f.judge.phase).toBe('settling');
    f.run(500, 0.05);
    expect(f.names().slice(-2)).toEqual(['smile', 'ready']);
    expect(f.judge.peak).toBeLessThan(0.1);
  });
  it('笑い続けている間は、何秒たっても始めない', () => {
    const f = started().run(500, 0.9);
    f.judge.next();
    f.run(20_000, 0.8);
    expect(f.names().at(-1)).toBe('smile');
    f.run(500, 0.05);
    expect(f.names().at(-1)).toBe('ready');
  });
  it('笑いながら始めた人も、真顔に戻るまで始まらない', () => {
    const f = new Feeder(new Judge()).run(15_000, 0.8);
    expect(f.names()).toEqual(['calibrated']);
  });
  it('高い基準で始めても、真顔に戻れば基準が下がり、笑いを拾える', () => {
    const f = started().run(500, 0.9);
    f.judge.next();
    f.run(5200, 0.3).run(3500, 0.05);
    expect(f.judge.baseline).toBeCloseTo(0.05);
    expect(f.run(500, 0.5).names().at(-1)).toBe('smile');
  });
  it('少しの揺れでは、基準を動かさない', () => {
    expect(started(0.12).run(2000, 0.04).judge.baseline).toBeCloseTo(0.12);
  });
  it('真顔に少し足りないまま5秒たったら、いまの顔を基準にして始める', () => {
    const f = started().run(500, 0.9);
    f.judge.next();
    f.run(5200, 0.3);
    expect(f.judge.phase).toBe('watching');
    expect(f.judge.baseline).toBeCloseTo(0.3);
  });
  it.each([0.2, 0.34, 0.36, 0.42, 0.48])('見ている間に一度口を結んでも、戻った顔(%d)を笑いにしない', (rest) => {
    const f = new Feeder(new Judge()).run(8000, rest);
    expect(f.judge.phase).toBe('watching');
    expect(f.run(1200, 0.02).run(2000, rest).names()).not.toContain('smile');
  });
  it('合図で始めた人が口を結んでも、戻った顔を笑いにせず、次の投稿も始まる', () => {
    const f = new Feeder(new Judge()).run(13_000, 0.55);
    f.judge.accept();
    f.run(1200, 0.02).run(1000, 0.55);
    expect(f.names()).not.toContain('smile');
    f.judge.next();
    expect(f.run(800, 0.55).judge.phase).toBe('watching');
  });
  it('もともと口角がとても高い人は、10秒後に本人の合図で始められ、そこからの笑いも拾う', () => {
    const f = new Feeder(new Judge()).run(11_000, 0.55);
    expect(f.judge.stuck).toBe(false);
    f.run(2000, 0.55);
    expect(f.judge.stuck).toBe(true);
    f.judge.accept();
    expect(f.judge.phase).toBe('watching');
    expect(f.run(1000, 0.55).names()).not.toContain('smile');
    expect(f.run(500, 0.95).names().at(-1)).toBe('smile');
  });
  it('待っていないときの合図は、何もしない', () => {
    const f = started();
    f.judge.accept();
    expect(f.judge.baseline).toBeCloseTo(0.05);
  });
  it('真顔を覚えている間は、飛ばせない', () => {
    const f = new Feeder(new Judge()).run(500, 0.05);
    f.judge.next();
    expect(f.judge.phase).toBe('calibrating');
  });
});
