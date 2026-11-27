// 검색에 넣기 전에 글을 다루는 일 — 낱말 검색용 조각 만들기와, 바깥(임베딩 · 언어 모델)으로 보내기 전 개인정보 가리기.
import { SYSTEM_ENTITIES } from '../engine/nlu.ts';

/**
 * 낱말 검색(BM25)에 쓸 조각. 한글은 붙어 있는 글자를 둘씩(바이그램), 영문 · 숫자는 낱말 그대로 쓴다.
 * 형태소 분석기 없이도 「주차비」와 「주차는」이 「주차」로 만나고, 조사가 붙어도 앞의 두 글자가 같으면 맞는다.
 */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text).toLowerCase().matchAll(/[가-힣]+|[a-z0-9]+/g)) {
    const word = m[0];
    if (!/^[가-힣]/.test(word) || word.length === 1) { out.push(word); continue; }
    for (let i = 0; i < word.length - 1; i++) out.push(word.slice(i, i + 2));
  }
  return out;
}

/** 가린 자리에 남기는 표시 — 모델이 「번호가 있었다」는 것만 알게 한다 */
const PLACEHOLDER: Record<string, string> = { 'sys.phone': '[휴대폰 번호]', 'sys.bizno': '[사업자등록번호]', 'sys.email': '[이메일]' };

/**
 * 임베딩 · 언어 모델로 보내기 전에 개인정보(휴대폰 번호 · 사업자등록번호 · 이메일)를 표시로 바꾼다.
 * 엔터티를 뽑는 정규식(engine/nlu.ts 의 기본 엔터티)을 그대로 쓴다 — 변수에 넣을 때 가리는 것과 같은 범위다.
 */
export function maskForModel(text: string): string {
  let out = String(text);
  for (const entity of SYSTEM_ENTITIES.filter((e) => e.mask)) {
    out = out.replace(new RegExp(entity.re.source, 'g'), PLACEHOLDER[entity.id] ?? '[가린 값]');
  }
  return out;
}
