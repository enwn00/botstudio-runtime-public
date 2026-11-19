// 공개 스냅샷 — 설계 서비스(botstudio-api)가 넘기는 「지금 고객에게 나가야 하는 봇 한 벌」.
// 실행 서비스는 설계 서비스의 DB 를 읽지 않고 이 스냅샷만 본다. 모양은 botstudio-docker/docs/설계_MSA_전환.md 의 계약 1 과 같다.
import { normalizeGraph } from './engine/graph.ts';
import type { Bot, Entity, FlowKind, Graph, Slot } from './engine/types.ts';

export interface IntroMenu { icon?: string; label: string; say: string }
export interface Intro { use: boolean; greeting: string; highlight: string; sub: string; menus: IntroMenu[] }

export interface Snapshot {
  botId: string;
  /** 봇마다 1씩 오르는 번호. 공개 · 학습 · 스킨 저장이 모두 이 번호를 올린다 */
  release: number;
  createdAt: string;
  reason: string;
  name: string;
  channels: string[];
  skin: Record<string, unknown>;
  intro: Intro;
  nlu: { ok: number; ask: number };
  /** 학습된 예시 문장만 들어 있다 */
  intents: { name: string; examples: string[]; slots: Slot[]; answer: string }[];
  entities: Entity[];
  /** 켜져 있고 공개된 흐름(모듈 포함)의 운영 그래프 */
  flows: { id: string; name: string; kind: FlowKind; ver: number; graph: Graph }[];
}

export const FLOW_KINDS: FlowKind[] = ['일반', '모듈', '시작', '폴백', '상담사', '이벤트'];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';

/** 받은 것이 스냅샷 모양인지 본다. 문제가 있으면 사람이 읽을 문장을 돌려준다(비어 있으면 통과). */
export function snapshotErrors(input: unknown): string[] {
  if (!isObject(input)) return ['스냅샷은 JSON 객체여야 합니다.'];
  const errors: string[] = [];
  if (!isText(input.botId) || !/^[A-Za-z0-9_]{1,40}$/.test(input.botId)) errors.push('botId 는 영문 · 숫자 · 밑줄 1~40자여야 합니다.');
  if (!Number.isInteger(input.release) || (input.release as number) < 1) errors.push('release 는 1 이상의 정수여야 합니다.');
  if (!isText(input.name) || !input.name.trim()) errors.push('name(봇 이름)이 비어 있습니다.');
  if (!isObject(input.skin)) errors.push('skin 이 없습니다.');
  if (!isObject(input.intro) || typeof input.intro.use !== 'boolean' || !Array.isArray(input.intro.menus)) errors.push('intro 의 모양이 맞지 않습니다(use · menus).');
  const nlu = input.nlu;
  if (!isObject(nlu) || typeof nlu.ok !== 'number' || typeof nlu.ask !== 'number' || !(nlu.ask > 0 && nlu.ask < nlu.ok && nlu.ok <= 1)) errors.push('nlu 는 0 < ask < ok ≤ 1 이어야 합니다.');
  if (!Array.isArray(input.entities)) errors.push('entities 는 배열이어야 합니다.');
  if (!Array.isArray(input.intents)) errors.push('intents 는 배열이어야 합니다.');
  else input.intents.forEach((it, i) => {
    if (!isObject(it) || !isText(it.name) || !Array.isArray(it.examples) || !it.examples.every(isText) || !Array.isArray(it.slots)) errors.push(`intents[${i}] 의 모양이 맞지 않습니다(name · examples · slots).`);
  });
  if (!Array.isArray(input.flows)) errors.push('flows 는 배열이어야 합니다.');
  else {
    const ids = new Set<string>();
    input.flows.forEach((f, i) => {
      if (!isObject(f) || !isText(f.id) || !isText(f.name) || !FLOW_KINDS.includes(f.kind as FlowKind) || !Number.isInteger(f.ver)) { errors.push(`flows[${i}] 의 모양이 맞지 않습니다(id · name · kind · ver).`); return; }
      if (ids.has(f.id)) errors.push(`흐름 id 가 겹칩니다: ${f.id}`);
      ids.add(f.id);
      const g = f.graph;
      if (!isObject(g) || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) errors.push(`흐름 「${f.name}」에 그래프(nodes · edges)가 없습니다.`);
      else if (g.nodes.filter((n) => isObject(n) && n.type === 'start').length !== 1) errors.push(`흐름 「${f.name}」의 시작 노드가 하나가 아닙니다.`);
    });
  }
  return errors;
}

/** 스냅샷을 엔진이 쓰는 봇 모양으로 바꾼다. 실행 서비스에서는 운영 그래프가 곧 그래프다. */
export function toBot(s: Snapshot): Bot {
  return {
    id: s.botId, name: s.name, desc: '', channels: s.channels, created: null,
    intents: s.intents.map((it) => ({ name: it.name, desc: '', examples: it.examples.map((text) => ({ text, trained: true })), slots: it.slots, answer: it.answer || '' })),
    entities: s.entities, nlu: s.nlu, contexts: [], history: [], evals: [], evalRun: null,
    flows: s.flows.map((f) => {
      const graph = normalizeGraph(structuredClone(f.graph));
      return { id: f.id, name: f.name, kind: f.kind, active: true, graph, saved: graph, savedName: f.name, live: { ver: f.ver, graph, at: '' }, updated: '', dirty: false };
    }),
  };
}
