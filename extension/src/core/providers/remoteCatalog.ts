/**
 * (0.4.13) Danh mục model TỪ XA: một tệp JSON nhỏ trên locaith.ai bổ sung cho danh sách dựng sẵn trong bản phát hành — model mới ra (nhãn, bậc,
 * cửa sổ ngữ cảnh, trần đầu ra) có mặt ngay mà không cần phát hành bản CLI/extension mới.
 *
 * Thứ tự tin cậy (cao → thấp):
 *   1. danh sách THẬT hỏi chính hãng bằng khoá người dùng (catalog.ts) — có model nào, gọi được model nào là do hãng nói;
 *   2. danh mục từ xa này — chủ yếu để BIẾT thông số (OpenAI, DeepSeek, xAI không trả cửa sổ ngữ cảnh ở /models; thiếu thì model mới bị coi là 128K và
 *      bị nén ngữ cảnh quá sớm) và để danh sách dự phòng không cũ đi khi khoá hỏng / chưa có mạng;
 *   3. danh sách dựng sẵn trong mã (presets.ts).
 *
 * An toàn: chỉ là DỮ LIỆU (không bao giờ là mã hay lệnh); kiểm chặt từng trường (id, độ dài, khoảng số, nhà cung cấp biết trước); không đổi model mặc định
 * hay model người dùng đã chọn; hỏng/không tải được → bỏ qua, dùng danh sách dựng sẵn. Không gửi gì của người dùng (GET thuần, không tiêu đề riêng).
 */

import type { ModelInfo } from '../types';

export const REMOTE_CATALOG_URL = 'https://locaith.ai/cli/models.json';
/** Tệp lớn hơn mức này bị bỏ (danh mục thật chỉ vài KB). */
export const REMOTE_CATALOG_MAX_BYTES = 256 * 1024;

/** Nhà cung cấp mà danh mục từ xa được phép nói tới (dựng sẵn + tài khoản Locaith). API tuỳ chỉnh của người dùng không bao giờ bị đụng. */
export const REMOTE_CATALOG_PROVIDERS = ['locaith', 'anthropic', 'openai', 'gemini', 'deepseek', 'xai'] as const;

export interface RemoteModel {
  id: string;
  label?: string;
  tier?: 'top' | 'balanced' | 'fast';
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoning?: boolean;
  vision?: boolean;
  note?: string;
  /** Bỏ model này khỏi danh sách dự phòng (model đã ngừng). */
  hidden?: boolean;
}

export interface RemoteCatalog {
  version: 1;
  /** Ngày cập nhật (chỉ để hiện / ghi nhật ký). */
  updated?: string;
  providers: Partial<Record<(typeof REMOTE_CATALOG_PROVIDERS)[number], RemoteModel[]>>;
}

const MAX_MODELS = 60;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u0085\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t && t.length <= max && !CONTROL.test(t) ? t : undefined;
}

function int(v: unknown, lo: number, hi: number): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined;
}

function model(raw: unknown): RemoteModel | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || !ID_RE.test(raw.id) || raw.id.includes('..')) return null;
  const m: RemoteModel = { id: raw.id };
  const label = text(raw.label, 80);
  if (label) m.label = label;
  if (raw.tier === 'top' || raw.tier === 'balanced' || raw.tier === 'fast') m.tier = raw.tier;
  const ctx = int(raw.contextWindow, 4_000, 20_000_000);
  if (ctx) m.contextWindow = ctx;
  const out = int(raw.maxOutputTokens, 256, 4_000_000);
  if (out) m.maxOutputTokens = out;
  if (typeof raw.reasoning === 'boolean') m.reasoning = raw.reasoning;
  if (typeof raw.vision === 'boolean') m.vision = raw.vision;
  const note = text(raw.note, 120);
  if (note) m.note = note;
  if (raw.hidden === true) m.hidden = true;
  return m;
}

/** Kiểm và làm sạch nội dung tệp; `null` = không dùng được (sai phiên bản, sai dạng). Mục sai trong tệp đúng dạng thì bị bỏ riêng lẻ. */
export function parseRemoteCatalog(raw: unknown): RemoteCatalog | null {
  if (!isObj(raw) || raw.version !== 1 || !isObj(raw.providers)) return null;
  const out: RemoteCatalog = { version: 1, providers: {} };
  const updated = text(raw.updated, 40);
  if (updated) out.updated = updated;
  for (const id of REMOTE_CATALOG_PROVIDERS) {
    const list = raw.providers[id];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const models: RemoteModel[] = [];
    for (const item of list.slice(0, MAX_MODELS)) {
      const m = model(item);
      if (!m || seen.has(m.id)) continue;
      seen.add(m.id);
      models.push(m);
    }
    if (models.length) out.providers[id] = models;
  }
  return out;
}

/**
 * Gộp danh mục từ xa vào danh sách dựng sẵn của MỘT nhà cung cấp: mục từ xa đứng trước (theo thứ tự trong tệp — mới nhất trước), thông số từ xa thắng
 * thông số dựng sẵn cùng id; mục `hidden` bị bỏ; mục dựng sẵn mà tệp không nhắc tới giữ nguyên ở sau. Thuần tuý.
 */
export function mergeRemoteModels(builtin: readonly ModelInfo[], remote: readonly RemoteModel[] | undefined): ModelInfo[] {
  if (!remote || remote.length === 0) return [...builtin];
  const base = new Map(builtin.map((m) => [m.id, m]));
  const hidden = new Set(remote.filter((r) => r.hidden).map((r) => r.id));
  const out: ModelInfo[] = [];
  const used = new Set<string>();
  for (const r of remote) {
    if (r.hidden || used.has(r.id)) continue;
    used.add(r.id);
    const b = base.get(r.id);
    const merged: ModelInfo = { ...(b ?? { id: r.id, label: r.label ?? r.id }) };
    if (r.label) merged.label = r.label;
    if (r.tier) merged.tier = r.tier;
    if (r.contextWindow) merged.contextWindow = r.contextWindow;
    if (r.maxOutputTokens) merged.maxOutputTokens = r.maxOutputTokens;
    if (r.reasoning !== undefined) merged.reasoning = r.reasoning;
    if (r.vision !== undefined) merged.vision = r.vision;
    if (r.note) merged.note = r.note;
    out.push(merged);
  }
  for (const b of builtin) if (!used.has(b.id) && !hidden.has(b.id)) out.push(b);
  return out;
}
