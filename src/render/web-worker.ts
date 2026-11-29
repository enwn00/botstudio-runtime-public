// 웹 콘텐츠 읽기 · 정리를 도는 작업 스레드 — 큰 · 깊은 문서를 읽는 동안에도 실행 서비스의 다른 대화가 멈추지 않게 한다(web-run.ts 가 띄우고 시간이 넘으면 끝낸다).
import { parentPort, workerData } from 'node:worker_threads';
import { renderPage } from './web.ts';

// 결과에는 표식(RENDER_TAG)을 단다 — 같은 통로로 다른 메시지(개발용 node --watch 의 모듈 보고 등)가 올 수 있다
const tag = 'botstudio-render';
try {
  parentPort!.postMessage({ tag, ok: true, page: renderPage(workerData) });
} catch (error) {
  parentPort!.postMessage({ tag, ok: false, error: error instanceof Error ? error.message : String(error) });
}
