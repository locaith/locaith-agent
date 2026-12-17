/**
 * (0.7.34) Công cụ Soạn văn bản bằng Compose Word của locaith.ai — `locaith_compose` (soạn / sửa) và `locaith_compose_export` (Word / PDF).
 *
 * Chỉ đăng ký khi nơi chạy có tài khoản Locaith (`ComposeAccess`: VS Code; CLI đã đăng nhập). Văn bản do ĐÚNG bộ máy của website viết
 * (cùng lời nhắc ND30, các người viết, các lượt kiểm, mô hình, cách chia trang, tệp Word) — model của phiên chỉ chuyển yêu cầu và báo lại,
 * không tự viết văn bản (hợp đồng: locaith-ai-v2/docs/COMPOSE-WORD-API.md).
 *
 * Quyền: soạn gửi nội dung tới locaith.ai và tính vào hạn mức AI của gói (0.7.38: không trừ lượt Compose Word như trên website) → luôn hỏi
 * (trừ khi «cho phép trong phiên» hoặc bypass),
 * chỉ sau khi người dùng đã đồng ý thông báo dữ liệu của Locaith. Xuất tệp ghi vào thư mục làm việc → xin quyền như mọi lần ghi tệp.
 *
 * (0.7.40) Logo của đơn vị (kit 1.0.5 của locaith.ai): `logo` = đường dẫn ảnh PNG/JPEG/GIF/WebP; ảnh đi kèm yêu cầu trong `images`
 * (data URL) và lời yêu cầu nói rõ đó là logo, máy chủ tự đặt đúng chỗ (trên tên cơ quan ban hành, hoặc dòng logo đầu trang).
 * Lời xin phép nêu tên tệp; ảnh ngoài workspace thì luôn hỏi (không «cho phép trong phiên»).
 */
import * as path from 'node:path';
import { newId } from '../../shared/transcript';
import { ComposeError, composeExport, composeStream, type ComposeAccess, type ComposeTurn, type ExportFormat } from '../compose/client';
import { buildComposePreview, composeFileStem, composePlainText, composeTitle, docTypeLabel } from '../compose/preview';
import type { ArtifactRecord, ComposeState, PermissionNeed, ToolContext, ToolDef } from '../engine/types';
import type { ImageBlock } from '../types';
import { resolveUserPathReal } from '../fsutil/paths';
import { matchesImageSignature } from './beforeAfter';
import { describePath, differsFromReal, readPermission, writeIsElevated } from './fs';

/** Giữ lịch sử với bộ soạn vừa phải: đủ để nó hiểu ngữ cảnh (câu trả lời cho câu nó hỏi lại), không phình mãi. */
const MAX_TURNS = 24;
const MAX_TURN_CHARS = 60_000;
const MAX_REQUEST_CHARS = 120_000;
/** Phần chữ của văn bản đưa lại cho model (để tóm tắt 1–3 câu), không phải toàn văn. */
const OUTLINE_CHARS = 1_800;
/** Logo: ảnh nhỏ (máy chủ thu về ~600 px); trần như thẻ so sánh ảnh. */
const LOGO_MAX_BYTES = 2_250_000;
const LOGO_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

interface ComposeInput {
  request: string;
  revise?: boolean;
  web_search?: boolean;
  logo?: string;
}

/** `logo: "attached"` = ảnh người dùng đã dán / đính kèm trong cuộc trò chuyện (thường gặp hơn là có sẵn tệp). */
const LOGO_ATTACHED = 'attached';

/** Câu nói rõ với bộ soạn rằng ảnh kèm theo là logo (máy chủ nhận ra «logo» và đặt ảnh, không chép base64). */
function withLogoNote(request: string, logoName?: string): string {
  return `${request}\n\n(Ảnh đính kèm${logoName ? ` «${logoName}»` : ''} là logo của đơn vị: đặt logo này lên văn bản.)`;
}

/** Ảnh người dùng đính kèm gần nhất: khối ảnh trong lượt người dùng thật (không phải ảnh công cụ trả về, không phải lượt do harness chèn). */
function lastAttachedImage(ctx: ToolContext): ImageBlock | undefined {
  const msgs = ctx.session.messages;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!;
    if (m.role !== 'user' || m.synthetic) continue;
    for (let j = m.content.length - 1; j >= 0; j--) {
      const b = m.content[j]!;
      if (b.type === 'image') return b;
    }
  }
  return undefined;
}

/** Đọc ảnh logo thành data URL; lỗi thì trả câu báo cho model. */
async function readLogo(ctx: ToolContext, given: string): Promise<{ dataUrl: string; name?: string } | { error: string }> {
  if (given === LOGO_ATTACHED) {
    const img = lastAttachedImage(ctx);
    if (!img) return { error: 'Người dùng chưa đính kèm ảnh nào trong cuộc trò chuyện này. Nhờ họ dán ảnh logo vào ô chat (hoặc cho đường dẫn tệp) rồi gọi lại.' };
    if (!Object.values(LOGO_TYPES).includes(img.mediaType)) return { error: `Ảnh đính kèm là ${img.mediaType}, không phải PNG/JPEG/GIF/WebP. Nhờ người dùng gửi logo dạng .png hoặc .jpg.` };
    if (Math.floor((img.data.length * 3) / 4) > LOGO_MAX_BYTES) return { error: 'Ảnh logo người dùng gửi nặng hơn ~2 MB. Nhờ họ gửi bản logo nhỏ hơn.' };
    return { dataUrl: `data:${img.mediaType};base64,${img.data}` };
  }
  const r = await resolveUserPathReal(ctx.host, given);
  const mediaType = LOGO_TYPES[path.extname(r.abs).toLowerCase()];
  if (!mediaType) return { error: `Logo «${given}» không phải ảnh PNG/JPEG/GIF/WebP. Lưu logo thành .png hoặc .jpg rồi gọi lại.` };
  const st = await ctx.host.stat(r.abs);
  if (!st || !st.isFile) return { error: `Không thấy tệp logo: ${given}. Hỏi người dùng đường dẫn đúng của ảnh logo.` };
  if (st.size > LOGO_MAX_BYTES) return { error: `Ảnh logo «${given}» nặng ${(st.size / 1048576).toFixed(1)} MB, vượt ~2 MB. Dùng bản logo nhỏ hơn (.png hoặc .jpg).` };
  const bytes = await ctx.host.readBytes(r.abs);
  if (!matchesImageSignature(bytes, mediaType)) return { error: `Tệp «${given}» không phải ảnh ${mediaType} thật (nội dung không khớp đuôi tệp).` };
  return { dataUrl: `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`, name: path.basename(r.abs) };
}

interface ExportInput {
  format?: ExportFormat;
  path?: string;
}

function stateOf(ctx: ToolContext): ComposeState {
  return (ctx.session.compose ??= { turns: [] });
}

function trimTurns(turns: ComposeTurn[]): ComposeTurn[] {
  const out = turns.slice(-MAX_TURNS).map((t) => ({ role: t.role, content: t.content.length > MAX_TURN_CHARS ? t.content.slice(0, MAX_TURN_CHARS) + ' […]' : t.content }));
  // Lượt đầu gửi đi phải là của người dùng.
  while (out.length && out[0]!.role !== 'user') out.shift();
  return out;
}

function errorResult(err: unknown): { content: string; isError: true; summary: string } {
  if (err instanceof ComposeError) {
    const extra =
      err.code === 'quota' || err.code === 'credit_exhausted'
        ? ' Báo nguyên lời này cho người dùng (hạn mức AI của gói Locaith đã hết: chờ làm mới hoặc nâng gói). Đừng thử lại. Đừng tự viết văn bản thay.'
        : err.code === 'unauthorized' || err.code === 'signed_out'
          ? ' Người dùng cần đăng nhập lại tài khoản Locaith.'
          : err.code === 'consent'
            ? ''
            : ' Có thể thử lại một lần; vẫn lỗi thì báo người dùng, đừng tự viết văn bản thay.';
    return { content: `${err.message}${extra}`, isError: true, summary: err.code === 'quota' || err.code === 'credit_exhausted' ? 'hết hạn mức gói' : 'lỗi' };
  }
  return { content: `Compose Word lỗi: ${err instanceof Error ? err.message : String(err)}`, isError: true, summary: 'lỗi' };
}

/** Tạo hoặc cập nhật artifact xem trước của văn bản đang soạn (một phiên một artifact; sửa văn bản = phiên bản mới của cùng artifact). */
function upsertPreview(ctx: ToolContext, st: ComposeState, html: string, title: string): ArtifactRecord {
  const content = buildComposePreview(html, title);
  const now = Date.now();
  const prev = st.artifactId ? ctx.session.artifacts[st.artifactId] : undefined;
  let rec: ArtifactRecord;
  if (prev) {
    prev.title = title;
    prev.content = content;
    prev.updatedAt = now;
    prev.version += 1;
    rec = prev;
  } else {
    rec = { id: newId('art'), title, type: 'html', content, createdAt: now, updatedAt: now, version: 1 };
    ctx.session.artifacts[rec.id] = rec;
    st.artifactId = rec.id;
  }
  ctx.emit({ t: 'artifact', id: ctx.assistantId, state: 'ready', artifactId: rec.id, title: rec.title, artifactType: rec.type, sizeChars: rec.content.length });
  return rec;
}

export function createComposeTools(access: ComposeAccess): ToolDef[] {
  const composeTool: ToolDef<ComposeInput> = {
    name: 'locaith_compose',
    description:
      "Draft or revise a document with Locaith's Compose Word — the same engine as locaith.ai, so the result is exactly what the website produces " +
      '(Vietnamese administrative documents laid out per Decree 30: công văn, tờ trình, quyết định, thông báo, báo cáo, kế hoạch, biên bản, hợp đồng, giấy đề nghị, đơn, ' +
      'giấy uỷ quyền, quy chế…, also English or bilingual documents; and complete pieces of writing: essays, speeches, letters, articles, company profiles). ' +
      "Use it whenever the user needs such a document to print, send or sign; do NOT write the document yourself (not in chat, not with write_file, create_artifact or write_docx_nd30). " +
      "Pass the user's request word for word plus EVERY detail they gave (issuing organisation, recipients, figures, dates, signer…). " +
      'If the engine needs missing information it asks a question instead of writing: relay that question to the user as is, then call again with their answer (the engine keeps the history). ' +
      'When a document comes back it is shown as an A4 page preview; tell the user in 1–3 sentences what was drafted and what is assumed or must be checked — never copy the text into the chat. ' +
      'To change the open document call again with revise=true and the requested change. For a Word or PDF file use locaith_compose_export. ' +
      "If the user wants their organisation's logo on the document, pass it in `logo` (the engine places it): \"attached\" for the image they attached in this chat, or the image file's path; to remove it, say so in `request` with revise=true. " +
      "It counts against the AI allowance of the user's Locaith plan (the same allowance as the Locaith models), not Compose Word credits. Not for social posts, ads, video scripts or short emails.",
    inputSchema: {
      type: 'object',
      properties: {
        request: { type: 'string', description: "The user's request word for word, plus every detail they gave (or their answer to the engine's question)." },
        revise: { type: 'boolean', description: 'true = change the document already open in this conversation (send what to change in `request`).' },
        web_search: { type: 'boolean', description: 'Let the engine look up legal bases / company facts on the web (default true, like the website).' },
        logo: {
          type: 'string',
          description:
            "The organisation's logo when the user wants it on the document: \"attached\" = the image the user attached (pasted) in this conversation; otherwise the path of the image file (PNG, JPEG, GIF or WebP, up to ~2 MB; workspace-relative or absolute). " +
            'The engine puts it where Decree 30 places it: above the issuing organisation, or a logo line at the top of quotations and business letters.',
        },
      },
      required: ['request'],
    },
    risk: 'network',
    planSafe: false,
    concurrencySafe: false,
    // Nhiều người viết + các lượt kiểm của website có thể mất vài phút; luồng có keepalive nên vẫn biết là còn sống.
    timeoutMs: 15 * 60_000,
    validate(input, ctx) {
      if (typeof input.request !== 'string' || !input.request.trim()) return '`request` trống: cần nguyên văn yêu cầu của người dùng và mọi thông tin họ đã cho.';
      if (input.request.length > MAX_REQUEST_CHARS) return `\`request\` quá dài (${input.request.length.toLocaleString('en-US')} ký tự). Rút gọn hoặc tóm tắt phần tài liệu dài.`;
      if (input.revise === true && !ctx.session.compose?.html) return 'Chưa có văn bản nào trong cuộc trò chuyện này để sửa: gọi locaith_compose không có revise để soạn mới.';
      if (input.logo !== undefined) {
        if (typeof input.logo !== 'string' || !input.logo.trim()) return '`logo` trống: bỏ trường này, hoặc đưa đường dẫn tệp ảnh logo.';
        if (input.logo.trim() !== LOGO_ATTACHED && !LOGO_TYPES[path.extname(input.logo.trim()).toLowerCase()]) return '`logo` phải là "attached" (ảnh người dùng đã gửi) hoặc đường dẫn ảnh PNG, JPEG, GIF, WebP.';
      }
      return null;
    },
    async permission(input, ctx): Promise<PermissionNeed> {
      const what = input.request.replace(/\s+/g, ' ').trim();
      const editing = input.revise === true && ctx.session.compose?.title ? `Sửa «${ctx.session.compose.title}»: ` : '';
      // Logo: nêu tệp sẽ gửi đi; ảnh ngoài workspace (hay tệp nhạy cảm) thì hỏi riêng lần này, không gộp vào «cho phép trong phiên».
      let logoLine = '';
      let logoNeed: PermissionNeed | null = null;
      if (input.logo?.trim() === LOGO_ATTACHED) {
        logoLine = '\nKèm ảnh logo: ảnh đã đính kèm trong cuộc trò chuyện';
      } else if (input.logo?.trim()) {
        const r = await resolveUserPathReal(ctx.host, input.logo);
        logoNeed = readPermission(r);
        logoLine = `\nKèm ảnh logo: ${r.rel}${logoNeed?.detail ? `\n${logoNeed.detail}` : ''}`;
      }
      return {
        kind: 'network',
        title: input.revise ? 'Sửa văn bản bằng Compose Word của locaith.ai?' : 'Soạn văn bản bằng Compose Word của locaith.ai?',
        detail:
          `${editing}${what.length > 400 ? what.slice(0, 399) + '…' : what}${logoLine}\n\n` +
          `Yêu cầu (và văn bản đang mở, nếu sửa${logoLine ? '; ảnh logo' : ''}) được gửi tới máy chủ Locaith để soạn đúng như trên locaith.ai. Tính vào hạn mức AI của gói ` +
          '(như khi dùng model Locaith), không trừ lượt Compose Word.',
        ...(logoNeed
          ? { elevated: true }
          : { sessionKey: 'locaith_compose', sessionLabel: 'Cho phép Soạn văn bản (Compose Word) trong phiên này' }),
      };
    },
    async execute(input, ctx) {
      if (!access.token()) return errorResult(new ComposeError('signed_out', 'Cần đăng nhập tài khoản Locaith để dùng Soạn văn bản (Compose Word).'));
      const consent = await access.consent?.();
      if (consent === false) {
        return errorResult(
          new ComposeError('consent', `Người dùng chưa đồng ý thông báo dữ liệu của Locaith nên chưa gửi gì đi. ${access.consentHint ?? 'Hãy đồng ý thông báo dữ liệu của Locaith rồi thử lại.'} Báo người dùng điều này rồi chờ họ.`),
        );
      }
      const st = stateOf(ctx);
      let request = input.request.trim();
      const images: string[] = [];
      if (input.logo?.trim()) {
        const logo = await readLogo(ctx, input.logo.trim());
        if ('error' in logo) return { content: logo.error, isError: true, summary: 'lỗi logo' };
        images.push(logo.dataUrl);
        request = withLogoNote(request, logo.name);
      }
      const messages = trimTurns([...st.turns, { role: 'user', content: request }]);
      ctx.progress(input.revise ? 'Đang sửa văn bản bằng Compose Word…' : 'Đang soạn văn bản bằng Compose Word…');
      let result;
      try {
        result = await composeStream(
          access,
          {
            messages,
            current_artifact_html: input.revise ? st.html ?? null : null,
            ...(input.web_search === undefined ? {} : { web_search: input.web_search }),
            ...(images.length ? { images } : {}),
            store_transcript: access.storeTranscript?.() ?? false,
          },
          { signal: ctx.signal, onProgress: (label) => ctx.progress(label) },
        );
      } catch (err) {
        return errorResult(err);
      }
      st.turns = trimTurns([...st.turns, { role: 'user', content: request }, { role: 'assistant', content: result.reply || (result.html ? '[Đã soạn văn bản]' : '') }]);
      st.updatedAt = Date.now();

      if (!result.html) {
        if (!result.reply) return { content: 'Compose Word không trả văn bản nào và cũng không hỏi gì. Thử lại một lần; vẫn vậy thì báo người dùng.', isError: true, summary: 'trống' };
        return {
          content:
            'Bộ soạn văn bản (Compose Word) cần thêm thông tin trước khi viết. Câu của bộ soạn:\n\n' +
            `${result.reply}\n\n` +
            'Chuyển nguyên câu hỏi này cho người dùng. Khi họ trả lời, gọi lại locaith_compose với câu trả lời của họ (bộ soạn nhớ lịch sử, không cần nhắc lại yêu cầu cũ).',
          summary: 'cần thêm thông tin',
        };
      }

      st.html = result.html;
      st.docType = result.docType;
      const title = composeTitle(result.html, result.docType);
      st.title = title;
      const rec = upsertPreview(ctx, st, result.html, title);
      const text = composePlainText(result.html);
      const outline = text.length > OUTLINE_CHARS ? text.slice(0, OUTLINE_CHARS) + ' […]' : text;
      return {
        content: [
          `Compose Word đã ${input.revise ? 'sửa' : 'soạn'} xong ${docTypeLabel(result.docType).toLowerCase()} «${title}» — đúng bộ máy của locaith.ai. Người dùng đang thấy bản xem trước chia trang A4 (artifact ${rec.id}${rec.version > 1 ? `, phiên bản ${rec.version}` : ''}).`,
          result.reply ? `Lời của bộ soạn: ${result.reply}` : '',
          `Phần đầu văn bản (chỉ để bạn biết đã soạn gì — KHÔNG chép lại vào chat):\n${outline}`,
          'Việc của bạn: tóm tắt 1–3 câu (đã soạn gì, chỗ nào là giả định hay cần người dùng kiểm/điền). Muốn sửa: gọi lại locaith_compose với revise=true. Cần tệp Word/PDF: locaith_compose_export.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        summary: input.revise ? 'đã sửa' : `đã soạn · ${docTypeLabel(result.docType)}`,
        display: title,
      };
    },
  };

  /** Đường dẫn tệp xuất: theo lựa chọn của model, không có thì từ tiêu đề văn bản (biết trước khi xin quyền ghi). */
  const exportTarget = (input: ExportInput, ctx: ToolContext): string => {
    const fmt = input.format ?? 'docx';
    const given = input.path?.trim();
    if (given) return given;
    return `${composeFileStem(ctx.session.compose?.title ?? 'van-ban')}.${fmt}`;
  };

  const exportTool: ToolDef<ExportInput> = {
    name: 'locaith_compose_export',
    description:
      'Save the document drafted with locaith_compose in this conversation as a Word (.docx, default) or PDF file in the workspace — the exact file the locaith.ai "Export" button gives ' +
      '(the server measures the pages itself). Free (not counted against any allowance). Without `path` the file is named after the document title in the workspace root.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['docx', 'pdf'], description: 'docx (default) or pdf.' },
        path: { type: 'string', description: 'Output file (workspace-relative or absolute), ending in .docx or .pdf to match `format`. Optional.' },
      },
    },
    risk: 'write',
    concurrencySafe: false,
    timeoutMs: 5 * 60_000,
    async validate(input, ctx) {
      const fmt = input.format ?? 'docx';
      if (fmt !== 'docx' && fmt !== 'pdf') return '`format` phải là docx hoặc pdf.';
      if (!ctx.session.compose?.html) return 'Chưa có văn bản nào soạn bằng locaith_compose trong cuộc trò chuyện này để xuất.';
      if (!ctx.host.writeBytes) return 'Môi trường này không ghi được tệp nhị phân (không có hệ tệp).';
      const target = exportTarget(input, ctx);
      if (!new RegExp(`\\.${fmt}$`, 'i').test(target)) return `\`path\` phải kết thúc bằng .${fmt}.`;
      return null;
    },
    async permission(input, ctx): Promise<PermissionNeed> {
      const r = await resolveUserPathReal(ctx.host, exportTarget(input, ctx));
      const exists = !!(await ctx.host.stat(r.abs));
      const extra = differsFromReal(r) || r.suspicious ? `\n${describePath(r)}` : '';
      return {
        kind: exists ? 'edit' : 'create',
        title: `${exists ? 'Ghi đè' : 'Tạo'} ${r.rel}?`,
        detail: `Xuất «${ctx.session.compose?.title ?? 'văn bản'}» thành tệp ${(input.format ?? 'docx').toUpperCase()} (tệp do máy chủ Locaith dựng, y hệt nút Xuất trên locaith.ai).${extra}`,
        sessionKey: 'edit',
        sessionLabel: 'Cho phép mọi chỉnh sửa tệp trong phiên này',
        elevated: writeIsElevated(r),
      };
    },
    async execute(input, ctx) {
      const st = ctx.session.compose;
      if (!st?.html) return { content: 'Chưa có văn bản để xuất.', isError: true };
      if (!ctx.host.writeBytes) return { content: 'Môi trường này không ghi được tệp nhị phân.', isError: true };
      const fmt = input.format ?? 'docx';
      const r = await resolveUserPathReal(ctx.host, exportTarget(input, ctx));
      ctx.progress(`Đang xuất ${fmt.toUpperCase()}…`);
      let out;
      try {
        out = await composeExport(access, { html: st.html, format: fmt, ...(st.title ? { title: st.title } : {}) }, ctx.signal);
      } catch (err) {
        return errorResult(err);
      }
      await ctx.host.writeBytes(r.abs, out.bytes);
      return {
        content: `Đã xuất ${r.rel} (${(out.bytes.length / 1024).toFixed(1)} KB, ${fmt.toUpperCase()} do máy chủ Locaith dựng — y hệt nút Xuất trên locaith.ai). Báo người dùng đường dẫn tệp; ký, đóng dấu và số/ngày chính thức là việc của họ.`,
        summary: `${(out.bytes.length / 1024).toFixed(0)} KB`,
        display: r.rel,
      };
    },
  };

  return [composeTool, exportTool] as ToolDef[];
}
