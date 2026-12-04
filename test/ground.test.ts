// 모델 답의 근거 뒤 검사 — 작은 로컬 모델이 실제로 낸 지어낸 답 세 갈래(질문의 규격을 되풀이 · 몸에 맞춘 추천 · 다른 조각을 옮김)를
// 가짜 모델 응답으로 재현해 답하지 않는 것을 보고, 문서에 있는 것을 묻는 멀쩡한 답은 그대로 나가는 것을 본다. 상품 이름은 지어낸 것이다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { bestForCopy, checkAnswer, specTokens } from '../src/knowledge/ground.ts';
import type { Hit } from '../src/knowledge/search.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { ExtractiveAnswerer, FakeAnswerer, type AnswerResult } from '../src/llm/answerer.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { MemoryStore } from '../src/store/memory.ts';
import { fixture } from './helpers.ts';

const chunk = (doc: string, heading: string, text: string, i: number) => ({ id: `${doc}#${i}`, doc, heading, text, hash: createHash('sha256').update(heading + text).digest('hex') });
const STOCK = '재고 표시: 구매 가능 (수집 시점, 상품 전체 기준 — 사이즈 · 색상별 재고는 수집하지 않음)';
/** 상품 안내 문서 — 상품마다 가격 · 재고 / 소재 / 세탁 조각, 그리고 쇼핑 안내 */
function shopSnapshot(): Snapshot {
  const chunks = [
    chunk('goods', '후드 18', '상품 번호 18. 분류: 후드. 가격 · 재고는 수집 시점 기준.', 1),
    chunk('goods', '후드 18 › 가격 · 재고', `가격: KRW 390,000 ${STOCK}`, 2),
    chunk('goods', '후드 18 › 소재', '[Main] 면 100 [Sub] 면 94 폴리우레탄 6', 3),
    chunk('goods', '코트 15', '상품 번호 15. 분류: 아우터. 가격 · 재고는 수집 시점 기준.', 4),
    chunk('goods', '코트 15 › 가격 · 재고', `가격: KRW 1,050,000 ${STOCK}`, 5),
    chunk('goods', '가디건 39 › 소재', '[Main] 면 90 나일론 10', 6),
    chunk('goods', '가디건 39 › 세탁 · 취급', '물세탁이 불가합니다. 표백제 사용이 불가합니다. 석유계 용제로 약하게 드라이클리닝이 가능합니다. 그늘에서 자연건조가 가능합니다.', 7),
    // 다른 상품들 — 상품 이름이 문서 전체에서 드문 낱말이 되게(실제 상품 문서처럼 상품이 많다)
    ...['셔츠', '니트', '팬츠', '스커트', '자켓', '데님', '베스트', '머플러', '캡', '백', '스웨터', '조거'].flatMap((name, j) => [
      chunk('goods', `${name} ${30 + j} › 가격 · 재고`, `가격: KRW ${(200 + j * 10).toLocaleString('en-US')},000 ${STOCK}`, 20 + j * 2),
      chunk('goods', `${name} ${30 + j} › 소재`, `[Main] 면 ${80 + j} 폴리에스터 ${20 - j}`, 21 + j * 2),
    ]),
    chunk('guide', '쇼핑 안내 › 재입고 알림', '품절 상품은 상품 페이지에서 재입고 알림을 신청하면, 다시 들어올 때 문자로 알려 드립니다.', 8),
    chunk('guide', '쇼핑 안내 › 사이즈 가이드', '상품마다 상품 페이지의 사이즈 가이드 표에 가슴 단면 · 총장 · 소매 길이를 센티미터로 적어 두었습니다.', 9),
    chunk('guide', '쇼핑 안내 › 주문 조회', '주문 조회는 로그인한 뒤 마이페이지의 주문 내역에서 합니다. 비회원은 주문번호와 휴대폰 번호로 조회합니다.', 10),
  ];
  return { ...fixture(), knowledge: { docs: [{ id: 'goods', title: '상품 정보', ver: 1 }, { id: 'guide', title: '쇼핑 안내', ver: 1 }], chunks } } as unknown as Snapshot;
}

/** 가짜 모델 — 정해 둔 조각(제목)을 인용하고 정해 둔 글로 답한다 */
const scripted = (answer: string, heading: string) => new FakeAnswerer(({ hits }) => {
  const i = hits.findIndex((h) => h.chunk.heading === heading);
  return (i < 0 ? { kind: 'no_answer', reason: `찾은 조각에 「${heading}」 없음`, model: 'fake', ms: 0 } : { kind: 'answered', text: answer, cited: [i], model: 'fake', ms: 1 }) as AnswerResult;
});
const ask = async (question: string, answer: string, heading: string, groundCheck = true) => {
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: null, answerer: scripted(answer, heading), groundCheck });
  return service.knowledgeFor(shopSnapshot()).find(question);
};

test('지어낸 답 — 질문의 규격(L)을 근거 없이 되풀이한 답은 내보내지 않는다', async () => {
  const { reply, notes } = await ask('후드 18 L 사이즈 재고 몇 개 남았어?', '후드 18 L 사이즈의 재고는 구매 가능하지만, 구체적인 수량은 제공되지 않았습니다.', '후드 18 › 가격 · 재고');
  assert.equal(reply, null, notes.join(' / '));
  // 문서가 다루지 않는 「L」(사이즈별 재고)이라 모델 전에 막히거나, 모델이 답하면 근거 뒤 검사가 막는다
  assert.ok(notes.some((n) => (n.includes('근거 뒤 검사') || n.includes('문서 어디에도 없음')) && n.includes('「l」')), notes.join(' / '));
});

test('지어낸 답 — 몸에 맞춘 추천(키 · 몸무게)은 인용한 조각이 질문의 근거가 아니어서 내보내지 않는다', async () => {
  const { reply, notes } = await ask('키 175에 70kg인데 코트 15 무슨 사이즈 사야 돼?', '코트 15는 일반적으로 키 175cm, 체중 70kg인 경우에 적합한 사이즈입니다.', '코트 15');
  assert.equal(reply, null, notes.join(' / '));
  assert.ok(notes.some((n) => n.includes('근거 뒤 검사') || n.includes('문서 어디에도 없음')), notes.join(' / '));
  // 인용한 조각이 질문의 근거라 해도, 답의 「175」 · 「70」은 조각에 없다
  const verdict = checkAnswer({ answer: '코트 15는 키 175cm, 체중 70kg에 맞습니다.', cited: [hitOf('코트 15', '상품 번호 15. 분류: 아우터.')], groundedQuestion: true, missingQuestionWords: [] });
  assert.equal(verdict.ok, false);
  assert.match(verdict.ok ? '' : verdict.reason, /「175」/);
});

test('지어낸 답 — 질문(세탁)과 다른 조각(소재)을 옮긴 답은 내보내지 않는다', async () => {
  const { reply, notes } = await ask('가디건 39 세탁은 어떻게 해?', '[Main] 면 90 나일론 10', '가디건 39 › 소재');
  assert.equal(reply, null, notes.join(' / '));
  assert.ok(notes.some((n) => n.includes('근거 뒤 검사')), notes.join(' / '));
});

test('모델이 실패해 조각을 옮길 때는 융합 1위가 아니라 낱말 근거가 가장 큰 조각(세탁 · 취급)을 옮긴다', async () => {
  const material = hitOf('가디건 39 › 소재', '[Main] 면 90 나일론 10', { coverage: 0.83, specific: true, rrf: 0.03 });
  const care = hitOf('가디건 39 › 세탁 · 취급', '물세탁이 불가합니다.', { coverage: 1, specific: true, rrf: 0.02 });
  const vague = hitOf('가디건 39', '분류: 니트', { coverage: 1, specific: false, rrf: 0.025 });
  assert.deepEqual(bestForCopy([material, vague, care]).map((h) => h.chunk.heading), ['가디건 39 › 세탁 · 취급', '가디건 39 › 소재', '가디건 39']);
  const down = new FakeAnswerer(() => ({ kind: 'failed', reason: '시간 초과', model: 'fake', ms: 1 }));
  const service = new KnowledgeService({ store: new MemoryStore(), embedder: null, answerer: down, fallback: new ExtractiveAnswerer(), groundCheck: true });
  const { reply } = await service.knowledgeFor(shopSnapshot()).find('가디건 39 세탁은 어떻게 해?');
  assert.equal(reply?.source, '가디건 39 › 세탁 · 취급');
});

test('멀쩡한 답 — 문서에 있는 것(재입고 · 사이즈 가이드 · 주문 조회 · 가격)을 묻고 조각대로 답하면 그대로 나간다', async () => {
  const cases: [string, string, string][] = [
    ['품절된 거 재입고 알림 받을 수 있어?', '품절 상품은 상품 페이지에서 재입고 알림을 신청하면, 다시 들어올 때 문자로 알려 드려요.', '쇼핑 안내 › 재입고 알림'],
    ['사이즈 가이드는 어디서 봐요?', '상품 페이지의 사이즈 가이드 표에서 가슴 단면 · 총장 · 소매 길이를 센티미터로 확인할 수 있어요.', '쇼핑 안내 › 사이즈 가이드'],
    ['비회원인데 주문 조회 어떻게 해?', '비회원은 주문번호와 휴대폰 번호로 주문을 조회할 수 있어요.', '쇼핑 안내 › 주문 조회'],
    ['후드 18 가격 얼마예요?', '후드 18의 가격은 KRW 390,000 이에요.', '후드 18 › 가격 · 재고'],
  ];
  for (const [q, a, h] of cases) {
    const { reply, notes } = await ask(q, a, h);
    assert.ok(reply, `${q} — ${notes.join(' / ')}`);
    assert.ok(notes.some((n) => n.includes('근거 뒤 검사 통과')), notes.join(' / '));
  }
});

test('근거 뒤 검사를 끄면(Claude 기본) 지금처럼 인용만 본다', async () => {
  const { reply } = await ask('후드 18 L 사이즈 재고 몇 개 남았어?', '후드 18 L 사이즈의 재고는 구매 가능합니다.', '후드 18 › 가격 · 재고', false);
  assert.ok(reply);
});

test('규격 · 수치 뽑기 — 쉼표 숫자는 붙이고, 영문은 1~3글자 낱말만', () => {
  assert.deepEqual(specTokens('KRW 390,000 · L 사이즈 · 175cm · 2.5배 · Product'), ['390000', '175', '2.5', 'krw', 'l']);
});

function hitOf(heading: string, text: string, more: Partial<Hit> = {}): Hit {
  return { chunk: { id: heading, doc: 'goods', heading, text, hash: '' }, title: '상품 정보', cosine: 0, bm25: 1, rrf: 0, coverage: 1, specific: true, ...more } as Hit;
}

test('용언은 「다른 것을 답함」으로 세지 않는다 — 「배송은 며칠 걸리나요」의 「걸리」가 다른 조각에만 있어도 배송 기간 조각으로 답할 수 있다', async () => {
  const { predicateWords } = await import('../src/knowledge/text.ts');
  assert.deepEqual(predicateWords('배송은 보통 며칠 걸리나요'), ['걸리']);
  assert.deepEqual(predicateWords('환불되나요 세탁해도 돼요?'), [], '「하다 · 되다」가 붙은 명사는 용언으로 보지 않는다');
  assert.deepEqual(predicateWords('가디건 세탁은 어떻게 해?'), [], '조사가 붙은 명사는 용언이 아니다');
});

test('문서가 다루지 않는 것을 물으면 모델 전에 답하지 않는다 — 명사 꼴만 보고, 용언 · 기능어 · 같은 무리의 다른 말은 세지 않는다', async () => {
  const { absentQuestionWords } = await import('../src/knowledge/ground.ts');
  const absentOf = (...a: Parameters<typeof absentQuestionWords>) => absentQuestionWords(...a).absent;
  const hit = (heading: string, text: string) => ({ chunk: { id: 'c', heading, text }, title: heading, cosine: 0.7, bm25: 1, rrf: 0, coverage: 0.5, specific: true }) as never;
  const reserve = [hit('FAQ · 결제 › 적립금 적립 기준', '적립금은 실 결제금액 기준 2%가 적립됩니다. 배송 완료 7일 이후 사용 가능합니다.')];
  assert.deepEqual(absentOf('적립금 유효기간 있어요?', reserve), ['유효기간']);
  assert.deepEqual(absentOf('적립금은 몇 퍼센트 쌓여요', reserve), [], '용언(쌓여요) · 묻는 말(몇 퍼센트)은 세지 않는다');
  assert.deepEqual(absentOf('적립금 쓰려면 최소 얼마 있어야 돼요', reserve), []);
  const ship = [hit('FAQ · 배송 › 해외배송', '해외배송은 DHL Express 로 보냅니다.')];
  assert.deepEqual(absentOf('군부대로도 배송돼요?', ship), ['군부대'], '「로도」는 조사 — 명사로 본다');
  const wash = [hit('Coat › 세탁 · 취급', '물세탁이 불가합니다.')];
  assert.deepEqual(absentOf('드라이클리닝 돼요?', wash), ['드라이클리닝']);
  assert.deepEqual(absentOf('드라이클리닝 돼요?', wash, { groups: [['세탁', '드라이클리닝', '물세탁']] }), [], '같은 무리의 다른 말(물세탁)이 있으면 있다고 본다');
  assert.deepEqual(absentOf('재입고 알림 받을 수 있어?', [hit('재입고 알림', '재입고 알림을 신청하면 문자로 알려 드립니다.')]), [], '관형형 용언(받을)은 세지 않는다');
});

test('질문 명사 뽑기 — 시간 · 부사 기능어(전에 · 그만), 용언 줄기(가져가도 · 쓰는)는 세지 않고 「주차는」 같은 조사 꼴은 남긴다', async () => {
  const { questionNouns } = await import('../src/knowledge/ground.ts');
  assert.deepEqual(questionNouns('하루 전에 못 가게 되면 돈 돌려받나요?'), ['하루']);
  assert.deepEqual(questionNouns('정기권 그만 쓰고 싶은데 어떻게 해요?'), ['정기권']);
  assert.deepEqual(questionNouns('차 가져가도 되나요?'), []);
  assert.deepEqual(questionNouns('정기권 있으면 공짜로 쓰는 시간이 있나요?'), ['정기권', '공짜', '시간']);
  assert.ok(questionNouns('주차는 몇 시간 무료예요?').includes('주차'));
});

test('흔한 바꿔 말하기(비번 ↔ 비밀번호 · 공짜 ↔ 무료)는 문서에 있는 말로 본다', async () => {
  const { COMMON_SYNONYMS, absentQuestionWords } = await import('../src/knowledge/ground.ts');
  const absentOf = (...a: Parameters<typeof absentQuestionWords>) => absentQuestionWords(...a).absent;
  const wifi = [hitOf('이용 안내 › 와이파이', '각 층 안내판에 네트워크 이름과 비밀번호가 있습니다.')];
  assert.deepEqual(absentOf('와이파이 비번 뭐예요?', wifi), ['비번'], '봇 동의어만으로는 모른다');
  assert.deepEqual(absentOf('와이파이 비번 뭐예요?', wifi, { groups: COMMON_SYNONYMS }), []);
  assert.deepEqual(absentOf('군부대로도 배송돼요?', [hitOf('FAQ · 배송 › 해외배송', '해외배송은 DHL Express 로 보냅니다.')], { groups: COMMON_SYNONYMS }), ['군부대'], '업종 낱말은 더하지 않는다');
});

test('문서가 다루지 않는다고 보는 몫 — 질문의 명사 가운데 절반 이상이 문서에 없을 때만', async () => {
  const { mostlyAbsent } = await import('../src/knowledge/ground.ts');
  assert.equal(mostlyAbsent({ absent: ['유효기간'], nouns: ['적립금', '유효기간'] }), true);
  assert.equal(mostlyAbsent({ absent: ['군부대'], nouns: ['군부대'] }), true);
  assert.equal(mostlyAbsent({ absent: ['상자'], nouns: ['주문', '건', '상자'] }), false, '표기 차이 하나로 맞는 답을 막지 않는다');
  assert.equal(mostlyAbsent({ absent: [], nouns: ['배송'] }), false);
});

test('질문 명사 뽑기(3-2) — 가린 개인정보 표시 · 「방은」 같은 한 글자 명사 꼴 · 고유어 수(열여섯)는 세지 않는다', async () => {
  const { questionNouns } = await import('../src/knowledge/ground.ts');
  const { maskForModel } = await import('../src/knowledge/text.ts');
  assert.deepEqual(questionNouns(maskForModel('010-1234-5678 로 예약했는데 취소 수수료 있어요?')), ['취소', '수수료'], '[휴대폰 번호] 의 「휴대폰」 · 「번호」는 고객이 한 말이 아니다');
  assert.deepEqual(questionNouns('열여섯 명 들어가는 방은 가격이 어떻게 돼요?'), ['가격']);
  assert.deepEqual(questionNouns('다섯 명 들어갈 방은'), [], '고유어 수 · 한 글자 명사');
  assert.ok(questionNouns('회의실 회의는 몇 시까지').includes('회의'), '두 글자 명사(회의)는 남는다');
});

test('한 글자만 틀린 오타(비빌번호 ↔ 비밀번호)는 문서에 있는 말로 본다 — 네 글자 이상 · 첫 글자가 같을 때만', async () => {
  const { absentQuestionWords } = await import('../src/knowledge/ground.ts');
  const absentOf = (...a: Parameters<typeof absentQuestionWords>) => absentQuestionWords(...a).absent;
  const wifi = [hitOf('이용 안내 › 와이파이', '각 층 안내판에 네트워크 이름과 비밀번호가 있습니다.')];
  assert.deepEqual(absentOf('와이파이 비빌번호 알려주세요', wifi), []);
  assert.deepEqual(absentOf('와이파이 비빌벌호 알려주세요', wifi), ['비빌벌호'], '두 글자 틀리면 다른 말');
});

test('문서 말로 바꿔 찾기 — 질문의 명사가 문서에 없고 같은 무리의 말이 문서에 있으면 그 말(한 글자 말 「앱」 포함)', async () => {
  const { COMMON_SYNONYMS, docWordsFor } = await import('../src/knowledge/ground.ts');
  const { wordSource } = await import('../src/knowledge/text.ts');
  const docs = wordSource('각 층 안내판에 네트워크 이름과 비밀번호가 있습니다.\n앱의 QR 코드로도 출입할 수 있습니다.\n예약 시작 24시간 이내에 취소하면 수수료를 받습니다.\n모든 회의실에 모니터가 있습니다. 회의실 비품');
  assert.deepEqual(docWordsFor('인터넷은 어떻게 연결해요?', docs, COMMON_SYNONYMS), ['네트워크']);
  assert.deepEqual(docWordsFor('휴대폰으로 출입할 수 있나요?', docs, COMMON_SYNONYMS), ['앱']);
  assert.deepEqual(docWordsFor('당일에 취소하면 얼마 떼 가요?', docs, COMMON_SYNONYMS), ['24시간 이내']);
  assert.deepEqual(docWordsFor('화상회의 장비 있어요?', docs, COMMON_SYNONYMS), ['비품']);
  assert.deepEqual(docWordsFor('비밀번호 알려 주세요', docs, COMMON_SYNONYMS), [], '문서에 있는 말이면 덧붙이지 않는다');
  assert.deepEqual(docWordsFor('영화 예매 취소', docs, COMMON_SYNONYMS), [], '무리가 없는 말은 그대로');
});

test('근거 뒤 검사 — 답이 고객의 말(프린트)로 조각의 말(인쇄)을 옮긴 것은 조각에 있는 말로 센다', async () => {
  const { COMMON_SYNONYMS } = await import('../src/knowledge/ground.ts');
  const cited = [hitOf('요금표 › 부가 서비스', '흑백 인쇄는 장당 100원, 컬러 인쇄는 장당 500원입니다.')];
  const answer = '프린트는 흑백 100원, 컬러 프린트 500원이에요. 출력은 안내 데스크.';
  const without = checkAnswer({ answer, cited, groundedQuestion: true, missingQuestionWords: [] });
  const withGroups = checkAnswer({ answer, cited, groundedQuestion: true, missingQuestionWords: [], groups: COMMON_SYNONYMS });
  assert.ok(withGroups.support > without.support, `${without.support} → ${withGroups.support}`);
});

// 3-5 — 처음 보는 질문(3-4 세트)에서 맞는 인용을 막던 근거 뒤 검사. 조각 글은 공유오피스 처음 데이터 그대로
const HOURS = hitOf('이용 안내 › 운영 시간', '모든 지점은 평일 오전 8시부터 오후 10시까지, 토요일은 오전 10시부터 오후 6시까지 운영합니다. 일요일과 공휴일은 쉽니다. 정기 회원은 회원 카드로 24시간 출입할 수 있습니다.');
const PARKING = hitOf('이용 안내 › 주차', '건물 지하 주차장을 쓸 수 있고, 회의실을 예약한 고객은 2시간까지 무료입니다. 2시간이 넘으면 30분마다 1,000원이 붙습니다. 판교점은 건물 사정으로 1시간까지만 무료입니다. 안내 데스크에서 차량 번호를 등록하면 무료 시간이 적용됩니다.');
const REFUND_DAYS = hitOf('환불 규정 › 제3조 환불 방법과 기간', '결제한 수단으로 돌려드립니다. 카드는 취소 후 3~5영업일, 계좌이체는 2영업일 안에 들어갑니다. 포인트로 결제한 부분은 포인트로 바로 돌려드립니다.');
const ROOMS = hitOf('요금표 › 회의실 요금', '소회의실(4인)은 1시간에 20,000원, 중회의실(8인)은 35,000원, 대회의실(16인)은 60,000원입니다. 30분 단위로 예약할 수 있고, 최소 1시간부터 예약합니다.');
const verdictFor = async (question: string, answer: string, cited: Hit, others: Hit[]) => {
  const { missingWords, COMMON_SYNONYMS } = await import('../src/knowledge/ground.ts');
  const { contentWords, predicateWords } = await import('../src/knowledge/text.ts');
  const predicates = predicateWords(question), groups = COMMON_SYNONYMS;
  return checkAnswer({ answer, cited: [cited], groundedQuestion: true, missingQuestionWords: missingWords(question, [cited], { predicates, groups }), questionWords: contentWords(question), question, others, predicates, groups });
};

test('「다른 것을 답함」은 다른 조각을 하나씩 본다 — 여러 조각의 낱말 조각을 모아 「영업시간」이 있다고 보지 않는다(3-5)', async () => {
  const v = await verdictFor('토요일 영업시간 알려 주세요', '토요일은 오전 10시부터 오후 6시까지 운영합니다.', HOURS, [REFUND_DAYS, PARKING]);
  assert.ok(v.ok, v.ok ? '' : v.reason);
});

test('「다른 것을 답함」은 그 조각이 질문의 명사를 인용한 조각만큼 덮을 때만 — 「판교 지점 … 공짜」는 주차 조각이 더 많이 덮는다(3-5)', async () => {
  const v = await verdictFor('판교 지점은 차 몇 시간까지 공짜예요?', '판교점은 건물 사정으로 1시간까지만 무료입니다.', PARKING, [HOURS]);
  assert.ok(v.ok, v.ok ? '' : v.reason);
  // 질문의 말을 다른 조각이 더 잘 덮으면 여전히 막는다(가디건 세탁 ↔ 소재와 같은 갈래)
  const off = await verdictFor('토요일 운영 시간 알려 주세요', '지하 주차장은 2시간까지 무료입니다.', PARKING, [HOURS]);
  assert.equal(off.ok, false);
  assert.match(off.ok ? '' : off.reason, /다른 것을 답함/);
});

test('조각의 값과 질문의 수로 셈한 값은 지어낸 값이 아니다 — 대회의실 두 시간 120,000원(3-5)', async () => {
  const ok = await verdictFor('대회의실 두 시간 빌리면 비용이 얼마예요', '대회의실은 1시간에 60,000원이라 두 시간이면 120,000원입니다.', ROOMS, []);
  assert.ok(ok.ok, ok.ok ? '' : ok.reason);
  const bad = await verdictFor('대회의실 두 시간 빌리면 비용이 얼마예요', '대회의실 두 시간은 130,000원입니다.', ROOMS, []);
  assert.equal(bad.ok, false);
  assert.match(bad.ok ? '' : bad.reason, /「130000」/);
  const { derivedNumbers } = await import('../src/knowledge/ground.ts');
  assert.ok(derivedNumbers('정기 회원은 회의실 요금을 10% 할인받고 중회의실은 35000원', '').has('31500'), '퍼센트 할인 값');
});
