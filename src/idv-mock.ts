// 흉내 휴대폰 본인인증 창(GET · POST /v1/idv/mock/:tx) — 실제 대행사 창 대신 여는 시험용 페이지.
// 가상 사람 셋 가운데 하나를 고르거나 실패시킨다. 결과 값은 신호에 싣지 않고, 서버가 가린 값만 대화 상태에 둔다.
import { randomBytes } from 'node:crypto';
import { IDV_PEOPLE } from './engine/engine.ts';

/** 거래 → 대화(실시간 · 미리보기). 실행 서비스는 한 대라 메모리에 10분 둔다 — 다시 뜨면 비고 창은 「시간이 지났어요」 */
export class IdvTxTable {
  private readonly rows = new Map<string, { kind: 'live' | 'preview'; id: string; until: number }>();
  private readonly ttlMs: number;
  private readonly max: number;
  constructor(ttlMs: number, max = 10_000) { this.ttlMs = ttlMs; this.max = max; }
  put(tx: string, kind: 'live' | 'preview', id: string) {
    const now = Date.now();
    for (const [k, v] of this.rows) if (v.until <= now) this.rows.delete(k);
    if (this.rows.size >= this.max) this.rows.delete(this.rows.keys().next().value!);
    this.rows.set(tx, { kind, id, until: now + this.ttlMs });
  }
  get(tx: string) {
    const row = this.rows.get(tx);
    if (!row || row.until <= Date.now()) { this.rows.delete(tx); return undefined; }
    return row;
  }
}

export const IDV_PAGE_TEXT = {
  notFound: '이 창은 쓸 수 없어요.',
  expired: '시간이 지났어요. 창을 닫고 다시 시도해 주세요.',
  closed: '이미 끝난 본인인증이에요. 창을 닫아 주세요.',
} as const;

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const phoneOf = (p: string) => `${p.slice(0, 3)}-${p.slice(3, 7)}-${p.slice(7)}`;

/** 페이지 머리 — 스크립트 · 스타일은 이 응답의 nonce 가 붙은 것만, 다른 곳으로 보내기 · 틀 안에 넣기 막음 */
export function idvPageHeaders(nonce: string): Record<string, string> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'`,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  };
}

export const newNonce = () => randomBytes(16).toString('base64');

/** 흉내 창 HTML — message 가 있으면 그 문장만(오류 화면), 없으면 가상 사람 고르기 */
export function idvPage(nonce: string, message?: string): string {
  const people = IDV_PEOPLE.map((p, i) => `<label class="p"><input type="radio" name="pick" value="${i}"${i === 0 ? ' checked' : ''}><span><b>${esc(p.name)}</b> · ${phoneOf(p.phone)} · ${p.birth}</span></label>`).join('');
  const body = message
    ? `<p class="msg">${esc(message)}</p>`
    : `<p>가상 사람을 골라 [확인]을 누르면 본인인증이 끝난 것으로 처리합니다. 실제 사람이 아닙니다.</p>
<div>${people}</div>
<p class="msg" id="msg" hidden></p>
<div class="b"><button id="ok" type="button">확인</button><button id="fail" type="button" class="sub">실패시키기</button></div>
<script nonce="${nonce}">
(() => {
  const t = new URLSearchParams(location.search).get('t') || '';
  const tx = location.pathname.split('/').pop();
  const msg = document.getElementById('msg');
  const send = async (body) => {
    for (const b of document.querySelectorAll('button')) b.disabled = true;
    try {
      const r = await fetch(location.pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ t, ...body }) });
      if (r.ok) {
        if (window.opener) window.opener.postMessage({ type: 'botstudio-idv', tx }, location.origin);
        window.close();
        msg.textContent = '끝났어요. 창을 닫아 주세요.';
      } else {
        msg.textContent = ((await r.json().catch(() => null)) || {}).message || '처리하지 못했어요.';
      }
    } catch { msg.textContent = '처리하지 못했어요. 다시 시도해 주세요.'; for (const b of document.querySelectorAll('button')) b.disabled = false; }
    msg.hidden = false;
  };
  document.getElementById('ok').addEventListener('click', () => send({ pick: Number(document.querySelector('input[name=pick]:checked').value) }));
  document.getElementById('fail').addEventListener('click', () => send({ fail: true }));
})();
</script>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>시험용 본인확인</title>
<style nonce="${nonce}">body{margin:0;font:15px/1.5 system-ui,sans-serif;color:#222}.band{background:#b42318;color:#fff;padding:8px 16px;font-weight:700}main{padding:16px;max-width:420px}.p{display:flex;gap:8px;padding:10px;border:1px solid #ddd;border-radius:8px;margin:6px 0}.b{display:flex;gap:8px;margin-top:12px}button{flex:1;padding:10px;border:0;border-radius:8px;background:#222;color:#fff;font:inherit}button.sub{background:#eee;color:#222}.msg{color:#b42318}</style>
</head><body><div class="band" role="note">시험용 본인확인 — 실제 본인인증이 아닙니다</div><main><h1>휴대폰 본인인증</h1>${body}</main></body></html>`;
}
