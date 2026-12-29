import { passLine } from './session';

export interface Post {
  kind: 'photo' | 'video';
  src: string;
}

const video = /\.(mp4|mov|webm|m4v)$/i;
const safeName = /^[\w-]+\.\w+$/;

/** 選んだファイルを、画面の中だけで使う。どこにも送らない */
export function fromFiles(files: readonly File[]): Post[] {
  return files
    .filter((f) => /^(image|video)\//.test(f.type))
    .slice(0, passLine.posts)
    .map((f) => ({ kind: f.type.startsWith('video/') ? 'video' : 'photo', src: URL.createObjectURL(f) }));
}

export function release(posts: readonly Post[]): void {
  for (const p of posts) if (p.src.startsWith('blob:')) URL.revokeObjectURL(p.src);
}

/** 配る用に public/pack を置いたときは、それを使う。無ければ見本の写真にする */
export async function bundled(): Promise<{ posts: Post[]; sample: boolean }> {
  try {
    const res = await fetch('./pack/manifest.json');
    const names: unknown = res.ok ? await res.json() : null;
    if (Array.isArray(names)) {
      const usable = names.filter((n): n is string => typeof n === 'string' && safeName.test(n));
      if (usable.length < names.length) console.warn(`pack: 使えない名前が${names.length - usable.length}件ある(半角の英数字、-、_ だけにする)`);
      const posts = usable
        .slice(0, passLine.posts)
        .map((n): Post => ({ kind: video.test(n) ? 'video' : 'photo', src: `./pack/${n}` }));
      if (posts.length) return { posts, sample: false };
    }
  } catch {
    // 一覧が無い
  }
  return { posts: ['raccoon', 'cat', 'coffee'].map((n) => ({ kind: 'photo', src: `./samples/${n}.jpg` })), sample: true };
}
