// 1回のテストの記録と集計。映像、ファイルの名前、顔の数値の並びは持たない
export type Feeling = 'laughed' | 'grinned' | 'none';

export interface Entry {
  kind: 'photo' | 'video';
  /** 笑ったと判定したか */
  detected: boolean;
  /** 本人の感覚 */
  feeling: Feeling;
  /** 顔を送ることを選んだか(試作では、選んだことだけを記録する) */
  sent: boolean;
  /** 真顔からいちばん上がった幅。笑いと決めたら、そこで止める */
  peak: number;
  /** 見始めてから、笑うか次へ進むまでの秒数 */
  seconds: number;
  /** 判定の基準にした真顔の強さ */
  baseline: number;
  /** 見ていた間に、顔が見えていた割合(0〜1)。低ければ、笑わなかったのではなく拾えなかったのかもしれない */
  face: number;
}

/** 合格の線(仮)。docs/design-details/rules.md と同じ値 */
export const passLine = { agreement: 0.8, goodsPer30: 3, sendRate: 0.1, posts: 30 };

export interface Summary {
  posts: number;
  goods: number;
  sent: number;
  agreed: number;
  /** 判定 × 本人の感覚 の枚数 */
  table: Record<'detected' | 'missed', Record<Feeling, number>>;
  agreement: number | null;
  goodsPer30: number | null;
  sendRate: number | null;
  passed: { agreement: boolean; goods: boolean; send: boolean };
  /** 決めた枚数を見終えたか。足りなければ、合格とも不合格とも言えない */
  enough: boolean;
}

const agrees = (e: Entry): boolean => e.detected === (e.feeling !== 'none');

export function summarize(entries: readonly Entry[]): Summary {
  const table: Summary['table'] = {
    detected: { laughed: 0, grinned: 0, none: 0 },
    missed: { laughed: 0, grinned: 0, none: 0 },
  };
  for (const e of entries) table[e.detected ? 'detected' : 'missed'][e.feeling]++;
  const posts = entries.length;
  const goods = entries.filter((e) => e.detected).length;
  const sent = entries.filter((e) => e.sent).length;
  const agreed = entries.filter(agrees).length;
  const agreement = posts ? agreed / posts : null;
  const goodsPer30 = posts ? (goods / posts) * passLine.posts : null;
  const sendRate = goods ? sent / goods : null;
  return {
    posts, goods, sent, agreed, table, agreement, goodsPer30, sendRate,
    passed: {
      agreement: agreement !== null && agreement >= passLine.agreement,
      goods: goodsPer30 !== null && goodsPer30 >= passLine.goodsPer30,
      send: sendRate !== null && sendRate >= passLine.sendRate,
    },
    enough: posts >= passLine.posts,
  };
}

export interface DeviceStats {
  /** 笑いとみなす幅 */
  threshold: number;
  /** 表示できずに飛ばした枚数 */
  skipped: number;
  device: string;
  minutes: number;
  /** 1回の判定にかかった時間(ミリ秒)の中央値 */
  detectMs: number | null;
  /** 電池の減り(0〜1)。ブラウザが教えてくれないときは null */
  battery: number | null;
}

const code: Record<Feeling, string> = { laughed: 'L', grinned: 'G', none: 'N' };

/** 送ってもらうための文字。数字だけで、顔もファイルの名前も入らない */
export function report(entries: readonly Entry[], d: DeviceStats): string {
  const s = summarize(entries);
  const pct = (x: number | null) => (x === null ? 'なし' : `${Math.round(x * 100)}%`);
  return [
    `笑いの試作の結果(形式2 / 笑いとみなす幅 ${d.threshold})`,
    `見た枚数: ${s.posts}${d.skipped ? `(表示できず飛ばした ${d.skipped})` : ''}`,
    `Good!: ${s.goods}`,
    `判定と感覚が合った割合: ${pct(s.agreement)}`,
    `顔を送ると選んだ回数: ${s.sent}(${pct(s.sendRate)})`,
    `端末: ${d.device} / ${d.minutes.toFixed(1)}分 / 判定1回 ${d.detectMs === null ? '不明' : `${Math.round(d.detectMs)}ミリ秒`} / 電池 ${d.battery === null ? '不明' : `${Math.round(d.battery * 100)}%減`}`,
    entries.map((e, i) =>
      [i + 1, e.kind === 'video' ? 'V' : 'P', e.detected ? 1 : 0, code[e.feeling], e.sent ? 1 : 0, e.peak.toFixed(2), e.seconds.toFixed(1), e.baseline.toFixed(2), Math.round(e.face * 100)].join(',')).join('\n'),
  ].join('\n');
}
