// 발화에서 엔터티를 뽑고, 예시 문장과 얼마나 닮았는지로 인텐트를 고른다(낱말 단위).
// 언어 모델을 붙이기 전의 구현이다 — 같은 입력에 늘 같은 결과가 나오고, 어느 예시와 닮아서 골랐는지 보여 줄 수 있다.
// 엔터티 뽑기(「인텐트 고르기」 줄 앞까지)는 관리자 페이지(botstudio-admin/src/lib/nlu.ts)에도 같은 사본이 있다 — 화면에서 뽑은 값을 칠하는 데 쓴다.
// 고칠 때는 두 곳을 같이 고친다(botstudio-docker/scripts/check-shared-code.sh 가 견준다). 인텐트 고르기는 여기에만 있다.
import type { Entity, Intent, Nlu } from './types.ts';
import { readPeriod } from './when.ts';

/** 기본 엔터티 — 봇마다 만들지 않아도 쓸 수 있다. id 는 서버(BotNlu::SYSTEM_ENTITIES)와 같다. */
export interface SystemEntity { id: string; name: string; desc: string; example: string; mask?: boolean; re: RegExp; value?: (m: RegExpExecArray) => string }
/**
 * 기간 엔터티(sys.period)의 값 — 기본은 말한 그대로. 대화 실행 서비스는 읽은 표시 글(「12/1(화)~12/7(월)」)로 바꾸고,
 * 읽지 못한 기간(「7일~1일」 · 366일 넘음)은 빈 값으로 돌려 엔터티로 잡지 않는다(setPeriodValue). 관리자 화면은 칠하기만 하므로 그대로 둔다
 */
let periodValue = (text: string): string => text.trim();
export const setPeriodValue = (read: (text: string) => string) => { periodValue = read; };
export const SYSTEM_ENTITIES: SystemEntity[] = [
  // 기간은 날짜보다 먼저 — 「12월 1일~7일」이 날짜 둘로 갈라지지 않게
  { id: 'sys.period', name: '기간', desc: '어제 · 지난주 · 최근 7일 · 11월 · 12월 1일~7일 같은 조회 기간', example: '지난주, 최근 7일, 12월 1일~7일', re: /(?:(?:\d{1,2}월 ?)?\d{1,2}일|\d{1,2}\/\d{1,2}) ?(?:~|-|부터) ?(?:(?:\d{1,2}월 ?)?\d{1,2}일|\d{1,2}\/\d{1,2})(?: ?까지)?|(?:최근|지난) ?\d{1,3} ?(?:일|주|개월|달)|(?:이번|지난|지지난) ?주(?! ?[월화수목금토일]요일)|(?:이번|지난) ?달(?! ?\d)|(?<!\d)\d{1,2}월(?! ?\d)|올해|작년|지난해|(?:오늘|어제|그저께|그제)(?! ?[월화수목금토일]요일)/g, value: (m) => periodValue(m[0]) },
  { id: 'sys.date', name: '날짜', desc: '오늘 · 내일 · 요일 · 월일 같은 날짜 표현', example: '내일, 다음 주 금요일, 11월 20일', re: /(오늘|내일|모레|어제|이번 ?주|다음 ?주)?\s?(월|화|수|목|금|토|일)요일|오늘|내일|모레|글피|어제|\d{1,2}월 ?\d{1,2}일|(이번|다음) ?달 ?\d{1,2}일|\d{1,2}\/\d{1,2}/g },
  // 시각만 잡는다 — 「2시간」 · 「한 시간」은 걸리는 시간이라 「시」 뒤가 「간」이면 뺀다. 한글로 쓴 시(「열한시」 · 「두 시 반」)는 앞이 한글이면 뺀다(「가능한 시…」).
  { id: 'sys.time', name: '시간', desc: '시각과 시간대', example: '오후 2시, 14:00, 10시 반', re: /(오전|오후|아침|저녁|밤|새벽|낮)\s?(\d{1,2}시|(열두|열한|열|아홉|여덟|일곱|여섯|다섯|네|세|두|한) ?시)(?![간각])( ?\d{1,2}분| ?반)?|\d{1,2}시(?![간각])( ?\d{1,2}분| ?반)?|(?<![가-힣])(열두|열한|열|아홉|여덟|일곱|여섯|다섯|네|세|두|한) ?시(?![간각기점설])( ?\d{1,2}분| ?반)?|\d{1,2}:\d{2}|(?<![가-힣])(정오|자정)/g },
  // 값은 숫자만이지만 자리는 단위까지 차지한다 — 숫자만 지우면 「2시간」의 「시간」이 낱말로 남아, 인텐트를 고를 때 「예약한 시간을 바꾸고 싶어요」 같은 예시와 맞아 버린다.
  { id: 'sys.number', name: '숫자', desc: '수량 · 인원 같은 숫자', example: '3명, 20개, 2시간', re: /(\d+)\s?(명|개|시간|일|건|인|번)/g, value: (m) => m[1] },
  { id: 'sys.phone', name: '휴대폰 번호', desc: '010으로 시작하는 번호 — 변수에 넣을 때 가운데를 가립니다', example: '010-1234-5678', mask: true, re: /(?<![0-9A-Za-z])01[016789][- ]?\d{3,4}[- ]?\d{4}(?![0-9A-Za-z])/g },
  { id: 'sys.bizno', name: '사업자등록번호', desc: '숫자 10자리 — 변수에 넣을 때 가립니다', example: '123-45-67890', mask: true, re: /(?<![0-9A-Za-z])\d{3}-?\d{2}-?\d{5}(?![0-9A-Za-z])/g },
  { id: 'sys.email', name: '이메일', desc: '이메일 주소 — 변수에 넣을 때 가립니다', example: 'name@example.com', mask: true, re: /[\w.+-]+@[\w-]+\.[\w.]+/g },
];

export const entityName = (entities: Entity[], id: string) => entities.find((e) => e.id === id)?.name || SYSTEM_ENTITIES.find((e) => e.id === id)?.name || id;
export const isMasked = (id: string) => !!SYSTEM_ENTITIES.find((e) => e.id === id)?.mask;
/** 개인정보는 끝 네 자리만 남기고 가린다 */
export const maskValue = (value: string) => value.replace(/[\w](?=(?:[^\w]*[\w]){4})/g, '*');

/** 문장에서 찾은 엔터티 하나 — s·e 는 글자 위치, value 는 대표값(동의어로 말해도 대표값으로 맞춘다) */
export interface Found { s: number; e: number; entity: string; value: string; text: string }

function safeRegExp(pattern: string): RegExp | null {
  try { return new RegExp(pattern, 'g'); } catch { return null; }
}

/**
 * 문장에서 엔터티를 찾는다. 봇이 만든 엔터티가 기본 엔터티보다 먼저이고, 봇 엔터티끼리는 엔터티 순서와 상관없이 긴 낱말이 먼저이며, 겹치면 먼저 잡은 것이 이긴다.
 * (「11월」을 동의어로 가진 기간 엔터티가 앞에 있어도 다른 엔터티의 「11월분」이 이긴다)
 * 목록 엔터티는 띄어쓰기를 무시하고 견준다 — 「낮은 가격순」으로 등록해도 「낮은 가격 순」 · 「낮은가격순」을 잡는다(잡은 자리는 원문의 띄어쓰기 그대로).
 */
export function extractEntities(text: string, entities: Entity[]): Found[] {
  const t = String(text || ''), found: Found[] = [];
  // 띄어쓰기를 뺀 글과, 그 글자마다 원문에서의 자리
  const at: number[] = [];
  let flat = '';
  for (let i = 0; i < t.length; i++) if (!/\s/.test(t[i])) { at.push(i); flat += t[i]; }
  const take = (s: number, e: number, entity: string, value: string) => {
    // 기간과 날짜는 같은 자리(「어제」)를 함께 잡을 수 있다 — 슬롯이 받는 엔터티에 따라 날짜로도 기간으로도 쓴다
    const both = (f: Found) => f.s === s && f.e === e && ((f.entity === 'sys.period' && entity === 'sys.date') || (f.entity === 'sys.date' && entity === 'sys.period'));
    if (e <= s || !value || found.some((f) => s < f.e && e > f.s && !both(f))) return;
    found.push({ s, e, entity, value, text: t.slice(s, e) });
  };
  const scan = (re: RegExp, entity: string, value?: (m: RegExpExecArray) => string) => {
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) { if (!m[0]) { re.lastIndex++; continue; } take(m.index, m.index + m[0].length, entity, value ? value(m) : m[0].trim()); }
  };
  // 기본 날짜 · 기간이 잡는 자리(값을 읽지 못해도 자리는 날짜 말이다)
  let spans: [number, number][] | null = null;
  const dateSpans = () => spans ??= SYSTEM_ENTITIES.filter((x) => x.id === 'sys.date' || x.id === 'sys.period')
    .flatMap((x) => [...t.matchAll(new RegExp(x.re.source, 'g'))].filter((m) => m[0]).map((m): [number, number] => [m.index, m.index + m[0].length]));
  // 봇 엔터티의 후보를 모두 모아 긴 것부터 — 같은 길이면 엔터티 순서, 그다음 앞자리
  const cands: { s: number; e: number; len: number; k: number; entity: string; value: string }[] = [];
  entities.forEach((en, k) => {
    if (en.type === 'regex') {
      const re = safeRegExp(en.pattern);
      let m: RegExpExecArray | null;
      while (re && (m = re.exec(t))) {
        if (!m[0]) { re.lastIndex++; continue; }
        const s = m.index, e = s + m[0].length;
        // 숫자만 잡는 정규식(「휴대폰 뒤 4자리」 같은)이 연도 · 날짜 자리를 잡지 않게 한다 — 슬롯 · 가림 · 실행 기록이 같은 결과(고칠목록 E-6b)
        if (/^\d+$/.test(m[0].trim()) && (yearAt(t, s, e) || dateSpans().some(([a, b]) => s < b && e > a))) continue;
        cands.push({ s, e, len: m[0].length, k, entity: en.id, value: m[0].trim() });
      }
      return;
    }
    const words = en.values.flatMap((v) => [v.value, ...v.synonyms].map((w) => ({ w: w.replace(/\s+/g, ''), value: v.value }))).filter((x) => x.w);
    words.forEach(({ w, value }) => { let i = -1; while ((i = flat.indexOf(w, i + 1)) >= 0) cands.push({ s: at[i], e: at[i + w.length - 1] + 1, len: w.length, k, entity: en.id, value }); });
  });
  cands.sort((a, b) => b.len - a.len || a.k - b.k || a.s - b.s).forEach((c) => take(c.s, c.e, c.entity, c.value));
  SYSTEM_ENTITIES.forEach((en) => scan(new RegExp(en.re.source, 'g'), en.id, en.value));
  return found.sort((a, b) => a.s - b.s);
}

/** text[s..e] 가 연도 자리인가 — 19xx · 20xx 바로 뒤에 「년」이 오거나 「-12-01 · .12.1 · /12」처럼 월(일)이 이어진다 */
export function yearAt(text: string, s: number, e: number): boolean {
  if (!/^(19|20)\d{2}$/.test(text.slice(s, e))) return false;
  const after = text.slice(e);
  return /^\s?년/.test(after) || /^[-./](0?[1-9]|1[0-2])(?![0-9])/.test(after);
}

/* ── 인텐트 고르기: 엔터티를 지우고, 말끝 · 조사를 떼고, 남은 낱말(어간)끼리 얼마나 맞는지 본다 ── */
// 대화 실행 서비스는 기간을 읽어 표시 글을 값으로 쓴다(셈은 여기에만 — when.ts readPeriod)
setPeriodValue((text) => readPeriod(text)?.text ?? '');

const TAIL = /(하고 ?싶어요|하고 ?싶은데요|고 ?싶어요|고 ?싶은데요|고 ?싶은데|해 ?주세요|해 ?줘요|해 ?줘|하려고요|하려면 어떻게 해요|어떻게 해요|어떻게 하나요|가능한가요|가능해요|되나요|인가요|있나요|있어요|궁금해요|알려 ?주세요|알려 ?줘|주세요|줘요|할 수 있나요|수 있나요|수 있을까요|수 있어요|싶어요|예요|이에요|요)[?.!~ ]*$/;
const STOP_WORDS = new Set(['좀', '제', '저', '혹시', '그', '이거', '저거', '것', '거', '건', '건데', '수', '줄', '더', '또', '꼭', '다', '그냥', '지금', '저기', '음']);

const PARTICLE = /(으로|에서|에게|까지|부터|이나|이랑|랑|을|를|이|가|은|는|에|의|도|만|로|과|와)$/;
/** 조사뿐인 조각 — 엔터티를 지우고 나면 「2시에」의 「에」처럼 조사만 남는다. 낱말로 세지 않는다 */
const ONLY_PARTICLE = new RegExp(`^${PARTICLE.source.slice(0, -1)}$`);

function stem(word: string): string {
  let t = word.replace(PARTICLE, '');
  if (t.length >= 3) t = t.replace(/(한|할|하는|했던|된|되는|하고|해서)$/, '');
  return t.length ? t : word;
}

/** 문장을 비교할 낱말들로 바꾼다 */
export function tokens(text: string, entities: Entity[]): string[] {
  let t = String(text || '');
  extractEntities(t, entities).sort((a, b) => b.s - a.s).forEach((g) => { t = t.slice(0, g.s) + ' ' + t.slice(g.e); });
  t = t.trim().replace(TAIL, '').trim().replace(TAIL, '');
  return t.split(/[\s.,!?~'"“”‘’()]+/).filter((w) => w && !ONLY_PARTICLE.test(w)).map(stem).filter((w) => w && !STOP_WORDS.has(w));
}

/** 한글 한 글자의 첫소리 · 가운뎃소리 번호(한글이 아니면 null) */
const sounds = (ch: string) => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? { first: Math.floor(c / 588), mid: Math.floor((c % 588) / 28) } : null; };
/** 활용하면서 바뀌는 모음 짝(가운뎃소리 번호): ㅜ·ㅝ(바꾸 → 바꿔), ㅗ·ㅘ(보 → 봐), ㅣ·ㅕ(알리 → 알려), ㅡ·ㅓ(쓰 → 써), ㅡ·ㅏ(바쁘 → 바빠), ㅏ·ㅐ(하 → 해), ㅚ·ㅙ(되 → 돼) */
const VOWEL_PAIRS = new Set(['13-14', '8-9', '6-20', '4-18', '0-18', '0-1', '10-11']);
/** 둘째 글자가 같은 말의 활용으로 볼 만큼 닮았는가 — 첫소리가 같고, 모음이 같거나 활용 짝이어야 한다(꾸 · 꿀 · 꿔). 첫소리만 같은 것(구 · 게 · 격)은 다른 말이다 */
function sameStemSound(a: string, b: string): boolean {
  const x = sounds(a), y = sounds(b);
  if (!x || !y || x.first !== y.first) return false;
  return x.mid === y.mid || VOWEL_PAIRS.has(`${Math.min(x.mid, y.mid)}-${Math.max(x.mid, y.mid)}`);
}

/** 두 낱말이 같은 말인가: 같으면 1, 앞 두 글자가 같으면 0.85, 첫 글자가 같고 둘째 글자가 활용으로 볼 만큼 닮았으면(바꾸 · 바꿀 · 바꿔) 0.7 */
export function wordSim(a: string, b: string): number {
  if (a === b) return 1;
  const n = Math.min(a.length, b.length);
  let k = 0;
  while (k < n && a[k] === b[k]) k++;
  if (k >= 2) return 0.85;
  if (k === 1 && n >= 2 && sameStemSound(a[1], b[1])) return 0.7;
  return 0;
}

/**
 * 뜻이 가벼운 낱말 — 부정 · 가능 · 상태를 덧붙이는 말(「안 돼요」의 안 · 돼).
 * 겹친 낱말이 이런 말뿐이면 「단순변심 환불 안 돼요」가 「로그인이 안 돼요」와 0.67 로 겹친다 —
 * 그럴 때만 LIGHT_ONLY_CAP 아래로 낮춘다(핵심 낱말이 하나라도 겹치면 점수는 그대로)
 */
const LIGHT = new Set(['안', '못', '돼', '되', '됐', '될', '해', '하', '했', '할', '함', '있', '없', '좀', '잘']);
export const LIGHT_ONLY_CAP = 0.3;

/** 두 문장(낱말 묶음)이 얼마나 닮았나: 낱말을 하나씩 짝지어 더하고, 긴 쪽 길이로 나눈다 */
export function sentenceSim(A: string[], B: string[]): number {
  if (!A.length || !B.length) return 0;
  const used = new Set<number>();
  let sum = 0, heavy = false;
  A.forEach((a) => {
    let best = 0, bi = -1;
    B.forEach((b, i) => { if (used.has(i)) return; const s = wordSim(a, b); if (s > best) { best = s; bi = i; } });
    if (bi >= 0) { used.add(bi); sum += best; if (!LIGHT.has(a) || !LIGHT.has(B[bi])) heavy = true; }
  });
  const sim = sum / Math.max(A.length, B.length);
  // 양쪽 다 가벼운 낱말뿐이면(엔터티를 지우고 「할」만 남은 예문 그대로의 말) 낮추지 않는다 — 겹치지 않은 핵심 낱말이 있을 때만 낮춘다
  const onlyLight = (xs: string[]) => xs.every((w) => LIGHT.has(w));
  return heavy || (onlyLight(A) && onlyLight(B)) ? sim : Math.min(sim, LIGHT_ONLY_CAP);
}

export interface Scored { intent: Intent; conf: number; example: string }

/**
 * 인텐트 후보를 확신도 순으로. 학습 전 예시는 쓰지 않는다.
 * 확신도가 같으면 발화에 나온 엔터티를 슬롯으로 더 많이 받는 인텐트가 먼저다 —
 * 「강남점 대회의실 내일 오후 2시에 예약하고 싶어요」는 낱말로는 「예약」뿐이지만, 회의실 종류와 시간을 받는 쪽이 맞는 인텐트다.
 */
/**
 * 엔터티만 말한 문장의 확신도 — 엔터티를 지우고 말끝을 떼면 낱말이 하나도 남지 않는 문장(「데님 자켓 있나요」 · 「블랙 코트」).
 * 낱말끼리 견줄 것이 없어 예전에는 모든 인텐트가 0 이었다. 말한 봇 엔터티를 모두 슬롯으로 받는 인텐트를 이만큼 확신한다(일부만 받으면 그 비율만큼).
 * 기본 엔터티(날짜 · 숫자 · 휴대폰 등)는 세지 않는다 — 「내일」 · 「3명」만으로 시나리오가 시작되지 않게.
 */
export const ENTITY_ONLY_CONF = 0.8;

export function scoreIntents(text: string, intents: Intent[], entities: Entity[]): Scored[] {
  const q = tokens(text, entities);
  const said = new Set(extractEntities(text, entities).map((g) => g.entity));
  const covers = (intent: Intent) => intent.slots.filter((slot) => said.has(slot.entity)).length;
  const own = [...said].filter((id) => entities.some((e) => e.id === id));
  if (!q.length && own.length) {
    return intents.map((intent) => {
      const got = intent.examples.some((e) => e.trained) ? own.filter((id) => intent.slots.some((slot) => slot.entity === id)).length : 0;
      return { intent, conf: got ? Math.round((ENTITY_ONLY_CONF * got) / own.length * 100) / 100 : 0, example: got ? `(엔터티만 — 슬롯 ${got}/${own.length}개로 받음)` : '' };
    }).sort((a, b) => b.conf - a.conf || covers(b.intent) - covers(a.intent));
  }
  return intents.map((intent) => {
    let best = 0, example = '';
    intent.examples.filter((e) => e.trained).forEach((e) => { const s = sentenceSim(q, tokens(e.text, entities)); if (s > best) { best = s; example = e.text; } });
    return { intent, conf: Math.min(0.99, Math.round(best * 100) / 100), example };
  }).sort((a, b) => b.conf - a.conf || covers(b.intent) - covers(a.intent));
}

export const DEFAULT_NLU: Nlu = { ok: 0.6, ask: 0.4 };
export type Band = 'ok' | 'ask' | 'fail';
/** 확신 기준 이상이면 바로 시작(ok), 되묻기 기준 이상이면 되묻고(ask), 그 아래면 못 알아들은 것(fail) */
export const bandOf = (nlu: Nlu | undefined, conf: number): Band => { const n = nlu || DEFAULT_NLU; return conf >= n.ok ? 'ok' : conf >= n.ask ? 'ask' : 'fail'; };

/**
 * 임베딩으로 견줄 말의 모양 — 엔터티 자리를 엔터티 이름으로 바꾼다(「블랙 코트 보여줘」 → 「[상품 조건] [상품 종류] 보여줘」).
 * 무엇을 말했는지가 아니라 어떻게 말했는지(말투 · 동사)를 견주게 해, 「금액 별로 다시 정렬해서 보여줘」와 「자켓 낮은 가격순으로 보여줘」를 가깝게 만든다.
 * 같은 엔터티가 이어지면 하나로 묶는다(「[상품 조건] [상품 조건]」 → 「[상품 조건]」)
 */
export function intentShape(text: string, entities: Entity[]): string {
  const t = String(text || '');
  let out = '', at = 0;
  for (const g of extractEntities(t, entities).sort((a, b) => a.s - b.s)) { out += `${t.slice(at, g.s)} [${entityName(entities, g.entity)}] `; at = g.e; }
  out += t.slice(at);
  return out.replace(/(\[[^\]]+\])(\s*\1)+/g, '$1').replace(/\s+/g, ' ').trim();
}
