/**
 * (0.7.34 / CLI 0.4.15) Compose Word của locaith.ai trong extension và CLI: gọi ĐÚNG bộ máy của website (POST /api/compose/v1/stream, /export),
 * không tự viết văn bản. Máy chủ giả nói đúng hợp đồng locaith-ai-v2/docs/COMPOSE-WORD-API.md (SSE có tên sự kiện, `: keepalive`, lỗi trong luồng).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ComposeError,
  composeBaseFromGateway,
  composeExport,
  composeStream,
  dispositionFilename,
  type ComposeAccess,
} from '../../src/core/compose/client';
import { COMPOSE_KIT_JS, COMPOSE_KIT_VERSION } from '../../src/core/compose/kit.generated';
import { buildComposePreview, composeFileStem, composePlainText, composeTitle } from '../../src/core/compose/preview';
import { COMPOSE_ADDENDUM_LINE, COMPOSE_CONSTITUTION_LINE, buildSystemPrompt, constitutionFor, locaithAddendumFor } from '../../src/core/engine/context';
import { NodeToolHost } from '../../src/core/host/nodeHost';
import { createToolRegistry } from '../../src/core/tools';
import { SkillRegistry } from '../../src/core/skills/registry';
import { builtinSkills } from '../../src/core/skills/builtin';
import { textTurn, toolTurn } from '../helpers/fakeProvider';
import { makeHarness } from '../helpers/harness';
import { MockServer, type SseEvent } from '../helpers/mockServer';

let server: MockServer;
beforeAll(async () => {
  server = await MockServer.start();
});
afterAll(async () => {
  await server.close();
});
afterEach(() => server.reset());

const TOKEN = `lat_${'Cw7Xk2Pq9R'.repeat(5).slice(0, 43)}`;
const DOC =
  '<article class="nd30-doc" data-type="cong_van"><header><p>CÔNG TY TNHH ABC</p><p>Số: 15/CV-ABC</p><p>V/v đề nghị thanh toán đợt 1 hợp đồng phát triển website</p></header>' +
  '<p>Kính gửi: Công ty XYZ</p><p>Căn cứ Hợp đồng số 01/2026/HĐ, Công ty ABC đề nghị thanh toán đợt 1.</p><p>Trân trọng./.</p></article>';

const access = (over: Partial<ComposeAccess> = {}): ComposeAccess => ({
  token: () => TOKEN,
  baseUrl: () => `${server.url}/api/compose/v1`,
  headers: () => ({ 'x-locaith-client': 'vscode/0.7.34' }),
  ...over,
});

const docStream = (html = DOC, reply = 'Đã soạn công văn đề nghị thanh toán đợt 1; số công văn và ngày là giả định.'): SseEvent[] => [
  { event: 'progress_step', data: { label: 'Đang soạn nội dung văn bản…' } },
  { event: 'intent', data: { mode: 'compose' } },
  { event: 'artifact_start', data: { kind: 'compose', doc_type: 'cong_van' } },
  { event: 'artifact_chunk', data: { html: html.slice(0, 60) } },
  { event: 'artifact_chunk', data: { html: html.slice(60) } },
  { event: 'artifact_end', data: {} },
  { event: 'token', data: { text: reply.slice(0, 20) } },
  { event: 'token', data: { text: reply.slice(20) } },
  { event: 'done', data: { reason: 'stop', mode: 'compose', doc_type: 'cong_van', model: 'locaith-v5.1-flash' } },
];

describe('máy khách Compose Word', () => {
  it('gốc API suy từ địa chỉ cổng mô hình', () => {
    expect(composeBaseFromGateway('https://studio-api.locaith.com/api/llm/v1')).toBe('https://studio-api.locaith.com/api/compose/v1');
    expect(composeBaseFromGateway('http://127.0.0.1:8671/api/llm/v1/')).toBe('http://127.0.0.1:8671/api/compose/v1');
    expect(composeBaseFromGateway('https://gw.example.com/x/y')).toBe('https://gw.example.com/api/compose/v1');
  });

  it('một lượt soạn: nối artifact_chunk thành văn bản, lời trợ lý từ token, gửi đúng thân + token + nhãn máy khách', async () => {
    server.reply({ sse: docStream() });
    const steps: string[] = [];
    const r = await composeStream(access(), { messages: [{ role: 'user', content: 'Soạn công văn đề nghị thanh toán' }] }, { onProgress: (l) => steps.push(l) });
    expect(r.html).toBe(DOC);
    expect(r.reply).toContain('Đã soạn công văn');
    expect(r).toMatchObject({ docType: 'cong_van', model: 'locaith-v5.1-flash' });
    expect(steps).toEqual(['Đang soạn nội dung văn bản…']);
    const req = server.lastRequest;
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/api/compose/v1/stream');
    expect(req.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(req.headers['x-locaith-client']).toBe('vscode/0.7.34');
    expect(req.json).toEqual({ messages: [{ role: 'user', content: 'Soạn công văn đề nghị thanh toán' }], current_artifact_html: null, store_transcript: false });
  });

  it('chịu được CRLF, dòng `: keepalive` và luồng bị chia vụn từng vài byte', async () => {
    const raw = [
      ': keepalive\r\n\r\n',
      'event: artifact_start\r\ndata: {"kind":"compose","doc_type":"to_trinh"}\r\n\r\n',
      ': keepalive\r\n\r\n',
      `event: artifact_chunk\r\ndata: ${JSON.stringify({ html: '<article class="nd30-doc">Tờ trình</article>' })}\r\n\r\n`,
      'event: artifact_end\r\ndata: {}\r\n\r\n',
      'event: done\r\ndata: {"reason":"stop","doc_type":"to_trinh"}\r\n\r\n',
    ].join('');
    server.reply({ rawSse: raw, chunkBytes: 7 });
    const r = await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] });
    expect(r).toMatchObject({ html: '<article class="nd30-doc">Tờ trình</article>', docType: 'to_trinh', reply: '' });
  });

  it('(0.7.40) artifact_final thay văn bản đã phát bằng bản hoàn chỉnh máy chủ lưu (đã sửa đầu văn bản, đã đặt logo)', async () => {
    const fixed = DOC.replace('<header>', '<div class="nd30-logo-banner"><img src="data:image/png;base64,iVBORw0KGgo=" alt="Logo"></div><header>');
    server.reply({
      sse: [
        { event: 'artifact_start', data: { kind: 'compose', doc_type: 'cong_van' } },
        { event: 'artifact_chunk', data: { html: DOC.slice(0, 120) } },
        { event: 'artifact_chunk', data: { html: DOC.slice(120) } },
        { event: 'artifact_final', data: { html: fixed } },
        { event: 'artifact_end', data: {} },
        { event: 'done', data: { reason: 'stop', mode: 'compose', doc_type: 'cong_van' } },
      ],
    });
    const r = await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] });
    expect(r.html).toBe(fixed);
    // không có artifact_start (đường khác của máy chủ) vẫn nhận văn bản hoàn chỉnh
    server.reply({ sse: [{ event: 'artifact_final', data: { html: fixed } }, { event: 'done', data: { reason: 'stop' } }] });
    expect((await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] })).html).toBe(fixed);
  });

  it('bộ máy hỏi lại (không artifact_*): html rỗng, câu hỏi nằm ở reply', async () => {
    server.reply({ sse: [{ event: 'token', data: { text: 'Anh cho em xin tên công ty và người ký nhé?' } }, { event: 'done', data: { reason: 'stop', mode: 'compose' } }] });
    const r = await composeStream(access(), { messages: [{ role: 'user', content: 'Soạn công văn' }] });
    expect(r.html).toBe('');
    expect(r.reply).toBe('Anh cho em xin tên công ty và người ký nhé?');
  });

  it('hết credit Compose Word: sự kiện error trong luồng → ComposeError credit_exhausted với lời của máy chủ', async () => {
    server.reply({ sse: [{ event: 'error', data: { message: 'Bạn đã hết lượt Compose Word. Mua thêm tại locaith.ai.', code: 'credit_exhausted', status: 402, bucket: 'word' } }] });
    const err = await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }).catch((e) => e as ComposeError);
    expect(err).toBeInstanceOf(ComposeError);
    expect(err).toMatchObject({ code: 'credit_exhausted', status: 402, message: 'Bạn đã hết lượt Compose Word. Mua thêm tại locaith.ai.' });
  });

  it('lỗi HTTP trước luồng: 401 / 402 / 429 có lời tiếng Việt; chưa đăng nhập thì không gửi gì', async () => {
    server.reply({ status: 401, json: { detail: 'token hết hạn' } }).reply({ status: 402, json: { error: { message: 'Hết hạn mức chi phí hôm nay của gói.' } } }).reply({ status: 429, json: {} });
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) codes.push(((await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }).catch((e) => e)) as ComposeError).code);
    expect(codes).toEqual(['unauthorized', 'quota', 'rate_limited']);
    const n = server.requests.length;
    const e = (await composeStream(access({ token: () => undefined }), { messages: [{ role: 'user', content: 'x' }] }).catch((x) => x)) as ComposeError;
    expect(e.code).toBe('signed_out');
    expect(server.requests.length).toBe(n);
  });

  it('(0.7.38) hết hạn mức AI của gói: 429 / 402 locaith_quota như cổng mô hình → quota, lời máy chủ nguyên văn, không tự thử lại', async () => {
    const session = 'Bạn đã dùng hết hạn mức 5 giờ của gói Pro. Hạn mức làm mới sau 2 giờ 10 phút.';
    const free = 'Tài khoản miễn phí đã dùng hết phần dùng thử. Mua gói tại https://locaith.ai/#upgrade.';
    server
      .reply({ status: 429, json: { error: { message: session, type: 'rate_limit_error', code: 'locaith_quota' } }, headers: { 'retry-after': '7800' } })
      .reply({ status: 402, json: { error: { message: free, type: 'insufficient_quota', code: 'locaith_quota' } } });
    const n = server.requests.length;
    const a = (await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }).catch((e) => e)) as ComposeError;
    const b = (await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }).catch((e) => e)) as ComposeError;
    expect(a).toMatchObject({ code: 'quota', status: 429, message: session });
    expect(b).toMatchObject({ code: 'quota', status: 402, message: free });
    expect(server.requests.length).toBe(n + 2);
  });

  it('luồng đứt giữa chừng: văn bản dở dang KHÔNG được đưa ra như văn bản hoàn chỉnh', async () => {
    const half = docStream().slice(0, 4); // artifact_start + 1 khúc, chưa có artifact_end / done
    server.reply({ sse: half });
    const e = (await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }).catch((x) => x)) as ComposeError;
    expect(e.code).toBe('incomplete');
  });

  it('im lặng quá lâu (không cả keepalive) → timeout, không treo', async () => {
    server.reply({ rawSse: 'event: progress_step\ndata: {"label":"a"}\n\n', keepOpen: true });
    const e = (await composeStream(access(), { messages: [{ role: 'user', content: 'x' }] }, { idleTimeoutMs: 300 }).catch((x) => x)) as ComposeError;
    expect(e.code).toBe('timeout');
  });

  it('xuất Word: tệp nhị phân + tên tệp từ Content-Disposition (cả dạng filename*=UTF-8)', async () => {
    server.reply({ text: 'PK-fake-docx', headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'content-disposition': "attachment; filename=\"cong-van.docx\"; filename*=UTF-8''C%C3%B4ng%20v%C4%83n%2015.docx" } });
    const out = await composeExport(access(), { html: DOC, format: 'docx', title: 'Công văn 15' });
    expect(Buffer.from(out.bytes).toString()).toBe('PK-fake-docx');
    expect(out.filename).toBe('Công văn 15.docx');
    expect(server.lastRequest.path).toBe('/api/compose/v1/export');
    expect(server.lastRequest.json).toEqual({ html: DOC, format: 'docx', title: 'Công văn 15' });
    expect(dispositionFilename('attachment; filename=bao-cao.pdf')).toBe('bao-cao.pdf');
    expect(dispositionFilename(null)).toBeUndefined();
  });
});

describe('trang xem trước (kit của locaith.ai đóng gói sẵn)', () => {
  it('một tệp tự đủ: có CSS + JS của kit, gọi renderPages; văn bản nhúng không thể đóng thẻ <script>', () => {
    const evil = DOC + '<p>Trích: </script><script>alert(1)</script></p>';
    const page = buildComposePreview(evil, 'Công văn: V/v thử');
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain(`Locaith Compose Word kit ${COMPOSE_KIT_VERSION}`);
    expect(page).toContain('LocaithCompose.renderPages');
    expect(COMPOSE_KIT_JS).toContain('window.LocaithCompose');
    // chỉ hai thẻ <script> của trang (kit + gọi kit); văn bản không mở thêm thẻ nào
    expect(page.match(/<script>/g)?.length).toBe(2);
    expect(page.match(/<\/script>/g)?.length).toBe(2);
    // không tải gì từ internet
    expect(page).not.toMatch(/<(script|link)[^>]+(src|href)=["']?https?:/i);
  });

  it('tiêu đề, chữ thuần và tên tệp', () => {
    expect(composeTitle(DOC, 'cong_van')).toBe('Công văn: V/v đề nghị thanh toán đợt 1 hợp đồng phát triển website');
    expect(composePlainText(DOC)).toContain('Kính gửi: Công ty XYZ');
    expect(composePlainText(DOC)).not.toContain('<');
    expect(composeFileStem('Công văn: V/v đề nghị thanh toán đợt 1')).toBe('cong-van-v-v-de-nghi-thanh-toan-dot-1');
    expect(composeFileStem('###')).toBe('van-ban');
  });
});

describe('lời hệ thống: có Compose Word thì văn bản đi qua nó', () => {
  it('thay đúng một dòng ở hiến pháp và một dòng ở khối Locaith; không có công cụ thì giữ nguyên từng byte', () => {
    const plain = constitutionFor('ide', 'vscode');
    const withCompose = constitutionFor('ide', 'vscode', true);
    expect(plain).toContain(COMPOSE_CONSTITUTION_LINE[0]);
    expect(withCompose).not.toContain(COMPOSE_CONSTITUTION_LINE[0]);
    expect(withCompose).toContain(COMPOSE_CONSTITUTION_LINE[1]);
    expect(withCompose.split('\n').length).toBe(plain.split('\n').length);
    expect(constitutionFor('ide', 'cli', true)).toContain('call `locaith_compose`');
    expect(locaithAddendumFor('vscode')).toContain(COMPOSE_ADDENDUM_LINE[0]);
    expect(locaithAddendumFor('vscode', true)).toContain(COMPOSE_ADDENDUM_LINE[1]);
    expect(locaithAddendumFor('cli', true)).not.toContain(COMPOSE_ADDENDUM_LINE[0]);
  });

  it('buildSystemPrompt: cờ compose quyết định; thiếu cờ = như cũ', () => {
    const host = new NodeToolHost({ roots: [process.cwd()] });
    const base = { host, model: 'm', providerLabel: 'P', mode: 'default' as const, language: 'vi' as const, now: new Date('2026-12-16T00:00:00Z') };
    expect(buildSystemPrompt(base)).toBe(buildSystemPrompt({ ...base, compose: false }));
    expect(buildSystemPrompt({ ...base, compose: true })).toContain('call `locaith_compose`');
    expect(buildSystemPrompt({ ...base, compose: true, providerId: 'locaith' })).toContain(COMPOSE_ADDENDUM_LINE[1]);
  });
});

describe('công cụ trong engine thật', () => {
  it('chỉ đăng ký khi có tài khoản Locaith', () => {
    const host = new NodeToolHost({ roots: [process.cwd()] });
    const skills = new SkillRegistry(builtinSkills());
    const without = createToolRegistry({ skills, host });
    expect(without.get('locaith_compose')).toBeUndefined();
    const withC = createToolRegistry({ skills, host, compose: access() });
    expect(withC.get('locaith_compose')?.hidden).not.toBe(true);
    expect(withC.get('locaith_compose_export')).toBeDefined();
  });

  it('soạn → xem trước A4 trong artifact, model chỉ nhận tóm tắt (không cả HTML); lời hệ thống dặn dùng công cụ; xin phép đúng loại', async () => {
    server.reply({ sse: docStream() });
    const h = makeHarness(
      [
        () => toolTurn([{ id: 'c1', name: 'locaith_compose', input: { request: 'Soạn công văn đề nghị Công ty XYZ thanh toán đợt 1 hợp đồng 01/2026/HĐ' } }]),
        () => textTurn('Em đã soạn công văn; anh kiểm số công văn và ngày.'),
      ],
      { compose: access() },
    );
    await h.run('soạn công văn đề nghị thanh toán');
    const sys = h.provider.requests[0]!.system;
    expect(sys).toContain('call `locaith_compose`');
    expect(h.provider.requests[0]!.tools.map((t) => t.name)).toContain('locaith_compose');
    // xin phép: loại mạng, nêu rõ tính vào hạn mức AI của gói (0.7.38: không trừ lượt Compose Word), có «cho phép trong phiên»
    const perm = h.permissionRequests.find((p) => p.tool === 'locaith_compose')!;
    expect(perm.kind).toBe('network');
    expect(perm.detail).toContain('hạn mức AI của gói');
    expect(perm.detail).not.toContain('trừ 1 lượt');
    expect(h.provider.requests[0]!.tools.find((t) => t.name === 'locaith_compose')!.description).not.toMatch(/uses 1 Compose Word credit/);
    expect(perm.canAllowSession).toBe(true);
    expect(perm.sessionLabel).toContain('Compose Word');
    // văn bản thành artifact xem trước; phiên nhớ văn bản để sửa / xuất
    const st = h.session.compose!;
    expect(st.html).toBe(DOC);
    expect(st.docType).toBe('cong_van');
    const art = h.session.artifacts[st.artifactId!]!;
    expect(art.type).toBe('html');
    expect(art.title).toBe('Công văn: V/v đề nghị thanh toán đợt 1 hợp đồng phát triển website');
    expect(art.content).toContain('LocaithCompose.renderPages');
    // kết quả gửi model: có tóm tắt, không có HTML văn bản
    const result = JSON.stringify(h.provider.requests[1]!.messages.at(-1));
    expect(result).toContain('Compose Word đã soạn xong');
    expect(result).not.toContain('<article');
    expect(st.turns.map((t) => t.role)).toEqual(['user', 'assistant']);
  });

  it('bộ máy hỏi lại → câu hỏi chuyển cho người dùng; lượt sau gửi kèm lịch sử; sửa văn bản gửi văn bản đang mở và cập nhật CÙNG artifact', async () => {
    server
      .reply({ sse: [{ event: 'token', data: { text: 'Cho em xin tên người ký?' } }, { event: 'done', data: { reason: 'stop' } }] })
      .reply({ sse: docStream() })
      .reply({ sse: docStream(DOC.replace('Trân trọng', 'Xin trân trọng cảm ơn'), 'Đã sửa câu kết.') });
    const h = makeHarness(
      [
        () => toolTurn([{ id: 'a', name: 'locaith_compose', input: { request: 'Soạn công văn đề nghị thanh toán' } }]),
        () => textTurn('Bộ soạn hỏi: cho em xin tên người ký?'),
        () => toolTurn([{ id: 'b', name: 'locaith_compose', input: { request: 'Người ký: Giám đốc Nguyễn Văn A' } }]),
        () => textTurn('Đã soạn.'),
        () => toolTurn([{ id: 'c', name: 'locaith_compose', input: { request: 'Đổi câu kết thành lời cảm ơn', revise: true } }]),
        () => textTurn('Đã sửa.'),
      ],
      { compose: access() },
    );
    await h.run('soạn công văn');
    expect(h.session.compose?.html).toBeUndefined();
    expect(JSON.stringify(h.provider.requests[1]!.messages.at(-1))).toContain('Cho em xin tên người ký?');
    await h.run('người ký là giám đốc Nguyễn Văn A');
    const second = server.requests[1]!.json;
    expect(second.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(second.messages[1].content).toBe('Cho em xin tên người ký?');
    expect(second.current_artifact_html).toBeNull();
    const firstArtifact = h.session.compose!.artifactId!;
    await h.run('sửa câu kết');
    const third = server.requests[2]!.json;
    expect(third.current_artifact_html).toBe(DOC);
    expect(h.session.compose!.artifactId).toBe(firstArtifact);
    expect(h.session.artifacts[firstArtifact]!.version).toBe(2);
    expect(h.session.compose!.html).toContain('Xin trân trọng cảm ơn');
  });

  it('chưa đồng ý thông báo dữ liệu → không gửi gì đi, báo cách đồng ý; hết credit → báo nguyên lời, không tự viết', async () => {
    const h = makeHarness(
      [() => toolTurn([{ id: 'x', name: 'locaith_compose', input: { request: 'Soạn tờ trình' } }]), () => textTurn('ok')],
      { compose: access({ consent: () => false, consentHint: 'Bấm «Đồng ý và dùng» ở thẻ thông báo.' }) },
    );
    await h.run('soạn tờ trình');
    expect(server.requests.length).toBe(0);
    expect(JSON.stringify(h.provider.requests[1]!.messages.at(-1))).toContain('Bấm «Đồng ý và dùng» ở thẻ thông báo.');

    server.reply({ sse: [{ event: 'error', data: { message: 'Bạn đã hết lượt Compose Word.', code: 'credit_exhausted', bucket: 'word' } }] });
    const h2 = makeHarness([() => toolTurn([{ id: 'y', name: 'locaith_compose', input: { request: 'Soạn tờ trình' } }]), () => textTurn('ok')], { compose: access() });
    await h2.run('soạn tờ trình');
    const r = JSON.stringify(h2.provider.requests[1]!.messages.at(-1));
    expect(r).toContain('Bạn đã hết lượt Compose Word.');
    expect(r).toContain('Đừng tự viết văn bản thay');

    // 0.7.38: hết hạn mức AI của gói (429 locaith_quota) → báo nguyên lời, không thử lại, không tự viết
    server.reply({ status: 429, json: { error: { message: 'Bạn đã dùng hết hạn mức 5 giờ của gói Pro.', code: 'locaith_quota' } } });
    const h3 = makeHarness([() => toolTurn([{ id: 'z', name: 'locaith_compose', input: { request: 'Soạn tờ trình' } }]), () => textTurn('ok')], { compose: access() });
    await h3.run('soạn tờ trình');
    const q = JSON.stringify(h3.provider.requests[1]!.messages.at(-1));
    expect(q).toContain('Bạn đã dùng hết hạn mức 5 giờ của gói Pro.');
    expect(q).toContain('Đừng thử lại');
  });

  it('(0.7.40) logo của đơn vị: ảnh đi kèm trong images (data URL), lời yêu cầu nói rõ là logo, xin phép nêu tệp; ảnh giả / ngoài workspace thì không gửi gì', async () => {
    // PNG 1×1 thật (chữ ký + IHDR) — máy chủ thu nhỏ và đặt đúng chỗ; ở đây chỉ cần đúng dạng gửi đi
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);
    server.reply({ sse: docStream() });
    const h = makeHarness(
      [() => toolTurn([{ id: 'l1', name: 'locaith_compose', input: { request: 'Soạn báo giá dịch vụ thiết kế website, có logo công ty', logo: 'assets/logo.png' } }]), () => textTurn('Đã soạn.')],
      { compose: access() },
    );
    fs.mkdirSync(path.join(h.dir, 'assets'));
    fs.writeFileSync(path.join(h.dir, 'assets', 'logo.png'), png);
    await h.run('soạn báo giá có logo');
    const req = server.requests.at(-1)!;
    expect(req.path).toBe('/api/compose/v1/stream');
    expect(req.json.images).toEqual([`data:image/png;base64,${png.toString('base64')}`]);
    const sent = String(req.json.messages.at(-1).content);
    expect(sent.startsWith('Soạn báo giá dịch vụ thiết kế website, có logo công ty')).toBe(true);
    expect(sent).toContain('«logo.png» là logo của đơn vị');
    const perm = h.permissionRequests.find((p) => p.tool === 'locaith_compose')!;
    expect(perm.detail).toContain('Kèm ảnh logo: assets/logo.png');
    expect(perm.canAllowSession).toBe(true);
    expect(h.session.compose!.html).toBe(DOC);

    // không có logo: không gửi trường images (như trước)
    server.reply({ sse: docStream() });
    const h0 = makeHarness([() => toolTurn([{ id: 'l0', name: 'locaith_compose', input: { request: 'Soạn công văn' } }]), () => textTurn('ok')], { compose: access() });
    await h0.run('soạn công văn');
    expect('images' in server.requests.at(-1)!.json).toBe(false);

    // đuôi .png nhưng không phải ảnh; ảnh nằm ngoài workspace → hỏi riêng (không «cho phép trong phiên»), đọc ra hỏng → không gửi gì
    const fake = path.join(h.dir, 'assets', 'fake.png');
    fs.writeFileSync(fake, 'không phải ảnh');
    const n = server.requests.length;
    const h2 = makeHarness([() => toolTurn([{ id: 'l2', name: 'locaith_compose', input: { request: 'Soạn báo giá', logo: fake } }]), () => textTurn('ok')], { compose: access() });
    await h2.run('soạn báo giá');
    expect(server.requests.length).toBe(n);
    const p2 = h2.permissionRequests.find((p) => p.tool === 'locaith_compose')!;
    expect(p2.canAllowSession).toBe(false);
    expect(p2.detail).toContain('Kèm ảnh logo:');
    expect(JSON.stringify(h2.provider.requests[1]!.messages.at(-1))).toContain('không phải ảnh image/png thật');

    // logo: "attached" = ảnh người dùng dán vào ô chat (lượt hiện tại); chưa gửi ảnh nào thì báo, không gửi gì
    server.reply({ sse: docStream() });
    const h4 = makeHarness([() => toolTurn([{ id: 'l4', name: 'locaith_compose', input: { request: 'Soạn báo giá, dùng logo này', logo: 'attached' } }]), () => textTurn('ok')], { compose: access() });
    await h4.run('soạn báo giá có logo này', undefined, [{ type: 'image', mediaType: 'image/png', data: png.toString('base64') }]);
    const r4 = server.requests.at(-1)!;
    expect(r4.json.images).toEqual([`data:image/png;base64,${png.toString('base64')}`]);
    expect(String(r4.json.messages.at(-1).content)).toContain('(Ảnh đính kèm là logo của đơn vị');
    expect(h4.permissionRequests.find((p) => p.tool === 'locaith_compose')!.detail).toContain('ảnh đã đính kèm trong cuộc trò chuyện');
    const n5 = server.requests.length;
    const h5 = makeHarness([() => toolTurn([{ id: 'l5', name: 'locaith_compose', input: { request: 'Soạn báo giá', logo: 'attached' } }]), () => textTurn('ok')], { compose: access() });
    await h5.run('soạn báo giá có logo');
    expect(server.requests.length).toBe(n5);
    expect(JSON.stringify(h5.provider.requests[1]!.messages.at(-1))).toContain('chưa đính kèm ảnh nào');

    // sai loại tệp: chặn ngay từ kiểm tra đầu vào
    const h3 = makeHarness([() => toolTurn([{ id: 'l3', name: 'locaith_compose', input: { request: 'Soạn báo giá', logo: 'logo.pdf' } }]), () => textTurn('ok')], { compose: access() });
    await h3.run('soạn báo giá');
    expect(server.requests.length).toBe(n5);
    expect(JSON.stringify(h3.provider.requests[1]!.messages.at(-1))).toContain('đường dẫn ảnh PNG, JPEG, GIF, WebP');
  });

  it('xuất Word: ghi đúng tệp máy chủ trả vào thư mục làm việc, tên theo tiêu đề; chưa có văn bản thì từ chối', async () => {
    server.reply({ sse: docStream() }).reply({ text: 'PK\u0003\u0004fake', headers: { 'content-type': 'application/octet-stream' } });
    const h = makeHarness(
      [
        () => toolTurn([{ id: 'e0', name: 'locaith_compose_export', input: {} }]),
        () => toolTurn([{ id: 'e1', name: 'locaith_compose', input: { request: 'Soạn công văn đề nghị thanh toán' } }]),
        () => toolTurn([{ id: 'e2', name: 'locaith_compose_export', input: { format: 'docx' } }]),
        () => textTurn('Đã xuất.'),
      ],
      { compose: access() },
    );
    await h.run('xuất word');
    expect(JSON.stringify(h.provider.requests[1]!.messages.at(-1))).toContain('Chưa có văn bản nào soạn bằng locaith_compose');
    const file = path.join(h.dir, `${composeFileStem(h.session.compose!.title!)}.docx`);
    expect(path.basename(file)).toMatch(/^cong-van-v-v-de-nghi-thanh-toan-dot-1/);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file).subarray(0, 2).toString()).toBe('PK');
    const exportReq = server.requests.at(-1)!;
    expect(exportReq.path).toBe('/api/compose/v1/export');
    expect(exportReq.json.html).toBe(DOC);
  });
});
