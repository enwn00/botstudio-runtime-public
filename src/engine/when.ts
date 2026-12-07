// 고객이 적은 날짜 · 시각을 읽는다 — 입력 폼의 「날짜」 · 「시간」 항목이 쓴다.
// 달력 라이브러리 없이, 예약 문의에 흔한 꼴만 다룬다(「내일」 · 「다음 주 금요일」 · 「12월 3일」 · 「오후 2시」 · 「14:30」).
// 읽지 못한 말은 null 로 돌려주고, 폼이 다시 적어 달라고 한다 — 짐작해서 채우지 않는다.
// 날짜는 모두 한국 시간의 날짜다. 서버가 UTC 로 돌아도 「오늘」은 한국의 오늘이어야 한다.

const DAY = 86_400_000;
const WEEKDAYS = '일월화수목금토';

/**
 * 그 순간의 한국 날짜를 「그날 정오(UTC)」의 Date 로 돌려준다. 날짜끼리의 셈과 견주기는 이 값으로 한다.
 * 한국은 서머타임이 없어 UTC+9 로 고정이고, 정오에 두면 하루(DAY)를 더하고 빼도 날짜가 어긋나지 않는다.
 */
export function kstDay(now: Date = new Date()): Date {
  const kst = new Date(now.getTime() + 9 * 3_600_000);
  return new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), 12));
}

/** 「2026-11-28」 꼴 */
export const isoDay = (day: Date): string => day.toISOString().slice(0, 10);

/** 「11/29(일)」 꼴. 올해가 아니면 해를 붙인다(「2027/1/5(화)」) — 해가 넘어간 것을 고객이 알아보게 */
export function dayText(day: Date, today: Date = kstDay()): string {
  const year = day.getUTCFullYear() === today.getUTCFullYear() ? '' : `${day.getUTCFullYear()}/`;
  return `${year}${day.getUTCMonth() + 1}/${day.getUTCDate()}(${WEEKDAYS[day.getUTCDay()]})`;
}

/** 있는 날짜면 그날, 없는 날짜(2월 30일)면 null */
function dayOf(year: number, month: number, date: number): Date | null {
  const day = new Date(Date.UTC(year, month - 1, date, 12));
  return day.getUTCFullYear() === year && day.getUTCMonth() === month - 1 && day.getUTCDate() === date ? day : null;
}

/** 앞뒤 빈칸과, 날짜 · 시각 뒤에 붙여 쓰는 말(「내일로」 · 「2시에」 · 「금요일쯤이요」)을 뗀다 */
const bare = (text: string): string => String(text).replace(/\s+/g, ' ').trim().replace(/(이요|요)$/, '').replace(/(으로|로|에|쯤|부터)$/, '').trim();

const RELATIVE: Record<string, number> = { 그저께: -2, 어제: -1, 오늘: 0, 내일: 1, 모레: 2, 글피: 3 };
/** 해 없이 적은 날짜가 올해로는 이미 지났을 때, 내년으로 읽는 한도 — 이보다 멀면 지난 날짜를 적은 것으로 본다 */
const NEXT_YEAR_WITHIN_DAYS = 183;

/**
 * 고객이 적은 날짜를 읽는다. 지난 날짜도 그대로 돌려준다(받을지는 부르는 쪽이 정한다). 읽지 못하면 null.
 * - 오늘 · 내일 · 모레 · 글피 · 어제 · 그저께
 * - 금요일(다가오는 금요일, 오늘이 금요일이면 오늘) · 이번 주 금요일 · 다음 주 금요일 — 한 주는 월요일에 시작한다
 * - 12월 3일 · 12/3 — 해가 없으면 올해. 올해로는 지났고 내년으로 반년 안이면 내년(12월에 적은 「1월 5일」)
 * - 이번 달 20일 · 다음 달 3일 · 2026-12-03
 */
export function readDate(text: string, now: Date = new Date()): Date | null {
  const t = bare(text), today = kstDay(now);
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})[-./] ?(\d{1,2})[-./] ?(\d{1,2})(?: ?\([일월화수목금토]\))?$/.exec(t))) return dayOf(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})월 ?(\d{1,2})일(?: ?\(?[일월화수목금토](?:요일)?\)?)?$/.exec(t)) || (m = /^(\d{1,2})\/(\d{1,2})(?: ?\([일월화수목금토]\))?$/.exec(t))) {
    const thisYear = dayOf(today.getUTCFullYear(), +m[1], +m[2]), nextYear = dayOf(today.getUTCFullYear() + 1, +m[1], +m[2]);
    if (thisYear && thisYear >= today) return thisYear;
    if (nextYear && nextYear.getTime() - today.getTime() <= NEXT_YEAR_WITHIN_DAYS * DAY) return nextYear;
    return thisYear;
  }
  if ((m = /^(이번|다음) ?달 ?(\d{1,2})일$/.exec(t))) {
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + (m[1] === '다음' ? 1 : 0), 1, 12));
    return dayOf(first.getUTCFullYear(), first.getUTCMonth() + 1, +m[2]);
  }
  // 「내일 금요일」처럼 요일을 덧붙여도 앞말을 따른다
  if ((m = /^(그저께|어제|오늘|내일|모레|글피)(?: ?[일월화수목금토]요일)?$/.exec(t))) return new Date(today.getTime() + RELATIVE[m[1]] * DAY);
  if ((m = /^(?:(이번|다음) ?주 ?)?([일월화수목금토])요일$/.exec(t))) {
    const want = WEEKDAYS.indexOf(m[2]), todayIs = today.getUTCDay();
    if (!m[1]) return new Date(today.getTime() + ((want - todayIs + 7) % 7) * DAY);
    const monday = today.getTime() - ((todayIs + 6) % 7) * DAY;
    return new Date(monday + (((want + 6) % 7) + (m[1] === '다음' ? 7 : 0)) * DAY);
  }
  return null;
}

const KOREAN_HOURS: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12 };

/** 때를 붙인 1~12시를 24시간으로. 오전 12시 · 밤 12시는 자정, 낮 12시 · 오후 12시는 정오다 */
function hourOf(part: string, hour: number): number {
  switch (part) {
    case '오전': case '아침': case '새벽': return hour === 12 ? 0 : hour;
    case '오후': return hour === 12 ? 12 : hour + 12;
    case '낮': return hour >= 7 ? hour : hour + 12; // 낮 11시 · 낮 12시는 그대로, 낮 1시는 13시
    case '저녁': return hour === 12 ? 0 : hour + 12;
    default: return hour === 12 ? 0 : hour >= 6 ? hour + 12 : hour; // 밤 9시는 21시, 밤 1시는 01시
  }
}

/**
 * 고객이 적은 시각을 읽어, 자정부터 센 분으로 돌려준다. 읽지 못하면 null.
 * 때(오전 · 오후 …) 없이 적은 1~11시는 'ampm' — 「2시」가 14시인지 02시인지 짐작하지 않고 되묻게 한다.
 * 때 없이 적은 12시는 정오로, 13~23시와 「14:30」 꼴은 적힌 대로 읽는다.
 */
export function readTime(text: string): number | 'ampm' | null {
  const t = bare(text);
  if (t === '정오') return 12 * 60;
  if (t === '자정') return 0;
  let m: RegExpExecArray | null;
  if ((m = /^(\d{1,2}):(\d{2})$/.exec(t))) return +m[1] <= 23 && +m[2] <= 59 ? +m[1] * 60 + +m[2] : null;
  if (!(m = /^(?:(오전|오후|아침|저녁|밤|새벽|낮) ?)?(\d{1,2}|열두|열한|열|아홉|여덟|일곱|여섯|다섯|네|세|두|한) ?시(?: ?(\d{1,2})분| ?(반))?$/.exec(t))) return null;
  const hour = /^\d/.test(m[2]) ? +m[2] : KOREAN_HOURS[m[2]];
  const minute = m[4] ? 30 : m[3] ? +m[3] : 0;
  if (minute > 59 || hour > 24 || (hour === 24 && minute > 0)) return null;
  if (hour === 0 || hour >= 13) return (hour % 24) * 60 + minute; // 24시간으로 적었으면 때가 붙어도 적힌 대로(「오후 14시」)
  if (!m[1]) return hour === 12 ? 12 * 60 + minute : 'ampm';
  return hourOf(m[1], hour) * 60 + minute;
}

/** 분을 「14:00」 꼴로 */
export const clockText = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/* ── 기간(4-10): 「어제 · 지난주 · 최근 7일 · 11월 · 12월 1일~7일」을 시작 · 끝 날짜로 ── */
/** 읽은 기간 — 시작 · 끝(끝 포함)과 표시 글(「12/1(화)~12/7(월)」, 하루면 「12/5(토)」) */
export interface Period { from: Date; to: Date; text: string }
/** 기간 하나의 최대 길이(일) — 넘으면 읽지 못함 */
export const PERIOD_MAX_DAYS = 366;

const addDays = (day: Date, n: number) => new Date(day.getTime() + n * DAY);
/** 달의 마지막 날 */
const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0, 12));
/** n 달 앞의 같은 날 — 그 달에 그날이 없으면 그 달 마지막 날(5/31 의 석 달 전은 2/28) */
function monthsBack(day: Date, n: number): Date {
  const y = day.getUTCFullYear(), m = day.getUTCMonth() - n;
  const end = new Date(Date.UTC(y, m + 1, 0, 12));
  return new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), Math.min(day.getUTCDate(), end.getUTCDate()), 12));
}

function periodOf(from: Date | null, to: Date | null, today: Date): Period | null {
  if (!from || !to || from > to || (to.getTime() - from.getTime()) / DAY + 1 > PERIOD_MAX_DAYS) return null;
  const text = isoDay(from) === isoDay(to) ? dayText(from, today) : `${dayText(from, today)}~${dayText(to, today)}`;
  return { from, to, text };
}

/** 범위의 한쪽 날 — 「12월 1일」 · 「1일」 · 「12/1」. 달이 없으면 null 달 */
const sideOf = (t: string): { month: number | null; date: number } | null => {
  let m = /^(?:(\d{1,2})월 ?)?(\d{1,2})일$/.exec(t);
  if (m) return { month: m[1] ? +m[1] : null, date: +m[2] };
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(t);
  return m ? { month: +m[1], date: +m[2] } : null;
};

/**
 * 고객이 말한 조회 기간을 읽는다(기준은 한국 날짜). 읽지 못하면 null — 짐작해서 채우지 않는다.
 * 이번 주 · 이번 달 · 올해 · 이번 달 이름의 끝은 오늘(조회 기간은 미래를 담지 않음). 범위로 적은 끝은 적힌 대로.
 * 「최근 n」은 오늘 포함, 「지난 n」은 어제까지. 주는 월요일에 시작한다. 시작이 끝보다 뒤 · 366일을 넘으면 null
 */
export function readPeriod(text: string, now: Date = new Date()): Period | null {
  const t = String(text).replace(/\s+/g, ' ').trim().replace(/(이요|요)$/, '').replace(/(동안|사이)$/, '').trim(), today = kstDay(now);
  const y = today.getUTCFullYear(), mo = today.getUTCMonth() + 1;
  let m: RegExpExecArray | null;
  if ((m = /^(오늘|어제|그저께|그제)$/.exec(t))) { const d = addDays(today, { 오늘: 0, 어제: -1, 그저께: -2, 그제: -2 }[m[1]]!); return periodOf(d, d, today); }
  const monday = addDays(today, -((today.getUTCDay() + 6) % 7));
  if ((m = /^(이번|지난|지지난) ?주$/.exec(t))) {
    const back = { 이번: 0, 지난: 1, 지지난: 2 }[m[1]]!;
    return back ? periodOf(addDays(monday, -7 * back), addDays(monday, -7 * back + 6), today) : periodOf(monday, today, today);
  }
  if ((m = /^(이번|지난) ?달$/.exec(t))) {
    if (m[1] === '이번') return periodOf(new Date(Date.UTC(y, mo - 1, 1, 12)), today, today);
    return periodOf(new Date(Date.UTC(y, mo - 2, 1, 12)), monthEnd(y, mo - 1), today);
  }
  if ((m = /^(\d{1,2})월$/.exec(t))) {
    const n = +m[1]; if (n < 1 || n > 12) return null;
    const year = n > mo ? y - 1 : y, end = monthEnd(year, n);
    return periodOf(new Date(Date.UTC(year, n - 1, 1, 12)), end > today ? today : end, today);
  }
  if (t === '올해') return periodOf(new Date(Date.UTC(y, 0, 1, 12)), today, today);
  if (t === '작년' || t === '지난해') return periodOf(new Date(Date.UTC(y - 1, 0, 1, 12)), new Date(Date.UTC(y - 1, 11, 31, 12)), today);
  if ((m = /^(최근|지난) ?(\d{1,3}) ?(일|주|개월|달)$/.exec(t))) {
    const n = +m[2]; if (n < 1) return null;
    const recent = m[1] === '최근', end = recent ? today : addDays(today, -1);
    if (m[3] === '일' || m[3] === '주') { const days = m[3] === '일' ? n : 7 * n; return periodOf(addDays(end, -(days - 1)), end, today); }
    return periodOf(recent ? addDays(monthsBack(today, n), 1) : monthsBack(today, n), end, today);
  }
  if ((m = /^(.+?) ?(?:~|-|부터) ?(.+?)(?: ?까지)?$/.exec(t))) {
    const a = sideOf(m[1].trim()), b = sideOf(m[2].trim());
    if (!a || !b) return null;
    const am = a.month ?? b.month ?? mo, bm = b.month ?? am;
    const from = dayOf(y, am, a.date), to = dayOf(bm < am ? y + 1 : y, bm, b.date);
    return periodOf(from, to, today);
  }
  return null;
}
