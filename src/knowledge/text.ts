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

// ── 내용 낱말 — 「근거가 있는가」를 낱말로 볼 때 쓴다(임베딩이 없을 때의 근거 기준) ──
// 질문에서 묻는 말(어떻게 · 얼마) · 보조 용언(있어요 · 되나요 · 해 주세요)을 빼고, 조사 · 어미를 뗀 어간만 남긴다.
// 형태소 분석기가 아니라 고객 문의에 흔한 꼴만 다루는 간이 규칙이다 — 떼다 만 어간도 낱말 조각(둘씩)으로 견주므로 조금 덜 떼거나 더 떼도 맞는다.

/** 그대로 빼는 말 */
const STOP_WORDS = new Set([
  '좀', '혹시', '그럼', '그러면', '근데', '그런데', '그리고', '그래서', '그래도', '저', '제', '전', '저는', '제가', '나', '내', '난', '내가', '저희', '우리',
  '이거', '그거', '저거', '이건', '그건', '이게', '그게', '것', '거', '건', '게', '걸', '건데', '건데요', '건가요', '건지', '거예요', '거에요', '거죠', '수', '때', '때문', '때문에', '경우', '대해', '대해서', '대한', '관련', '관련해서',
  '정도', '지금', '그냥', '네', '예', '아니', '아니요', '안', '못', '더', '또', '다', '잘', '꼭', '이', '그', '번', '한번',
  '뭐', '뭔', '뭘', '뭐야', '뭐예요', '뭐에요', '뭔가요', '무엇', '무슨', '어떤', '어느', '어디', '어디서', '어디에', '언제', '왜', '누가', '누구',
  '얼마', '얼마나', '얼마예요', '얼마에요', '얼마인가요', '얼만가요', '얼마죠', '몇', '어때', '어때요', '어떤가요',
  '줘', '줘요', '주세요', '주나요', '주시나요', '주실래요', '주시겠어요', '줄래요', '줍니다', '드려요', '드립니다', '드릴까요',
  // 묻는 말 · 정도를 나타내는 말 — 문서에는 「2-4일」 · 「2%」처럼 값으로 적혀 낱말로는 없다
  '며칠', '보통', '대략', '평소', '주로', '최소', '최대', '퍼센트', '프로', '어느정도', '얼마큼', '가능',
]);

/** 꼴로 빼는 말 — 묻는 말과 보조 용언의 활용형 */
const STOP_PATTERNS = [
  /^어(떻|떡)/, // 어떻게 · 어떡해요
  /^(있|없)([어으나는습을다죠지음던네냐니][가-힣]{0,3})?$/, // 있어요 · 없나요 · 있습니까
  /^(되|돼|됩|될|된|됐)(?!돌)[가-힣]{0,3}$/, // 되나요 · 돼요 · 됩니다
  /^(하(나요|죠|는|면|고|는지|는데|려면|려고|지|게|기|니|니까)?|해(요|서|도|야|줘|줘요|주세요|봐|봐요)?|합니다|합니까|할(까요|게요|래요)?|한(다|다고|다면)?|했[가-힣]{0,3})$/, // 해요 · 하나요 · 했는데
  /^(알려|말해|가르쳐|보여)[가-힣]{0,4}$/, // 알려 주세요 · 말해 줘
  /^싶[가-힣]{0,3}$/, /^궁금[가-힣]{0,4}$/, /^가능[가-힣]{0,4}$/, /^(문의|질문)(드려요|드립니다|합니다|해요|이요|요)?$/,
  /^(안녕|감사|고마)[가-힣]{0,4}$/,
];

/** 「하다 · 되다」가 붙은 말의 뒤쪽: 취소+하면 · 환불+되나요 · 결제+했는데 (앞에 두 글자 이상 남을 때만) */
const VERBAL_TAIL = /(?<=^[가-힣a-z0-9]{2,})(하|해|되|돼|합|됩|할|될|한|된|했|됐)[가-힣]{0,4}$/;
/** 어미 — 긴 것부터 */
const ENDINGS = ['이에요', '인가요', '입니다', '습니다', '나요', '나여', '어요', '아요', '예요', '에요', '는데', '은데', '지만', '니까', '으면', '려면', '려고', '어도', '아도', '어서', '아서', '까요', '네요', '군요', '는지', '을까', '래요', '게요', '던데', '다고', '라고', '죠', '요', '면', '고', '서', '지', '게', '다', '까'];
/** 조사 — 긴 것부터 */
const PARTICLES = ['에서는', '에서도', '으로는', '으로도', '으로만', '로부터', '로도', '로는', '로만', '까지는', '부터는', '이라는', '이라도', '에서', '으로', '에게', '한테', '까지', '부터', '이랑', '에는', '에도', '이나', '라도', '처럼', '보다', '마다', '이요',
  // 입말에서 줄여 쓴 조사(3-5) — 토요일엔(에는) · 지점에선(에서는) · 카드론(로는) · 직원한텐(한테는)
  '에선', '으론', '에겐', '한텐', '엔', '론',
  '은', '는', '이', '가', '을', '를', '에', '도', '만', '로', '의', '와', '과', '랑'];
/** 어미보다 먼저 떼는 두 글자 이상 조사 — 「시간까지」의 「지」를 어미로 떼어 「시간까」가 되던 것(3-5) */
const LONG_PARTICLES = ['에서는', '에서도', '으로는', '으로도', '으로만', '로부터', '까지는', '부터는', '에서', '으로', '에게', '한테', '까지', '부터', '에는', '에도', '마다', '처럼', '에선', '으론', '에겐', '한텐'];
/**
 * 「ㄴ」 받침으로 줄인 「인가요 · 인데(요)」 — 「무룐가요」(무료인가요) · 「공짠데」(공짜인데). 받침 ㄴ 을 빼서 앞말을 돌려준다(3-5).
 * 「지 · 가」로 끝나는 줄인 꼴은 보지 않는다 — 「라운지」 · 「언젠가」처럼 받침 ㄴ 뒤에 지 · 가가 오는 명사가 흔하다. 한 글자만 남는 말도 보지 않는다
 */
function unContract(word: string): string | null {
  const m = /^([가-힣]+)(가요|데요|데)$/.exec(word);
  if (!m || m[1].length < 2) return null;
  const last = m[1].charCodeAt(m[1].length - 1) - 0xac00;
  if (last < 0 || last >= 11172 || last % 28 !== 4) return null;
  return m[1].slice(0, -1) + String.fromCharCode(0xac00 + last - 4);
}

const isStop = (word: string) => STOP_WORDS.has(word) || STOP_PATTERNS.some((re) => re.test(word));

/** 뒤에 붙은 것 하나를 뗀다. 한 글자짜리 어미는 세 글자 이상, 그 밖에는 두 글자 이상 남을 때만(「라운지」의 「지」를 떼지 않게) */
function strip(word: string, suffixes: string[], keepForShort: number): string {
  for (const s of suffixes) {
    if (!word.endsWith(s)) continue;
    const rest = word.slice(0, word.length - s.length);
    if (rest.length >= (s.length === 1 ? keepForShort : 2)) return rest;
  }
  return word;
}

/**
 * 질문의 내용 낱말(어간). 가린 개인정보 표시([휴대폰 번호])와 한 글자만 남는 말은 뺀다.
 * 예: 「주차는 어떻게 해요?」 → [주차] · 「환불되나요 카드로 결제했는데」 → [환불, 카드, 결제]
 */
export function contentWords(text: string): string[] {
  const out: string[] = [];
  const cleaned = String(text).toLowerCase().replace(/\[[^\]\n]{1,12}\]/g, ' ');
  for (const m of cleaned.matchAll(/[가-힣a-z0-9]+/g)) {
    // 띄어 쓰지 않은 묻는 말 「몇」(몇시간 · 몇명 · 몇층)은 떼고 본다(3-5)
    const raw = /^몇[가-힣]/.test(m[0]) ? m[0].slice(1) : m[0];
    if (isStop(raw)) continue;
    const verbal = raw.replace(VERBAL_TAIL, '');
    const particle = verbal === raw ? strip(raw, LONG_PARTICLES, 2) : raw;
    const stem = particle !== raw ? particle : strip(verbal !== raw ? verbal : (unContract(raw) ?? strip(raw, ENDINGS, 3)), PARTICLES, 2);
    if (isStop(stem)) continue;
    if (/^[가-힣]$/.test(stem)) continue;
    if (!out.includes(stem)) out.push(stem);
  }
  return out;
}

/**
 * 질문에서 용언(동사 · 형용사)으로만 쓰인 내용 낱말 — 어미(나요 · 어요 · 까요 …)를 떼서 나온 말. 「배송은 며칠 걸리나요」의 「걸리」.
 * 「환불되나요 → 환불」 · 「세탁해도 → 세탁」처럼 「하다 · 되다」가 붙은 명사는 넣지 않는다. 근거 뒤 검사의 「다른 것을 답함」은 이 말을 세지 않는다 —
 * 「걸리다」 · 「받다」 같은 말은 조각마다 흔해서, 그 말이 다른 조각에만 있다고 주제가 다른 것은 아니다
 */
export function predicateWords(text: string): string[] {
  const out: string[] = [];
  for (const m of String(text).toLowerCase().matchAll(/[가-힣a-z0-9]+/g)) {
    const raw = m[0];
    if (isStop(raw) || raw.replace(VERBAL_TAIL, '') !== raw || strip(raw, LONG_PARTICLES, 2) !== raw) continue;
    const stem = strip(raw, ENDINGS, 3);
    if (stem !== raw && strip(stem, PARTICLES, 2) === stem && !out.includes(stem)) out.push(stem);
  }
  return out;
}

/** 낱말을 찾아볼 글 — has 는 그 글의 낱말 조각(terms)에 있는지, text 는 소문자로 바꾼 글 그대로 */
export interface WordSource { has: (term: string) => boolean; text: string }
export const wordSource = (text: string): WordSource => { const set = new Set(terms(text)); return { has: (term) => set.has(term), text: text.toLowerCase() }; };

/** 숫자에 단위가 붙은 말(3명 · 2시간 · 1일권) */
const NUMBER_WITH_UNIT = /^(\d+)([가-힣]+)$/;
/** 사람을 세는 말 — 문서는 「8인」, 고객은 「8명」이라고 적는다. 같은 말로 본다 */
const PEOPLE = new Set(['명', '인']);
/** 세는 말 */
const MEASURES = new Set(['명', '인', '분', '시간', '시', '초', '일', '주', '달', '개월', '년', '개', '번', '건', '장', '대', '원', '층', '회', '배', '살', '세', '박', '평']);

/**
 * 수량인가 — 숫자뿐이거나 숫자에 세는 말이 붙은 것(3명 · 2시간 · 50). 「1일권」 · 「8인실」 같은 이름은 아니다.
 * 수량은 질문의 주제가 아니다. 「3명이 2시간 쓸 건데 얼마예요」의 「2시간」은 주차 안내의 「2시간까지 무료」와 같은 말이지만, 그 조각이 답은 아니다.
 */
/** 고유어 수(하나 · 다섯 · 열여섯 · 스물두) — 「열여섯 명 들어가는 방」의 「열여섯」도 수량이다(3-2). 한 글자(한 · 두 · 세 · 열)는 contentWords 가 이미 뺀다 */
const NATIVE_NUMBER = /^(?:열|스물|서른|마흔|쉰)?(?:하나|한|둘|두|셋|세|넷|네|다섯|여섯|일곱|여덟|아홉)?$/;
export const isQuantity = (word: string): boolean => /^\d+$/.test(word) || MEASURES.has(NUMBER_WITH_UNIT.exec(word)?.[2] ?? '') || (word.length >= 2 && NATIVE_NUMBER.test(word));

/**
 * 내용 낱말 하나가 조각에 있는가 — 낱말의 머리(첫 낱말 조각)가 있고, 낱말 조각의 절반 이상이 있으면 있다고 본다.
 * 「돌려받」 ↔ 「돌려드립니다」는 맞고, 「소회의실」 ↔ 「대회의실」은 머리가 달라 맞지 않는다.
 * 숫자에 단위가 붙은 말은 글에 그대로 있어야 한다 — 낱말 조각으로는 숫자와 단위가 갈려서, 「3명」의 3 이 「3~5영업일」의 3 과 맞아 버린다.
 * 앞이 숫자면 다른 수다(「13명」의 「3명」).
 */
export function wordIn(word: string, { has, text }: WordSource): boolean {
  const numbered = NUMBER_WITH_UNIT.exec(word);
  if (numbered) return new RegExp(`(?<![0-9])${numbered[1]} ?${PEOPLE.has(numbered[2]) ? '(?:명|인)' : numbered[2]}`).test(text);
  const pieces = [...new Set(terms(word))];
  if (!pieces.length || !has(pieces[0])) return false;
  return pieces.filter(has).length >= Math.ceil(pieces.length / 2);
}

/** 가린 자리에 남기는 표시 — 모델이 「번호가 있었다」는 것만 알게 한다 */
/**
 * 나라 번호를 붙여 쓴 휴대폰 번호(+82 10-1234-5678 · +821012345678 · +82 (0)10 1234 5678) — 휴대폰 엔터티(010…)로는 잡히지 않아
 * 가림에서만 따로 본다(슬롯 · 폼 값으로는 뽑지 않는다)
 */
export const INTL_PHONE = /\+82[- ]?(?:\(0\)|0)?[- ]?1[016789][- ]?\d{3,4}[- ]?\d{4}(?!\d)/g;
const PLACEHOLDER: Record<string, string> = { 'sys.phone': '[휴대폰 번호]', 'sys.bizno': '[사업자등록번호]', 'sys.email': '[이메일]' };

/**
 * 임베딩 · 언어 모델로 보내기 전에 개인정보(휴대폰 번호 · 사업자등록번호 · 이메일)를 표시로 바꾼다.
 * 엔터티를 뽑는 정규식(engine/nlu.ts 의 기본 엔터티)을 그대로 쓴다 — 변수에 넣을 때 가리는 것과 같은 범위다.
 */
export function maskForModel(text: string): string {
  let out = String(text).replace(INTL_PHONE, PLACEHOLDER['sys.phone']);
  for (const entity of SYSTEM_ENTITIES.filter((e) => e.mask)) {
    out = out.replace(new RegExp(entity.re.source, 'g'), PLACEHOLDER[entity.id] ?? '[가린 값]');
  }
  return out;
}

/** 출처 표시 줄 — 「출처: …」 · 「자료 출처: …」 · 「Source: …」(줄 머리, 글머리표 허용) */
const SOURCE_LINE = /^\s*(?:[-*·•]\s*)?(?:출처|자료\s*출처|참고\s*자료|source)\s*[:：]/i;

/**
 * 출처 줄에 이어 붙는 안내 줄 — 「공개된 홈페이지로 만든 … 회사와 관계없음」 같은 비공식 자료 안내.
 * 면책 낱말(관계없음 · 무관 · 비공식)이 있어야만 안내 줄이다. 「공개된 홈페이지 · 이용약관에는 … 적혀 있지 않아요」 같은 본문 첫 줄은 남긴다(G-5)
 */
const NOTICE_LINE = /관계\s*(?:없|이\s*없)|무관|비공식/;

/**
 * 문서 답 본문에서 출처 줄을 뺀다(고칠목록 E-8 · G-1) — 근거는 답 아래 근거 표시(sources)로만 보인다.
 * - 본문 뒤의 출처 줄: 그 뒤에 짧은 꼬리말(두 줄 · 200자 이하)만 남으면 함께 뺀다
 * - 그 밖(맨 앞 머리말 · 본문 가운데): 출처 줄과 바로 이어지는 안내 줄(「… 회사와 관계없음」)만 빼고 본문은 남긴다
 * 빼고 나서 남는 것이 없으면 원문 그대로
 */
export function dropSourceLines(text: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => SOURCE_LINE.test(l));
  if (at < 0) return text;
  const head = lines.slice(0, at).every((l) => !l.trim());
  const rest = lines.slice(at + 1).filter((l) => l.trim());
  const tail = !head && rest.length <= 2 && rest.join('').length <= 200;
  const keep: string[] = [];
  if (tail) keep.push(...lines.slice(0, at));
  else {
    let after = false;
    for (const l of lines) {
      if (SOURCE_LINE.test(l)) { after = true; continue; }
      if (after && l.trim() && l.length <= 200 && NOTICE_LINE.test(l)) continue;
      if (l.trim()) after = false;
      keep.push(l);
    }
  }
  const out = keep.join('\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
  return out.trim() ? out : text;
}
