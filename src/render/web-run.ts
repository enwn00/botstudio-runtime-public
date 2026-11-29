// 웹 콘텐츠 읽기 · 정리를 바깥에서 돌리는 곳 — 지킬 것: 어떤 HTML 이 와도 정해진 시간 안에 끝나거나 「가져오지 못함」으로 떨어지고, 그동안 다른 대화가 멈추지 않는다.
//   1. 읽기 전에 겹침 깊이를 잰다(문서 길이에 비례하는 훑기). MAX_NESTING 을 넘으면 읽지 않는다 — parse5 가 깊이의 제곱으로 느려지는 곳.
//   2. 읽기 · 정리는 작업 스레드에서 한다. 정해 둔 시간(기본 3초)을 넘으면 스레드를 끝낸다.
//   3. 스레드 안의 걷기도 깊이 상한(MAX_WALK_DEPTH)을 넘는 곳은 되부르지 않고 글만 모은다.
import { Worker } from 'node:worker_threads';
import { MAX_NESTING, nestingDepth, type RenderedPage } from './web.ts';

let limitMs = 3_000;
/** 정리 시간 제한(테스트가 줄인다) */
export const setRenderLimit = (ms: number) => { limitMs = ms; };

export class RenderError extends Error {}

export async function runRenderPage(input: { html: string; selector: string; base?: string; images: boolean; title: string }): Promise<RenderedPage> {
  const depth = nestingDepth(input.html);
  if (depth > MAX_NESTING) throw new RenderError(`문서가 너무 깊게 겹쳐 있음(${depth.toLocaleString()}겹 > ${MAX_NESTING.toLocaleString()}겹)`);
  const worker = new Worker(new URL('./web-worker.ts', import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 8 } });
  try {
    return await new Promise<RenderedPage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RenderError(`문서가 너무 복잡해 ${limitMs / 1000}초 안에 정리하지 못함`)), limitMs);
      worker.once('message', (m: { ok: true; page: RenderedPage } | { ok: false; error: string }) => {
        clearTimeout(timer);
        if (m.ok) resolve(m.page); else reject(new RenderError(`문서를 정리하지 못함(${m.error.slice(0, 120)})`));
      });
      worker.once('error', (error: Error) => { clearTimeout(timer); reject(new RenderError(`문서를 정리하지 못함(${error.message.slice(0, 120)})`)); });
      worker.once('exit', (code) => { clearTimeout(timer); reject(new RenderError(`문서를 정리하지 못함(정리 스레드가 끝남 ${code})`)); });
    });
  } finally {
    void worker.terminate();
  }
}
