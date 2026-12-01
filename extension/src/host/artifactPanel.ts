import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ArtifactRecord } from '../core/engine/types';
import { htmlPage, LATIN_RANGE, renderArtifactDocumentWithFonts, VI_RANGE } from '../shared/artifactDoc';
import { ArtifactShareError, type ArtifactShareClient } from './artifactShare';
import type { Logger } from './logger';

/** (0.7.23) Phần host cần để tạo link chia sẻ: máy khách cổng Locaith + trạng thái / lệnh đăng nhập tài khoản. */
export interface ShareHost {
  client: Pick<ArtifactShareClient, 'create' | 'update' | 'remove'>;
  signedIn(): boolean;
  signIn(): Promise<void>;
}


const FONTS: { family: string; pkg: string; weights: number[] }[] = [
  { family: 'Be Vietnam Pro', pkg: 'be-vietnam-pro', weights: [400, 600, 700] },
  { family: 'JetBrains Mono', pkg: 'jetbrains-mono', weights: [400, 700] },
];

let fontCssCache: string | null = null;

/** @font-face nhúng dạng data URI: artifact luôn có Be Vietnam Pro + JetBrains Mono, không cần mạng. */
function fontCss(extensionPath: string): string {
  if (fontCssCache !== null) return fontCssCache;
  const rules: string[] = [];
  for (const f of FONTS) {
    for (const w of f.weights) {
      for (const [subset, range] of [['vietnamese', VI_RANGE], ['latin', LATIN_RANGE]] as const) {
        const file = path.join(extensionPath, 'media', 'fonts', `${f.pkg}-${subset}-${w}-normal.woff2`);
        try {
          const b64 = fs.readFileSync(file).toString('base64');
          rules.push(`@font-face{font-family:'${f.family}';font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${b64}) format('woff2');unicode-range:${range}}`);
        } catch {
          /* thiếu font → dùng font hệ thống */
        }
      }
    }
  }
  fontCssCache = rules.join('\n');
  return fontCssCache;
}

/** Nội dung đã bọc + chính sách CSP/sandbox (phần thuần nằm ở shared/artifactDoc.ts; ở đây nạp font từ đĩa). */
export function renderArtifactDocument(rec: Pick<ArtifactRecord, 'type' | 'content' | 'title'>, extensionPath: string): string {
  return renderArtifactDocumentWithFonts(rec, fontCss(extensionPath));
}

const EXT: Record<string, { ext: string; filter: Record<string, string[]> }> = {
  html: { ext: 'html', filter: { HTML: ['html'] } },
  svg: { ext: 'svg', filter: { SVG: ['svg'] } },
  markdown: { ext: 'md', filter: { Markdown: ['md'] } },
};

/** Quản lý các tab xem trước artifact (mỗi artifact một tab, cô lập hoàn toàn khỏi khung chat). */
export class ArtifactPanels implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private shareHost?: ShareHost;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly logger: Logger,
    /** Thư mục lưu trữ của extension: nơi ghi bản HTML tạm khi mở artifact trong trình duyệt. */
    private readonly extensionContext?: { globalStorageUri: vscode.Uri },
  ) {}

  open(rec: ArtifactRecord, opts: { preserveFocus?: boolean } = {}): void {
    const existing = this.panels.get(rec.id);
    if (existing) {
      existing.title = rec.title;
      existing.webview.html = renderArtifactDocument(rec, this.extensionUri.fsPath);
      existing.reveal(undefined, opts.preserveFocus);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'locaithAgent.artifact',
      rec.title,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: opts.preserveFocus ?? false },
      { enableScripts: rec.type === 'html', retainContextWhenHidden: true, localResourceRoots: [] },
    );
    panel.webview.html = renderArtifactDocument(rec, this.extensionUri.fsPath);
    panel.onDidDispose(() => this.panels.delete(rec.id));
    this.panels.set(rec.id, panel);
    this.logger.log('info', `Mở artifact "${rec.title}" (${rec.type}, ${rec.content.length} ký tự)`);
  }

  /** Làm mới tab nếu đang mở (khi model cập nhật artifact). */
  refresh(rec: ArtifactRecord): void {
    const p = this.panels.get(rec.id);
    if (!p) return;
    p.title = rec.title;
    p.webview.html = renderArtifactDocument(rec, this.extensionUri.fsPath);
  }

  /**
   * Mở artifact trong TRÌNH DUYỆT mặc định (Chrome/Edge…) thay vì tab xem trước bên cạnh của VS Code.
   * Ghi ra tệp tạm (kèm font nhúng sẵn) rồi gọi `openExternal` — Chrome mở như một trang web bình thường,
   * cùng một bản nội dung với tab xem trước.
   */
  async openInBrowser(rec: ArtifactRecord): Promise<void> {
    const spec = EXT[rec.type] ?? EXT.html;
    const dir = vscode.Uri.joinPath(this.extensionContext?.globalStorageUri ?? this.extensionUri, 'artifacts-browser');
    try {
      await vscode.workspace.fs.createDirectory(dir);
      const safe = rec.id.replace(/[^\w-]/g, '_').slice(0, 60) || 'artifact';
      const target = vscode.Uri.joinPath(dir, `${safe}.${spec.ext}`);
      const body = rec.type === 'html' ? htmlPage(rec.content, fontCss(this.extensionUri.fsPath)) : rec.content;
      await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(body));
      if (!(await vscode.env.openExternal(target))) throw new Error('openExternal');
      this.logger.log('info', `Mở artifact "${rec.title}" trong trình duyệt: ${target.fsPath}`);
    } catch {
      void vscode.window.showErrorMessage(`Không mở được "${rec.title}" trong trình duyệt.`);
    }
  }

  async save(rec: ArtifactRecord): Promise<void> {
    const spec = EXT[rec.type] ?? EXT.html;
    const safe = rec.title.normalize('NFC').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'artifact';
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    const target = await vscode.window.showSaveDialog({
      defaultUri: root ? vscode.Uri.joinPath(root, `${safe}.${spec.ext}`) : undefined,
      filters: spec.filter,
      title: 'Lưu artifact',
    });
    if (!target) return;
    // HTML luôn kèm font nhúng sẵn để mở lại offline vẫn đẹp.
    const body = rec.type === 'html' ? htmlPage(rec.content, fontCss(this.extensionUri.fsPath)) : rec.content;
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(body));
    void vscode.window.showInformationMessage(`Đã lưu: ${vscode.workspace.asRelativePath(target)}`);
  }

  /** (0.7.23) Gắn phần chia sẻ link (tạo sau, khi dịch vụ tài khoản đã có). */
  attachShare(h: ShareHost): void {
    this.shareHost = h;
  }

  /**
   * (0.7.23) Link chia sẻ qua locaith.ai/a/<token>. Chưa có link: hỏi xác nhận (ai có link đều xem được) → tạo → chép link. Đã có: chọn sao chép /
   * mở / cập nhật theo bản mới nhất / dừng chia sẻ. Gửi đi đúng tài liệu người dùng thấy ở khung xem trước (renderArtifactDocument, font nhúng).
   */
  async share(rec: ArtifactRecord, o: { lang: 'vi' | 'en'; onChanged: () => void }): Promise<void> {
    const vi = o.lang !== 'en';
    const T = (a: string, b: string): string => (vi ? a : b);
    const h = this.shareHost;
    const askSignIn = async (): Promise<void> => {
      const pick = await vscode.window.showWarningMessage(
        T('Cần đăng nhập tài khoản Locaith để tạo link chia sẻ (gói Free cũng được).', 'Sign in to your Locaith account to create a share link (the Free plan is fine).'),
        T('Đăng nhập', 'Sign in'),
      );
      if (pick) await h?.signIn();
    };
    if (!h) {
      void vscode.window.showErrorMessage(T('Bản này chưa hỗ trợ chia sẻ link.', 'Sharing links is not available in this build.'));
      return;
    }
    if (!h.signedIn()) return askSignIn();
    const doc = (): string => renderArtifactDocument(rec, this.extensionUri.fsPath);
    const done = async (url: string, msg: string): Promise<void> => {
      await vscode.env.clipboard.writeText(url);
      const act = await vscode.window.showInformationMessage(`${msg} ${url}`, T('Mở link', 'Open link'));
      if (act) await vscode.env.openExternal(vscode.Uri.parse(url));
    };
    try {
      if (rec.share) {
        const cur = rec.share;
        const stale = cur.version !== rec.version;
        const items: (vscode.QuickPickItem & { id: string })[] = [
          { id: 'copy', label: T('$(copy) Sao chép link', '$(copy) Copy link'), description: cur.url },
          { id: 'open', label: T('$(link-external) Mở link', '$(link-external) Open link') },
          {
            id: 'update',
            label: T('$(sync) Cập nhật link theo bản mới nhất', '$(sync) Update the link to the latest version'),
            description: stale ? T('link đang hiện bản cũ', 'the link shows an older version') : T('giữ nguyên link', 'same link'),
          },
          { id: 'stop', label: T('$(trash) Dừng chia sẻ', '$(trash) Stop sharing'), description: T('link không mở được nữa', 'the link stops working') },
        ];
        const pick = await vscode.window.showQuickPick(items, { title: T(`Link chia sẻ «${rec.title}»`, `Share link for “${rec.title}”`) });
        if (!pick) return;
        if (pick.id === 'copy') {
          await vscode.env.clipboard.writeText(cur.url);
          void vscode.window.showInformationMessage(T('Đã chép link.', 'Link copied.'));
          return;
        }
        if (pick.id === 'open') {
          await vscode.env.openExternal(vscode.Uri.parse(cur.url));
          return;
        }
        if (pick.id === 'update') {
          const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: T('Đang cập nhật link…', 'Updating the link…') }, () =>
            h.client.update(cur.token, rec.title, doc()),
          );
          rec.share = { token: r.token, url: r.url, at: Date.now(), version: rec.version };
          o.onChanged();
          this.logger.log('info', `Cập nhật link chia sẻ artifact "${rec.title}" (v${rec.version})`);
          return done(r.url, T('Đã cập nhật link (đã chép):', 'Link updated (copied):'));
        }
        const sure = await vscode.window.showWarningMessage(
          T(`Dừng chia sẻ «${rec.title}»?`, `Stop sharing “${rec.title}”?`),
          { modal: true, detail: T('Link sẽ không mở được nữa. Tạo lại sau thì được link mới.', 'The link will stop working. Sharing again later creates a new link.') },
          T('Dừng chia sẻ', 'Stop sharing'),
        );
        if (!sure) return;
        await h.client.remove(cur.token);
        rec.share = undefined;
        o.onChanged();
        this.logger.log('info', `Dừng chia sẻ artifact "${rec.title}"`);
        void vscode.window.showInformationMessage(T('Đã dừng chia sẻ — link không còn mở được.', 'Sharing stopped — the link no longer works.'));
        return;
      }
      const ok = await vscode.window.showWarningMessage(
        T(`Tạo link chia sẻ cho «${rec.title}»?`, `Create a share link for “${rec.title}”?`),
        {
          modal: true,
          detail: T(
            'Artifact được đưa lên locaith.ai. Ai có link đều mở xem được (không cần tài khoản). Bạn dừng chia sẻ lúc nào cũng được bằng chính nút này.',
            'The artifact is uploaded to locaith.ai. Anyone with the link can open it (no account needed). You can stop sharing at any time with this same button.',
          ),
        },
        T('Tạo link', 'Create link'),
      );
      if (!ok) return;
      const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: T('Đang tạo link…', 'Creating the link…') }, () =>
        h.client.create(rec.title, rec.type, doc()),
      );
      rec.share = { token: r.token, url: r.url, at: Date.now(), version: rec.version };
      o.onChanged();
      this.logger.log('info', `Tạo link chia sẻ artifact "${rec.title}" (${rec.type}, v${rec.version})`);
      return done(r.url, T('Đã tạo link và chép vào bộ nhớ tạm:', 'Link created and copied:'));
    } catch (e) {
      if (e instanceof ArtifactShareError && e.needsSignIn) return askSignIn();
      if (e instanceof ArtifactShareError && e.status === 404 && rec.share) {
        rec.share = undefined; // link đã bị xoá ở nơi khác: quên đi, lần bấm sau tạo link mới
        o.onChanged();
      }
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.log('warn', `Chia sẻ artifact "${rec.title}" lỗi: ${msg}`);
      void vscode.window.showErrorMessage(T(`Không chia sẻ được: ${msg}`, `Could not share: ${msg}`));
    }
  }

  dispose(): void {
    for (const p of this.panels.values()) p.dispose();
    this.panels.clear();
  }
}
