// AI 봇 만들기 — 실행 하나를 시작하고, 진행 · 결과를 실행 기록(에이전트와의 대화)으로 남긴다.
// 실행은 요청과 따로 뒤에서 돈다(만들기는 몇 분 걸릴 수 있다). 화면은 기록을 읽어 진행을 본다.
// 키는 실행이 도는 동안 SDK 클라이언트 안(메모리)에만 있고, 기록 · 로그에는 남기지 않는다.
// 기록은 마지막으로 바뀐 지 정한 날(기본 30일)이 지나면 지운다(startAiRunSweeper).
import { randomUUID } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { AiRunRecord, Store } from '../store/store.ts';
import { AI_LIMITS, emptyUsage, runAgent, stopOf, type AiEffort, type AiLimits, type AiStop, type AiUsage } from './loop.ts';
import { AgentApi, type AgentLink } from './agent-api.ts';
import { builderTools } from './builder-tools.ts';
import { mockModel, mockScriptFor } from './mock.ts';
import { showPlanTool, type Plan } from './tools.ts';

export type AiRunMode = 'claude' | 'mock';
export const AI_RUN_MODES: AiRunMode[] = ['claude', 'mock'];
export const AI_PROMPT_MAX = 2000;

export interface AiRunState {
  mode: AiRunMode;
  prompt: string;
  plan: Plan | null;
  /** 끝났을 때만 — 도는 중이면 null */
  stop: AiStop | null;
  usage: AiUsage;
  limits: AiLimits;
  calls: number;
  toolRounds: number;
  /** 에이전트와의 대화. 도는 중에는 시작 문장만, 끝나면 전부 */
  messages: BetaMessageParam[];
}

export const AI_SYSTEM = [
  '너는 봇 스튜디오에서 관리자의 요청을 받아 상담 봇 초안을 만드는 도우미다.',
  '먼저 read_bot 으로 지금 봇을 읽고, 만들 것의 계획을 세워 show_plan 도구로 관리자에게 보인다.',
  '만들기는 엔터티 → 인텐트(예시 5개 이상) → 시나리오 → 지식 문서 → 평가 문장 순서로 하고, run_evals · test_chat 으로 확인해 틀린 것을 고친다.',
  '저장이 막히면 도구 결과의 문장을 읽고 고쳐서 다시 저장한다. 있는 엔터티 · 인텐트의 답 · 관리자가 만든 시나리오와 문서는 바꾸지 않는다.',
  '모두 초안이다. 학습과 공개는 하지 않는다 — 관리자가 기존 화면에서 직접 한다. 끝나면 만든 것 · 평가 정답률 · 고치지 못한 것을 짧게 보고한다.',
].join('\n');

export interface AiRunsOptions {
  /** 만들기 도구가 설계 서비스를 부를 때 쓰는 fetch — 시험이 바꿔 끼운다 */
  agentFetch?: typeof fetch;
  /** claude 모드의 SDK 클라이언트 — 시험이 바꿔 끼운다 */
  claudeClient?: (key: string) => Anthropic;
  limits?: AiLimits;
  effort?: AiEffort;
  model?: string;
}

export class AiRunBusy extends Error {}

export class AiRuns {
  /** 도는 실행 — id → 멈추기 */
  private running = new Map<string, { botId: string; ctrl: AbortController; done: Promise<void> }>();

  private readonly store: Store;
  private readonly options: AiRunsOptions;

  constructor(store: Store, options: AiRunsOptions = {}) {
    this.store = store;
    this.options = options;
  }

  /** 실행을 시작하고 바로 id 를 돌려준다. 한 봇에 실행은 한 번에 하나 */
  /**
   * agent 는 만들기 도구가 부를 설계 서비스의 도구 경로와 그 실행에만 쓰는 토큰(AIB-26). 없으면 계획 도구만 쓴다.
   * 키 · 토큰은 이 실행이 도는 동안 메모리에만 있고 실행 기록에 넣지 않는다.
   */
  async start({ botId, prompt, mode, key = '', agent }: { botId: string; prompt: string; mode: AiRunMode; key?: string; agent?: AgentLink }): Promise<{ id: string; done: Promise<void> }> {
    if ([...this.running.values()].some((r) => r.botId === botId)) throw new AiRunBusy('이 봇에서 이미 AI 봇 만들기가 돌고 있습니다.');
    const limits = this.options.limits ?? AI_LIMITS;
    const id = randomUUID().replaceAll('-', '');
    const ctrl = new AbortController();
    // 기록을 만들기(await) 전에 자리를 잡는다 — 같은 봇에 동시에 둘이 들어와도 하나만 돈다
    const slot = { botId, ctrl, done: Promise.resolve() };
    this.running.set(id, slot);
    const first: BetaMessageParam[] = [{ role: 'user', content: prompt }];
    let state: AiRunState = { mode, prompt, plan: null, stop: null, usage: emptyUsage(), limits, calls: 0, toolRounds: 0, messages: first };
    try {
      await this.store.createAiRun({ id, botId, status: 'running', state: { ...state } });
    } catch (error) {
      this.running.delete(id);
      throw error;
    }

    const client = mode === 'mock'
      ? mockModel(mockScriptFor(prompt)).client
      : (this.options.claudeClient ?? ((k: string) => new Anthropic({ apiKey: k, maxRetries: 2 })))(key);
    const save = (status: AiRunRecord['status']) => this.store.saveAiRun({ id, botId, status, state: { ...state } });

    const done = (async () => {
      try {
        const result = await runAgent({
          client,
          system: AI_SYSTEM,
          messages: first,
          tools: [
            showPlanTool((plan) => { state = { ...state, plan }; }),
            ...(agent ? builderTools(new AgentApi(agent, botId, this.options.agentFetch ? { fetchImpl: this.options.agentFetch } : {})) : []),
          ],
          limits,
          effort: this.options.effort,
          model: this.options.model,
          signal: ctrl.signal,
          onTurn: async (turn) => {
            state = { ...state, usage: turn.usage, calls: turn.call, toolRounds: turn.toolRounds };
            await save('running');
          },
        });
        state = { ...state, stop: result.stop, usage: result.usage, calls: result.calls, toolRounds: result.toolRounds, messages: result.messages };
      } catch {
        state = { ...state, stop: stopOf('error') };
      }
      try { await save('ended'); } finally { this.running.delete(id); }
    })();
    slot.done = done;
    return { id, done };
  }

  /** 멈추기 — 지금 차례가 끝나면 반복을 멈춘다. 도는 실행이 아니면 false */
  stop(id: string): boolean {
    const run = this.running.get(id);
    if (!run) return false;
    run.ctrl.abort();
    return true;
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  /** 서버를 끌 때 — 도는 실행을 멈추고 기록을 남길 때까지 기다린다 */
  async close(): Promise<void> {
    const all = [...this.running.values()];
    for (const r of all) r.ctrl.abort();
    await Promise.allSettled(all.map((r) => r.done));
  }
}

export interface SweepLog { info(message: string): void; error(message: string): void }

/** 오래된 실행 기록을 한 번 지운다. 실패해도 던지지 않는다 */
export async function sweepOldAiRuns(store: Store, maxAgeMs: number, log: SweepLog): Promise<number> {
  try {
    const removed = await store.removeOldAiRuns(maxAgeMs);
    if (removed > 0) log.info(`오래된 AI 봇 만들기 기록 ${removed}개를 지웠습니다.`);
    return removed;
  } catch (error) {
    log.error(`오래된 AI 봇 만들기 기록을 지우지 못했습니다: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
}

/** 정한 간격으로 오래된 실행 기록을 지운다. 돌려준 함수를 부르면 멈춘다 */
export function startAiRunSweeper(store: Store, { maxAgeMs, everyMs, log }: { maxAgeMs: number; everyMs: number; log: SweepLog }): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void sweepOldAiRuns(store, maxAgeMs, log).finally(() => { running = false; });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
