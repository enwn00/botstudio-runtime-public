// 자유 발화로 분기 고르기(4-8-a) — 버튼 선택 · 목록을 기다리는 중에 고객이 친 말에서 보기를 규칙으로 고른다.
// 같은 말에는 늘 같은 결과가 나오는 규칙만 둔다(언어 모델 · 임베딩을 쓰지 않는다). 유사도(4-8-c)는 이 뒤에 붙는다.
// 차례: 다듬기 → 정확 일치 → 동의어 · 엔터티 → 대답 말 → 순서 말. 엔진(engine.ts userText)이 차례대로 부른다.
import type { Found } from './nlu.ts';

/** 버튼 선택 노드의 보기 — label 은 버튼 글자이자 출구 이름. 나머지 칸은 없어도 된다(옛 설정) */
export interface ChoiceOption {
  label: string;
  /** 같은 뜻 말 — 10개 · 각 30자 */
  syn?: string[];
  /** 봇 목록 엔터티의 대표값 — 말에서 이 값을 뽑으면 이 보기 */
  entity?: { id: string; value: string };
  /** 유사도 비교에만 쓰는 설명(4-8-c) — 고객에게 보이지 않는다 */
  desc?: string;
  /** 짧은 대답(「네 진행해 주세요」 · 「다음에 할게요」)을 이 보기로 받는다 */
  answer?: 'yes' | 'no';
}

/** 견줄 꼴 — 띄어쓰기 · 문장부호를 빼고 소문자로(보기 이름 「리드(문의 · 가입)」과 「리드 문의 가입」이 같게) */
export const flat = (t: string): string => String(t).replace(/[\s.,!~…·"'「」()?？]+/g, '').toLowerCase();

/** 말끝 — 길게 붙는 것부터. 뗀 뒤 남은 말이 비면 떼지 않는다 */
const ENDINGS = [
  '으로할게요', '로할게요', '으로해주세요', '로해주세요', '으로해요', '로해요', '으로요', '로요',
  '할게요', '해주세요', '주세요', '할래요', '이에요', '예요', '이요', '입니다', '요',
];

/**
 * 다듬기 — 앞뒤 공백 · 문장부호를 덜고, 말끝(「요」 · 「으로 할게요」 · 「주세요」)을 뗀다.
 * 「A 말고 B」 · 「A 아니고 B」 · 「A 빼고 B」면 A 쪽을 지운다(정해진 꼴만 — 「A는 싫어요」 같은 꼴은 보지 않는다).
 * dropped 는 지운 A 쪽(동의어 · 엔터티를 볼 때 그 보기를 빼려고)
 */
export function tidy(text: string): { text: string; dropped: string } {
  let t = String(text).trim().replace(/[.,!~…·"'「」()]+/g, ' ').replace(/\s+/g, ' ').trim();
  let dropped = '';
  const neg = /^(.+?)\s*(말고|아니고|빼고)\s*(.*)$/.exec(t);
  if (neg) { dropped = neg[1].trim(); t = neg[3].trim(); }
  return { text: dropEnding(t), dropped };
}

/** 말끝 하나를 뗀다(「됐어요」 → 「됐어」). 뗀 뒤 남은 말이 비면 떼지 않는다 */
function dropEnding(text: string): string {
  let t = text.replace(/[?？]+$/, '').trim();
  const f = flat(t);
  for (const e of ENDINGS) {
    if (f.endsWith(e) && f.length > e.length) {
      // 원문에서 같은 글자 수를 뒤에서 덜어 낸다(띄어쓰기는 세지 않음)
      let left = e.length, i = t.length;
      while (left > 0 && i > 0) { i--; if (!/\s/.test(t[i])) left--; }
      t = t.slice(0, i).trim();
      break;
    }
  }
  return t;
}

/** 낱말 뒤에 붙는 조사 — 동의어 「기억 안」이 「기억이 안 나」와 맞게 낱말 사이에 끼워 본다 */
const JOSA = '(?:으로|에서|에게|까지|부터|이나|이랑|랑|을|를|이|가|은|는|에|의|도|만|로|과|와)?';
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 다듬은 이름 · 동의어 — 사용자 말처럼 말끝을 뗀 꼴 */
const tidyName = (name: string) => flat(dropEnding(String(name).trim().replace(/[.,!~…·"'「」()]+/g, ' ').replace(/\s+/g, ' ')));
/** 이름 · 동의어가 다듬은 말 안에 있는가 — 글자 그대로, 말끝을 뗀 꼴, 낱말 사이 조사를 허용한 꼴 순으로 본다 */
function nameIn(name: string, said: string): boolean {
  const f = flat(said), n = flat(name), m = tidyName(name);
  if (!n) return false;
  if (f.includes(n) || (m && f.includes(m))) return true;
  const words = dropEnding(String(name).trim()).split(/\s+/).map(flat).filter(Boolean);
  if (words.length < 2) return false;
  return new RegExp(words.map(escapeRe).join(`${JOSA}\\s*`), 'i').test(String(said).replace(/[.,!~…·"'「」()?？]+/g, ' '));
}

/** 유사도로 견줄 보기 글 — 이름 · 동의어 각각 · 설명(4-8-c). 보기 점수는 그중 가장 높은 값 */
export const optionTexts = (o: Partial<ChoiceOption> | null | undefined): string[] =>
  !o || !String(o.label ?? '').trim() ? [] : [...new Set([o.label, ...(o.syn ?? []), o.desc].map((x) => String(x ?? '').trim()).filter(Boolean))];

/** 이름 · 동의어 — 같은 보기를 가리키는 말들 */
const namesOf = (o: ChoiceOption): string[] => [o.label, ...(o.syn ?? [])].map((x) => String(x).trim()).filter(Boolean);

export type OptionHit =
  | { how: 'exact' | 'syn' | 'entity'; index: number; by: string }
  | { how: 'many'; indexes: number[] };

/**
 * 1단계 정확 일치 · 2단계 동의어 · 엔터티. 맞는 보기가 둘 이상이면 고르지 않고 many 를 돌려준다(엔진이 그 보기들만 되묻는다).
 * ents 는 원래 말에서 뽑은 엔터티 — 부정으로 지운 쪽(dropped)에서 나온 값은 엔진이 미리 뺀다
 */
export function matchOption(options: ChoiceOption[], said: string, ents: Found[] = []): OptionHit | null {
  const f = flat(said);
  if (!f) return null;
  // 1. 다듬은 말이 이름 또는 동의어 하나와 글자 그대로 같다
  for (const [i, o] of options.entries()) {
    const hit = namesOf(o).find((n) => flat(n) === f) ?? namesOf(o).find((n) => tidyName(n) === f);
    if (hit) return { how: hit === o.label.trim() ? 'exact' : 'syn', index: i, by: hit };
  }
  // 2. 말 안에 이름 · 동의어가 들어 있거나, 뽑은 엔터티 값이 보기에 이은 값과 같다
  const hits = new Map<number, { how: 'syn' | 'entity'; by: string }>();
  for (const [i, o] of options.entries()) {
    // 긴 이름부터 — 「신용카드」와 「카드」가 둘 다 있으면 긴 쪽이 이긴다(아래에서 품는 쪽을 지움)
    const n = namesOf(o).find((x) => nameIn(x, said));
    if (n) { hits.set(i, { how: 'syn', by: n }); continue; }
    const e = o.entity && ents.find((g) => g.entity === o.entity!.id && g.value === o.entity!.value);
    if (e) hits.set(i, { how: 'entity', by: `@${e.entity}=${e.value}` });
  }
  // 한 보기의 이름이 다른 보기의 이름을 품으면(「카드」 ⊂ 「신용카드」) 품긴 쪽은 뺀다
  for (const [i, h] of [...hits]) {
    if (h.how !== 'syn') continue;
    if ([...hits].some(([j, x]) => j !== i && x.how === 'syn' && flat(x.by).length > flat(h.by).length && flat(x.by).includes(flat(h.by)))) hits.delete(i);
  }
  if (hits.size === 1) { const [[index, h]] = [...hits]; return { how: h.how, index, by: h.by }; }
  if (hits.size > 1) return { how: 'many', indexes: [...hits.keys()].sort((a, b) => a - b) };
  return null;
}

const KOR_NUM: Record<string, number> = {
  첫: 1, 한: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
  열한: 11, 열두: 12, 열세: 13, 열네: 14, 열다섯: 15, 열여섯: 16, 열일곱: 17, 열여덟: 18, 열아홉: 19, 스무: 20,
};

/**
 * 순서 말 — 다듬은 말 전체가 이 꼴일 때만(뒤에 다른 말이 붙으면 순서 말이 아님). 1부터 센 자리, 마지막은 'last', 끝에서 n번째는 -n.
 * 꼬리 「있는 거」 · 「거」 · 「걸로」와 「위에서 · 아래에서 · 끝에서 n번째」, 「맨 · 제일 · 가장 + 위 · 아래 · 끝」을 받는다(규칙만 — 같은 말엔 늘 같은 결과).
 * numericLabels 가 참이면(보기 이름에 숫자뿐인 것이 있으면) 숫자만 친 말은 순서로 보지 않는다(정확 일치가 먼저)
 */
export function ordinal(said: string, numericLabels = false): number | 'last' | null {
  const full = flat(said);
  let f = full.replace(/(?:에)?(?:있는|있던|나온|보이는)?(?:거|것|꺼|걸로|걸|건|게|으로|로)?$/, '');
  // 「위에 거요」 · 「밑에 있는 거」 — 꾸밈 없는 위 · 아래는 「거 · 것」 꼬리가 붙었을 때만 순서 말로 본다(「위로」 · 「앞으로」는 아님)
  if (/(?:거|것|꺼|걸로|걸|건)$/.test(full)) {
    if (/^(위|앞)$/.test(f)) return 1;
    if (/^(아래|밑|뒤)$/.test(f)) return 'last';
  }
  const fromEnd = /^(아래|밑|끝|뒤)에서(부터)?./.test(f);
  f = f.replace(/^(위|앞|아래|밑|끝|뒤)에서(부터)?(?=.)/, '');
  if (!f) return null;
  if (/^((맨|제일|가장)(앞|위|처음)|처음|맨처음)(에|의)?$/.test(f)) return fromEnd ? null : 1;
  if (/^((맨|제일|가장)(끝|아래|밑|뒤|마지막)|마지막|끝에|끝)(에|의)?$/.test(f)) return fromEnd ? null : 'last';
  let n: number | null = null;
  let m = /^(\d{1,2})(번째|번|째)$/.exec(f);
  if (m) n = Number(m[1]) || null;
  else if ((m = /^(.+?)(번째|째)$/.exec(f)) && KOR_NUM[m[1]]) n = KOR_NUM[m[1]];
  else if (!fromEnd && !numericLabels && /^\d{1,2}$/.test(f)) n = Number(f) || null;
  if (n == null) return null;
  return fromEnd ? (n === 1 ? 'last' : -n) : n;
}

/** 순서 말을 0부터 센 자리로(범위 밖이면 -1) */
export function ordinalIndex(k: number | 'last', size: number): number {
  const j = k === 'last' ? size - 1 : k < 0 ? size + k : k - 1;
  return j >= 0 && j < size ? j : -1;
}

/**
 * 짧은 대답 — 버튼 · 목록 · 폼을 기다리는 중의 「네」 · 「아니요」 · 「네 진행해 주세요」 · 「다음에 할게요」.
 * 이런 말은 문서 검색 · 인텐트 보조로 보내지 않는다(문서와 낱말이 겹쳐 엉뚱한 답이 나온다)
 */
export function shortAnswer(text: string): 'yes' | 'no' | null {
  const f = flat(String(text).replace(/[.,!?~…]/g, ''));
  if (!f || f.length > 16) return null;
  if (/^(네|넵|넹|예|응|좋아요|좋습니다|그래요|맞아요)+(진행|신청|그렇게)?(해|하겠|할게|해주세요|해주시면|부탁)?(주세요|요|습니다|드려요|드립니다)?$/.test(f) || /^(이대로|그대로)?(진행|신청)(해|할게|하겠)(주세요|요|습니다)?$/.test(f)) return 'yes';
  // 「네 그 주문이요 · 네 그거요 · 네 이거 맞아요」 — 긍정 말머리 뒤에 지금 보이는 것을 가리키는 말만 있으면 네(k10)
  if (/^(네|넵|넹|예|응|맞아요|맞습니다)+(그|이|저)(거|것|걸|건)?(주문|가게|메뉴|걸로|것으로|거로)?(이요|요|예요|에요|이에요|맞아요|맞습니다|으로요|로요|으로해주세요|로해주세요)?$/.test(f)) return 'yes';
  if (/^(아니(요|에요|예요)?|아뇨|괜찮아요|괜찮습니다|됐어요|됐습니다|그만(할게요|둘게요|요)?|다음에(할게요|요)?|나중에(할게요|요)?)$/.test(f)) return 'no';
  // 「그거 말고요」 · 「그건 아니고요」 — 부정한 것을 지우면 말끝만 남는다(다른 것을 고르지 않음) → 아니요
  const neg = tidy(text);
  if (neg.dropped && /^(요|이요|예요|에요|요요)?$/.test(flat(neg.text))) return 'no';
  return null;
}

/** 폼을 내라는 짧은 말 — 긍정 짧은 대답, 또는 「(네) (이대로) 보내 · 제출해 · 접수해 · 신청해 (주세요)」 */
export function submitAnswer(text: string): boolean {
  const f = flat(String(text).replace(/[.,!?~…]/g, ''));
  if (!f || f.length > 16) return false;
  return shortAnswer(text) === 'yes' || /^(네|넵|예|응|좋아요)*(이대로|그대로)?(보내|제출해|접수해|신청해|등록해)(주세요|줘요|줘|요|주시면돼요)?$/.test(f);
}

/** 폼을 그만두는 말 — 「(그냥) 안 할래요 · 그만할게요 · 취소할게요 · 나갈게요」. 폼을 기다리는 중에만 쓴다(말 전체가 이 꼴일 때만) */
const EXIT_WORDS = /^(그냥|이제|저)?(안할(래요|게요|래|게)|안해요|그만(할래요|할게요|둘래요|둘게요|할래|할게|하기|요)?|취소(할래요|할게요|해주세요|해줘요|해줘|요)?|나갈(래요|게요)|나가기|나갈래|안하고싶어요)$/;
/** 그만두는 말 앞에 붙는 짧은 말머리(「아니요 · 음 · 그냥 · 네」) — 떼고 남은 말이 그만두는 말이면 그만두는 말로 본다(E-5c) */
const LEAVE_HEAD = /^(아니(요|에요|예요)?|아뇨|음+|으음|어+|흠+|그냥|저기요?|저|이제|네|예|아)+/;

export function exitAnswer(text: string): boolean {
  const f = flat(String(text).replace(/[.,!?~…]/g, ''));
  if (!f || f.length > 20) return false;
  if (f.length <= 16 && EXIT_WORDS.test(f)) return true;
  if (isQuestion(text)) return false;
  // 「본인인증은 안 할게요 · 그건 그만할게요」 — 짧은 임자말(은 · 는 · 을 · 를 · 도 · 건 · 걸) 뒤가 분명한 그만두는 말이면 그만두는 말이다.
  // 「안 해요」처럼 뜻이 넓은 말은 받지 않는다(「결제는 안 해요」는 그만두는 말이 아닐 수 있다)
  for (const g of [f, f.replace(LEAVE_HEAD, '')]) {
    const topic = g.match(/^[가-힣]{1,8}?(?:은|는|을|를|도|건|걸)(.+)$/);
    if (topic && TOPIC_EXIT.test(topic[1])) return true;
  }
  const rest = f.replace(LEAVE_HEAD, '');
  return rest !== f && !!rest && rest.length <= 16 && EXIT_WORDS.test(rest);
}
const TOPIC_EXIT = /^(안할(래요|게요)|안하고싶어요|안할래|그만(할래요|할게요|둘래요|둘게요)|취소(할래요|할게요))$/;

/**
 * 버튼 · 목록 대기에서 그만두는 말 — 폼의 그만두는 말(exitAnswer)과 「아니요」 같은 짧은 거절, 「처음으로」.
 * 말 전체가 이 꼴이거나, 짧은 말머리(「아니요 · 음 · 그냥」) 뒤가 이 꼴일 때만(「아니요 환불이요」처럼 다른 말이 붙으면 아니다). 물음꼴은 아니다
 */
export function leaveAnswer(text: string): boolean {
  const f = flat(String(text).replace(/[.,!?~…]/g, ''));
  if (!f || f.length > 20) return false;
  if (exitAnswer(text)) return true;
  const home = (x: string) => /^(그냥|이제)?처음(으로|부터)(돌아갈(래요|게요)|갈(래요|게요)|가기|가주세요|해주세요|요)?$/.test(x);
  if (f.length <= 16 && (shortAnswer(text) === 'no' || home(f))) return true;
  if (isQuestion(text)) return false;
  // 「아니요 처음으로요」 — 말머리를 떼고 남은 말이 처음으로 가는 말(E-5c)
  const rest = f.replace(LEAVE_HEAD, '');
  return rest !== f && !!rest && rest.length <= 16 && home(rest);
}

/** 물음꼴 — 물음표, 또는 「나요 · 까요 · 인가요 · 뭐예요 · 얼마」로 끝남. 「그 외 먼저」가 켜져 있어도 물음꼴은 지금처럼 답한다 */
export const isQuestion = (text: string): boolean => {
  const t = String(text).trim();
  return /[?？]\s*$/.test(t) || /(나요|까요|가요|인가요|뭐예요|뭔가요|얼마(예요|에요|인가요|죠)?|어때요|있어요|되나요|돼요)$/.test(t.replace(/[.!~\s]+$/, ''));
};

/* ── 목록 항목을 낱말로 고르기 — 「○○ 어르신 거요」 · 「방석 건요」처럼 항목 값의 일부만 말할 때 ── */
const ROW_STOP = new Set(['거', '건', '것', '꺼', '걸', '걸로', '게', '이거', '그거', '저거', '이것', '그것', '저것', '좀', '제', '저', '그']);
const ROW_JOSA = /(으로|에서|에게|까지|부터|이랑|랑|을|를|이|가|은|는|에|의|도|만|로|과|와|님|씨)$/;
const rowWordsOf = (t: string) => String(t).toLowerCase().split(/[\s.,!?~…·"'「」()[\]/:;-]+/).filter(Boolean);
/** 말의 낱말 — 조사 · 「님」을 떼고(남는 말이 두 글자 이상일 때만), 두 글자 이상 · 「거 · 건」 같은 말은 뺀다 */
/** 말에서 견줄 낱말(두 글자 이상, 조사를 뗀 것) — 목록 미리 고르기가 시작 인텐트의 낱말을 뺄 때도 쓴다 */
export function saidWords(said: string): string[] {
  return [...new Set(rowWordsOf(said).map((w) => { const x = w.replace(ROW_JOSA, ''); return x.length >= 2 ? x : w; }).filter((w) => w.length >= 2 && !ROW_STOP.has(w)))];
}

/**
 * 말의 낱말이 항목 값(글자 칸 여러 개)의 낱말에 들어 있는 항목을 고른다. 모든 항목에 맞는 낱말(「어르신」)은 가르는 힘이 없어 세지 않고(항목이 둘 이상일 때),
 * 맞은 낱말이 가장 많은 항목이 하나일 때만 고른다. 규칙만 쓴다 — 같은 말엔 늘 같은 결과
 */
export function rowByWords(said: string, rows: string[][]): { index: number; by: string[] } | null {
  const r = rowsByWords(said, rows);
  return r && r.indexes.length === 1 ? { index: r.indexes[0], by: r.by } : null;
}

/**
 * rowByWords 와 같이 보되, 가장 많이 맞는 줄이 여럿이면 그 줄 모두(같은 이름 두 줄 — 「오순례」 둘).
 * every 는 말한 낱말이 모두 어느 줄엔가 있었는가 — 목록과 상관없는 말이 낱말 하나로 걸린 것과 가른다
 */
export function rowsByWords(said: string, rows: string[][], skip?: Set<string>): { indexes: number[]; by: string[]; every: boolean } | null {
  const words = saidWords(said).filter((w) => !skip?.has(w));
  if (!words.length || !rows.length) return null;
  const rowWords = rows.map((values) => values.flatMap(rowWordsOf));
  const got = rows.map(() => [] as string[]);
  let every = true;
  for (const w of words) {
    const hit = rowWords.flatMap((rw, i) => (rw.some((x) => x.includes(w)) ? [i] : []));
    if (!hit.length) every = false;
    if (!hit.length || (rows.length > 1 && hit.length === rows.length)) continue;
    hit.forEach((i) => got[i].push(w));
  }
  const best = Math.max(...got.map((x) => x.length));
  if (!best) return null;
  const top = got.flatMap((x, i) => (x.length === best ? [i] : []));
  return { indexes: top, by: got[top[0]], every };
}
