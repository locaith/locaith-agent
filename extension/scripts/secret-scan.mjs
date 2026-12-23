// Dò chuỗi TRÔNG NHƯ khoá bí mật trong nội dung văn bản.
//   • build-market.mjs: tệp của kỹ năng nào khớp thì không đóng gói (khớp ở SKILL.md thì bỏ cả kỹ năng);
//   • check-package-secrets.mjs: kiểm gói .vsix / .zip trước khi phát hành (đọc cả các tệp .zip lồng bên trong);
//   • test/marketPackaged.test.ts: chốt cho market/skills.zip.
//
// Vì sao (0.7.45): Visual Studio Marketplace quét bí mật trong gói, đọc cả vào trong skills.zip, và KHÔNG duyệt cả bản nếu thấy dù chỉ một.
// 0.7.43 và 0.7.44 bị chặn như vậy vì một SAS giả của Azure Logic App nằm trong tệp test của một kỹ năng lấy từ kho mã nguồn mở
// (power-platform-alm-review/tests/test_alm_scan.py). Luật ở đây cố ý rộng tay: thà bỏ một tệp phụ của kỹ năng còn hơn hỏng cả bản phát hành.
// `allow`: chuỗi mẫu có sẵn trong tài liệu của chính hãng (khoá ví dụ của AWS) — Marketplace đã duyệt 0.7.42 có chứa chúng.
import { unzipSync } from 'fflate';

/** @typedef {{ id: string, re: RegExp, allow?: RegExp }} SecretRule */

/** @type {SecretRule[]} */
export const SECRET_RULES = [
  // Azure
  { id: 'azure-sas-signature', re: /[?&](?:amp;)?sig=[A-Za-z0-9%+/_-]{20,}/ },
  { id: 'azure-logic-app-url', re: /logic\.azure\.com[^\s"'<>`]*[?&](?:amp;)?sig=/i },
  { id: 'azure-storage-key', re: /AccountKey=[A-Za-z0-9+/]{40,}={0,2}/ },
  { id: 'azure-shared-access-key', re: /SharedAccessKey=[A-Za-z0-9+/]{20,}={0,2}/ },
  { id: 'azure-ad-client-secret', re: /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~.-])/ },
  { id: 'azure-function-key', re: /azurewebsites\.net\/api\/[^\s"'<>`]*[?&]code=[A-Za-z0-9_%=-]{20,}/i },
  // AWS / Google / khoá riêng (phải có thân khoá: chỉ dòng tiêu đề trong tài liệu thì không tính)
  { id: 'aws-access-key-id', re: /(?<![A-Z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])/, allow: /EXAMPLE$/ },
  { id: 'aws-secret-key', re: /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i, allow: /EXAMPLEKEY/ },
  { id: 'google-api-key', re: /AIza[0-9A-Za-z_-]{35}/ },
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----(?:\\[rn]|\s)*(?:[A-Za-z-]+:[^\n\\]*(?:\\n|\n)(?:\\[rn]|\s)*)*[A-Za-z0-9+/]{40,}/ },
  // Kho mã, gói, nhắn tin
  { id: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/ },
  { id: 'gitlab-token', re: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { id: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { id: 'pypi-token', re: /\bpypi-AgE[A-Za-z0-9_-]{50,}/ },
  { id: 'nuget-key', re: /\boy2[a-z0-9]{43}\b/ },
  { id: 'slack-token', re: /\bxox[abposr]-\d+-[A-Za-z0-9-]{10,}/ },
  { id: 'slack-webhook', re: /hooks\.slack\.com\/services\/T[A-Za-z0-9]+\/B[A-Za-z0-9]+\/[A-Za-z0-9]{20,}/ },
  { id: 'discord-webhook', re: /discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{50,}/ },
  { id: 'teams-webhook', re: /\.webhook\.office\.com\/webhookb2\/[^\s"'<>`]{40,}/i },
  { id: 'telegram-bot-token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/ },
  // Dịch vụ trả phí / AI
  { id: 'stripe-live-key', re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/ },
  { id: 'openai-key', re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}T3BlbkFJ[A-Za-z0-9_-]{16,}/ },
  { id: 'anthropic-key', re: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{80,}/ },
  { id: 'sendgrid-key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/ },
  { id: 'twilio-key', re: /\bSK[0-9a-f]{32}\b/ },
  { id: 'mailchimp-key', re: /\b[0-9a-f]{32}-us\d{1,2}\b/ },
  { id: 'huggingface-token', re: /\bhf_[A-Za-z]{34}\b/ },
  { id: 'shopify-token', re: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/ },
];

/**
 * Các chỗ khớp trong `text`: `{ rule, line, tail }` (`tail` = 4 ký tự cuối của chuỗi khớp — đủ để tìm lại, không in cả khoá).
 * @param {string} text
 * @returns {{ rule: string, line: number, tail: string }[]}
 */
export function findSecrets(text) {
  const out = [];
  const s = String(text ?? '');
  for (const r of SECRET_RULES) {
    const re = new RegExp(r.re.source, r.re.flags.includes('g') ? r.re.flags : `${r.re.flags}g`);
    for (const m of s.matchAll(re)) {
      if (r.allow && r.allow.test(m[0])) continue;
      const index = m.index ?? 0;
      out.push({ rule: r.id, line: s.slice(0, index).split('\n').length, tail: m[0].slice(-4) });
    }
  }
  return out;
}

/** Nhị phân (có byte 0 trong 8 KB đầu) thì không dò như văn bản. */
export function looksBinary(bytes) {
  const n = Math.min(bytes.length, 8192);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}

const ZIP_MAGIC = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/**
 * Dò mọi tệp trong một gói đã giải nén (`{ tên: bytes }`), đi cả vào các .zip/.vsix lồng bên trong.
 * Kết quả ghi đường dẫn kiểu Marketplace: `extension/market/skills.zip?path=<kỹ năng>/<tệp>`.
 * @param {Record<string, Uint8Array>} entries
 * @param {string} [prefix]
 * @returns {{ path: string, rule: string, line: number, tail: string }[]}
 */
export function scanZipEntries(entries, prefix = '') {
  const out = [];
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith('/') || !bytes?.length) continue;
    const where = prefix ? `${prefix}?path=${name}` : name;
    if (/\.(zip|vsix)$/i.test(name) && ZIP_MAGIC(bytes)) {
      out.push(...scanZipEntries(unzipSync(bytes), where));
      continue;
    }
    if (looksBinary(bytes)) continue;
    for (const h of findSecrets(Buffer.from(bytes).toString('utf8'))) out.push({ path: where, ...h });
  }
  return out;
}
