// AI 봇 만들기 — 반복 뼈대가 쓰는 도구. 만들기 도구 묶음(읽기 · 엔터티 · 인텐트 · 흐름 · 지식 · 평가)은 다음 단계(AIB-C)에서 붙는다.
// 도구는 SDK 의 실행 도구 모양(BetaRunnableTool)으로 만든다: 스키마는 strict 로 API 가 지키게 하고, parse 에서 한 번 더 본다.
import type { BetaRunnableTool } from '@anthropic-ai/sdk/lib/tools/BetaRunnableTool';

export const PLAN_KINDS = ['intent', 'entity', 'scenario', 'doc', 'eval'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export interface Plan { summary: string; items: { kind: PlanKind; name: string }[] }

class BadInput extends Error {}

function parsePlan(content: unknown): Plan {
  const v = content as Partial<Plan> | null;
  if (!v || typeof v.summary !== 'string' || !v.summary.trim() || v.summary.length > 200) throw new BadInput('summary 는 200자까지의 글이어야 합니다.');
  if (!Array.isArray(v.items) || v.items.length > 100) throw new BadInput('items 는 100개까지의 목록이어야 합니다.');
  const items = v.items.map((it) => {
    if (!it || !PLAN_KINDS.includes(it.kind) || typeof it.name !== 'string' || !it.name.trim() || it.name.length > 100) {
      throw new BadInput(`items 의 칸은 kind(${PLAN_KINDS.join(' · ')})와 100자까지의 name 이어야 합니다.`);
    }
    return { kind: it.kind, name: it.name };
  });
  return { summary: v.summary, items };
}

/** 계획 카드(AIB-12) — 받은 계획을 실행 기록에 남기고, 관리자 확인을 기다린다고 모델에게 알린다 */
export function showPlanTool(onPlan: (plan: Plan) => void | Promise<void>): BetaRunnableTool<Plan> {
  return {
    type: 'custom',
    name: 'show_plan',
    description: '만들 것의 계획을 관리자에게 카드로 보인다. 만들기 도구를 부르기 전에 반드시 한 번 부른다. 관리자가 확인할 때까지 쓰기 도구는 막혀 있다.',
    strict: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['summary', 'items'],
      properties: {
        summary: { type: 'string', description: '만들 봇을 한 줄로' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['kind', 'name'],
            properties: { kind: { type: 'string', enum: [...PLAN_KINDS] }, name: { type: 'string' } },
          },
        },
      },
    },
    parse: parsePlan,
    run: async (plan) => {
      await onPlan(plan);
      return '계획을 화면에 보였습니다. 관리자가 확인할 때까지 기다립니다. 이번 차례는 여기서 마칩니다.';
    },
  };
}
