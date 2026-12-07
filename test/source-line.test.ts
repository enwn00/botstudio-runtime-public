// 문서 답 본문의 출처 줄 · 꼬리말(고칠목록 E-8) — 본문에서 빼고 근거 표시(sources)로만 남긴다
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropSourceLines } from '../src/knowledge/text.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { HashEmbedder } from '../src/knowledge/embedder.ts';
import { ExtractiveAnswerer } from '../src/llm/answerer.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture } from './helpers.ts';
import { createHash } from 'node:crypto';

const BODY = '정산서는 다음 달 10일에 올라가요.\n지급은 다음 달 25일이에요.';
const FOOTER = '공개된 자료로 만든 비공식 개인 시연 자료예요. 회사와 관계없음.';

test('출처 줄과 그 뒤 짧은 꼬리말은 빼고, 뒤에 본문이 더 있으면 출처 줄만 뺀다', () => {
  assert.equal(dropSourceLines(`${BODY}\n\n출처: https://example.test/a.pdf (제안서)\n${FOOTER}`), BODY);
  assert.equal(dropSourceLines(`${BODY}\n- 출처: 시연용 가정`), BODY);
  assert.equal(dropSourceLines(`${BODY}\nSource: brochure`), BODY);
  assert.equal(dropSourceLines(`첫 문단\n출처: 내부 메모\n둘째 문단입니다.\n셋째 문단입니다.\n넷째 문단도 있어요.`), '첫 문단\n둘째 문단입니다.\n셋째 문단입니다.\n넷째 문단도 있어요.');
  assert.equal(dropSourceLines(BODY), BODY, '출처 줄이 없으면 그대로');
  assert.equal(dropSourceLines('출처: 이것뿐'), '출처: 이것뿐', '남는 것이 없으면 원문 그대로');
  assert.equal(dropSourceLines('이 표의 출처: 칸은 비워 두세요'), '이 표의 출처: 칸은 비워 두세요', '줄 머리가 아닌 「출처:」는 본문');
});

test('문서 답 — 본문에서 출처 · 꼬리말이 빠지고 근거 표시는 그대로', async () => {
  const text = `${BODY}\n\n출처: https://example.test/a.pdf (제안서)\n${FOOTER}`;
  const base = fixture();
  const snap = { ...base, knowledge: { docs: [{ id: 'd_pay', title: '정산 안내', ver: 1 }], chunks: [{ id: 'd_pay#1', doc: 'd_pay', heading: '정산 안내 › 지급일', text, hash: createHash('sha256').update(text).digest('hex') }] } };
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: new HashEmbedder(), answerer: new ExtractiveAnswerer() });
  const { reply, notes } = await service.knowledgeFor(snap).find('정산서 지급일은 언제예요?');
  assert.ok(reply, notes.join('\n'));
  assert.doesNotMatch(reply.answer, /출처|관계없음/);
  assert.deepEqual(reply.sources, ['정산 안내 › 지급일']);
});
