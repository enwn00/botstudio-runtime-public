// AI 봇 만들기 — 만들기 도구 묶음(AIB-C). 모두 그 대화의 봇 하나의 초안만 건드리고, 실행은 설계 서비스(api)의 도구 경로가 한다.
// 공개 · 학습 · 삭제 · 설정 도구는 없다(공개는 관리자가 기존 공개 창에서 한다). 서버 검사에 막히면 그 문장이 도구 결과(is_error)로 가서 에이전트가 고친다.
// 입력은 strict 스키마로 API 가 지키게 하고, parse 에서 한 번 더 본다(zod 는 쓰지 않는다).
// 시나리오 그래프처럼 모양이 자유로운 것은 JSON 글(graph_json)로 받는다 — strict 스키마가 자유 객체를 받지 않기 때문이다.
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';
import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { AgentApi } from './agent-api.ts';

type Schema = Record<string, unknown>;
class BadInput extends Error {}

const obj = (properties: Record<string, Schema>): Schema => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const str = (description: string): Schema => ({ type: 'string', description });
const strs = (description: string): Schema => ({ type: 'array', items: { type: 'string' }, description });

function tool<T>(name: string, description: string, input_schema: Schema, parse: (v: Record<string, unknown>) => T, run: (input: T) => Promise<unknown>): BetaRunnableTool<T> {
  return {
    type: 'custom',
    name,
    description,
    strict: true,
    input_schema: input_schema as BetaTool['input_schema'],
    parse: (content: unknown) => {
      if (!content || typeof content !== 'object' || Array.isArray(content)) throw new BadInput('입력은 객체여야 합니다.');
      return parse(content as Record<string, unknown>);
    },
    run: async (input) => {
      const out = await run(input);
      return typeof out === 'string' ? out : JSON.stringify(out);
    },
  };
}

// ── 입력 검사 도우미 ─────────────────────────────────────────
const text = (v: unknown, label: string, max: number, { allowEmpty = false } = {}): string => {
  if (typeof v !== 'string') throw new BadInput(`${label} 는 글이어야 합니다.`);
  const t = v.trim();
  if ((!allowEmpty && !t) || t.length > max) throw new BadInput(`${label} 는 ${allowEmpty ? 0 : 1}~${max}자여야 합니다.`);
  return t;
};
const list = <T>(v: unknown, label: string, max: number, each: (x: unknown, i: number) => T, { min = 1 } = {}): T[] => {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw new BadInput(`${label} 는 ${min}~${max}개의 목록이어야 합니다.`);
  return v.map(each);
};
const record = (v: unknown, label: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadInput(`${label} 의 칸은 객체여야 합니다.`);
  return v as Record<string, unknown>;
};

export interface Entity { id: string; name: string; type: 'list' | 'regex'; values: { value: string; synonyms: string[] }[]; pattern: string }
export interface Intent { name: string; desc: string; examples: string[]; answer: string }

/** 테스트 대화의 한 줄 */
interface ViewMessage { type: string; text?: string; replies?: string[]; title?: string }
interface PreviewView { sessionId?: string; messages?: ViewMessage[] }

const transcriptOf = (messages: ViewMessage[]) => messages.map((m) => {
  const who = m.type === 'user' ? '고객' : m.type === 'bot' ? '봇' : m.type;
  const said = m.text ?? m.title ?? '';
  return `${who}: ${said}${m.replies?.length ? ` [보기: ${m.replies.join(' · ')}]` : ''}`;
});

/* ── 회귀 시험 다시 돌리기 — 관리자 화면(admin src/lib/regression.ts)과 같은 견주기: 턴마다 새로 나온 봇 응답 글과 지나간 노드가 차례까지 같아야 통과 ── */
interface RegExpect { say: string[]; nodes: string[] }
interface RegTest { id: number; name: string; start: Record<string, unknown>; steps: { input: unknown; expect: RegExpect }[] }
interface RegView { sessionId?: string; messages?: (ViewMessage & { index?: number })[]; turn?: { path?: { node: string }[] } }
interface RegFailure { id: number; name: string; error?: string; turns: { turn: number; expect: RegExpect; got: RegExpect }[] }

/** 메시지 하나를 견줄 글 한 줄로 — 봇 말은 글 그대로, 안내 · 폼 · 목록 · 웹 · 차트는 종류와 제목 */
const regLine = (m: ViewMessage): string | null => (m.type === 'user' ? null : m.type === 'bot' ? m.text ?? '' : m.type === 'notice' ? `[안내] ${m.text ?? ''}` : `[${m.type}] ${m.title ?? ''}`.trim());
const regExpectOf = (v: RegView, seen: number): RegExpect => ({
  say: (v.messages ?? []).filter((m) => (m.index ?? 0) >= seen).map(regLine).filter((x): x is string => x !== null),
  nodes: (v.turn?.path ?? []).map((p) => p.node),
});
const regSeen = (v: RegView) => (v.messages ?? []).reduce((n, m) => Math.max(n, (m.index ?? 0) + 1), 0);
const sameList = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 시험 하나 — 통과면 null, 아니면 틀린 턴(앞에서 3개까지)과 멈춘 까닭 */
async function replay(api: AgentApi, t: RegTest): Promise<RegFailure | null> {
  const wrong: RegFailure['turns'] = [];
  const check = (i: number, v: RegView, seen: number) => {
    const expect = t.steps[i].expect, got = regExpectOf(v, seen);
    if (!sameList(expect.say, got.say) || !sameList(expect.nodes, got.nodes)) wrong.push({ turn: i + 1, expect, got });
  };
  let sid = '';
  let done = 0;
  try {
    const start = t.start && typeof t.start === 'object' && !Array.isArray(t.start) ? t.start : {};
    const vars = start.vars && typeof start.vars === 'object' && !Array.isArray(start.vars) ? start.vars : {};
    const started = await api.call<RegView>('POST', '/preview/sessions', { from: null, toolResults: {}, ...start, vars });
    sid = started.sessionId ?? '';
    let seen = regSeen(started);
    check(0, started, 0);
    done = 1;
    for (const [i, step] of t.steps.entries()) {
      if (i === 0) continue;
      if (!step.input) break;
      const v = await api.call<RegView>('POST', `/preview/sessions/${sid}/input`, { input: step.input, toolResults: {} });
      check(i, v, seen);
      seen = regSeen(v);
      done = i + 1;
    }
  } catch (e) {
    return { id: t.id, name: t.name, error: `${done + 1}번째 턴에서 멈춤: ${e instanceof Error ? e.message : String(e)}`, turns: wrong.slice(0, 3) };
  } finally {
    if (sid) await api.call('DELETE', `/preview/sessions/${sid}`).catch(() => undefined);
  }
  return wrong.length || done < t.steps.length ? { id: t.id, name: t.name, ...(done < t.steps.length ? { error: `${t.steps.length}턴 중 ${done}턴만 돌았습니다.` } : {}), turns: wrong.slice(0, 3) } : null;
}

/* ── 판 비교 — 노드는 id 로, 간선은 출발 · 포트 · 도착으로 견준다 ── */
interface GraphNode { id: string; type?: string; title?: string; cfg?: unknown }
interface GraphEdge { from: string; port?: string; to: string }
interface Graph { nodes?: GraphNode[]; edges?: GraphEdge[] }
interface FlowView { graph?: Graph | null; live?: { ver: number; graph?: Graph | null } | null }

const versionRef = (v: unknown, label: string): string => {
  const t = text(v, label, 10).toLowerCase().replace(/^v/, '');
  if (t === 'live' || t === 'draft' || /^[1-9][0-9]{0,5}$/.test(t)) return t;
  throw new BadInput(`${label} 는 live · draft · 판 번호(예: 2) 가운데 하나여야 합니다.`);
};
const DIFF_MAX = 30;
const nodeOf = (n: GraphNode) => ({ id: n.id, type: n.type ?? '', title: n.title ?? '' });
const edgeKey = (e: GraphEdge) => `${e.from} -(${e.port ?? ''})-> ${e.to}`;

export function diffGraphs(a: Graph | null, b: Graph | null) {
  const an = new Map((a?.nodes ?? []).map((n) => [n.id, n])), bn = new Map((b?.nodes ?? []).map((n) => [n.id, n]));
  const added = [...bn.values()].filter((n) => !an.has(n.id)).map(nodeOf);
  const removed = [...an.values()].filter((n) => !bn.has(n.id)).map(nodeOf);
  const changed = [...bn.values()].filter((n) => an.has(n.id)).flatMap((n) => {
    const o = an.get(n.id)!;
    const fields = (['type', 'title', 'cfg'] as const).filter((k) => JSON.stringify(o[k] ?? null) !== JSON.stringify(n[k] ?? null));
    return fields.length ? [{ ...nodeOf(n), fields }] : [];
  });
  const ae = new Set((a?.edges ?? []).map(edgeKey)), be = new Set((b?.edges ?? []).map(edgeKey));
  const edgesAdded = [...be].filter((k) => !ae.has(k)), edgesRemoved = [...ae].filter((k) => !be.has(k));
  const cut = <T>(xs: T[]) => xs.slice(0, DIFF_MAX);
  return {
    same: !added.length && !removed.length && !changed.length && !edgesAdded.length && !edgesRemoved.length,
    counts: { added: added.length, removed: removed.length, changed: changed.length, edgesAdded: edgesAdded.length, edgesRemoved: edgesRemoved.length },
    added: cut(added), removed: cut(removed), changed: cut(changed), edgesAdded: cut(edgesAdded), edgesRemoved: cut(edgesRemoved),
  };
}

/** 쓰기 도구 — 관리자가 계획을 확인하기 전에는 거절한다(AIB-12). api 도 토큰의 확인 표시로 한 번 더 막는다 */
export const WRITE_TOOL_NAMES = ['save_entities', 'save_intents', 'save_flow', 'save_knowledge', 'save_evals'];
export const NOT_CONFIRMED = '관리자가 계획을 확인하기 전에는 초안을 쓸 수 없습니다. show_plan 으로 계획을 보이고 확인을 기다리세요.';

/** 확인 전이면 쓰기 도구의 실행을 거절로 바꾼다 — 입력 검사는 그대로 하고, 설계 서비스는 부르지 않는다 */
function gated(t: BetaRunnableTool, canWrite: () => boolean): BetaRunnableTool {
  if (!WRITE_TOOL_NAMES.includes(t.name)) return t;
  const run = t.run.bind(t);
  return { ...t, run: async (input, ctx) => { if (!canWrite()) throw new Error(NOT_CONFIRMED); return run(input, ctx); } } as BetaRunnableTool;
}

/**
 * 만들기 도구 묶음 — api 는 그 봇 · 그 실행의 토큰을 실은 클라이언트.
 * canWrite 는 대화 상태(관리자가 계획을 확인했는가)를 본다. 주지 않으면 늘 쓸 수 있다(도구만 따로 시험할 때).
 */
export function builderTools(api: AgentApi, { canWrite = () => true }: { canWrite?: () => boolean } = {}): BetaRunnableTool[] {
  return allTools(api).map((t) => gated(t, canWrite));
}

function allTools(api: AgentApi): BetaRunnableTool[] {
  return [
    tool('read_bot', '지금 봇의 인텐트 · 엔터티 · 시나리오 · 지식 문서 · 평가 세트를 읽는다. 만들기 전에, 그리고 저장이 막혔을 때 다시 읽는다.',
      obj({}), () => ({}), () => api.call('GET', '')),

    tool('read_doc', '지식 문서 하나의 제목 · 본문을 읽는다. 관리자가 넘긴 자료 문서(요청에 적힌 키)를 읽을 때 쓴다.',
      obj({ doc_id: str('문서 키') }),
      (v) => {
        const id = text(v.doc_id, 'doc_id', 40);
        if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) throw new BadInput('doc_id 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.');
        return { id };
      },
      (input) => api.call('GET', `/knowledge/${encodeURIComponent(input.id)}`)),

    tool('save_entities', '새 엔터티를 더한다(있는 엔터티는 바꿀 수 없다 — 관리자가 고친다). type 이 list 면 values(값과 동의어), regex 면 pattern 을 쓴다. id 는 영문 소문자로 시작하는 영문 소문자 · 숫자 · 밑줄.',
      obj({ entities: { type: 'array', items: obj({
        id: str('엔터티 ID, 예: order_no'), name: str('화면에 보일 이름, 40자까지'),
        type: { type: 'string', enum: ['list', 'regex'] },
        values: { type: 'array', items: obj({ value: str('값'), synonyms: strs('동의어') }) },
        pattern: str('regex 일 때 정규식, list 면 빈 글'),
      }) } }),
      (v): { entities: Entity[] } => ({ entities: list(v.entities, 'entities', 20, (x) => {
        const e = record(x, 'entities');
        const type = e.type === 'regex' ? 'regex' : e.type === 'list' ? 'list' : null;
        if (!type) throw new BadInput('type 은 list · regex 가운데 하나여야 합니다.');
        return {
          id: text(e.id, 'id', 40), name: text(e.name, 'name', 40), type,
          values: list(e.values, 'values', 200, (r) => { const row = record(r, 'values'); return { value: text(row.value, 'value', 80), synonyms: list(row.synonyms, 'synonyms', 30, (s) => text(s, 'synonym', 80), { min: 0 }) }; }, { min: 0 }),
          pattern: text(e.pattern, 'pattern', 200, { allowEmpty: true }),
        };
      }) }),
      (input) => api.call('POST', '/entities', { entities: input.entities.map((e) => ({ ...e, desc: '' })) })),

    tool('save_intents', '인텐트를 더하거나, 있는 인텐트에 예시 문장을 더한다. 있는 인텐트의 desc · answer 는 바꿀 수 없으니 빈 글로 둔다. 예시는 학습 전이라 고객에게 나가지 않고, 테스트 대화 · 나누기 · 평가에는 쓰인다. 인텐트마다 예시를 5개 이상 넣는다.',
      obj({ intents: { type: 'array', items: obj({
        name: str('인텐트 이름, 예: 환불 요청'), desc: str('설명(있는 인텐트면 빈 글)'),
        examples: strs('고객이 할 법한 예시 문장'), answer: str('시나리오 없이 바로 줄 간편 답(없으면 빈 글)'),
      }) } }),
      (v): { intents: Intent[] } => ({ intents: list(v.intents, 'intents', 30, (x) => {
        const i = record(x, 'intents');
        return { name: text(i.name, 'name', 40), desc: text(i.desc, 'desc', 200, { allowEmpty: true }), examples: list(i.examples, 'examples', 100, (s) => text(s, 'example', 200), { min: 0 }), answer: text(i.answer, 'answer', 1000, { allowEmpty: true }) };
      }) }),
      (input) => api.call('POST', '/intents', { intents: input.intents.map((i) => ({ ...i, slots: [] })) })),

    tool('save_flow', '시나리오를 초안으로 저장한다(공개하지 않는다). update 가 false 면 새로 만들고, true 면 이 실행이 만든 시나리오를 고친다(base_rev 는 지난 저장에서 받은 rev, 모르면 빈 글). graph_json 은 {"nodes":[...],"edges":[...]} JSON 글이다 — 노드는 id · type(start · message · choice · form · condition · set · jump · end · handoff · doc …) · title · cfg · x · y, 시작 노드는 하나이고 cfg.intent 에 시작 인텐트 이름을 넣는다. 간선은 id · from · port · to.',
      obj({ flow_id: str('시나리오 키, 영문 · 숫자 · 밑줄 1~40자'), name: str('시나리오 이름'), update: { type: 'boolean' }, base_rev: str('고칠 때 지난 rev, 아니면 빈 글'), graph_json: str('그래프 JSON 글') }),
      (v) => {
        const id = text(v.flow_id, 'flow_id', 40);
        if (!/^[A-Za-z0-9_]{1,40}$/.test(id)) throw new BadInput('flow_id 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.');
        let graph: unknown;
        try { graph = JSON.parse(text(v.graph_json, 'graph_json', 200_000)); } catch (e) { throw e instanceof BadInput ? e : new BadInput('graph_json 이 JSON 이 아닙니다.'); }
        const g = record(graph, 'graph_json');
        if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw new BadInput('graph_json 에는 nodes · edges 배열이 있어야 합니다.');
        return { id, name: text(v.name, 'name', 80), update: v.update === true, baseRev: text(v.base_rev, 'base_rev', 100, { allowEmpty: true }), graph: g };
      },
      async (input) => {
        const saved = input.update
          ? await api.call<{ id: string; rev: string }>('PUT', `/flows/${input.id}`, { name: input.name, graph: input.graph, ...(input.baseRev ? { baseRev: input.baseRev } : {}) })
          : await api.call<{ id: string; rev: string }>('POST', '/flows', { id: input.id, name: input.name, kind: 'scenario', graph: input.graph });
        return { saved: saved.id, rev: saved.rev, note: '초안으로 저장했습니다. 공개는 관리자가 합니다.' };
      }),

    tool('save_knowledge', '지식 문서를 초안으로 넣거나(doc_id 빈 글) 이 실행이 넣은 문서를 고친다(doc_id 에 키). 본문은 마크다운. 공개하지 않는다. 웹 페이지나 PDF 파일의 주소를 source_url 에 넣으면 그 주소의 본문(PDF 는 쪽마다 글)을 가져와 새 문서로 넣는다 — 그때 doc_id · title · body 는 빈 글로 둔다.',
      obj({ doc_id: str('고칠 문서 키, 새 문서면 빈 글'), title: str('제목, 80자까지(source_url 이면 빈 글)'), body: str('본문(마크다운, source_url 이면 빈 글)'), source_url: str('가져올 웹 페이지 · PDF 주소(http · https), 직접 쓸 때는 빈 글') }),
      (v) => {
        const sourceUrl = v.source_url === undefined ? '' : text(v.source_url, 'source_url', 2000, { allowEmpty: true });
        if (!sourceUrl) return { docId: text(v.doc_id, 'doc_id', 40, { allowEmpty: true }), title: text(v.title, 'title', 80), body: text(v.body, 'body', 100_000), sourceUrl };
        if (!/^https?:\/\//i.test(sourceUrl)) throw new BadInput('source_url 은 http:// 또는 https:// 로 시작해야 합니다.');
        if (text(v.doc_id, 'doc_id', 40, { allowEmpty: true })) throw new BadInput('주소에서 가져오는 문서는 새 문서로만 넣습니다. doc_id 를 빈 글로 두세요.');
        return { docId: '', title: '', body: '', sourceUrl };
      },
      async (input) => {
        if (input.sourceUrl) {
          const got = await api.call<{ id: string; title: string }>('POST', '/knowledge/url', { url: input.sourceUrl });
          return { saved: got.id, title: got.title, from: input.sourceUrl, note: '주소의 본문을 가져와 초안으로 넣었습니다. read_doc 으로 내용을 확인하세요. 공개는 관리자가 합니다.' };
        }
        const saved = input.docId
          ? await api.call<{ id: string }>('PUT', `/knowledge/${encodeURIComponent(input.docId)}`, { title: input.title, body: input.body })
          : await api.call<{ id: string }>('POST', '/knowledge', { title: input.title, body: input.body });
        return { saved: saved.id, title: input.title, note: '초안으로 넣었습니다. 공개는 관리자가 합니다.' };
      }),

    tool('test_chat', '초안 봇과 고객처럼 대화해 본다(봇 테스트 창과 같은 엔진, 학습 전 예시 포함). inputs 를 차례로 보내고 대화 전체를 돌려준다. 보기 버튼과 같은 글을 보내면 그 보기를 고른 것으로 본다.',
      obj({ inputs: strs('고객이 차례로 보낼 말, 1~10개') }),
      (v) => ({ inputs: list(v.inputs, 'inputs', 10, (s) => text(s, 'input', 500)) }),
      async (input) => {
        const started = await api.call<PreviewView>('POST', '/preview/sessions', {});
        const id = started.sessionId ?? '';
        let view: PreviewView = started;
        try {
          for (const said of input.inputs) {
            const last = [...(view.messages ?? [])].reverse().find((m) => m.type === 'bot');
            const asChoice = last?.replies?.includes(said);
            view = await api.call<PreviewView>('POST', `/preview/sessions/${id}/input`, { input: asChoice ? { type: 'choice', label: said } : { type: 'text', text: said } });
          }
        } finally {
          await api.call('DELETE', `/preview/sessions/${id}`).catch(() => undefined);
        }
        return transcriptOf(view.messages ?? []).join('\n');
      }),

    tool('classify', '문장마다 봇이 어디로 보내는지(인텐트 · 문서 · 상담사 · 근거 없음) 본다. 학습 전 예시까지 쓴다.',
      obj({ texts: strs('볼 문장, 1~20개') }),
      (v) => ({ texts: list(v.texts, 'texts', 20, (s) => text(s, 'text', 500)) }),
      async (input) => {
        const got = await api.call<{ results: { text: string; kind: string; label: string; conf?: number }[] }>('POST', '/preview/classify', { texts: input.texts });
        return got.results.map((r) => ({ text: r.text, kind: r.kind, label: r.label, conf: r.conf }));
      }),

    tool('save_evals', '평가 세트에 문장과 기대를 더한다. expect 는 인텐트 이름 · 「문서」 · 「상담사」 · 「근거 없음」 가운데 하나. 있는 문장은 그대로 둔다.',
      obj({ evals: { type: 'array', items: obj({ q: str('고객 문장'), expect: str('기대 결과') }) } }),
      (v) => ({ evals: list(v.evals, 'evals', 100, (x) => { const e = record(x, 'evals'); return [text(e.q, 'q', 200), text(e.expect, 'expect', 80)] as [string, string]; }) }),
      (input) => api.call('POST', '/evals', { evals: input.evals })),

    tool('run_evals', '평가 세트를 초안으로 돌려 정답률과 틀린 문장을 받는다.',
      obj({}), () => ({}), () => api.call('POST', '/evals/run')),

    tool('run_regression', '관리자가 봇 테스트에서 저장한 대화 단위 회귀 시험을 지금 초안으로 다시 돌려, 턴마다 봇 응답 · 지나간 노드가 저장한 기대와 같은지 본다. test_ids 가 비면 모두 돌린다. 시험을 고치거나 지우지는 않는다(기대값 바꾸기는 관리자가 한다).',
      obj({ test_ids: { type: 'array', items: { type: 'integer' }, description: '돌릴 시험 번호, 비면 모두' } }),
      (v) => ({ ids: list(v.test_ids ?? [], 'test_ids', 100, (x) => { if (!Number.isInteger(x)) throw new BadInput('test_ids 는 정수 목록이어야 합니다.'); return x as number; }, { min: 0 }) }),
      async (input) => {
        const all = await api.call<RegTest[]>('GET', '/regressions');
        const tests = input.ids.length ? all.filter((t) => input.ids.includes(t.id)) : all;
        const missing = input.ids.filter((id) => !all.some((t) => t.id === id));
        if (!tests.length) return { total: 0, passed: 0, failed: [], note: missing.length ? `없는 시험 번호: ${missing.join(', ')}` : '저장한 회귀 시험이 없습니다. 관리자가 봇 테스트에서 대화를 시험으로 저장하면 돌릴 수 있습니다.' };
        const failed: RegFailure[] = [];
        for (const t of tests) {
          const r = await replay(api, t);
          if (r) failed.push(r);
        }
        return { total: tests.length, passed: tests.length - failed.length, failed, ...(missing.length ? { note: `없는 시험 번호: ${missing.join(', ')}` } : {}) };
      }),

    tool('diff_versions', '시나리오 하나의 두 판을 견줘 더해진 · 빠진 · 바뀐 노드와 간선을 받는다. from · to 는 「live」(운영 판) · 「draft」(초안) · 판 번호(예: 「2」). 끝 보고 전에 from=live, to=draft 로 무엇이 바뀌었는지 본다. 판을 되돌리지는 않는다(되돌리기는 관리자가 판 비교 창에서 한다).',
      obj({ flow_id: str('시나리오 키'), from: str('기준 판: live · draft · 판 번호'), to: str('견줄 판: live · draft · 판 번호') }),
      (v) => ({ flowId: text(v.flow_id, 'flow_id', 40), from: versionRef(v.from, 'from'), to: versionRef(v.to, 'to') }),
      async (input) => {
        const path = `/flows/${encodeURIComponent(input.flowId)}`;
        let flow: FlowView | null = null;
        const graphOf = async (ref: string): Promise<{ graph: Graph | null; label: string }> => {
          if (ref === 'draft' || ref === 'live') {
            flow ??= await api.call<FlowView>('GET', path);
            if (ref === 'draft') return { graph: flow.graph ?? null, label: '초안' };
            return flow.live ? { graph: flow.live.graph ?? null, label: `운영 판 v${flow.live.ver}` } : { graph: null, label: '운영 판(아직 공개 안 함)' };
          }
          const got = await api.call<{ ver: number; graph: Graph }>('GET', `${path}/versions/${ref}`);
          return { graph: got.graph, label: `v${got.ver}` };
        };
        const a = await graphOf(input.from), b = await graphOf(input.to);
        return { flow: input.flowId, from: a.label, to: b.label, ...diffGraphs(a.graph, b.graph) };
      }),
  ];
}

/** 만들기 도구 이름 — 공개 · 학습 · 삭제 도구가 없음을 시험이 본다 */
export const BUILDER_TOOL_NAMES = ['read_bot', 'read_doc', 'save_entities', 'save_intents', 'save_flow', 'save_knowledge', 'test_chat', 'classify', 'save_evals', 'run_evals', 'run_regression', 'diff_versions'];
