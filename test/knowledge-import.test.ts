// 지식 문서 넣기 — URL 본문을 마크다운으로, PDF 를 쪽마다 「## N쪽」으로. 내부 주소는 막고, 상한 · 실패는 사람이 읽을 문장으로
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, afterEach, before, test } from 'node:test';
import { setPrivateHosts } from '../src/fetch/safe-fetch.ts';
import { IMPORT_LIMITS, importPdf, importUrl, richToMarkdown } from '../src/knowledge/import.ts';
import { SECRET, serve } from './helpers.ts';

/** 쪽마다 글 한 줄이 있는 작은 PDF — 오프셋 표(xref)를 계산해 만든다 */
function makePdf(pages: string[], title = ''): Uint8Array {
  const objs: string[] = [];
  const pageIds = pages.map((_p, i) => 4 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((text, i) => {
    const stream = text ? `BT /F1 12 Tf 72 720 Td (${text}) Tj ET` : '';
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  const info = objs.length;
  objs[info] = `<< /Title (${title}) >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) { offsets[id] = out.length; out += `${id} 0 obj\n${objs[id]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, 'latin1'));
}

let server: Server, port = 0;
before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/guide') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>이용 안내</title></head><body><nav>메뉴</nav><main><h1>주차</h1><p>지하 2층에 주차할 수 있어요.</p><ul><li>평일 9시~18시</li><li>주말 휴무</li></ul></main></body></html>');
    } else if (req.url === '/empty') {
      res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><body><main></main></body></html>');
    } else if (req.url === '/files/%EC%95%88%EB%82%B4%EC%84%9C.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(Buffer.from(makePdf(['Parking B2', 'Refund 7 days'])));
    } else if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<html><body><main><p>${'가'.repeat(800_000)}</p></main></body></html>`);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});
after(() => server.close());
afterEach(() => setPrivateHosts([]));

test('URL 이 PDF 파일이면 PDF 처럼 쪽마다 글로 — 파일 이름이 제목, HTML 은 여전히 2MB 까지', async () => {
  setPrivateHosts([`127.0.0.1:${port}`]);
  const got = await importUrl(`http://127.0.0.1:${port}/files/%EC%95%88%EB%82%B4%EC%84%9C.pdf`);
  assert.equal(got.title, '안내서');
  assert.equal(got.pages, 2);
  assert.equal(got.url, `http://127.0.0.1:${port}/files/%EC%95%88%EB%82%B4%EC%84%9C.pdf`);
  assert.ok(got.body.includes('## 2쪽') && got.body.includes('Refund 7 days'), got.body);
  await assert.rejects(importUrl(`http://127.0.0.1:${port}/big`), /KB 를 넘습니다/);
});

test('글 나무를 마크다운으로 — 머리말 · 목록 · 문단', () => {
  assert.equal(richToMarkdown([{ t: 'h2', c: ['요금'] }, { t: 'p', c: ['시간당 ', { t: 'b', c: ['1만 원'] }] }, { t: 'ol', c: [{ t: 'li', c: ['첫째'] }, { t: 'li', c: ['둘째'] }] }]),
    '### 요금\n\n시간당 1만 원\n\n1. 첫째\n\n2. 둘째');
});

test('URL — 본문(main)만 골라 마크다운으로, 제목은 <title>', async () => {
  setPrivateHosts([`127.0.0.1:${port}`]);
  const got = await importUrl(`http://127.0.0.1:${port}/guide`);
  assert.equal(got.title, '이용 안내');
  assert.ok(got.body.includes('주차') && got.body.includes('지하 2층에 주차할 수 있어요.') && got.body.includes('- 평일 9시~18시'), got.body);
  assert.ok(!got.body.includes('메뉴'));
  await assert.rejects(importUrl(`http://127.0.0.1:${port}/empty`), /본문 글을 찾지 못했습니다/);
  await assert.rejects(importUrl('ftp://example.com/a'), /http · https 주소만/);
});

test('URL — 내부 · 사설 주소는 허용 목록에 없으면 막는다(SSRF)', async () => {
  await assert.rejects(importUrl(`http://127.0.0.1:${port}/guide`), /페이지를 가져오지 못했습니다/);
  await assert.rejects(importUrl('http://169.254.169.254/latest/meta-data/'), /페이지를 가져오지 못했습니다/);
});

test('PDF — 쪽마다 「## N쪽」, 제목은 문서 정보 → 파일 이름, 글 없는 쪽은 (글 없음)', async () => {
  const got = await importPdf(makePdf(['Parking B2', '', 'Refund 7 days'], 'Guide'), '안내서.pdf');
  assert.equal(got.title, 'Guide');
  assert.equal(got.pages, 3);
  assert.match(got.body, /^## 1쪽\n\nParking B2\n\n## 2쪽\n\n\(글 없음\)\n\n## 3쪽\n\nRefund 7 days$/);
  assert.equal((await importPdf(makePdf(['A']), '안내서.pdf')).title, '안내서');
});

test('PDF — 모양 · 상한 · 글 없는 파일은 문장으로 막는다', async () => {
  await assert.rejects(importPdf(new Uint8Array(Buffer.from('hello')), 'a.pdf'), /PDF 파일이 아닙니다/);
  await assert.rejects(importPdf(makePdf(['', '']), 'a.pdf'), /글을 찾지 못했습니다/);
  await assert.rejects(importPdf(new Uint8Array(IMPORT_LIMITS.pdfBytes + 1), 'a.pdf'), /10MB 까지/);
  await assert.rejects(importPdf(makePdf(Array(IMPORT_LIMITS.pdfPages + 1).fill('x')), 'a.pdf'), /200쪽까지/);
});

test('내부 API — 비밀이 있어야 받고, 실패는 422 와 문장', async () => {
  const { app } = await serve();
  const headers = { 'x-internal-secret': SECRET };
  assert.equal((await app.inject({ method: 'POST', url: '/internal/knowledge/import-url', payload: { url: 'https://example.com' } })).statusCode, 401);
  const bad = await app.inject({ method: 'POST', url: '/internal/knowledge/import-url', headers, payload: { url: '' } });
  assert.equal(bad.statusCode, 422);
  const pdf = await app.inject({ method: 'POST', url: '/internal/knowledge/import-pdf', headers, payload: { fileName: 'x.pdf', data: Buffer.from(makePdf(['Hello'])).toString('base64') } });
  assert.equal(pdf.statusCode, 200, pdf.body);
  assert.equal(pdf.json().pages, 1);
  const notPdf = await app.inject({ method: 'POST', url: '/internal/knowledge/import-pdf', headers, payload: { fileName: 'x.pdf', data: Buffer.from('nope').toString('base64') } });
  assert.equal(notPdf.json().message, 'PDF 파일이 아닙니다.');
});
