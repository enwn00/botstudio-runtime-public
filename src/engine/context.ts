// 지금 처리하는 봇.
// 엔진은 입력 하나를 처음부터 끝까지 동기적으로 처리한다(중간에 await 가 없다). 그래서 요청마다 withBot 으로 봇을 걸어 두면
// 다른 요청과 섞이지 않는다. 화면에 있던 엔진을 고치지 않고 옮기려고 이 방식을 골랐다.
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
