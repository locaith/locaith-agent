/**
 * (0.7.34) Compose Word của locaith.ai cho extension / CLI — máy khách của `POST /api/compose/v1/stream` và `/export`.
 *
 * Anh Tuấn Anh, 16/12/2026: «đưa cách soạn văn bản (Compose Word) hiện tại trên locaith.ai … cho toàn bộ các sản phẩm của Locaith mà có AI …
 * nhất là thằng Extension Locaith AI vscode». Nguyên tắc (hợp đồng docs/COMPOSE-WORD-API.md của locaith-ai-v2): sản phẩm KHÔNG tự viết lại
 * Compose Word — không chép lời nhắc, không tự sinh HTML văn bản, không tự dựng tệp Word; gọi đúng bộ máy của website nên văn bản ra y hệt.
 *
 * Gọi từ tiến trình nền (extension host / Node), không từ webview: API không mở CORS, và token thiết bị (`lat_…`, chính token của cổng mô hình)
 * không được nằm trong webview. Không import `vscode`.
 */

/** Cách sản phẩm cho công cụ Compose Word dùng tài khoản Locaith. */
export interface ComposeAccess {
  /** Token tài khoản Locaith (`lat_…`); undefined = chưa đăng nhập. */
  token(): string | undefined;
  /** Gốc API Compose Word, ví dụ https://studio-api.locaith.com/api/compose/v1 (xem composeBaseFromGateway). */
  baseUrl(): string;
  /** Nhãn chẩn đoán (`x-locaith-client: vscode/0.7.34`…), như khi gọi cổng mô hình. */
  headers?(): Record<string, string>;
  /**
   * Người dùng đã đồng ý thông báo dữ liệu của Locaith chưa (nội dung yêu cầu đi tới máy chủ Locaith). false = chưa: công cụ dừng, KHÔNG gửi gì
   * (bên VS Code: hàm này tự mở thẻ thông báo trong khung chat). undefined = không biết (không chặn).
   */
  consent?(): Promise<boolean | undefined> | boolean | undefined;
  /** Câu chỉ cách đồng ý thông báo, theo từng bề mặt (VS Code: thẻ trong khung chat; CLI: `locaith consent --yes`). */
  consentHint?: string;
  /** Lựa chọn «cho phép cải thiện mô hình» của người dùng (mặc định false: không lưu hội thoại để huấn luyện). */
  storeTranscript?(): boolean;
  fetch?: typeof fetch;
}

/** Gốc API Compose Word suy từ địa chỉ cổng mô hình (`…/api/llm/v1` → `…/api/compose/v1`), để đổi máy chủ ở MỘT chỗ (locaithAgent.baseUrls.locaith). */
export function composeBaseFromGateway(gateway: string): string {
  const g = gateway.trim().replace(/\/+$/, '');
  if (/\/api\/llm\/v1$/.test(g)) return g.replace(/\/api\/llm\/v1$/, '/api/compose/v1');
  try {
    return new URL(g).origin + '/api/compose/v1';
  } catch {
    return 'https://studio-api.locaith.com/api/compose/v1';
  }
}

export type ComposeErrorCode =
  | 'signed_out'
  | 'consent'
  | 'unauthorized'
  | 'quota'
  | 'rate_limited'
  | 'credit_exhausted'
  | 'network'
  | 'timeout'
  | 'incomplete'
  | 'http'
  | 'aborted'
  | string;

export class ComposeError extends Error {
  constructor(
    readonly code: ComposeErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ComposeError';
  }
}

export interface ComposeTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ComposeRequest {
  /** Cả cuộc trò chuyện với bộ soạn; lượt cuối là `user`. */
  messages: ComposeTurn[];
  /** Văn bản đang mở (khi SỬA); null = soạn mới. */
  current_artifact_html?: string | null;
  web_search?: boolean;
  /** (0.7.40) Ảnh đính kèm dạng data URL — logo của đơn vị: máy chủ tự đặt khi lời yêu cầu nói đó là logo (kit 1.0.5). */
  images?: string[];
  store_transcript?: boolean;
}

export interface ComposeResult {
  /** HTML văn bản (`<article class="nd30-doc" …>`), rỗng nếu bộ máy hỏi lại thay vì viết. */
  html: string;
  /** Lời trợ lý của bộ soạn (tóm tắt 1–3 câu, hoặc câu hỏi lại). */
  reply: string;
  /** Loại văn bản (`cong_van`, `quyet_dinh`, `bai_viet`…), nếu máy chủ báo. */
  docType?: string;
  /** Mô hình điều phối lượt (máy chủ báo trong `done`). */
  model?: string;
}

export interface ComposeStreamOptions {
  signal?: AbortSignal;
  /** Dòng trạng thái (`progress_step.label`). */
  onProgress?(label: string): void;
  /** Không nhận byte nào quá ngần này → coi là đứt (máy chủ gửi `: keepalive` mỗi ~20 giây). Mặc định 120 giây. */
  idleTimeoutMs?: number;
}

const MAX_BODY_CHARS = 4_000_000;

function headersFor(access: ComposeAccess, token: string, accept: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    authorization: `Bearer ${token}`,
    ...(access.headers?.() ?? {}),
  };
}

/** Thông báo của máy chủ (JSON `{error:{message,code}}` hoặc `{detail}`), nếu có — để báo người dùng đúng lời website dùng. */
function serverMessage(text: string): { message?: string; code?: string } {
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown; code?: unknown } | string; detail?: unknown; message?: unknown; code?: unknown };
    if (j && typeof j.error === 'object' && j.error) {
      return { message: typeof j.error.message === 'string' ? j.error.message : undefined, code: typeof j.error.code === 'string' ? j.error.code : undefined };
    }
    if (typeof j.error === 'string') return { message: j.error };
    if (typeof j.detail === 'string') return { message: j.detail };
    if (j.detail && typeof j.detail === 'object') {
      const d = j.detail as { message?: unknown; code?: unknown };
      return { message: typeof d.message === 'string' ? d.message : undefined, code: typeof d.code === 'string' ? d.code : undefined };
    }
    return { message: typeof j.message === 'string' ? j.message : undefined, code: typeof j.code === 'string' ? j.code : undefined };
  } catch {
    return {};
  }
}

/** Lỗi HTTP trước khi luồng bắt đầu → ComposeError với lời tiếng Việt (ưu tiên lời của máy chủ). */
export async function httpError(res: Response): Promise<ComposeError> {
  let text = '';
  try {
    text = (await res.text()).slice(0, 4000);
  } catch {
    /* thân lỗi không đọc được: dùng lời mặc định */
  }
  const s = serverMessage(text);
  switch (res.status) {
    case 401:
    case 403:
      return new ComposeError('unauthorized', s.message || 'Phiên đăng nhập Locaith không hợp lệ hoặc đã hết hạn. Hãy đăng nhập lại rồi thử lại.', res.status);
    // (0.7.38) Soạn từ sản phẩm khác tính vào hạn mức AI của gói (5 giờ / tuần, như model Locaith), không trừ lượt Compose Word:
    // hết hạn mức thì máy chủ trả đúng lỗi của cổng mô hình — 429 `locaith_quota` (chờ làm mới) hoặc 402 `locaith_quota` (hết phần
    // dùng thử). Cả hai là 'quota': hiện nguyên lời máy chủ, không tự thử lại.
    case 402:
      return new ComposeError(s.code === 'credit_exhausted' ? 'credit_exhausted' : 'quota', s.message || 'Tài khoản Locaith đã hết hạn mức AI của gói. Xem gói tại https://locaith.ai/#upgrade.', 402);
    case 429:
      if (s.code === 'locaith_quota') {
        return new ComposeError('quota', s.message || 'Đã hết hạn mức AI của gói Locaith trong lúc này. Chờ hạn mức làm mới hoặc nâng gói tại https://locaith.ai/#upgrade.', 429);
      }
      return new ComposeError('rate_limited', s.message || 'Đang gửi yêu cầu quá nhanh. Đợi một chút rồi thử lại.', 429);
    default:
      return new ComposeError('http', s.message || `Máy chủ Compose Word trả lỗi ${res.status}. Thử lại sau ít phút.`, res.status);
  }
}

/** Đọc luồng SSE (`event:` / `data:` / dòng chú thích `:`), gọi `onFrame` cho từng khung có dữ liệu. Chịu được CRLF và nhiều dòng `data:`. */
export async function readSse(
  body: ReadableStream<Uint8Array>,
  onFrame: (event: string, data: string) => boolean | void,
  opts: { signal?: AbortSignal; idleTimeoutMs?: number } = {},
): Promise<void> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const idle = opts.idleTimeoutMs ?? 120_000;
  const flush = (frame: string): boolean => {
    let event = 'message';
    const data: string[] = [];
    for (const raw of frame.split('\n')) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line || line.startsWith(':')) continue;
      const i = line.indexOf(':');
      const field = i < 0 ? line : line.slice(0, i);
      let value = i < 0 ? '' : line.slice(i + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value || 'message';
      else if (field === 'data') data.push(value);
    }
    if (!data.length) return false;
    return onFrame(event, data.join('\n')) === true;
  };
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new ComposeError('aborted', 'Đã dừng.');
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ComposeError('timeout', 'Máy chủ Compose Word không trả lời quá lâu. Thử lại sau ít phút.')), idle);
      });
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await Promise.race([reader.read(), timeout]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
      let at: number;
      while ((at = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, at);
        buf = buf.slice(at + 2);
        if (flush(frame)) return;
      }
      if (buf.length > MAX_BODY_CHARS) throw new ComposeError('http', 'Phản hồi của máy chủ Compose Word quá lớn.');
    }
    buf += dec.decode();
    if (buf.trim()) flush(buf);
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* đã đóng */
    }
  }
}

function parse(data: string): Record<string, unknown> {
  try {
    const v = JSON.parse(data) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Một lượt Compose Word: gửi cả lịch sử với bộ soạn, nhận văn bản (nối các `artifact_chunk` giữa `artifact_start` và `artifact_end`) và lời trợ lý (`token`).
 * Thiếu thông tin quan trọng thì bộ máy hỏi lại qua `token` và không phát `artifact_*` → `html` rỗng.
 */
export async function composeStream(access: ComposeAccess, req: ComposeRequest, opts: ComposeStreamOptions = {}): Promise<ComposeResult> {
  const token = access.token();
  if (!token) throw new ComposeError('signed_out', 'Cần đăng nhập tài khoản Locaith để dùng Soạn văn bản (Compose Word).');
  const f = access.fetch ?? fetch;
  const body = JSON.stringify({
    messages: req.messages,
    current_artifact_html: req.current_artifact_html ?? null,
    ...(req.web_search === undefined ? {} : { web_search: req.web_search }),
    ...(req.images?.length ? { images: req.images } : {}),
    store_transcript: req.store_transcript ?? false,
  });
  let res: Response;
  try {
    res = await f(`${access.baseUrl().replace(/\/+$/, '')}/stream`, { method: 'POST', headers: headersFor(access, token, 'text/event-stream'), body, signal: opts.signal });
  } catch (err) {
    if (opts.signal?.aborted) throw new ComposeError('aborted', 'Đã dừng.');
    throw new ComposeError('network', `Không kết nối được tới locaith.ai (${err instanceof Error ? err.message : String(err)}). Kiểm tra mạng rồi thử lại.`);
  }
  if (!res.ok) throw await httpError(res);
  if (!res.body) throw new ComposeError('incomplete', 'Máy chủ Compose Word không gửi dữ liệu.');

  let html = '';
  let inDoc = false;
  let docDone = false;
  let reply = '';
  let docType: string | undefined;
  let model: string | undefined;
  let finished = false;
  let failure: ComposeError | null = null;
  await readSse(
    res.body,
    (event, data) => {
      const d = parse(data);
      switch (event) {
        case 'progress_step':
          if (str(d.label)) opts.onProgress?.(str(d.label));
          return;
        case 'artifact_start':
          html = '';
          inDoc = true;
          docDone = false;
          if (str(d.doc_type)) docType = str(d.doc_type);
          return;
        case 'artifact_chunk':
          if (inDoc) html += str(d.html);
          return;
        case 'artifact_final':
          // (0.7.40) Văn bản HOÀN CHỈNH đúng như máy chủ lưu, thay cho phần đã phát: các lượt sửa sau khi viết (đầu văn bản lặp,
          // «Kính gửi», Quốc hiệu…) và logo đặt bằng mã chỉ có ở đây. Thiếu nó thì xem trước / Word ra bản chưa sửa, không logo.
          if (str(d.html)) {
            html = str(d.html);
            inDoc = false;
            docDone = true;
          }
          return;
        case 'artifact_end':
          inDoc = false;
          docDone = true;
          return;
        case 'token':
          reply += str(d.text);
          return;
        case 'error': {
          const code = str(d.code) || 'error';
          const status = typeof d.status === 'number' ? d.status : undefined;
          failure = new ComposeError(code, str(d.message) || 'Compose Word gặp lỗi. Thử lại sau ít phút.', status);
          return true;
        }
        case 'done':
          finished = true;
          if (str(d.doc_type)) docType = str(d.doc_type);
          if (str(d.model)) model = str(d.model);
          return true;
        default:
          return;
      }
    },
    { signal: opts.signal, idleTimeoutMs: opts.idleTimeoutMs },
  );
  if (failure) throw failure;
  if (!finished && !docDone && !reply.trim()) {
    throw new ComposeError('incomplete', 'Kết nối tới Compose Word bị ngắt giữa chừng. Thử lại.');
  }
  // Văn bản chỉ được dùng khi đã đủ (`artifact_end`): phần dở dang của một luồng đứt không được đưa ra như văn bản hoàn chỉnh.
  return { html: docDone ? html : '', reply: reply.trim(), ...(docType ? { docType } : {}), ...(model ? { model } : {}) };
}

export type ExportFormat = 'docx' | 'pdf';

export interface ExportResult {
  bytes: Uint8Array;
  /** Tên tệp máy chủ đề nghị (Content-Disposition), nếu có. */
  filename?: string;
  contentType: string;
}

/** Tên tệp trong Content-Disposition (`filename*=UTF-8''…` trước, rồi `filename="…"`). */
export function dispositionFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[2]!.trim().replace(/^"|"$/g, ''));
    } catch {
      /* mã hoá hỏng: thử dạng thường */
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
  const v = plain ? (plain[2] ?? plain[1]!).trim() : '';
  return v || undefined;
}

/** Xuất văn bản thành tệp y hệt nút «Xuất» của website (máy chủ tự đo trang bằng Chrome). */
export async function composeExport(access: ComposeAccess, input: { html: string; format: ExportFormat; title?: string }, signal?: AbortSignal): Promise<ExportResult> {
  const token = access.token();
  if (!token) throw new ComposeError('signed_out', 'Cần đăng nhập tài khoản Locaith để xuất văn bản.');
  const f = access.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${access.baseUrl().replace(/\/+$/, '')}/export`, {
      method: 'POST',
      headers: headersFor(access, token, '*/*'),
      body: JSON.stringify({ html: input.html, format: input.format, ...(input.title ? { title: input.title } : {}) }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw new ComposeError('aborted', 'Đã dừng.');
    throw new ComposeError('network', `Không kết nối được tới locaith.ai (${err instanceof Error ? err.message : String(err)}). Kiểm tra mạng rồi thử lại.`);
  }
  if (!res.ok) throw await httpError(res);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) throw new ComposeError('incomplete', 'Máy chủ trả tệp rỗng.');
  return { bytes, filename: dispositionFilename(res.headers.get('content-disposition')), contentType: res.headers.get('content-type') ?? '' };
}
