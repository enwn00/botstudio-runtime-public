// 차트 노드의 설정 — 도구가 담아 둔 목록 변수(배열)에서 가로축 칸 하나와 세로축 숫자 칸(계열) 1~3개를 골라 선 · 막대 차트로 보인다.
// 그린 결과는 HTML 이 아니라 데이터(가로축 이름 · 계열 값 · 한 줄 요약)로 보낸다 — 화면(채팅창 · 관리자 테스트 탭)이 SVG 로 직접 그리고, 같은 데이터의 표를 늘 함께 둔다.
// 대화 실행 서비스(엔진)와 관리자 편집기(검사 · 설정 창)가 같이 쓴다 — botstudio-admin/src/lib/chart.ts 에 같은 사본이 있다(check-shared-code.sh).
// 설계 서비스의 ChartRules.php 가 같은 상한 · 문장으로 저장을 막는다.
import { maskBiz, maskPhone } from './mask.ts';
import type { Cfg } from './types.ts';

export const CHART_KINDS = ['line', 'bar'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const CHART_KIND_LABELS: Record<ChartKind, string> = { line: '선', bar: '막대' };
/** 정해 둔 다섯 색 — 이름만 저장하고, 실제 색(밝은 · 어두운 바탕)은 화면이 정한다. 아래 값은 밝은 바탕의 기본 */
export const CHART_COLORS = ['blue', 'orange', 'green', 'purple', 'red'] as const;
export type ChartColor = (typeof CHART_COLORS)[number];
export const CHART_COLOR_LABELS: Record<ChartColor, string> = { blue: '파랑', orange: '주황', green: '초록', purple: '보라', red: '빨강' };
export const CHART_LIMITS = { series: 3, field: 30, label: 20, unit: 10, title: 60, desc: 200, points: 60, defaultPoints: 31, x: 100, text: 500, cfgBytes: 16 * 1024 } as const;
/** 칸 이름 — 영문으로 시작하는 영문 · 숫자 · 밑줄 30자까지(도구 출력의 칸 이름) */
export const CHART_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,29}$/;
export const CHART_FAIL_TEXT = '차트를 그릴 자료를 불러오지 못했어요.';
export const CHART_EMPTY_TEXT = '보여 드릴 자료가 없어요.';

export interface ChartSeries { field: string; label: string; color: ChartColor }
export interface ChartSpec {
  source: string;
  kind: ChartKind;
  x: string;
  series: ChartSeries[];
  unit: string;
  title: string;
  desc: string;
  /** 그릴 점 수(앞에서부터) 1~60 */
  max: number;
  emptyText: string;
  failText: string;
}
/** 화면에 보내는 그린 결과 — 값을 못 읽은 점은 null(선은 끊고 막대는 비우고, 표에는 「—」) */
export interface ChartShown {
  kind: ChartKind;
  title: string;
  desc: string;
  unit: string;
  labels: string[];
  series: { label: string; color: ChartColor; values: (number | null)[] }[];
  summary: string;
  /** 대화의 그린 결과 상한을 넘겨 요약 글만 남겼다 */
  compacted?: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const int = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

/** 설정을 한 모양으로 — 모양이 틀린 칸은 빈 값 · 기본값(검사는 chartCfgErrors 가 따로 알린다). 계열 색을 비우면 차례대로 */
export function chartSpec(c: Cfg): ChartSpec {
  const series = (Array.isArray(c.series) ? c.series : []).map(obj).map((o, i): ChartSeries => ({
    field: str(o.field), label: str(o.label) || str(o.field),
    color: (CHART_COLORS as readonly unknown[]).includes(o.color) ? (o.color as ChartColor) : CHART_COLORS[i % CHART_COLORS.length],
  }));
  return {
    source: str(c.source), kind: c.kind === 'bar' ? 'bar' : 'line', x: str(c.x), series,
    unit: str(c.unit), title: str(c.title), desc: str(c.desc),
    max: int(c.max, 1, CHART_LIMITS.points, CHART_LIMITS.defaultPoints),
    emptyText: str(c.emptyText), failText: str(c.failText),
  };
}

/** 저장을 막는 규칙 — 상한 · 값의 범위. 만드는 중인 빈 것(원본 · 가로축 · 계열 없음)은 chartPublishErrors 가 본다. T 는 노드 이름(「…」) */
export function chartCfgErrors(c: Cfg, T: string): string[] {
  const L = CHART_LIMITS, out: string[] = [];
  const spec = chartSpec(c);
  if (c.kind !== undefined && !(CHART_KINDS as readonly unknown[]).includes(c.kind)) out.push(`${T}: 차트 모양은 「선」 · 「막대」 중 하나여야 합니다`);
  if (c.series !== undefined && !Array.isArray(c.series)) out.push(`${T}: 계열 목록의 모양이 맞지 않습니다`);
  if (spec.series.length > L.series) out.push(`${T}: 계열은 ${L.series}개까지입니다`);
  if (spec.x && !CHART_FIELD_RE.test(spec.x)) out.push(`${T}: 가로축 칸 이름은 영문으로 시작하는 영문 · 숫자 · 밑줄 ${L.field}자까지입니다`);
  const raw = (Array.isArray(c.series) ? c.series : []).map(obj);
  spec.series.forEach((s, i) => {
    const n = `${T}의 ${i + 1}번째 계열`;
    if (!CHART_FIELD_RE.test(s.field)) out.push(`${n}: 칸 이름은 영문으로 시작하는 영문 · 숫자 · 밑줄 ${L.field}자까지입니다`);
    if (s.label.length > L.label) out.push(`${n}: 표시명은 ${L.label}자까지입니다`);
    if (raw[i].color !== undefined && !(CHART_COLORS as readonly unknown[]).includes(raw[i].color)) out.push(`${n}: 색은 ${CHART_COLORS.map((k) => CHART_COLOR_LABELS[k]).join(' · ')} 중 하나여야 합니다`);
  });
  const fields = spec.series.map((s) => s.field).filter(Boolean);
  if (new Set(fields).size !== fields.length) out.push(`${T}: 같은 칸을 계열 둘에 쓸 수 없습니다`);
  if (spec.unit.length > L.unit) out.push(`${T}: 단위는 ${L.unit}자까지입니다`);
  if (spec.title.length > L.title) out.push(`${T}: 제목은 ${L.title}자까지입니다`);
  if (spec.desc.length > L.desc) out.push(`${T}: 설명은 ${L.desc}자까지입니다`);
  if (c.max !== undefined && c.max !== null && c.max !== spec.max) out.push(`${T}: 그릴 점 수는 1~${L.points}입니다`);
  if (spec.emptyText.length > L.text) out.push(`${T}: 0건 문구는 ${L.text}자까지입니다`);
  if (spec.failText.length > L.text) out.push(`${T}: 불러오지 못했을 때 문구는 ${L.text}자까지입니다`);
  if (new TextEncoder().encode(JSON.stringify(c)).length > L.cfgBytes) out.push(`${T}: 차트 설정이 ${L.cfgBytes / 1024}KB 를 넘습니다`);
  return out;
}

/** 공개를 막는 규칙(문제 탭의 오류) — 원본 · 가로축 · 계열 하나 이상 */
export function chartPublishErrors(c: Cfg, T: string): string[] {
  const spec = chartSpec(c), out: string[] = [];
  if (!spec.source) out.push(`${T}: 원본 목록 변수를 골라 주세요`);
  if (!spec.x) out.push(`${T}: 가로축 칸을 골라 주세요`);
  if (!spec.series.length) out.push(`${T}: 계열(세로축 숫자 칸)을 하나 이상 넣어 주세요`);
  return out;
}

/** 숫자 읽기 — 「1234」 · 「1,234」 · 「-3.5」 꼴만(앞뒤 빈칸은 무시). 못 읽으면 null */
export function chartNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(t)) return null;
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** 가로축 글 — 휴대폰 번호 · 사업자등록번호 꼴은 가린다(목록 · 폼과 같은 가리기) */
export function chartLabel(v: unknown): string {
  const t = (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '').trim().slice(0, CHART_LIMITS.x);
  return t
    .replace(/01[016789][- ]?\d{3,4}[- ]?\d{4}/g, (m) => maskPhone(m))
    .replace(/(?<!\d)\d{3}-?\d{2}-?\d{5}(?!\d)/g, (m) => maskBiz(m));
}

/** 세 자리마다 쉼표 — 소수는 둘째 자리까지 */
export function chartValueText(n: number): string {
  const [whole, frac] = (Math.round(n * 100) / 100).toString().split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
}

/**
 * 받은 목록을 그린 결과로 — 앞에서부터 max 개. 모든 값을 못 읽었으면 null(「불러오지 못함」).
 * 요약: 「11/30~12/6 주문 수 · 가장 많은 12/5 412건 · 가장 적은 12/1 120건」 — 계열마다 최대 · 최소와 그 가로축 값
 */
export function drawChart(spec: ChartSpec, data: unknown[], title: string, desc: string): ChartShown | null {
  const rows = data.slice(0, spec.max).map(obj);
  const labels = rows.map((r) => chartLabel(r[spec.x]));
  const series = spec.series.map((s) => ({ label: s.label, color: s.color, values: rows.map((r) => chartNumber(r[s.field])) }));
  if (!series.length || series.every((s) => s.values.every((v) => v === null))) return null;
  const span = labels.length > 1 ? `${labels[0]}~${labels[labels.length - 1]}` : labels[0] ?? '';
  const parts = series.map((s) => {
    const got = s.values.map((v, i) => [v, i] as const).filter((x): x is readonly [number, number] => x[0] !== null);
    if (!got.length) return `${s.label} 값 없음`;
    const hi = got.reduce((a, b) => (b[0] > a[0] ? b : a)), lo = got.reduce((a, b) => (b[0] < a[0] ? b : a));
    const at = ([v, i]: readonly [number, number]) => `${labels[i] || `${i + 1}번째`} ${chartValueText(v)}${spec.unit}`;
    return got.length === 1 ? `${s.label} ${at(hi)}` : `${s.label} · 가장 많은 ${at(hi)} · 가장 적은 ${at(lo)}`;
  });
  const summary = [span, parts.join(' / ')].filter(Boolean).join(' ');
  return { kind: spec.kind, title, desc, unit: spec.unit, labels, series, summary };
}
