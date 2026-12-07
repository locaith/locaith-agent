import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNd30Docx } from '../../src/core/docx/nd30Check';
import { builtinSkills } from '../../src/core/skills/builtin';
import { skillAllowedFor, SkillRegistry } from '../../src/core/skills/registry';
import type { StreamRequest } from '../../src/core/types';
import { eventsOf, makeHarness } from '../helpers/harness';
import { textTurn, toolTurn } from '../helpers/fakeProvider';
import { CONG_VAN, QUYET_DINH } from './fixtures';

const SKILL = 'soan-thao-van-ban-nd30';
const PROVIDERS = ['anthropic', 'openai', 'gemini', 'locaith'] as const;

const toolNames = (req: StreamRequest): string[] => req.tools.map((t) => t.name);
const resultOf = (req: StreamRequest, i = -1) => {
  const blocks = req.messages.at(-1)!.content.filter((b) => b.type === 'tool_result');
  const b = blocks.at(i);
  return b && b.type === 'tool_result' ? b : undefined;
};

describe('kỹ năng soan-thao-van-ban-nd30 — dùng được với MỌI nhà cung cấp (gốc của lỗi: trước đây chỉ họ Locaith thấy)', () => {
  const skill = builtinSkills().find((s) => s.name === SKILL)!;

  it('kỹ năng có thật, KHÔNG giới hạn theo nhà cung cấp, và mở đúng hai công cụ Word', () => {
    expect(skill).toBeDefined();
    expect(skill.providers).toBeUndefined();
    expect(skill.unlocks).toEqual(['write_docx_nd30', 'check_docx_nd30']);
    for (const p of PROVIDERS) expect(skillAllowedFor(skill, p), p).toBe(true);
  });

  it('kỹ năng nhắc đúng các chỗ model hay sai: đường kẻ/gạch chân, 1/3–1/2, "V/v" không kẻ, ô 13', () => {
    const body = skill.body;
    expect(body).toMatch(/Đường kẻ và gạch chân/);
    expect(body).toMatch(/1\/3 đến 1\/2/);
    expect(body).toMatch(/KHÔNG có.*đường kẻ/s);
    expect(body).toMatch(/hết chiều ngang/);
    expect(body).toMatch(/write_docx_nd30/);
    expect(body).toMatch(/check_docx_nd30/);
  });

  it('SkillRegistry: mọi nhà cung cấp đều thấy kỹ năng trong danh sách và được mở công cụ sau khi nạp', () => {
    const reg = new SkillRegistry(builtinSkills());
    for (const p of PROVIDERS) {
      expect(reg.list(p).map((s) => s.name), `${p} thấy kỹ năng`).toContain(SKILL);
      expect([...reg.unlockedTools([SKILL], p)].sort(), `${p} mở công cụ`).toEqual(['check_docx_nd30', 'write_docx_nd30']);
    }
  });
});

describe.each(PROVIDERS)('engine thật + nhà cung cấp «%s»: nạp kỹ năng → công cụ Word xuất hiện → tạo .docx thật', (provider) => {
  const loadCall = () => toolTurn([{ id: 'c1', name: 'load_skill', input: { skill_name: SKILL } }]);

  it('công cụ Word ẨN cho tới khi nạp kỹ năng; nạp xong thì có; tệp tạo ra là .docx thật, qua bộ kiểm', async () => {
    const h = makeHarness(
      [
        loadCall,
        () => toolTurn([{ id: 'c2', name: 'write_docx_nd30', input: { path: 'van-ban/cong-van-05.docx', ...CONG_VAN } }]),
        () => toolTurn([{ id: 'c3', name: 'check_docx_nd30', input: { path: 'van-ban/cong-van-05.docx' } }]),
        () => textTurn('Đã tạo công văn.'),
      ],
      { sessionProvider: provider },
    );
    const r = await h.run('soạn công văn xin kế hoạch đào tạo và xuất file Word');
    expect(r.stopReason, JSON.stringify(eventsOf(h.events, 'notice').map((n) => n.text))).toBe('end_turn');

    // 1) trước khi nạp kỹ năng: hai công cụ không có trong danh sách gửi model
    const before = toolNames(h.provider.requests[0]);
    expect(before).not.toContain('write_docx_nd30');
    expect(before).not.toContain('check_docx_nd30');
    // load_skill liệt kê kỹ năng này cho model của nhà cung cấp đó
    expect(h.provider.requests[0].tools.find((t) => t.name === 'load_skill')!.description, `${provider} thấy kỹ năng`).toContain(SKILL);

    // 2) nạp thành công (không phải "Không có kỹ năng …")
    const loaded = resultOf(h.provider.requests[1])!;
    expect(loaded.isError).toBeFalsy();
    expect(loaded.content).toContain('# Kỹ năng: soan-thao-van-ban-nd30');
    expect(h.session.loadedSkills).toEqual([SKILL]);

    // 3) sau khi nạp: hai công cụ có trong danh sách
    expect(toolNames(h.provider.requests[1])).toEqual(expect.arrayContaining(['write_docx_nd30', 'check_docx_nd30']));

    // 4) công cụ ghi tệp thật; báo cáo nêu số đo từng đường kẻ và KHÔNG báo lỗi thể thức
    const written = resultOf(h.provider.requests[2])!;
    expect(written.isError).toBeFalsy();
    expect(written.content).toMatch(/Đã tạo van-ban[\\/]cong-van-05\.docx/);
    expect(written.content).toMatch(/Dưới tiêu ngữ: [\d.]+ cm \(= 100% dòng chữ/);
    expect(written.content).toMatch(/Dưới tên cơ quan ban hành: [\d.]+ cm \(= 42% dòng chữ/);
    expect(written.content).toMatch(/Trên khối địa chỉ cơ quan/);
    expect(written.content).toMatch(/Dòng "V\/v": không có đường kẻ/);
    expect(written.content).toMatch(/Tự kiểm lại tệp vừa tạo: ĐẠT/);
    expect(written.content).toContain('[số văn bản — cần bổ sung]'); // chỗ trống được liệt kê cho "Cần điền/kiểm tra"

    // 5) tệp có thật trên đĩa, là zip hợp lệ, và bộ kiểm độc lập đọc lại → ĐẠT
    const abs = path.join(h.dir, 'van-ban', 'cong-van-05.docx');
    expect(fs.existsSync(abs)).toBe(true);
    const bytes = new Uint8Array(fs.readFileSync(abs));
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
    const rep = checkNd30Docx(bytes);
    expect(rep.ok).toBe(true);
    expect(rep.items.filter((i) => i.severity === 'error')).toEqual([]);

    // 6) công cụ kiểm trả kết quả ĐẠT cho chính tệp đó
    const checked = resultOf(h.provider.requests[3])!;
    expect(checked.isError).toBeFalsy();
    expect(checked.content).toMatch(/ĐẠT/);
  });

  it('công cụ Word bị gọi khi CHƯA nạp kỹ năng → bị từ chối, không ghi tệp nào', async () => {
    const h = makeHarness(
      [() => toolTurn([{ id: 'c1', name: 'write_docx_nd30', input: { path: 'x.docx', ...CONG_VAN } }]), () => textTurn('xong')],
      { sessionProvider: provider },
    );
    await h.run('soạn công văn');
    expect(resultOf(h.provider.requests[1])!.isError).toBe(true);
    expect(fs.existsSync(path.join(h.dir, 'x.docx'))).toBe(false);
  });
});

describe('cổng hoàn thành — công cụ Word tự kiểm nên KHÔNG bắt model tốn thêm một lượt «hãy chạy test»', () => {
  const load = () => toolTurn([{ id: 'l', name: 'load_skill', input: { skill_name: SKILL } }]);
  const write = () => toolTurn([{ id: 'w', name: 'write_docx_nd30', input: { path: 'a.docx', ...QUYET_DINH } }]);

  it('chỉ load_skill → write_docx_nd30 → trả lời: 3 lần gọi, không có tin nhắc kiểm chứng (công cụ đã tự kiểm tệp vừa ghi)', async () => {
    const h = makeHarness([load, write, () => textTurn('Đã tạo quyết định, gồm 3 đường kẻ đúng thể thức. Cần điền: số văn bản và căn cứ pháp lý.')], { sessionProvider: 'openai' });
    const r = await h.run('soạn quyết định ban hành quy chế và xuất Word');
    expect(r.stopReason).toBe('end_turn');
    expect(h.provider.requests).toHaveLength(3);
    expect(JSON.stringify(h.provider.requests.at(-1)!.messages)).not.toMatch(/\[nhắc lần/);
  });

  it('đối chứng: ghi tệp THƯỜNG bằng write_file mà không chạy gì → cổng VẪN nhắc kiểm chứng (cờ verifies không nới lỏng chốt chặn của công cụ khác)', async () => {
    const h = makeHarness(
      [
        () => toolTurn([{ id: 'w', name: 'write_file', input: { path: 'a.txt', content: 'xin chào' } }]),
        () => textTurn('Đã tạo tệp a.txt chứa lời chào, không cần kiểm gì thêm cả.'),
        () => textTurn('Đã kiểm tra, tệp a.txt đúng như yêu cầu và đã được ghi.'),
      ],
      { sessionProvider: 'openai' },
    );
    await h.run('tạo tệp a.txt');
    const nudged = h.provider.requests.some((q) => JSON.stringify(q.messages).includes('[nhắc lần 1]'));
    expect(nudged).toBe(true);
  });

  it('check_docx_nd30 báo lỗi công cụ (tệp không có) thì KHÔNG tính là đã kiểm chứng', async () => {
    const h = makeHarness(
      [
        load,
        write,
        () => toolTurn([{ id: 'k', name: 'check_docx_nd30', input: { path: 'khong-co.docx' } }]),
        () => textTurn('Đã tạo quyết định a.docx với đủ đường kẻ theo thể thức Nghị định 30, còn số văn bản cần điền.'),
      ],
      { sessionProvider: 'gemini' },
    );
    const r = await h.run('soạn quyết định');
    expect(r.stopReason).toBe('end_turn'); // vẫn kết thúc bình thường: write_docx_nd30 ở bước trước đã tự kiểm thành công
    expect(h.provider.requests).toHaveLength(4);
  });
});

describe('write_docx_nd30 — an toàn với tệp của người dùng', () => {
  const loadThen = (...steps: Parameters<typeof makeHarness>[0]) => [() => toolTurn([{ id: 'l', name: 'load_skill', input: { skill_name: SKILL } }]), ...steps];
  const call = (id: string, name: string, input: Record<string, unknown>) => () => toolTurn([{ id, name, input }]);

  it('KHÔNG ghi đè tệp .docx có sẵn không do công cụ tạo (người dùng đã làm bằng tay) trừ khi overwrite=true', async () => {
    const h = makeHarness(loadThen(call('w1', 'write_docx_nd30', { path: 'cua-anh.docx', ...CONG_VAN }), () => textTurn('xong')), { sessionProvider: 'openai' });
    fs.writeFileSync(path.join(h.dir, 'cua-anh.docx'), 'TỆP CỦA ANH — KHÔNG ĐƯỢC ĐỘNG VÀO');
    await h.run('soạn công văn');
    const res = resultOf(h.provider.requests[2])!;
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/KHÔNG phải do công cụ này tạo/);
    expect(res.content).toMatch(/overwrite=true/);
    expect(fs.readFileSync(path.join(h.dir, 'cua-anh.docx'), 'utf8')).toBe('TỆP CỦA ANH — KHÔNG ĐƯỢC ĐỘNG VÀO');
  });

  it('overwrite=true thì ghi đè; và tệp do chính công cụ tạo thì ghi đè lại được không cần cờ (sửa lỗi rồi gọi lại)', async () => {
    const h = makeHarness(
      loadThen(
        call('w1', 'write_docx_nd30', { path: 'a.docx', ...CONG_VAN }),
        call('w2', 'write_docx_nd30', { path: 'a.docx', ...CONG_VAN, subject: 'V/v đã sửa lần hai' }),
        () => textTurn('xong'),
      ),
      { sessionProvider: 'gemini' },
    );
    await h.run('soạn công văn');
    expect(resultOf(h.provider.requests[2])!.isError).toBeFalsy();
    expect(resultOf(h.provider.requests[3])!.isError).toBeFalsy(); // ghi đè bản của chính công cụ: được
    const rep = checkNd30Docx(new Uint8Array(fs.readFileSync(path.join(h.dir, 'a.docx'))));
    expect(rep.ok).toBe(true);

    const h2 = makeHarness(loadThen(call('w1', 'write_docx_nd30', { path: 'b.docx', ...CONG_VAN, overwrite: true }), () => textTurn('xong')), { sessionProvider: 'gemini' });
    fs.writeFileSync(path.join(h2.dir, 'b.docx'), 'cũ');
    await h2.run('soạn');
    expect(resultOf(h2.provider.requests[2])!.isError).toBeFalsy();
    expect(checkNd30Docx(new Uint8Array(fs.readFileSync(path.join(h2.dir, 'b.docx')))).ok).toBe(true);
  });

  it('đường dẫn không phải .docx / thiếu nội dung bắt buộc → lỗi rõ ràng, không ghi gì', async () => {
    const h = makeHarness(
      loadThen(
        call('w1', 'write_docx_nd30', { path: 'a.txt', ...CONG_VAN }),
        call('w2', 'write_docx_nd30', { path: 'b.docx', body: ['x'] }),
        call('w3', 'write_docx_nd30', { path: 'c.docx', org: 'Sở A', body: [] }),
        () => textTurn('xong'),
      ),
      { sessionProvider: 'anthropic' },
    );
    await h.run('soạn');
    expect(resultOf(h.provider.requests[2])!.content).toMatch(/\.docx/);
    expect(resultOf(h.provider.requests[3])!.content).toMatch(/org/);
    expect(resultOf(h.provider.requests[4])!.content).toMatch(/body/);
    for (const f of ['a.txt', 'b.docx', 'c.docx']) expect(fs.existsSync(path.join(h.dir, f)), f).toBe(false);
  });

  it('xin quyền như mọi thao tác ghi tệp: bị từ chối thì KHÔNG có tệp', async () => {
    const h = makeHarness(loadThen(call('w1', 'write_docx_nd30', { path: 'a.docx', ...QUYET_DINH }), () => textTurn('xong')), {
      sessionProvider: 'openai',
      decide: () => 'deny',
    });
    await h.run('soạn quyết định');
    expect(h.permissionRequests.length).toBeGreaterThan(0);
    expect(h.permissionRequests.some((q) => /a\.docx/.test(q.title))).toBe(true);
    expect(fs.existsSync(path.join(h.dir, 'a.docx'))).toBe(false);
  });

  it('check_docx_nd30 trên tệp SAI của model khác → báo lỗi cụ thể, kèm số đo', async () => {
    const h = makeHarness(loadThen(call('k1', 'check_docx_nd30', { path: 'sai.docx' }), call('k2', 'check_docx_nd30', { path: 'khong-co.docx' }), () => textTurn('xong')), { sessionProvider: 'gemini' });
    // tệp do "model khác" tạo: không có đường kẻ nào, phông Arial
    const { zipSync, strToU8 } = await import('fflate');
    const doc =
      '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial"/></w:rPr><w:t>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</w:t></w:r></w:p>' +
      '<w:p><w:r><w:rPr><w:rFonts w:ascii="Arial"/><w:u w:val="single"/></w:rPr><w:t>Độc lập - Tự do - Hạnh phúc</w:t></w:r></w:p></w:body></w:document>';
    fs.writeFileSync(path.join(h.dir, 'sai.docx'), zipSync({ 'word/document.xml': strToU8(doc) }));
    await h.run('kiểm tra thể thức file này');
    const bad = resultOf(h.provider.requests[2])!;
    expect(bad.isError).toBeFalsy();
    expect(bad.content).toMatch(/CHƯA ĐẠT/);
    expect(bad.content).toMatch(/\[FONT\].*Arial/);
    expect(bad.content).toMatch(/Tiêu ngữ: [\d.]+ cm = 100% dòng chữ/); // gạch chân chữ đúng độ dài: nhận ra và đo được
    const missing = resultOf(h.provider.requests[3])!;
    expect(missing.isError).toBe(true);
    expect(missing.content).toMatch(/Không thấy tệp/);
  });
});

describe('hiến pháp (prompt chung) nhắc MỌI model nạp kỹ năng văn bản hành chính trước khi viết', () => {
  it('system prompt của phiên không phải Locaith cũng có lời dặn', async () => {
    const h = makeHarness([() => textTurn('ok')], { sessionProvider: 'openai' });
    await h.run('xin chào');
    const sys = h.provider.requests[0].system;
    expect(sys).toContain('soan-thao-van-ban-nd30');
    expect(sys).toMatch(/never draw that document's rule lines or underline text by hand/);
  });
});
