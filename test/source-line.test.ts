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

test('맨 앞 출처 줄(머리말)과 이어지는 안내 줄은 빼고 본문은 남긴다(G-1)', () => {
  const HEAD = '출처: https://example.test/ (홈페이지 첫 화면, 2026-12-07 읽음)\n공개된 홈페이지로 만든 비공식 시연 자료예요. 회사와 관계없음.';
  assert.equal(dropSourceLines(`${HEAD}\n${BODY}`), BODY, '본문이 짧아도(두 줄 · 200자 이하) 본문은 남는다');
  assert.equal(dropSourceLines(`${HEAD}\n\n${BODY}`), BODY, '사이 빈 줄');
  const long = `${BODY}\n${'타임할인은 정해진 시간에만 열려요. '.repeat(10).trim()}`;
  assert.equal(dropSourceLines(`${HEAD}\n${long}`), long, '본문이 길어도 안내 줄까지 뺀다');
  assert.equal(dropSourceLines(`출처: 시연용 가정\n${BODY}`), BODY, '안내 줄 없는 머리말');
  assert.equal(dropSourceLines(`\n출처: a\n${BODY}`), BODY, '앞의 빈 줄');
  assert.equal(dropSourceLines(`출처: a\n공개된 홈페이지 자료예요. 회사와 관계없음.`), '출처: a\n공개된 홈페이지 자료예요. 회사와 관계없음.', '남는 것이 없으면 원문 그대로');
  assert.equal(dropSourceLines(`첫 문단\n출처: 메모\n관계없는 일은 묻지 마세요.\n둘째 문단입니다.\n셋째 문단입니다.\n넷째 문단도 있어요.`), '첫 문단\n둘째 문단입니다.\n셋째 문단입니다.\n넷째 문단도 있어요.', '가운데 출처 줄 바로 뒤 안내 꼴 줄도 뺀다');
});

test('출처 줄 다음 줄은 면책 낱말(관계없음 · 무관 · 비공식)이 있을 때만 뺀다 — 「공개된 홈페이지」만으로는 남긴다(G-5)', () => {
  const BODY = '공개된 홈페이지 · 이용약관에는 배달비 환불 기준이 적혀 있지 않아요.';
  assert.equal(dropSourceLines(`출처: https://example.test/\n${BODY}\n고객센터에 문의해 주세요.`), `${BODY}\n고객센터에 문의해 주세요.`);
  assert.equal(dropSourceLines(`출처: https://example.test/\n공개된 자료로 만든 시연이에요. 회사와 무관합니다.\n${BODY}`), BODY);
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
