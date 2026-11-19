// 지금 처리하는 봇.
// 엔진은 입력 하나를 처음부터 끝까지 동기적으로 처리한다(중간에 await 가 없다). 그래서 요청마다 withBot 으로 봇을 걸어 두면
// 다른 요청과 섞이지 않는다. 화면에 있던 엔진을 고치지 않고 옮기려고 이 방식을 골랐다.
import { createHmac } from 'node:crypto';
import type { Bot } from './types.ts';

let current: Bot | null = null;

export function withBot<T>(bot: Bot, fn: () => T): T {
  const previous = current;
  current = bot;
  try { return fn(); } finally { current = previous; }
}

export const curBot = (): Bot => {
  if (!current) throw new Error('withBot 밖에서 엔진을 불렀습니다');
  return current;
};
export const flowById = (id: string) => curBot().flows.find((f) => f.id === id);

let hashKey = '';
/** 원문 대신 남길 대조 값을 만들 때 쓰는 열쇠. 서버가 뜰 때 한 번 정한다 */
export const setHashKey = (key: string) => { hashKey = key; };
/**
 * 휴대폰 번호의 대조 값. 인증번호를 보낸 번호와 낸 번호가 같은지 볼 때 쓴다 — 대화 상태에는 번호 원문 대신 이 값만 남는다.
 * 열쇠가 있어야 만들 수 있는 값(HMAC)이라, 저장된 값만으로 번호를 하나씩 넣어 보며 찾아낼 수 없다.
 */
export const phoneKey = (digits: string) => createHmac('sha256', hashKey).update(digits).digest('hex').slice(0, 32);
