import type { LocaithUsageView } from '../../shared/protocol';
/**
 * Rút gọn trạng thái / sự kiện của khung chat trước khi gửi ra ngoài máy: bỏ ảnh thô, nội dung tệp tải lên, cài đặt, khoá; cắt các chuỗi dài
 * (kết quả công cụ, đối số, diff, suy luận). Thuần tuý, không import `vscode`.
 */

import type { ABlock, AgentProgress, AttachmentInfo, CompactInfo, NoticeLink, ContextInfo, DiffInfo, PermissionRequest, QueuedInfo, SessionMeterView, SuggestionOption, TItem, TodoItem, ToolBlock, UiEvent, VerifyInfo, ViewState } from '../../shared/protocol';
import type { CheckpointTurn, RewindView } from '../../shared/checkpoints'; // (lane:checkpoints-rewind)
import type { RemoteHostInfo, RemoteProvider, RemoteState } from './protocol';
import { REMOTE_API_VERSION } from './protocol';
import { capBgTasks } from '../../shared/bgTasks'; // (lane:bg-tasks)
import { toolImageKeys } from '../../shared/toolImages'; // (lane:customer-bugs)

/** Số mục transcript gửi trong snapshot (mục cũ hơn bị cắt, kèm `omitted`). */
export const MAX_ITEMS = 150;
const MAX_SESSIONS = 80;
const MAX_MODELS = 80;
const OUT_CAP = 2000;
const THINK_CAP = 4000;
const ARG_CAP = 600;
const DIFF_LINES_CAP = 160;
const THUMB_CAP = 24_000;

const cap = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n)}… [+${s.length - n}]`);
const capTail = (s: string, n: number): string => (s.length <= n ? s : `…${s.slice(s.length - n + 1)}`);

/** Đối số công cụ: chuỗi dài bị cắt, đối tượng/mảng chuyển thành JSON ngắn (ví dụ `write_file` mang cả nội dung tệp). */
export function capArgs(args: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, v] of Object.entries(args ?? {})) {
    if (++n > 24) break;
    if (typeof v === 'string') out[k] = cap(v, ARG_CAP);
    else if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else {
      let s: string;
      try {
        s = JSON.stringify(v) ?? '';
      } catch {
        s = String(v);
      }
      out[k] = cap(s, ARG_CAP);
    }
  }
  return out;
}

export function capDiff(d: DiffInfo): DiffInfo {
  let budget = DIFF_LINES_CAP;
  let truncated = d.truncated ?? false;
  const hunks: DiffInfo['hunks'] = [];
  for (const h of d.hunks) {
    if (budget <= 0) {
      truncated = true;
      break;
    }
    let lines = h.lines;
    if (lines.length > budget) {
      lines = lines.slice(0, budget);
      truncated = true;
    }
    budget -= lines.length;
    hunks.push({ ...h, lines: lines.map((l) => ({ t: l.t, s: cap(l.s, 300) })) });
  }
  return { ...d, hunks, ...(truncated ? { truncated: true } : {}) };
}

/** (lane:perm-rules) Chữ một luật quyền gửi ra ngoài: một dòng, tối đa 200 ký tự. */
const RULE_CAP = 200;
export function sanitizeRule(r: unknown): string | undefined {
  if (typeof r !== 'string' || !r) return undefined;
  // eslint-disable-next-line no-control-regex
  const s = r.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s ? cap(s, RULE_CAP) : undefined;
}

function sanitizePermission(p: PermissionRequest): PermissionRequest {
  const { rule, suggest, ...rest } = p;
  const cleanRule = sanitizeRule(rule);
  const cleanSuggest = Array.isArray(suggest) ? suggest.map(sanitizeRule).filter((s): s is string => !!s).slice(0, 3) : [];
  return {
    ...rest,
    title: cap(p.title, 300),
    ...(p.detail ? { detail: cap(p.detail, 1000) } : {}),
    ...(p.command ? { command: cap(p.command, 2000) } : {}),
    ...(p.planMarkdown ? { planMarkdown: cap(p.planMarkdown, 20_000) } : {}),
    ...(p.diff ? { diff: capDiff(p.diff) } : {}),
    ...(cleanRule ? { rule: cleanRule } : {}),
    ...(cleanSuggest.length ? { suggest: cleanSuggest } : {}),
  };
}

/** `imageKeys` (lane:customer-bugs): khoá để xin ảnh đầy đủ bằng lệnh `get_image` (thẻ «Trước | Sau»); bản cũ bỏ qua trường này. */
export type RemoteToolBlock = Omit<ToolBlock, 'images'> & { imageCount?: number; imageKeys?: string[] };

const AGENT_ACTIVITY_CAP = 120;
const wholeNumber = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1e12, Math.max(0, Math.floor(v))) : 0);
/** (lane:cc-timeline-ui) Số nguyên không âm hợp lệ, hoặc undefined để bỏ trường (không bịa 0 cho dấu thời gian). */
const whole = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(1e13, Math.floor(v)) : undefined);

/** Tiến độ agent con: chỉ số nguyên không âm và một dòng chữ ngắn (dữ liệu từ máy khách/tệp sao lưu không được tin). */
export function sanitizeAgent(a: AgentProgress): AgentProgress {
  const failed = wholeNumber(a.failed);
  // eslint-disable-next-line no-control-regex
  const activity = typeof a.activity === 'string' ? a.activity.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return {
    tokens: wholeNumber(a.tokens),
    tools: wholeNumber(a.tools),
    ...(failed ? { failed } : {}),
    ...(activity ? { activity: activity.length > AGENT_ACTIVITY_CAP ? `${activity.slice(0, AGENT_ACTIVITY_CAP - 1)}…` : activity } : {}),
  };
}

const COMPACT_SUMMARY_CAP = 1500;

/** Số liệu nén ngữ cảnh gửi ra Remote: chỉ chế độ hợp lệ, số nguyên không âm và bản tóm tắt đã cắt (dữ liệu từ máy khách/tệp sao lưu không được tin). */
export function sanitizeCompact(c: CompactInfo): CompactInfo {
  const mode = c && (c.mode === 'auto' || c.mode === 'manual' || c.mode === 'overflow') ? c.mode : 'auto';
  const out: CompactInfo = { mode };
  const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? wholeNumber(v) : undefined);
  const freed = n(c?.tokensFreed);
  const sum = n(c?.summarizedMessages);
  const cleared = n(c?.clearedResults);
  if (freed !== undefined) out.tokensFreed = freed;
  if (sum !== undefined) out.summarizedMessages = sum;
  if (cleared !== undefined) out.clearedResults = cleared;
  if (typeof c?.summary === 'string' && c.summary) out.summary = cap(c.summary, COMPACT_SUMMARY_CAP);
  return out;
}

/** (lane:ctx-compaction) Thanh đo ngữ cảnh gửi ra Remote: chỉ các trường đã liệt kê, số nguyên không âm; trường tuỳ chọn chỉ gửi khi có. */
export function sanitizeContext(c: ContextInfo | null | undefined): ContextInfo | null {
  if (!c || typeof c !== 'object') return null;
  const out: ContextInfo = { usedTokens: wholeNumber(c.usedTokens), limitTokens: wholeNumber(c.limitTokens) };
  const opt = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? wholeNumber(v) : undefined);
  const percent = opt(c.percent);
  const cleared = opt(c.clearedResults);
  const compactions = opt(c.compactions);
  if (percent !== undefined) out.percent = Math.min(999, percent);
  if (cleared !== undefined) out.clearedResults = cleared;
  if (compactions !== undefined) out.compactions = compactions;
  return out;
}

// ── (lane:blind-verifier) kết quả kiểm tra độc lập: chỉ trạng thái hợp lệ, số nguyên, danh sách và chữ đã cắt ──
const VERIFY_LIST_CAP = 12;
const VERIFY_ITEM_CAP = 400;
const VERIFY_STATES = new Set<VerifyInfo['state']>(['running', 'pass', 'fail', 'uncertain', 'skipped']);

export function sanitizeVerify(v: VerifyInfo): VerifyInfo {
  const list = (x: unknown): string[] | undefined => {
    if (!Array.isArray(x)) return undefined;
    const out = x.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, VERIFY_LIST_CAP).map((s) => cap(s.replace(/\s+/g, ' ').trim(), VERIFY_ITEM_CAP));
    return out.length ? out : undefined;
  };
  const out: VerifyInfo = {
    key: typeof v?.key === 'string' ? v.key.slice(0, 40) : 'v',
    state: v && VERIFY_STATES.has(v.state) ? v.state : 'skipped',
    round: Math.max(1, wholeNumber(v?.round) || 1),
    maxRounds: Math.max(1, wholeNumber(v?.maxRounds) || 1),
  };
  const missing = list(v?.missing);
  const defects = list(v?.defects);
  const unverified = list(v?.unverifiedClaims);
  if (missing) out.missing = missing;
  if (defects) out.defects = defects;
  if (unverified) out.unverifiedClaims = unverified;
  if (v?.outstanding === true) out.outstanding = true;
  if (typeof v?.reason === 'string' && v.reason) out.reason = cap(v.reason, VERIFY_ITEM_CAP);
  if (typeof v?.durationMs === 'number' && Number.isFinite(v.durationMs)) out.durationMs = wholeNumber(v.durationMs);
  if (typeof v?.model === 'string' && v.model) out.model = cap(v.model, 80);
  if (typeof v?.tokens === 'number' && Number.isFinite(v.tokens)) out.tokens = wholeNumber(v.tokens);
  return out;
}

function sanitizeTool(b: ToolBlock): RemoteToolBlock {
  const { images, agent, rule, ...rest } = b;
  const cleanRule = sanitizeRule(rule);
  return {
    ...rest,
    ...(cleanRule ? { rule: cleanRule } : {}),
    ...(agent && typeof agent === 'object' ? { agent: sanitizeAgent(agent) } : {}),
    args: capArgs(b.args),
    ...(b.output !== undefined ? { output: capTail(b.output, OUT_CAP) } : {}),
    ...(b.diff ? { diff: capDiff(b.diff) } : {}),
    ...(b.permission ? { permission: sanitizePermission(b.permission) } : {}),
    ...(images && images.length ? { imageCount: images.length, imageKeys: toolImageKeys(images) } : {}),
  };
}

export function sanitizeAttachment(a: AttachmentInfo): AttachmentInfo {
  const { data: _data, doc, thumb, ...rest } = a;
  void _data;
  return {
    ...rest,
    ...(thumb && thumb.length <= THUMB_CAP ? { thumb } : {}),
    ...(doc ? { doc: { kind: doc.kind, ...(doc.pages !== undefined ? { pages: doc.pages } : {}), ...(doc.sheets !== undefined ? { sheets: doc.sheets } : {}), ...(doc.rows !== undefined ? { rows: doc.rows } : {}), ...(doc.truncated ? { truncated: true } : {}), ...(doc.totalChars !== undefined ? { totalChars: doc.totalChars } : {}) } } : {}),
  };
}

/** (lane:hooks) Dòng trạng thái gộp (vd. «Hook PreToolUse · a ✓ 12 ms · b ✗ 40 ms»). */
const PILL_CAP = 400;

/** (0.7.8) Nút «Mua gói» của thông báo: chỉ giữ khi là địa chỉ https ngắn + nhãn ngắn; sai dạng thì bỏ (dòng chữ của thông báo vẫn có địa chỉ). */
export function sanitizeNoticeLink(l: NoticeLink | undefined): NoticeLink | undefined {
  if (!l || typeof l.url !== 'string' || typeof l.label !== 'string') return undefined;
  if (l.url.length > 300 || !/^https:\/\//i.test(l.url) || l.label.length < 1 || l.label.length > 40) return undefined;
  return { url: l.url, label: l.label };
}

function sanitizeBlock(b: ABlock): ABlock {
  switch (b.type) {
    case 'tool':
      return sanitizeTool(b) as unknown as ABlock;
    case 'thinking': {
      // (lane:cc-timeline-ui) mốc/thời lượng suy nghĩ là số nguyên không âm; giá trị lạ bị bỏ (trang Remote cũ không có trường này vẫn chạy).
      const { startedAt, durationMs, ...rest } = b;
      const timing = { ...(whole(startedAt) !== undefined ? { startedAt: whole(startedAt) } : {}), ...(whole(durationMs) !== undefined ? { durationMs: whole(durationMs) } : {}) };
      return { ...rest, ...timing, text: b.text.length > THINK_CAP ? capTail(b.text, THINK_CAP) : b.text };
    }
    case 'notice': {
      if (!b.compact && !b.verify && !b.link) return b;
      const { link, ...rest } = b; // (0.7.8)
      const lk = sanitizeNoticeLink(link);
      return { ...rest, ...(b.compact ? { compact: sanitizeCompact(b.compact) } : {}), ...(b.verify ? { verify: sanitizeVerify(b.verify) } : {}), ...(lk ? { link: lk } : {}) };
    }
    case 'pill': // (lane:hooks) dòng «Hook …» gộp nhiều hook: cắt độ dài
      return b.text.length > PILL_CAP ? { ...b, text: b.text.slice(0, PILL_CAP) } : b;
    default:
      return b;
  }
}

/** (lane:sessions-ux) Đồng hồ ngữ cảnh/chi phí: chỉ số hữu hạn không âm (chi phí thiếu thì giữ thiếu — không bịa). */
export function sanitizeMeter(m: SessionMeterView): SessionMeterView {
  const out: SessionMeterView = { inputTokens: wholeNumber(m?.inputTokens), outputTokens: wholeNumber(m?.outputTokens), compactions: wholeNumber(m?.compactions), clearedResults: wholeNumber(m?.clearedResults) };
  if (typeof m?.costUsd === 'number' && Number.isFinite(m.costUsd) && m.costUsd >= 0) out.costUsd = Math.min(1e6, m.costUsd);
  // (0.7.25) Mức dùng của model đang chọn (dải trong ô nhập đổi theo model): id ngắn, số hữu hạn không âm; thiếu thì giữ thiếu — không bịa.
  const mu = m?.model;
  if (mu && typeof mu === 'object' && typeof mu.provider === 'string' && typeof mu.model === 'string') {
    const row: NonNullable<SessionMeterView['model']> = {
      provider: mu.provider.slice(0, 64),
      model: mu.model.slice(0, 120),
      inputTokens: wholeNumber(mu.inputTokens),
      outputTokens: wholeNumber(mu.outputTokens),
    };
    if (typeof mu.costUsd === 'number' && Number.isFinite(mu.costUsd) && mu.costUsd >= 0) row.costUsd = Math.min(1e6, mu.costUsd);
    out.model = row;
  }
  return out;
}

/** (lane:sessions-ux) Liên kết ngược của cuộc nhánh: mã an toàn + tiêu đề đã cắt; sai dạng thì bỏ (dòng chữ của notice vẫn đủ nghĩa). */
export function sanitizeFork(f: { fromId: string; fromTitle: string } | undefined): { fromId: string; fromTitle: string } | undefined {
  if (!f || typeof f.fromId !== 'string' || !/^[\w-]{1,200}$/.test(f.fromId)) return undefined;
  return { fromId: f.fromId, fromTitle: cap(String(f.fromTitle ?? ''), 120) };
}

export function sanitizeItem(it: TItem): TItem {
  if (it.kind === 'user') return { ...it, attachments: it.attachments.map(sanitizeAttachment) };
  if (it.kind === 'assistant') return { ...it, blocks: it.blocks.map(sanitizeBlock) };
  if (it.kind === 'notice' && (it.compact || it.verify || it.fork || it.link)) {
    const { fork, link, ...rest } = it; // (lane:sessions-ux) + (0.7.8) link
    const f = sanitizeFork(fork);
    const lk = sanitizeNoticeLink(link);
    return {
      ...rest,
      ...(lk ? { link: lk } : {}),
      ...(it.compact ? { compact: sanitizeCompact(it.compact) } : {}),
      ...(it.verify ? { verify: sanitizeVerify(it.verify) } : {}),
      ...(f ? { fork: f } : {}),
    };
  }
  return it;
}

export function sanitizeTranscript(items: readonly TItem[]): { transcript: TItem[]; omitted: number } {
  const omitted = Math.max(0, items.length - MAX_ITEMS);
  return { transcript: items.slice(omitted).map(sanitizeItem), omitted };
}

/**
 * (lane:loop-guards) Danh sách việc gửi ra Remote: trạng thái 'blocked' là MỚI — trang locaith.ai (có thể là bản cũ đã lưu đệm) chỉ biết
 * pending / in_progress / completed, nên hạ cấp về 'pending' và đưa lý do vào tiêu đề để người dùng vẫn thấy; `note` được cắt.
 */
export function sanitizeTodos(todos: readonly TodoItem[] | undefined): TodoItem[] {
  return (todos ?? []).slice(0, 200).map((x) => {
    if (x.status !== 'blocked') return { id: x.id, title: cap(x.title, 500), status: x.status };
    const note = typeof x.note === 'string' && x.note ? cap(x.note, 200) : '';
    return { id: x.id, title: cap(`${x.title}${note ? ` — ${note}` : ''}`, 500), status: 'pending' };
  });
}

function sanitizeQueued(q: readonly QueuedInfo[] | undefined): QueuedInfo[] {
  return (q ?? []).map((m) => ({ ...m, attachments: m.attachments.map(sanitizeAttachment) }));
}

const MAX_OPTIONS = 6;
const OPTION_LABEL_CAP = 60;
const OPTION_PROMPT_CAP = 2000;
const OPTION_DETAIL_CAP = 160;

/** (lane:output-timeouts) Nút lựa chọn gửi ra Remote: tối đa 6 nút, chuỗi cắt gọn, chỉ giữ `kind` hợp lệ. */
export function sanitizeOptions(list: readonly SuggestionOption[] | undefined): SuggestionOption[] {
  return (list ?? [])
    .filter((o) => o && typeof o.id === 'string' && typeof o.label === 'string' && typeof o.prompt === 'string')
    .slice(0, MAX_OPTIONS)
    .map((o) => ({
      id: o.id.slice(0, 80),
      label: cap(o.label, OPTION_LABEL_CAP),
      prompt: cap(o.prompt, OPTION_PROMPT_CAP),
      ...(o.detail ? { detail: cap(o.detail, OPTION_DETAIL_CAP) } : {}),
      ...(o.kind === 'continue' ? { kind: 'continue' as const } : {}),
    }));
}

export function remoteProviders(list: ViewState['providers'] | undefined, currentId: string): RemoteProvider[] {
  return (list ?? [])
    .filter((p) => p.hasKey || p.id === currentId)
    .map((p) => ({
      id: p.id,
      label: p.label,
      models: p.models.slice(0, MAX_MODELS).map((m) => ({ id: m.id, label: m.label, ...(m.tier ? { tier: m.tier } : {}) })),
    }));
}

/** (lane:checkpoints-rewind) Rút gọn danh sách checkpoint cho đường truyền: tối đa 30 lượt × 60 tệp, đường dẫn/chữ bị cắt. */
export function sanitizeCheckpoints(list: ViewState['checkpoints']): CheckpointTurn[] | undefined {
  if (!list) return undefined;
  return list.slice(-30).map((t) => ({
    promptId: String(t.promptId).slice(0, 200),
    files: t.files.slice(0, 60).map((f) => ({ rel: String(f.rel).slice(0, 300), kind: f.kind, added: f.added | 0, removed: f.removed | 0, ...(f.skipped ? { skipped: f.skipped } : {}) })),
    ...(t.undone ? { undone: true } : {}),
  }));
}

/** (lane:checkpoints-rewind) Thẻ «Quay lại» cho Remote: danh sách tệp/tin gần đây bị cắt, chữ lỗi bị cắt. */
export function sanitizeRewind(r: ViewState['rewind']): RewindView | null | undefined {
  if (r === undefined) return undefined;
  if (r === null) return null;
  return {
    ...r,
    ...(r.files ? { files: r.files.slice(0, 100).map((f) => ({ ...f, rel: String(f.rel).slice(0, 300) })) } : {}),
    ...(r.recent ? { recent: r.recent.slice(0, 8).map((x) => ({ ...x, text: String(x.text).slice(0, 80) })) } : {}),
    ...(r.error ? { error: String(r.error).slice(0, 300) } : {}),
  };
}

/**
 * (0.7.15) Hạn mức tài khoản Locaith gửi sang trang Remote.
 * Chỉ những trường trang web cần: gói, trạng thái, hai cửa sổ (phần trăm + giây còn lại) và mốc đọc.
 * KHÔNG bao giờ có số tiền hay thông tin tài khoản khác.
 */
function sanitizeLocaithUsage(u: LocaithUsageView | null | undefined): LocaithUsageView | null {
  if (!u || typeof u !== "object") return null;
  const url = typeof u.upgradeUrl === "string" ? u.upgradeUrl.slice(0, 300) : "";
  // Chỉ giữ liên kết http(s): một trường do máy chủ điền cũng không được biến thành javascript: ở phía web.
  return {
    plan: typeof u.plan === "string" ? u.plan.slice(0, 20) : "",
    state: typeof u.state === "string" && u.state ? u.state.slice(0, 30) : "unknown",
    at: typeof u.at === "number" ? u.at : Date.now(),
    canUpgrade: u.canUpgrade === true,
    upgradeUrl: /^https?:\/\//i.test(url) ? url : "",
    ...(typeof u.sessionHours === "number" ? { sessionHours: u.sessionHours } : {}),
    ...(typeof u.weekHours === "number" ? { weekHours: u.weekHours } : {}),
    ...(u.session && typeof u.session.percent === "number"
      ? { session: { percent: Math.max(0, Math.min(100, u.session.percent)), ...(typeof u.session.resetsInS === "number" ? { resetsInS: Math.max(0, u.session.resetsInS) } : {}) } }
      : {}),
    ...(u.week && typeof u.week.percent === "number"
      ? { week: { percent: Math.max(0, Math.min(100, u.week.percent)), ...(typeof u.week.resetsInS === "number" ? { resetsInS: Math.max(0, u.week.resetsInS) } : {}) } }
      : {}),
    ...(u.credit && typeof u.credit.percent === "number" ? { credit: { percent: Math.max(0, Math.min(100, u.credit.percent)) } } : {}),
  };
}
export function toRemoteState(view: ViewState, host: RemoteHostInfo, opts: { canBypass: boolean }): RemoteState {
  const { transcript, omitted } = sanitizeTranscript(view.transcript);
  return {
    v: REMOTE_API_VERSION,
    host,
    sessionId: view.sessionId,
    title: view.title,
    transcript,
    omitted,
    todos: sanitizeTodos(view.todos),
    running: view.running,
    queued: sanitizeQueued(view.queued),
    provider: view.provider,
    model: view.model,
    mode: view.mode,
    thinkingLevel: view.thinkingLevel,
    swarm: view.swarm === true || view.thinkingLevel === 'swarm',
    providers: remoteProviders(view.providers, view.provider),
    sessions: (view.sessions ?? []).slice(0, MAX_SESSIONS),
    context: sanitizeContext(view.context),
    ...(view.meter ? { meter: sanitizeMeter(view.meter) } : {}), // (lane:sessions-ux)
    allowBypass: view.allowBypass,
    remoteCanBypass: opts.canBypass,
    ...(view.options?.length ? { options: sanitizeOptions(view.options) } : {}),
    ...(view.checkpoints ? { checkpoints: sanitizeCheckpoints(view.checkpoints) } : {}),
    ...(view.rewind ? { rewind: sanitizeRewind(view.rewind) } : {}),
    ...(view.bgTasks?.length ? { bgTasks: capBgTasks(view.bgTasks) } : {}), // (lane:bg-tasks)
    locaithUsage: sanitizeLocaithUsage(view.locaith?.usage), // (0.7.15) hạn mức tài khoản cho trang Remote
  };
}

/** Lọc một bản vá `ViewState` của webview thành bản vá cho máy khách từ xa; `null` nếu không có trường nào máy khách cần. */
export function sanitizePatch(p: Partial<ViewState>): Partial<Omit<RemoteState, 'v' | 'host'>> | null {
  const out: Partial<Omit<RemoteState, 'v' | 'host'>> = {};
  if (p.sessionId !== undefined) out.sessionId = p.sessionId;
  if (p.title !== undefined) out.title = p.title;
  if (p.todos !== undefined) out.todos = sanitizeTodos(p.todos);
  if (p.running !== undefined) out.running = p.running;
  if (p.queued !== undefined) out.queued = sanitizeQueued(p.queued);
  if (p.provider !== undefined) out.provider = p.provider;
  if (p.model !== undefined) out.model = p.model;
  if (p.mode !== undefined) out.mode = p.mode;
  if (p.thinkingLevel !== undefined) out.thinkingLevel = p.thinkingLevel;
  if (p.swarm !== undefined) out.swarm = p.swarm;
  if (p.providers !== undefined) out.providers = remoteProviders(p.providers, p.provider ?? '');
  if (p.sessions !== undefined) out.sessions = p.sessions.slice(0, MAX_SESSIONS);
  if (p.context !== undefined) out.context = sanitizeContext(p.context);
  if (p.meter !== undefined) out.meter = sanitizeMeter(p.meter); // (lane:sessions-ux)
  if (p.allowBypass !== undefined) out.allowBypass = p.allowBypass;
  if (p.transcript !== undefined) Object.assign(out, sanitizeTranscript(p.transcript));
  if (p.options !== undefined) out.options = sanitizeOptions(p.options); // (lane:output-timeouts) rỗng = thu hồi nút
  if (p.checkpoints !== undefined) out.checkpoints = sanitizeCheckpoints(p.checkpoints);
  if (p.rewind !== undefined) out.rewind = sanitizeRewind(p.rewind);
  if ('bgTasks' in p) out.bgTasks = capBgTasks(p.bgTasks); // (lane:bg-tasks) vắng/undefined = hết tác vụ → []
  if ('locaith' in p) out.locaithUsage = sanitizeLocaithUsage(p.locaith?.usage); // (0.7.15) hạn mức cập nhật realtime
  return Object.keys(out).length ? out : null;
}

export function sanitizeEvent(ev: UiEvent): UiEvent {
  switch (ev.t) {
    case 'user':
      return { ...ev, attachments: ev.attachments.map(sanitizeAttachment) };
    case 'tool_start': {
      const { rule, ...rest } = ev;
      const cleanRule = sanitizeRule(rule);
      return { ...rest, args: capArgs(ev.args), ...(cleanRule ? { rule: cleanRule } : {}) };
    }
    case 'tool_progress':
      return ev.output.length > 4000 ? { ...ev, output: capTail(ev.output, 4000) } : ev;
    case 'thinking': {
      // (lane:cc-timeline-ui) giữ `ts` nếu là số hợp lệ, bỏ nếu lạ; không có ts thì trả nguyên sự kiện.
      if (ev.ts === undefined) return ev;
      const ts = whole(ev.ts);
      if (ts === ev.ts) return ev;
      const { ts: _drop, ...rest } = ev;
      void _drop;
      return ts === undefined ? rest : { ...rest, ts };
    }
    case 'agent_progress':
      return { ...ev, ...sanitizeAgent(ev) };
    case 'tool_permission':
      return { ...ev, request: sanitizePermission(ev.request) };
    case 'notice': {
      if (!ev.compact && !ev.verify && !ev.link) return ev;
      const { link, ...rest } = ev; // (0.7.8)
      const lk = sanitizeNoticeLink(link);
      return { ...rest, ...(ev.compact ? { compact: sanitizeCompact(ev.compact) } : {}), ...(ev.verify ? { verify: sanitizeVerify(ev.verify) } : {}), ...(lk ? { link: lk } : {}) };
    }
    case 'options':
      return { ...ev, options: sanitizeOptions(ev.options) }; // (lane:output-timeouts)
    case 'text':
      // (lane:output-timeouts) `trimTail` phải là số nguyên không âm (bản cũ bỏ qua trường này).
      return ev.trimTail !== undefined ? { ...ev, trimTail: wholeNumber(ev.trimTail) } : ev;
    // (lane:loop-guards) trạng thái 'blocked' hạ cấp cho máy khách cũ
    case 'tasks':
      return { ...ev, todos: sanitizeTodos(ev.todos) };
    case 'todos':
      return { ...ev, todos: sanitizeTodos(ev.todos) };
    case 'pill': // (lane:hooks)
      return ev.text.length > PILL_CAP ? { ...ev, text: ev.text.slice(0, PILL_CAP) } : ev;
    case 'tool_end': {
      const { images, ...rest } = ev;
      return {
        ...rest,
        ...(ev.output !== undefined ? { output: capTail(ev.output, OUT_CAP) } : {}),
        ...(ev.diff ? { diff: capDiff(ev.diff) } : {}),
        ...(images && images.length ? { imageCount: images.length, imageKeys: toolImageKeys(images) } : {}),
      } as UiEvent;
    }
    default:
      return ev;
  }
}

/**
 * Lọc + rút gọn một loạt sự kiện trước khi gửi máy khách từ xa. `agent_progress` bị BỎ: máy khách Remote (trang locaith.ai, có thể là bản cũ đã được
 * lưu đệm) áp sự kiện bằng một bộ giảm trạng thái có `switch` kín — gặp loại sự kiện lạ nó trả về `undefined` và làm hỏng cả transcript. Số liệu agent
 * vẫn tới máy khách qua ảnh chụp trạng thái (`toRemoteState`) vì khối công cụ mang trường `agent` đã được làm sạch.
 */
export function sanitizeEvents(events: readonly UiEvent[]): UiEvent[] {
  return events.filter((e) => e.t !== 'agent_progress').map(sanitizeEvent);
}
