/**
 * (0.4.13) Danh mục model của CLI trên đĩa — để model mới tự hiện ra mà không cần cài bản mới, và để lần mở sau biết ngay thông số model.
 *
 *  • `~/.locaith/cache/models-live.json`: danh sách THẬT mỗi hãng trả về bằng khoá của người dùng (kèm dấu vân băm của khoá — không phải khoá).
 *    Nạp lại khi mở CLI: `/model` và cửa sổ ngữ cảnh của model mới (vd. 1M) đúng ngay từ lượt đầu, không đợi mạng, không bị coi là 128K rồi nén quá sớm.
 *    Cũ quá 7 ngày thì bỏ. Danh mục trong bộ nhớ vẫn tự hỏi lại hãng sau 1 giờ (catalog.ts).
 *  • `~/.locaith/cache/models-remote.json`: bản đệm của danh mục từ xa https://locaith.ai/cli/models.json (remoteCatalog.ts) — hỏi lại tối đa 12 giờ một lần,
 *    có ETag; chỉ ở chế độ tương tác, chạy nền, hạn giờ ngắn, lỗi mạng = im lặng. Tắt: biến môi trường `LOCAITH_NO_REMOTE_CATALOG=1`
 *    hoặc cài đặt `"models.remoteCatalog": false`.
 * Mọi lỗi đọc/ghi tệp đều bị nuốt: đây chỉ là bộ đệm.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CatalogSeed } from '../../core/providers/catalog';
import { parseRemoteCatalog, REMOTE_CATALOG_MAX_BYTES, REMOTE_CATALOG_URL, type RemoteCatalog } from '../../core/providers/remoteCatalog';
import type { ModelInfo } from '../../core/types';

export const REMOTE_TTL_MS = 12 * 60 * 60 * 1000;
/** Hỏi hỏng thì chờ chừng này mới hỏi lại (không hỏi mỗi lần mở CLI khi mất mạng). */
export const REMOTE_FAIL_TTL_MS = 60 * 60 * 1000;
export const LIVE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LIVE_MAX_MODELS = 400;

const cacheDir = (home: string): string => path.join(home, '.locaith', 'cache');
export const liveFile = (home: string): string => path.join(cacheDir(home), 'models-live.json');
export const remoteFile = (home: string): string => path.join(cacheDir(home), 'models-remote.json');

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

function readJson(file: string): unknown {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return undefined;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Ghi qua tệp tạm rồi đổi tên: hai cửa sổ CLI ghi cùng lúc không để lại tệp hỏng nửa chừng. */
function writeJson(file: string, data: unknown): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    /* chỉ là bộ đệm */
  }
}

const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= max && !CONTROL.test(v) ? v : undefined);
const pos = (v: unknown, max: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max ? Math.floor(v) : undefined);

/** Làm sạch một mục danh sách đọc từ đĩa (tệp có thể bị sửa tay / hỏng). */
export function sanitizeModel(raw: unknown): ModelInfo | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id, 200);
  if (!id) return null;
  const m: ModelInfo = { id, label: str(raw.label, 200) ?? id };
  const ctx = pos(raw.contextWindow, 50_000_000);
  if (ctx) m.contextWindow = ctx;
  const out = pos(raw.maxOutputTokens, 10_000_000);
  if (out) m.maxOutputTokens = out;
  if (typeof raw.reasoning === 'boolean') m.reasoning = raw.reasoning;
  if (typeof raw.vision === 'boolean') m.vision = raw.vision;
  if (raw.tier === 'top' || raw.tier === 'balanced' || raw.tier === 'fast') m.tier = raw.tier;
  const created = pos(raw.createdAt, 8.64e15);
  if (created) m.createdAt = created;
  const note = str(raw.note, 200);
  if (note) m.note = note;
  if (isObj(raw.pricing)) {
    const i = raw.pricing.inputPerM;
    const o = raw.pricing.outputPerM;
    if (typeof i === 'number' && typeof o === 'number' && Number.isFinite(i) && Number.isFinite(o) && i >= 0 && o >= 0) m.pricing = { inputPerM: i, outputPerM: o };
  }
  return m;
}

/** Danh sách thật đã lưu, theo nhà cung cấp; bỏ mục cũ quá `LIVE_MAX_AGE_MS` hoặc hỏng. */
export function readLiveSeeds(home: string, now = Date.now()): Record<string, CatalogSeed> {
  const raw = readJson(liveFile(home));
  const out: Record<string, CatalogSeed> = {};
  if (!isObj(raw) || raw.v !== 1 || !isObj(raw.providers)) return out;
  for (const [id, rec] of Object.entries(raw.providers)) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) || !isObj(rec)) continue;
    const fp = str(rec.fp, 64);
    const at = typeof rec.fetchedAt === 'number' && Number.isFinite(rec.fetchedAt) ? rec.fetchedAt : 0;
    if (!fp || !/^[0-9a-f]+$/.test(fp) || at <= 0 || at > now + 60_000 || now - at > LIVE_MAX_AGE_MS || !Array.isArray(rec.models)) continue;
    const models = rec.models.slice(0, LIVE_MAX_MODELS).map(sanitizeModel).filter((m): m is ModelInfo => !!m);
    if (models.length) out[id] = { fp, fetchedAt: at, models };
  }
  return out;
}

/** Lưu danh sách thật vừa lấy của MỘT nhà cung cấp (giữ các nhà cung cấp khác trong tệp). */
export function writeLiveSeed(home: string, id: string, seed: CatalogSeed, now = Date.now()): void {
  const cur = readLiveSeeds(home, now);
  cur[id] = { fp: seed.fp, fetchedAt: seed.fetchedAt, models: seed.models.slice(0, LIVE_MAX_MODELS).map(sanitizeModel).filter((m): m is ModelInfo => !!m) };
  writeJson(liveFile(home), { v: 1, providers: cur });
}

interface RemoteCacheFile {
  v: 1;
  checkedAt: number;
  ok: boolean;
  etag?: string;
  lastModified?: string;
  catalog?: RemoteCatalog;
}

function readRemoteFile(home: string): RemoteCacheFile | undefined {
  const raw = readJson(remoteFile(home));
  if (!isObj(raw) || raw.v !== 1 || typeof raw.checkedAt !== 'number') return undefined;
  const catalog = raw.catalog === undefined ? undefined : parseRemoteCatalog(raw.catalog);
  return {
    v: 1,
    checkedAt: raw.checkedAt,
    ok: raw.ok === true,
    ...(str(raw.etag, 200) ? { etag: str(raw.etag, 200) } : {}),
    ...(str(raw.lastModified, 100) ? { lastModified: str(raw.lastModified, 100) } : {}),
    ...(catalog ? { catalog } : {}),
  };
}

/** Danh mục từ xa đã đệm trên đĩa (không gọi mạng); `undefined` nếu chưa từng tải được. */
export function readRemoteCatalog(home: string): RemoteCatalog | undefined {
  return readRemoteFile(home)?.catalog;
}

export function remoteCatalogDisabled(env: NodeJS.ProcessEnv, setting: unknown): boolean {
  const v = (env.LOCAITH_NO_REMOTE_CATALOG ?? '').trim().toLowerCase();
  return setting === false || (v !== '' && v !== '0' && v !== 'false');
}

export interface RemoteRefreshOptions {
  home: string;
  fetchImpl?: typeof fetch;
  now?: number;
  force?: boolean;
  timeoutMs?: number;
  url?: string;
}

/**
 * Hỏi lại danh mục từ xa nếu bản đệm đã cũ (12 giờ; hỏng thì 1 giờ). Trả danh mục MỚI khi có thay đổi; `undefined` khi không cần hỏi, không đổi (304)
 * hoặc hỏng (mạng, mã lỗi, quá lớn, sai dạng). Không bao giờ ném.
 */
export async function refreshRemoteCatalog(o: RemoteRefreshOptions): Promise<RemoteCatalog | undefined> {
  const now = o.now ?? Date.now();
  const prev = readRemoteFile(o.home);
  if (!o.force && prev && now - prev.checkedAt < (prev.ok ? REMOTE_TTL_MS : REMOTE_FAIL_TTL_MS) && now >= prev.checkedAt) return undefined;
  const fetchFn = o.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) return undefined;
  const save = (patch: Partial<RemoteCacheFile>): void => writeJson(remoteFile(o.home), { v: 1, ...(prev?.catalog ? { catalog: prev.catalog } : {}), ...(prev?.etag ? { etag: prev.etag } : {}), ...(prev?.lastModified ? { lastModified: prev.lastModified } : {}), ...patch, checkedAt: now });
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 4000);
  timer.unref?.();
  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (prev?.catalog && prev.etag) headers['if-none-match'] = prev.etag;
    if (prev?.catalog && prev.lastModified) headers['if-modified-since'] = prev.lastModified;
    const res = await fetchFn(o.url ?? REMOTE_CATALOG_URL, { signal: ctl.signal, headers, redirect: 'follow' });
    if (res.status === 304 && prev?.catalog) {
      save({ ok: true });
      return undefined;
    }
    if (!res.ok) {
      save({ ok: false });
      return undefined;
    }
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > REMOTE_CATALOG_MAX_BYTES) {
      save({ ok: false });
      return undefined;
    }
    const body = await res.text();
    if (body.length > REMOTE_CATALOG_MAX_BYTES) {
      save({ ok: false });
      return undefined;
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      save({ ok: false });
      return undefined;
    }
    const cat = parseRemoteCatalog(json);
    if (!cat) {
      save({ ok: false });
      return undefined;
    }
    const etag = str(res.headers.get('etag') ?? undefined, 200);
    const lastModified = str(res.headers.get('last-modified') ?? undefined, 100);
    writeJson(remoteFile(o.home), { v: 1, checkedAt: now, ok: true, catalog: cat, ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) });
    return JSON.stringify(cat) === JSON.stringify(prev?.catalog) ? undefined : cat;
  } catch {
    save({ ok: false });
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
