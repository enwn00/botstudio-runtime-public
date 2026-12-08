import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppOptions } from '../src/app.ts';
import { HashEmbedder, type Embedder } from '../src/knowledge/embedder.ts';
import { KnowledgeService } from '../src/knowledge/service.ts';
import { FakeAnswerer, type Answerer } from '../src/llm/answerer.ts';
import type { IntentPicker } from '../src/llm/intent.ts';
import type { QueryRewriter } from '../src/llm/rewrite.ts';
import type { ListAsker } from '../src/llm/listask.ts';
import type { Input, View, ViewMessage } from '../src/conversation.ts';
import type { Rich } from '../src/render/rich.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { dayText, kstDay } from '../src/engine/when.ts';
import { MemoryStore } from '../src/store/memory.ts';

export const SECRET = 'test-secret-0123456789';

/** 설계 서비스의 처음 데이터(가상의 공유오피스 봇)로 만든 스냅샷. 「회의실 예약」도 공개된 것으로 넣었다. */
export const fixture = (): Snapshot => JSON.parse(readFileSync(new URL('./fixtures/snapshot-b1.json', import.meta.url), 'utf8')) as Snapshot;

/** 테스트용 지식 — 해시 벡터와, 가장 가까운 조각을 그대로 옮기는 가짜 답(결과가 늘 같다) */
export const testKnowledge = (store: MemoryStore, { embedder = new HashEmbedder(), answerer = new FakeAnswerer(), intentPicker, rewriter, listAsker }: { embedder?: Embedder; answerer?: Answerer; intentPicker?: IntentPicker; rewriter?: QueryRewriter; listAsker?: ListAsker } = {}) =>
  new KnowledgeService({ store, embedder, answerer, intentPicker, rewriter, listAsker });

export async function serve(snapshot: Snapshot | null = fixture(), store = new MemoryStore(), knowledge = testKnowledge(store), options: Partial<Omit<AppOptions, 'store' | 'knowledge' | 'internalSecret'>> = {}) {
  const app = buildApp({ store, internalSecret: SECRET, knowledge, ...options });
  const put = (s: unknown, secret: string | null = SECRET, path?: string) => app.inject({
    method: 'PUT', url: path ?? `/internal/bots/${(s as Snapshot).botId}/releases/${(s as Snapshot).release}`,
    headers: secret === null ? {} : { 'x-internal-secret': secret }, payload: s as object,
  });
  if (snapshot) await put(snapshot);
  return { app, store, put };
}

/** 대화 하나를 시작하고, 입력을 보낼 때마다 마지막 응답을 들고 있는다. */
export async function talk(app: FastifyInstance, botId = 'b1') {
  const started = await app.inject({ method: 'POST', url: `/v1/bots/${botId}/sessions` });
  if (started.statusCode !== 201) throw new Error(`${started.statusCode} ${started.body}`);
  const body = started.json() as View & { sessionId: string; release: number };
  let last: View = body;
  const send = async (input: Input): Promise<View> => {
    const response = await app.inject({ method: 'POST', url: `/v1/sessions/${body.sessionId}/input`, payload: input });
    if (response.statusCode !== 200) throw new Error(`${response.statusCode} ${response.body}`);
    last = response.json() as View;
    return last;
  };
  return {
    id: body.sessionId,
    release: body.release,
    send,
    say: (text: string) => send({ type: 'text', text }),
    choose: (label: string) => send({ type: 'choice', label }),
    view: () => last,
    last: () => last.messages[last.messages.length - 1],
    /** 봇이 한 말만 차례로 */
    botTexts: () => last.messages.filter((m): m is Extract<ViewMessage, { type: 'bot' }> => m.type === 'bot').map((m) => m.text),
    raw: () => JSON.stringify(last),
  };
}

/**
 * 화면에 보여 준 인증번호 — 문자를 보내지 않는 시험 방식에서는 응답의 폼에 인증번호가 실려 온다(고객 화면이 그것을 보여 준다).
 * 인증을 마쳤거나 만료됐으면 없다.
 */
export function shownCode(view: { messages: ViewMessage[] }, field = 'phone'): string | undefined {
  const form = view.messages.findLast((m) => m.type === 'form');
  return form?.type === 'form' ? form.verify[field]?.testCode : undefined;
}

/** 맞지 않는 인증번호 하나 — 인증번호는 매번 새로 만들어지므로, 지금 것과 다른 값을 고른다 */
export const wrongCode = (right: string | undefined): string => (right === '000000' ? '111111' : '000000');

/** 휴대폰 인증을 마친다 — 인증번호를 받고, 화면에 보여 준 그 번호를 낸다. 쓴 인증번호를 함께 돌려준다 */
export async function verifyPhone(t: Awaited<ReturnType<typeof talk>>, phone = '01012345678', field = 'phone') {
  const code = shownCode(await t.send({ type: 'send_code', field, phone }), field);
  if (!code) throw new Error('응답에 인증번호가 없다');
  return { code, view: await t.send({ type: 'check_code', field, code }) };
}

/** 「회원 확인」 폼을 개인 회원으로 채워 낸다(휴대폰 인증 포함). */
export async function passMemberForm(t: Awaited<ReturnType<typeof talk>>) {
  await verifyPhone(t);
  return t.send({ type: 'form', values: { member_type: '개인', member_name_input: '홍길동', phone: '01012345678' } });
}

/** 오늘에서 days 일 뒤의 날짜를 폼이 남기는 꼴(「11/29(일)」)로 — 날짜 항목은 「내일」을 이 꼴로 바꿔 남긴다 */
export const dayAfter = (days: number): string => { const today = kstDay(); return dayText(new Date(today.getTime() + days * 86_400_000), today); };

/** 「예약 정보」 폼을 낸다 — 미리 채워진 값은 그대로 두고, 날짜와 시간만 더한다(화면이 채워진 값을 그대로 다시 보내는 것과 같다). */
export async function passBookingForm(t: Awaited<ReturnType<typeof talk>>, more: Record<string, string> = { want_date: '내일', want_time: '오후 2시' }) {
  const form = t.last();
  if (form.type !== 'form' || form.title !== '예약 정보') throw new Error(`「예약 정보」 폼이 아니다: ${JSON.stringify(form)}`);
  return t.send({ type: 'form', values: { ...form.values, ...more } });
}

/** 정리된 나무의 글자만 이어 붙인다 */
export const richText = (nodes: Rich[] = []): string => nodes.map((n) => (typeof n === 'string' ? n : richText(n.c))).join('');
/** 목록 메시지의 카드마다 글자 */
export const cardTexts = (m: ViewMessage | undefined): string[] => (m?.type === 'list' ? m.cards.map((c) => richText(c)) : []);
