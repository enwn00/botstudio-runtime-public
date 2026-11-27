// 키 없는 모드의 답 품질 — 평가 세트(기본 45개)를 돌려, 수치가 정한 선 아래로 떨어지면 실패한다.
// 검색 · 근거 기준 · 내용 낱말 규칙을 고치다가 품질을 떨어뜨리는 것을 CI 에서 잡으려는 것이다. 모델도 바깥 호출도 없어 늘 같은 결과가 나온다.
// 선은 지금 수치(맞음 71.1% · 틀림 2.6% · 거름 100%)보다 조금 낮게 잡았다 — 더 좋아지면 선을 올린다.
// 남겨 둔 세트(held-out)는 여기서 돌리지 않는다. 그 세트에 맞춰 규칙을 고치게 되기 때문이다(npm run eval:keyless 로 따로 본다).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { ExtractiveAnswerer } from '../src/llm/answerer.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';

interface EvalItem { q: string; expect: string[] | null; tag: string }
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;

test('키 없는 모드: 평가 세트에서 맞는 근거로 답하는 비율과 틀린 답 · 새는 답이 정한 선을 지킨다', async () => {
  const snapshot = read<Snapshot>('snapshot-from-design-service.json');
  const { items } = read<{ items: EvalItem[] }>('knowledge-eval.json');
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: null, answerer: new ExtractiveAnswerer() });

  let right = 0, wrong = 0, leaked = 0;
  const wrongs: string[] = [], leaks: string[] = [];
  for (const item of items) {
    const { reply } = await service.knowledgeFor(snapshot).find(item.q);
    if (!item.expect) { if (reply) { leaked++; leaks.push(`${item.q} → ${reply.source}`); } continue; }
    if (!reply) continue;
    if (reply.sources.some((source) => item.expect!.includes(source))) right++;
    else { wrong++; wrongs.push(`${item.q} → ${reply.source}`); }
  }
  const answerable = items.filter((item) => item.expect).length;

  assert.ok(right / answerable >= 0.68, `맞는 근거로 답한 비율이 68% 아래로 떨어졌다: ${right}/${answerable}`);
  assert.ok(wrong <= 2, `다른 근거로 답한 것이 2개를 넘었다: ${wrongs.join(' / ')}`);
  assert.equal(leaked, 0, `답하지 말아야 할 질문에 답했다: ${leaks.join(' / ')}`);
});
