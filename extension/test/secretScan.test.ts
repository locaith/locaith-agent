import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — script .mjs không có khai báo kiểu
import { findSecrets, scanZipEntries } from '../scripts/secret-scan.mjs';
// @ts-expect-error — script .mjs không có khai báo kiểu
import { dropSecretFiles } from '../scripts/build-market.mjs';

/**
 * (0.7.45) Visual Studio Marketplace không duyệt 0.7.43 và 0.7.44: «Your package contains secrets» — một SAS giả của Azure Logic App
 * trong extension/market/skills.zip?path=power-platform-alm-review/tests/test_alm_scan.py. Chuỗi mẫu dưới đây được GHÉP lúc chạy
 * để chính tệp test này không chứa chuỗi trông như khoá.
 */
const SIG = ['si', 'g='].join('') + 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78St9%3D';
const LOGIC_APP = 'https://prod-00.westus.logic.' + 'azure.com:443/workflows/0a1b2c/triggers/manual/paths/invoke?api-version=2016-10-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&' + SIG;
const PEM_BODY = '-----BEGIN ' + 'PRIVATE KEY-----\n' + 'MIIEv'.padEnd(64, 'Q') + '\n' + 'A'.repeat(40) + '\n-----END PRIVATE KEY-----';
const rules = (text: string) => [...new Set(findSecrets(text).map((h: { rule: string }) => h.rule))].sort();

describe('findSecrets', () => {
  it('bắt đúng loại chuỗi Marketplace đã chặn: URL Logic App có chữ ký SAS (cả khi nằm trong mã Python)', () => {
    expect(rules(`TRIGGER = "${LOGIC_APP}"`)).toEqual(['azure-logic-app-url', 'azure-sas-signature']);
    const [hit] = findSecrets(`a\nb\nurl = "${LOGIC_APP}"`);
    expect(hit.line).toBe(3);
    expect(hit.tail).toBe('t9%3D'.slice(-4)); // chỉ 4 ký tự cuối, không in cả chuỗi
  });

  it('bắt chuỗi kết nối Azure có khoá, khoá riêng có thân khoá, khoá AWS không phải mẫu', () => {
    expect(rules('DefaultEndpointsProtocol=https;AccountName=x;Account' + 'Key=' + 'Zm9v'.repeat(22) + '==')).toEqual(['azure-storage-key']);
    expect(rules('Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=r;SharedAccess' + 'Key=' + 'YmFy'.repeat(11))).toEqual(['azure-shared-access-key']);
    expect(rules(PEM_BODY)).toEqual(['private-key']);
    expect(rules(JSON.stringify({ private_key: PEM_BODY }))).toEqual(['private-key']); // xuống dòng dạng \n trong JSON
    expect(rules('key = "AK' + 'IA' + 'Q'.repeat(16) + '"')).toEqual(['aws-access-key-id']);
  });

  it('không bắt chữ thường trong tài liệu: tiêu đề PEM không có thân khoá, khoá ví dụ của AWS, «sig=» ngắn, mật khẩu mẫu', () => {
    expect(findSecrets('Paste the key (it starts with "-----BEGIN ' + 'PRIVATE KEY-----...") into the field.')).toEqual([]);
    expect(findSecrets('private_key = "-----BEGIN RSA ' + 'PRIVATE KEY-----"')).toEqual([]);
    expect(findSecrets('access_key = "AK' + 'IAIOSFODNN7EXAMPLE"')).toEqual([]);
    expect(findSecrets('aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCY' + 'EXAMPLEKEY')).toEqual([]);
    expect(findSecrets('Append ?sig=<signature> to the URL. password = "hunter2"; Authorization: Bearer <token>')).toEqual([]);
    expect(findSecrets('Dùng biến môi trường LOCAITH_API_KEY, đừng dán khoá vào mã.')).toEqual([]);
  });
});

describe('scanZipEntries', () => {
  it('đi vào .zip lồng bên trong và ghi đường dẫn như nhật ký của Marketplace', () => {
    const inner = zipSync({ 'power-platform-alm-review/SKILL.md': strToU8('# ALM review'), 'power-platform-alm-review/tests/test_alm_scan.py': strToU8(`x = 1\nURL = "${LOGIC_APP}"\n`) });
    const hits = scanZipEntries({ 'extension/package.json': strToU8('{}'), 'extension/market/skills.zip': inner });
    expect(hits.map((h: { path: string; line: number }) => `${h.path}:${h.line}`)).toEqual([
      'extension/market/skills.zip?path=power-platform-alm-review/tests/test_alm_scan.py:2',
      'extension/market/skills.zip?path=power-platform-alm-review/tests/test_alm_scan.py:2',
    ]);
  });

  it('bỏ qua tệp nhị phân và thư mục', () => {
    const bin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, ...strToU8(LOGIC_APP)]);
    expect(scanZipEntries({ 'a/': new Uint8Array(), 'a/img.png': bin })).toEqual([]);
  });
});

describe('dropSecretFiles (build-market)', () => {
  const read = (files: Record<string, string>) => (f: { rel: string }) => strToU8(files[f.rel]);
  it('tệp phụ có chuỗi trông như khoá → không đóng gói tệp đó, giữ kỹ năng', () => {
    const files = { 'SKILL.md': '# Skill', 'references/a.md': 'ok', 'tests/test_scan.py': `URL = "${LOGIC_APP}"` };
    const keep = Object.keys(files).map((rel) => ({ rel }));
    const r = dropSecretFiles(keep, read(files));
    expect(r.clean.map((f: { rel: string }) => f.rel)).toEqual(['SKILL.md', 'references/a.md']);
    expect(r.flagged).toEqual([{ rel: 'tests/test_scan.py', rules: ['azure-sas-signature', 'azure-logic-app-url'] }]);
    expect(r.dropSkill).toBe(false);
  });
  it('SKILL.md có chuỗi trông như khoá → bỏ cả kỹ năng (không sửa nội dung của người khác)', () => {
    const files = { 'SKILL.md': `Call ${LOGIC_APP}`, 'b.md': 'ok' };
    expect(dropSecretFiles(Object.keys(files).map((rel) => ({ rel })), read(files)).dropSkill).toBe(true);
  });
});
