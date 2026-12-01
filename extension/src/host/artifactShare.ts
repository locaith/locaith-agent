/**
 * (0.7.23) Link chia sẻ artifact qua locaith.ai — anh dặn 01/12/2026: «extension Locaith AI ở vscode … tạo artifact và tạo link chia sẻ được cho người
 * khác vào xem link qua locaith.ai».
 *
 * Máy chủ: cổng Locaith (`…/api/llm/v1/artifact-share`, cùng đăng nhập với mô hình Locaith — token thiết bị `lat_`). Extension gửi TÀI LIỆU ĐÃ DỰNG
 * (renderArtifactDocument: trang bọc + khung sandbox + font nhúng — đúng bản người dùng thấy trong VS Code); máy chủ lưu và phục vụ ở
 * https://locaith.ai/a/<token> với CSP nghiêm riêng của nó. Người xem không cần tài khoản.
 */

export interface ArtifactShareRef {
  /** Mã link (16 ký tự) — dùng để cập nhật / dừng chia sẻ. */
  token: string;
  /** https://locaith.ai/a/<token> */
  url: string;
  /** Lần cuối nội dung trên link được tạo / cập nhật (ms). */
  at: number;
  /** Phiên bản artifact đã đưa lên link (so với `version` hiện tại để biết link đã cũ chưa). */
  version: number;
}

export interface ShareClientDeps {
  token(): string | undefined;
  /** Gốc cổng Locaith, ví dụ https://studio-api.locaith.com/api/llm/v1 */
  baseUrl(): string;
  /** Nhãn chẩn đoán X-Locaith-Client/Device (gatewayDiagnosticHeaders). */
  headers?(): Record<string, string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class ArtifactShareError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ArtifactShareError';
  }
  get needsSignIn(): boolean {
    return this.status === 401 || this.code === 'no_token' || this.code === 'locaith_unauthorized';
  }
}

/** Thông điệp lỗi của máy chủ: HTTPException của FastAPI ({detail:{code,message}}) hoặc lỗi cổng ({error:{code,message}}). */
function errorOf(status: number, body: unknown): ArtifactShareError {
  const b = (body ?? {}) as { detail?: unknown; error?: unknown };
  const d = (typeof b.detail === 'object' && b.detail ? b.detail : typeof b.error === 'object' && b.error ? b.error : {}) as { code?: unknown; message?: unknown };
  const code = typeof d.code === 'string' ? d.code : `http_${status}`;
  const msg = typeof d.message === 'string' && d.message.trim() ? d.message.trim() : typeof b.detail === 'string' ? b.detail : `HTTP ${status}`;
  return new ArtifactShareError(status, code, msg.slice(0, 300));
}

interface ShareReply {
  token: string;
  url: string;
  updated?: number;
}

const URL_RE = /^https:\/\/(?:[a-z0-9-]+\.)*locaith\.(?:ai|com)\/a\/[A-Za-z0-9_-]{16}$/;

export class ArtifactShareClient {
  constructor(private readonly d: ShareClientDeps) {}

  private async call(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<ShareReply | null> {
    const token = this.d.token();
    if (!token) throw new ArtifactShareError(401, 'no_token', 'Chưa đăng nhập tài khoản Locaith.');
    const f = this.d.fetch ?? fetch;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.d.timeoutMs ?? 30_000);
    try {
      const res = await f(`${this.d.baseUrl().replace(/\/+$/, '')}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.d.headers?.() ?? {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctl.signal,
      });
      let json: unknown = null;
      try {
        json = await res.json();
      } catch {
        /* thân rỗng / không phải JSON */
      }
      if (!res.ok) throw errorOf(res.status, json);
      if (method === 'DELETE') return null;
      const r = json as Partial<ShareReply> | null;
      // Chỉ nhận link đúng dạng locaith.ai/a/<token> (hoặc tên miền locaith khác): máy chủ lạ trả link lạ thì không chép cho người dùng.
      if (!r || typeof r.token !== 'string' || typeof r.url !== 'string' || !URL_RE.test(r.url)) throw new ArtifactShareError(502, 'bad_reply', 'Máy chủ trả link không hợp lệ.');
      return { token: r.token, url: r.url, updated: typeof r.updated === 'number' ? r.updated : undefined };
    } catch (e) {
      if (e instanceof ArtifactShareError) throw e;
      const aborted = (e as { name?: string })?.name === 'AbortError';
      throw new ArtifactShareError(0, aborted ? 'timeout' : 'network', aborted ? 'Máy chủ không trả lời kịp.' : 'Không kết nối được tới locaith.ai.');
    } finally {
      clearTimeout(timer);
    }
  }

  async create(title: string, type: string, html: string): Promise<ShareReply> {
    return (await this.call('POST', '/artifact-share', { title, type, html }))!;
  }

  async update(token: string, title: string, html: string): Promise<ShareReply> {
    return (await this.call('PUT', `/artifact-share/${encodeURIComponent(token)}`, { title, html }))!;
  }

  async remove(token: string): Promise<void> {
    await this.call('DELETE', `/artifact-share/${encodeURIComponent(token)}`);
  }
}
