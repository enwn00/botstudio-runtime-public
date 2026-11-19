export const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

/** 흐름·노드·연결 id. 서버 흐름 키 규칙(영문·숫자·밑줄)에 맞춘다. */
export const newId = (prefix: string) => prefix + Math.random().toString(36).slice(2, 9);
