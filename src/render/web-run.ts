// 웹 콘텐츠 읽기 · 정리를 바깥에서 돌리는 곳 — 지킬 것: 어떤 HTML 이 와도 정해진 시간 안에 끝나거나 「가져오지 못함」으로 떨어지고, 그동안 다른 대화가 멈추지 않는다.
//   1. 읽기 전에 겹침 깊이를 잰다(문서 길이에 비례하는 훑기). MAX_NESTING 을 넘으면 읽지 않는다 — parse5 가 깊이의 제곱으로 느려지는 곳.
//   2. 읽기 · 정리는 작업 스레드에서 한다. 정해 둔 시간(기본 3초)을 넘으면 스레드를 끝낸다.
//   3. 스레드 안의 걷기도 깊이 상한(MAX_WALK_DEPTH)을 넘는 곳은 되부르지 않고 글만 모은다.
//   4. 정리한 결과는 입력(문서 · 선택자 · 주소 · 설정)의 해시로 기억해 둔다(최근 RENDER_CACHE_MAX 개). 정리는 입력만으로 결과가 정해지고,
//      붙여 넣은 HTML 은 릴리스 안에서 바뀌지 않는다 — 같은 노드를 지나는 턴마다 스레드를 새로 띄우던 것이 부하 시험의 첫 병목이었다
//      (2-4 장애 기록: botstudio-docker docs/장애_기록_웹콘텐츠_worker.md). 실패(시간 넘김 등)는 기억하지 않는다 — 그때 바빴을 수 있다.
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { MAX_NESTING, nestingDepth, type RenderedPage } from './web.ts';

let limitMs = 3_000;
/** 정리 시간 제한(테스트가 줄인다) */
export const setRenderLimit = (ms: number) => { limitMs = ms; };

export class RenderError extends Error {}

/** 기억해 둘 정리 결과 수 — 결과 하나는 글자 상한으로 잘려 있어 크지 않다 */
export const RENDER_CACHE_MAX = 200;
const cache = new Map<string, RenderedPage>();
let workersStarted = 0;
/** 정리 스레드를 띄운 횟수 · 기억해 둔 결과 수(시험 · 진단용) */
export const renderStats = () => ({ workersStarted, cached: cache.size });
/** 기억해 둔 결과를 비운다(시험용) */
export const clearRenderCache = () => { cache.clear(); };

type RenderInput = { html: string; selector: string; base?: string; images: boolean; title: string; classes?: boolean };
const keyOf = (i: RenderInput) => createHash('sha256').update(JSON.stringify([i.html, i.selector, i.base ?? '', i.images, i.title, !!i.classes])).digest('base64url');

/** 정리 스레드의 메시지를 읽는다 — 표식이 없는 메시지(개발용 node --watch 의 모듈 보고 등)는 null(무시). 어떤 값이 와도 던지지 않는다 */
export function readRenderMessage(m: unknown): { page: RenderedPage } | { error: string } | null {
  const got = (m && typeof m === 'object' ? m : {}) as { tag?: unknown; ok?: unknown; page?: unknown; error?: unknown };
  if (got.tag !== 'botstudio-render') return null;
  if (got.ok === true && got.page && typeof got.page === 'object') return { page: got.page as RenderedPage };
  return { error: String(got.error ?? '까닭 모름').slice(0, 120) };
}

export async function runRenderPage(input: RenderInput): Promise<RenderedPage> {
  const key = keyOf(input);
  const hit = cache.get(key);
  if (hit) {
    // 최근에 쓴 것을 뒤로(가장 오래 안 쓴 것부터 버린다). 돌려줄 때는 사본 — 부르는 쪽이 대화 상태에 담아 고쳐도 기억은 그대로
    cache.delete(key); cache.set(key, hit);
    return structuredClone(hit);
  }
  const page = await renderInWorker(input);
  cache.set(key, page);
  if (cache.size > RENDER_CACHE_MAX) cache.delete(cache.keys().next().value!);
  return structuredClone(page);
}

async function renderInWorker(input: RenderInput): Promise<RenderedPage> {
  const depth = nestingDepth(input.html);
  if (depth > MAX_NESTING) throw new RenderError(`문서가 너무 깊게 겹쳐 있음(${depth.toLocaleString()}겹 > ${MAX_NESTING.toLocaleString()}겹)`);
  workersStarted++;
  const worker = new Worker(new URL('./web-worker.ts', import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 8 } });
  try {
    return await new Promise<RenderedPage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new RenderError(`문서가 너무 복잡해 ${limitMs / 1000}초 안에 정리하지 못함`)), limitMs);
      // 표식이 있는 결과만 받는다 — 같은 통로로 다른 메시지(개발용 node --watch 의 모듈 보고 등)가 올 수 있고, 처리기는 어떤 경우에도 던지지 않는다
      worker.on('message', (m: unknown) => {
        const got = readRenderMessage(m);
        if (!got) return;
        clearTimeout(timer);
        if ('page' in got) resolve(got.page); else reject(new RenderError(`문서를 정리하지 못함(${got.error})`));
      });
      worker.once('error', (error: unknown) => { clearTimeout(timer); reject(new RenderError(`문서를 정리하지 못함(${String(error instanceof Error ? error.message : error).slice(0, 120)})`)); });
      worker.once('exit', (code) => { clearTimeout(timer); reject(new RenderError(`문서를 정리하지 못함(정리 스레드가 끝남 ${code})`)); });
    });
  } finally {
    void worker.terminate();
  }
}
