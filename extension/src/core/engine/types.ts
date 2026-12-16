/**
 * Kiểu dùng chung của engine: công cụ, ngữ cảnh chạy công cụ, host trừu tượng, trạng thái phiên.
 * Không import `vscode` — mọi thứ phụ thuộc môi trường đi qua `ToolHost`.
 */

import type { ChatMessage, ImageBlock, JsonSchema, ThinkingLevel } from '../types';
import type { DiffInfo, PermissionKind, PermissionMode, PermissionRequest, SuggestionOption, TodoItem, UiEvent } from '../../shared/protocol';
import type { DiagnosticsQuery, DiagnosticsResult } from '../ide/diagnostics'; // (lane:ide-context)

// ─────────────────────────────────────────────────────────────────────────────
// Công cụ
// ─────────────────────────────────────────────────────────────────────────────

/** read = chỉ đọc; write = sửa tệp; exec = chạy lệnh; network = ra mạng; meta = nội bộ (todo, skill…); act = thao tác lên trang web (bản trình duyệt). */
export type ToolRisk = 'read' | 'write' | 'exec' | 'network' | 'meta' | 'act';

export interface ToolContext {
  signal: AbortSignal;
  session: SessionState;
  host: ToolHost;
  callId: string;
  /** id lượt trả lời hiện tại (để tool tự phát UiEvent như artifact, skill). */
  assistantId: string;
  emit(ev: UiEvent): void;
  /** Báo tiến độ (stdout của lệnh…) lên giao diện. */
  progress(text: string): void;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
}

export interface ToolResult {
  /** Nội dung gửi lại cho model. */
  content: string;
  isError?: boolean;
  images?: ImageBlock[];
  /** (lane:customer-bugs) Ảnh CHỈ để người dùng xem trong khung chat (thẻ «Trước | Sau»): không gửi cho model nên không tốn token ảnh. Thiếu → dùng `images`. */
  displayImages?: ImageBlock[];
  /** Số bước của một thao tác lên trang (bản trình duyệt): hiện trên dấu ở trang lẫn trong khung chat để người dùng nhắc lại "bước 3". */
  step?: number;
  /** Chuỗi ngắn cạnh nhãn trên giao diện: "12 kết quả", "+24 −3". */
  summary?: string;
  /** Xem trước hiển thị cho người dùng (mặc định lấy từ content). */
  display?: string;
  diff?: DiffInfo;
  /** Tên các công cụ vừa được mở khoá (load_skill). */
  unlock?: string[];
}

/** Điều cần xin phép trước khi chạy một công cụ. */
export interface PermissionNeed {
  kind: PermissionKind;
  title: string;
  detail?: string;
  command?: string;
  diff?: DiffInfo;
  planMarkdown?: string;
  /** Khoá cho lựa chọn "cho phép trong phiên này"; không có = không cho chọn. */
  sessionKey?: string;
  sessionLabel?: string;
  /** Động vào ngoài workspace / đường dẫn nhạy cảm → luôn hỏi, trừ chế độ bypass. */
  elevated?: boolean;
  /** Bản trình duyệt: ở chế độ "tự nhận" được phép bỏ qua câu hỏi này (thao tác thường, trên trang không nhạy cảm). Không áp dụng khi `elevated`. */
  autoInAcceptEdits?: boolean;
}

export interface ToolDef<I = any> {
  name: string;
  description: string;
  inputSchema: JsonSchema;
  risk: ToolRisk;
  /** An toàn khi chạy song song với các lệnh gọi khác (chỉ đọc, không đổi trạng thái chung). */
  concurrencySafe: boolean;
  /** Không đưa cho model cho tới khi một skill mở khoá. */
  hidden?: boolean;
  /**
   * Công cụ này TỰ KIỂM sản phẩm trên dữ liệu thật (bộ kiểm thể thức .docx, trình kiểm kiểu…) và trả kết quả kiểm trong chính lượt gọi.
   * Cổng hoàn thành coi một lần chạy THÀNH CÔNG của nó là bằng chứng kiểm chứng (như `risk: 'exec'`), nên không bắt model chạy thêm một
   * lượt "hãy chạy test" sau khi đã ghi tệp. Chỉ đặt khi kết quả trả về thật sự nêu đạt/không đạt của một phép đo, không phải lời tự khen.
   */
  verifies?: boolean;
  /** Trần thời gian của RIÊNG công cụ này (ms). Không đặt = mặc định chung (10 phút); `null` = không trần (chỉ nút Dừng) cho công cụ tự quản hạn giờ (agent con, workflow). */
  timeoutMs?: number | null;
  /** Chỉ hiện ở một chế độ quyền nhất định (ví dụ exit_plan_mode chỉ có khi đang lập kế hoạch). */
  onlyInMode?: PermissionMode;
  /** Có hiện ở chế độ lập kế hoạch không. Mặc định: risk là read/network/meta. */
  planSafe?: boolean;
  /** Gọi lặp lại với đúng đối số cũ là bình thường (kết quả phụ thuộc trạng thái bên ngoài thay đổi theo thời gian: trang web đang cuộn/tải) → không bị chặn "lặp vô ích". */
  repeatExempt?: boolean;
  /** Đối số lớn (mã nguồn/nội dung) → xin stream từng mảnh và tóm tắt "đang viết…". */
  streamsContent?: boolean;
  /** Tên trường chứa nội dung dài (để bộ tóm tắt biết đang viết gì). */
  contentField?: string;
  /** Kiểm tra ngữ nghĩa ngoài JSON-schema. Trả chuỗi lỗi, hoặc null nếu ổn. */
  validate?(input: I, ctx: ToolContext): string | null | Promise<string | null>;
  /** Có cần xin phép không (null = không). Chỉ gọi khi chế độ quyền yêu cầu cân nhắc. */
  permission?(input: I, ctx: ToolContext): Promise<PermissionNeed | null>;
  execute(input: I, ctx: ToolContext): Promise<ToolResult>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Host trừu tượng (VS Code hoặc Node thuần cho test)
// ─────────────────────────────────────────────────────────────────────────────

export interface FileStat {
  isFile: boolean;
  isDirectory: boolean;
  size: number;
  mtimeMs: number;
}

export interface DirEntry {
  name: string;
  isDirectory: boolean;
}

export interface GrepHit {
  path: string;
  line: number;
  text: string;
  /** Dòng ngữ cảnh trước/sau (nếu yêu cầu). */
  before?: string[];
  after?: string[];
}

export interface GrepResult {
  hits: GrepHit[];
  truncated: boolean;
  filesScanned: number;
  /** Số tệp có thể chứa bí mật (.env, khoá riêng…) đã bị bỏ qua — nội dung chúng không được gửi cho model. */
  skippedSecret?: number;
  /** Tìm kiếm bị dừng vì biểu thức chính quy chạy quá lâu (nguy cơ treo máy do backtracking). */
  regexTimedOut?: boolean;
}

export interface RunCommandOptions {
  command: string;
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  onData(chunk: string): void;
}

export interface RunCommandResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
}

// (lane:bg-tasks) tiến trình nền — host nào không cài `startProcess` thì không có tác vụ nền.
export interface StartProcessOptions {
  command: string;
  cwd: string;
  onData(chunk: string): void;
  /** Gọi đúng một lần khi tiến trình (shell) thoát hoặc không khởi chạy được (`error`). */
  onExit(info: { exitCode: number | null; signal?: string | null; error?: string }): void;
}

export interface ProcessHandle {
  readonly pid: number | undefined;
  /** Dừng CẢ CÂY tiến trình theo PID (không bao giờ theo tên). Xong khi lệnh giết đã chạy. */
  kill(): Promise<void>;
}

export interface PermissionDecision {
  decision: 'allow' | 'allow_session' | 'deny';
  feedback?: string;
}

/** Tệp không phải UTF-8 hợp lệ (Windows-1258, TCVN3, UTF-16…): đọc bằng UTF-8 sẽ thay byte lạ bằng U+FFFD, ghi lại là mất chữ vĩnh viễn. */
export class NotUtf8Error extends Error {
  constructor(readonly abs: string) {
    super(`Tệp không phải UTF-8 hợp lệ: ${abs}`);
    this.name = 'NotUtf8Error';
  }
}

export interface ToolHost {
  readonly platform: { os: 'windows' | 'mac' | 'linux'; shell: string; shellLabel: string };
  workspaceRoots(): string[];
  /** Thư mục cá nhân của người dùng (`~`), nếu biết — chỗ lưu ký ức dùng chung mọi dự án. */
  homeDir?: string;
  /** Các thư mục ngoài workspace được phép ĐỌC (thư mục skill, phần mở rộng). */
  extraReadRoots(): string[];

  stat(abs: string): Promise<FileStat | null>;
  /** Đọc văn bản; ưu tiên nội dung chưa lưu trong editor nếu có. null = không đọc được/không tồn tại. Ném NotUtf8Error nếu tệp không phải UTF-8. */
  readText(abs: string): Promise<string | null>;
  readBytes(abs: string): Promise<Uint8Array>;
  writeText(abs: string, content: string): Promise<void>;
  /** Ghi tệp NHỊ PHÂN (Word .docx…). Tuỳ chọn: bản trình duyệt không có hệ tệp nên không cài đặt. Tạo thư mục cha nếu thiếu. */
  writeBytes?(abs: string, bytes: Uint8Array): Promise<void>;
  readDir(abs: string): Promise<DirEntry[]>;
  glob(opts: { pattern: string; cwd: string; limit: number; signal: AbortSignal }): Promise<string[]>;
  grep(opts: {
    pattern: string;
    cwd: string;
    glob?: string;
    ignoreCase: boolean;
    context: number;
    limit: number;
    signal: AbortSignal;
  }): Promise<GrepResult>;
  runCommand(opts: RunCommandOptions): Promise<RunCommandResult>;
  /** (lane:bg-tasks) Khởi một tiến trình chạy NỀN (không chờ). Tuỳ chọn: bản trình duyệt không có. */
  startProcess?(opts: StartProcessOptions): ProcessHandle;

  fetch(url: string, init?: RequestInit): Promise<Response>;
  /**
   * Tải URL do MODEL chỉ định, ghim địa chỉ IP đã kiểm tra vào kết nối (chống DNS rebinding) và không tự theo chuyển hướng.
   * Host không cài đặt thì công cụ dùng `fetch` thường.
   */
  fetchPublic?(url: URL, init: { headers?: Record<string, string>; signal?: AbortSignal }, allowPrivate: boolean): Promise<Response>;
  /** Đọc cấu hình người dùng (locaithAgent.*). */
  setting<T>(key: string, fallback: T): T;
  secret(name: string): Promise<string | undefined>;

  requestPermission(req: PermissionRequest, signal: AbortSignal): Promise<PermissionDecision>;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string): void;
  /** Ghi lại nội dung trước/sau của một thay đổi tệp để giao diện mở được diff đầy đủ trong editor (tuỳ chọn). */
  recordFileChange?(callId: string, change: { abs: string; rel: string; before: string | null; after: string }): void;
  // (lane:ide-context) Chẩn đoán của IDE (language server). Không có = host không có IDE (CLI, Chrome) → không có get_diagnostics.
  diagnostics?(query: DiagnosticsQuery): Promise<DiagnosticsResult>;
  /** Chờ language server cập nhật chẩn đoán của tệp sau khi ghi (≥ minMs, ≤ maxMs, ngắt được). Không có → engine tự chờ minMs. */
  waitForDiagnostics?(abs: string, opts: { minMs: number; maxMs: number; signal: AbortSignal }): Promise<void>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Trạng thái phiên (có thể JSON hoá để lưu)
// ─────────────────────────────────────────────────────────────────────────────

export interface ArtifactRecord {
  id: string;
  title: string;
  /** html | svg | markdown | … */
  type: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  /** (0.7.23) Link chia sẻ qua locaith.ai/a/<token> nếu đã tạo (xem host/artifactShare.ts). */
  share?: { token: string; url: string; at: number; version: number };
}

/** (0.7.34) Trạng thái Compose Word của một phiên — xem SessionState.compose. */
export interface ComposeState {
  turns: { role: 'user' | 'assistant'; content: string }[];
  /** `<article class="nd30-doc" …>` mới nhất; vắng = chưa có văn bản (bộ soạn mới hỏi lại). */
  html?: string;
  docType?: string;
  title?: string;
  artifactId?: string;
  updatedAt?: number;
}

export interface SessionState {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  provider: string;
  model: string;
  mode: PermissionMode;
  thinkingLevel: ThinkingLevel;
  /** Swarm bật: ưu tiên chia việc cho nhiều agent con và mở công cụ workflow. Phiên cũ dùng thinkingLevel='swarm' được chuyển sang cờ này khi nạp. */
  swarm?: boolean;
  messages: ChatMessage[];
  todos: TodoItem[];
  /**
   * Các lựa chọn hướng đi trợ lý đưa ra ở cuối lượt (nút bấm, không phải đoạn văn trong chat).
   * Bị xoá mỗi khi có tin nhắn mới của người dùng — một lựa chọn chỉ có nghĩa với lượt vừa xong.
   */
  options?: SuggestionOption[];
  scratchpad: Record<string, string>;
  loadedSkills: string[];
  /** Các khoá "cho phép trong phiên này" đã được người dùng chọn. */
  approvals: string[];
  /** đường dẫn tuyệt đối → hash nội dung lần đọc cuối (chặn sửa mù / ghi đè khi tệp đã đổi). */
  readFiles: Record<string, string>;
  artifacts: Record<string, ArtifactRecord>;
  /** Lịch sử đã bị nén/cắt tỉa kể từ lần gọi trước (adapter Anthropic phải bỏ khối suy luận cũ). */
  historyEdited: boolean;
  /**
   * Dấu vân tay của (system prompt + danh sách công cụ) ở lần gọi thành công gần nhất. Khối suy luận của Anthropic chỉ hợp lệ
   * khi hai thứ này không đổi, nên khi nó đổi (duyệt kế hoạch, nạp kỹ năng, sang ngày mới) engine xoá suy luận cũ.
   */
  promptFingerprint?: string;
  /** (lane:commands-agents) Phong cách đầu ra do người dùng chọn bằng `/output-style` cho phiên này (vắng = theo cài đặt). */
  outputStyle?: { name: string; prompt: string };
  /** Kích thước ngữ cảnh thực của lần gọi gần nhất (token). */
  lastContextTokens: number;
  /**
   * Tổng token của phiên. `input` gồm cả phần đọc/ghi bộ nhớ đệm prompt. (0.4.13) `cacheRead` / `cacheWrite`: phần đầu vào hãng báo là ĐỌC LẠI từ bộ nhớ đệm
   * (rẻ ~10 lần, cổng Locaith/DeepSeek ~50 lần) / GHI vào bộ nhớ đệm — để người dùng thấy tỉ lệ trúng (`/status`, `-p --output-format json`). Phiên cũ không có.
   */
  usageTotals: { input: number; output: number; cacheRead?: number; cacheWrite?: number };
  /**
   * (0.7.25) Token đã dùng, TÁCH THEO TỪNG MODEL của phiên — khoá `"<provider>/<model>"`. `usageTotals` cộng dồn mọi model nên không tách được;
   * dải mức dùng trong ô nhập cần số của ĐÚNG model đang chọn khi người dùng đổi qua lại giữa Locaith, Claude, GPT, Gemini.
   * Tuỳ chọn: phiên cũ không có (chỉ có tổng) — khi đó dải mức dùng của model không phải Locaith hiện «chưa có số liệu» thay vì nói sai.
   */
  usageByModel?: Record<string, { input: number; output: number }>;
  /** (lane:ctx-compaction) Đếm việc giữ ngữ cảnh gọn của phiên — thanh đo ngữ cảnh đọc. Tuỳ chọn: phiên cũ không có. */
  contextStats?: { clearedResults: number; compactions: number };
  /**
   * (0.7.34) Văn bản đang soạn bằng Compose Word của locaith.ai (công cụ `locaith_compose`): lịch sử trao đổi với bộ soạn (để nó hiểu câu trả lời cho
   * câu nó vừa hỏi lại), văn bản hiện tại (HTML, để SỬA và XUẤT) và artifact xem trước. Tuỳ chọn: phiên chưa soạn văn bản nào không có.
   */
  compose?: ComposeState;
}

export function newSession(partial: Partial<SessionState> & Pick<SessionState, 'id' | 'provider' | 'model'>): SessionState {
  const now = Date.now();
  return {
    title: 'Cuộc trò chuyện mới',
    createdAt: now,
    updatedAt: now,
    mode: 'default',
    thinkingLevel: 'medium',
    messages: [],
    todos: [],
    scratchpad: {},
    loadedSkills: [],
    approvals: [],
    readFiles: {},
    artifacts: {},
    historyEdited: false,
    lastContextTokens: 0,
    usageTotals: { input: 0, output: 0 },
    ...partial,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Cài đặt cho một lượt chạy
// ─────────────────────────────────────────────────────────────────────────────

export interface EngineSettings {
  /**
   * Số vòng (mỗi vòng = một lần gọi model + chạy công cụ) tối đa cho MỘT lần chạy. `Infinity` = không giới hạn — mặc định cho mọi khung chat tương tác,
   * như Claude Code (không có trần khi chạy tương tác; người dùng bấm Dừng). Chỉ chế độ in `locaith -p --max-turns N`, sub-agent và kiểm tra độc lập
   * đặt số hữu hạn; chạm trần thì engine cho MỘT lượt tổng kết (xem `wrapUp`).
   */
  maxTurns: number;
  maxOutputTokens: number;
  parallelToolCalls: boolean;
  language: 'vi' | 'en';
  autoCompact: boolean;
  /** Cửa sổ ngữ cảnh của model đang dùng (token). */
  contextWindow: number;
  /**
   * Ngưỡng nén TỰ ĐỘNG, tính theo phần trăm cửa sổ ngữ cảnh (0,5–0,95; mặc định 0,8).
   * Khách báo nén ở ~100k là quá sớm với model cửa sổ lớn → nâng lên 0,9 để giữ ngữ cảnh lâu hơn.
   */
  compactAt?: number;
  // ── (lane:ctx-compaction) tham số giữ ngữ cảnh gọn — xem compactTuning.ts ──
  /** Bắt đầu lược kết quả công cụ cũ khi ngữ cảnh vượt phần trăm này của cửa sổ (0 = tắt; mặc định 40). */
  clearToolResultsAtPercent?: number;
  /** Số tin nhắn gần nhất giữ nguyên khi tóm tắt toàn bộ (mặc định 20; không cắt đôi cặp tool_use/tool_result). */
  keepRecentMessages?: number;
  /** Trần tuyệt đối (token) cho ngưỡng nén; 0 = tự động (400k cho cửa sổ > 400k khi người dùng không tự đặt compactAtPercent). */
  compactAtTokens?: number;
  /** Người dùng đã tự đặt compactAtPercent (tắt trần tự động). */
  compactAtUserSet?: boolean;
  /** Tên các tệp hướng dẫn dự án cần nạp, theo thứ tự ưu tiên. */
  instructionFiles: string[];
  /** Gom delta suy nghĩ/mã: số ký tự tối thiểu hoặc khoảng thời gian trước khi tóm tắt. */
  summarizeEveryChars: number;
  summarizeEveryMs: number;
  maxPillsPerReply: number;
  // ── (lane:output-timeouts) ──
  /** Trần đầu ra thật của model đang dùng (từ danh mục), nếu biết — trần thích ứng kẹp theo đây. */
  modelMaxOutputTokens?: number;
  /** Tự chọn trần đầu ra theo loại việc mỗi lượt (8k cho lượt thường, trần đầy đủ cho tài liệu dài / viết tiếp). Mặc định bật. */
  adaptiveOutputTokens?: boolean;
  /** Ngưỡng im lặng của luồng model: 'auto' (theo cỡ ngữ cảnh × mức suy luận, mặc định) · 0 = tắt · số giây cố định. */
  modelStallSeconds?: 'auto' | number;
  /** Trần tổng thời gian hoạt động của một lần gọi model (giây; mặc định 600). */
  modelCallMaxSeconds?: number;
  /** (0.7.2) Số ảnh gần nhất được gửi cho model mỗi lượt; ảnh cũ hơn thành dòng chữ trong BẢN GỬI (lịch sử giữ nguyên). 0 = không giới hạn; mặc định 8. */
  maxImagesInContext?: number;
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  // KHÔNG có trần vòng (0.7.4): Claude Code không đặt giới hạn khi chạy tương tác (chỉ `--max-turns` tuỳ chọn ở chế độ in, mặc định không giới hạn),
  // nên thông báo «đạt số vòng tối đa» tự dừng việc giữa chừng là sai. Chống chạy vòng vô ích đã có chốt khác: lặp lệnh y hệt, im lặng quá lâu, nút Dừng.
  maxTurns: Number.POSITIVE_INFINITY,
  maxOutputTokens: 32000,
  parallelToolCalls: true,
  language: 'vi',
  autoCompact: true,
  contextWindow: 200_000,
  // (lane:ctx-compaction)
  clearToolResultsAtPercent: 40,
  keepRecentMessages: 20,
  compactAtTokens: 0,
  instructionFiles: ['LOCAITH.md', 'AGENTS.md', 'CLAUDE.md'],
  summarizeEveryChars: 700,
  summarizeEveryMs: 1500,
  maxPillsPerReply: 14,
  maxImagesInContext: 8,
};
