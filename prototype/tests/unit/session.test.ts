import { describe, expect, it } from 'vitest';
import { type Entry, report, summarize } from '../../src/session';

const entry = (e: Partial<Entry> = {}): Entry =>
  ({ kind: 'photo', detected: false, feeling: 'none', sent: false, peak: 0.1, seconds: 3, baseline: 0.05, face: 1, ...e });
const many = (n: number, e: Partial<Entry> = {}) => Array.from({ length: n }, () => entry(e));

describe('集計', () => {
  it('ニヤッとしたと答えたものも、笑いに数えて合わせる', () => {
    const s = summarize([
      entry({ detected: true, feeling: 'laughed' }),
      entry({ detected: true, feeling: 'grinned' }),
      entry({ detected: true, feeling: 'none' }),
      entry({ feeling: 'laughed' }),
      entry(),
    ]);
    expect(s.agreed).toBe(3);
    expect(s.table).toEqual({ detected: { laughed: 1, grinned: 1, none: 1 }, missed: { laughed: 1, grinned: 0, none: 1 } });
  });
  it('ちょうど線の上なら、届いたことにする', () => {
    const s = summarize([
      ...many(2, { detected: true, feeling: 'none' }), entry({ detected: true, feeling: 'laughed', sent: true }),
      ...many(4, { feeling: 'laughed' }), ...many(23),
    ]);
    expect(s).toMatchObject({ posts: 30, goods: 3, agreed: 24, enough: true, passed: { agreement: true, goods: true, send: true } });
  });
  it('線に1枚足りなければ、届かない', () => {
    const s = summarize([...many(2, { detected: true, feeling: 'none' }), ...many(5, { feeling: 'laughed' }), ...many(23)]);
    expect(s).toMatchObject({ agreed: 23, passed: { agreement: false, goods: false, send: false } });
  });
  it('30枚に足りなければ、合否を決めない', () => {
    expect(summarize(many(29)).enough).toBe(false);
  });
  it('1枚も笑わなければ、送る割合は出さない', () => {
    expect(summarize(many(3)).sendRate).toBeNull();
    expect(summarize([]).agreement).toBeNull();
  });
});

describe('送ってもらう文字', () => {
  it('数字だけを1枚1行で書く', () => {
    const text = report(
      [entry({ detected: true, feeling: 'grinned', sent: true, peak: 0.512, seconds: 2.34 }), entry({ kind: 'video', face: 0.405 })],
      { threshold: 0.3, skipped: 1, device: 'iPhone', minutes: 1.25, detectMs: 12.4, battery: null });
    expect(text.split('\n').slice(-2)).toEqual(['1,P,1,G,1,0.51,2.3,0.05,100', '2,V,0,N,0,0.10,3.0,0.05,41']);
    expect(text).toContain('笑いとみなす幅 0.3');
    expect(text).toContain('見た枚数: 2(表示できず飛ばした 1)');
    expect(text).toContain('判定1回 12ミリ秒 / 電池 不明');
  });
});
