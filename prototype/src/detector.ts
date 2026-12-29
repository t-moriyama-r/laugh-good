export interface Detector {
  /** 笑顔の強さ(0〜1)。顔が見えなければ null */
  score(video: HTMLVideoElement, now: number): number | null;
}

declare global {
  interface Window {
    /** 画面のテストだけで使う。普通のビルドには入らない */
    __score?: number | null;
  }
}

export async function createDetector(): Promise<Detector> {
  if (import.meta.env.MODE === 'e2e' && window.__score !== undefined) {
    return { score: () => window.__score ?? null };
  }
  const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const at = (name: string) => new URL(`./lib/${name}`, document.baseURI).href;
  const landmarker = await FaceLandmarker.createFromOptions(
    { wasmLoaderPath: at('vision_wasm_internal.js'), wasmBinaryPath: at('vision_wasm_internal.wasm') },
    {
      baseOptions: { modelAssetPath: at('face_landmarker.task') },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
    },
  );
  return {
    score(video, now) {
      const shapes = landmarker.detectForVideo(video, now).faceBlendshapes[0]?.categories;
      if (!shapes) return null;
      const of = (name: string) => shapes.find((c) => c.categoryName === name)?.score ?? 0;
      return (of('mouthSmileLeft') + of('mouthSmileRight')) / 2;
    },
  };
}
