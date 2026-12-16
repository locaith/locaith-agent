/**
 * (lane:sessions-ux) Đồng hồ ngữ cảnh + chi phí của phiên, và bảng chia nhỏ ngữ cảnh cho `/context`, bảng chi phí cho `/cost`.
 * Thuần tuý (không vscode/node) — dùng chung host, trình duyệt, Remote và kiểm thử.
 *
 * Nguyên tắc: không bịa số. Chi phí chỉ có khi danh mục model có giá thật (`ModelInfo.pricing`); token vào/ra lấy từ
 * `session.usageTotals` (số hãng báo); phần chia nhỏ ngữ cảnh là ƯỚC LƯỢNG và được ghi rõ là ước lượng.
 */

import type { PromptStats } from '../core/engine/promptStats';
import { t, type Lang } from '../core/engine/strings';
import { estimateBlockTokens } from '../core/engine/tokens';
import type { SessionState } from '../core/engine/types';
import type { ChatMessage, ModelInfo } from '../core/types';
import type { TItem, ViewState } from './protocol';
import type { ModelUsageView, SessionMeterView } from './sessionsUxTypes';

import { contextRatio, estimateCost, formatUsd } from './sessionMeterCalc';
export { contextRatio, estimateCost, formatUsd, meterTone, type MeterTone } from './sessionMeterCalc';

/** Đếm các lần nén và tổng kết quả công cụ đã lược từ thông báo nén (đứng riêng hoặc gắn trong lượt trả lời). */
export function compactionStats(transcript: readonly TItem[]): { compactions: number; clearedResults: number } {
  let compactions = 0;
  let clearedResults = 0;
  const add = (c: { clearedResults?: number } | undefined) => {
    if (!c) return;
    compactions++;
    clearedResults += typeof c.clearedResults === 'number' && c.clearedResults > 0 ? c.clearedResults : 0;
  };
  for (const it of transcript) {
    if (it.kind === 'notice') add(it.compact);
    else if (it.kind === 'assistant') for (const b of it.blocks) if (b.type === 'notice') add(b.compact);
  }
  return { compactions, clearedResults };
}

/**
 * Mức dùng của model ĐANG CHỌN (`session.provider/model`) trong phiên:
 *  - có sổ cái theo model → lấy đúng dòng của model đó (chưa dùng lần nào = 0/0, vẫn là số thật);
 *  - phiên cũ chưa có sổ cái: tổng của phiên chỉ thuộc về model đang chọn khi phiên CHƯA đổi model — không biết thì KHÔNG đoán (trả undefined);
 *    ngoại lệ an toàn: tổng bằng 0 thì chắc chắn model này dùng 0.
 */
export function modelUsageOf(
  session: Pick<SessionState, 'usageTotals' | 'usageByModel' | 'provider' | 'model'>,
  pricing: ModelInfo['pricing'] | undefined,
): ModelUsageView | undefined {
  const key = `${session.provider}/${session.model}`;
  let row = session.usageByModel?.[key];
  if (!row) {
    const t = session.usageTotals;
    const total = (t?.input ?? 0) + (t?.output ?? 0);
    // Sổ cái theo model đã có (phiên mới) mà không có dòng của model này = model này chưa dùng → 0/0.
    if (session.usageByModel && Object.keys(session.usageByModel).length > 0) row = { input: 0, output: 0 };
    else if (total === 0) row = { input: 0, output: 0 };
    else return undefined;
  }
  const cost = estimateCost(row.input, row.output, pricing);
  return { provider: session.provider, model: session.model, inputTokens: row.input, outputTokens: row.output, ...(cost !== undefined ? { costUsd: cost } : {}) };
}

export function buildMeter(
  session: Pick<SessionState, 'usageTotals'> & Partial<Pick<SessionState, 'usageByModel' | 'provider' | 'model'>>,
  transcript: readonly TItem[],
  pricing: ModelInfo['pricing'] | undefined,
): SessionMeterView {
  const input = session.usageTotals?.input ?? 0;
  const output = session.usageTotals?.output ?? 0;
  const cost = estimateCost(input, output, pricing);
  const modelUsage = session.provider && session.model ? modelUsageOf({ usageTotals: session.usageTotals, usageByModel: session.usageByModel, provider: session.provider, model: session.model }, pricing) : undefined;
  return { inputTokens: input, outputTokens: output, ...compactionStats(transcript), ...(cost !== undefined ? { costUsd: cost } : {}), ...(modelUsage ? { model: modelUsage } : {}) };
}

export function findPricing(providers: ViewState['providers'] | undefined, provider: string, model: string): ModelInfo['pricing'] | undefined {
  return providers?.find((p) => p.id === provider)?.models.find((m) => m.id === model)?.pricing;
}

// ── /context ────────────────────────────────────────────────────────────────

export interface ContextBreakdown {
  system?: number;
  tools?: number;
  toolCount?: number;
  memory?: number;
  userText: number;
  assistantText: number;
  toolCalls: number;
  toolResults: number;
  /** Tổng ước lượng (system + công cụ + tin nhắn). */
  estimated: number;
}

export function contextBreakdown(messages: readonly ChatMessage[], stats: PromptStats | undefined): ContextBreakdown {
  const b: ContextBreakdown = { userText: 0, assistantText: 0, toolCalls: 0, toolResults: 0, estimated: 0 };
  for (const m of messages) {
    for (const blk of m.content) {
      const n = estimateBlockTokens(blk);
      if (blk.type === 'tool_result') b.toolResults += n;
      else if (blk.type === 'tool_use') b.toolCalls += n;
      else if (m.role === 'user') b.userText += n;
      else b.assistantText += n;
    }
  }
  if (stats) {
    b.system = Math.max(0, stats.systemTokens - stats.memoryTokens);
    b.memory = stats.memoryTokens;
    b.tools = stats.toolsTokens;
    b.toolCount = stats.toolCount;
  }
  b.estimated = (stats ? stats.systemTokens + stats.toolsTokens : 0) + b.userText + b.assistantText + b.toolCalls + b.toolResults;
  return b;
}

const fmt = (n: number, lang: Lang) => Math.round(n).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US');
const pct = (n: number, total: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '—');

/** Bảng markdown cho `/context`. */
export function contextReport(o: {
  lang: Lang;
  ctx: ViewState['context'];
  messages: readonly ChatMessage[];
  stats: PromptStats | undefined;
  meter: SessionMeterView;
}): string {
  const { lang } = o;
  const b = contextBreakdown(o.messages, o.stats);
  const total = b.estimated;
  const lines: string[] = [];
  const ratio = contextRatio(o.ctx);
  lines.push(`**${t(lang, 'sxCtxTitle')}**`);
  if (o.ctx && ratio !== null) lines.push(t(lang, 'sxCtxUsed', { used: fmt(o.ctx.usedTokens, lang), limit: fmt(o.ctx.limitTokens, lang), pct: `${Math.round(ratio * 100)}%` }));
  else lines.push(t(lang, 'sxCtxUnknown'));
  // (0.4.13) Ngưỡng tự nén thật (model 1M: 400k, không phải 80% cửa sổ) và còn bao xa — người dùng thấy «40%» rồi bị nén thì tưởng nén quá sớm.
  if (o.ctx?.compactAtTokens && o.ctx.compactAtTokens > 0) {
    lines.push(t(lang, 'sxCtxCompactAt', { at: fmt(o.ctx.compactAtTokens, lang), left: fmt(Math.max(0, o.ctx.compactAtTokens - o.ctx.usedTokens), lang) }));
  }
  lines.push('');
  lines.push(`| ${t(lang, 'sxCtxPart')} | ${t(lang, 'sxCtxTokens')} | % |`);
  lines.push('|---|---:|---:|');
  const row = (label: string, n: number | undefined) => {
    if (n === undefined) lines.push(`| ${label} | ${t(lang, 'sxCtxNotMeasured')} | |`);
    else lines.push(`| ${label} | ~${fmt(n, lang)} | ${pct(n, total)} |`);
  };
  row(t(lang, 'sxCtxSystem'), b.system);
  row(b.toolCount !== undefined ? t(lang, 'sxCtxToolsN', { n: b.toolCount }) : t(lang, 'sxCtxTools'), b.tools);
  row(t(lang, 'sxCtxMemory'), b.memory);
  row(t(lang, 'sxCtxUser'), b.userText);
  row(t(lang, 'sxCtxAssistant'), b.assistantText);
  row(t(lang, 'sxCtxToolCalls'), b.toolCalls);
  row(t(lang, 'sxCtxToolResults'), b.toolResults);
  lines.push('');
  const notes: string[] = [t(lang, 'sxCtxEstimate')];
  if (!o.stats) notes.push(t(lang, 'sxCtxSendFirst'));
  if (o.meter.compactions > 0) notes.push(t(lang, 'sxCtxCompacted', { n: o.meter.compactions, cleared: o.meter.clearedResults }));
  const nearCompact = o.ctx?.compactAtTokens && o.ctx.compactAtTokens > 0 ? o.ctx.usedTokens / o.ctx.compactAtTokens > 0.75 : ratio !== null && ratio > 0.6;
  if (nearCompact) notes.push(t(lang, 'sxCtxCompactHint'));
  lines.push(notes.join(' '));
  return lines.join('\n');
}

/** Bảng markdown cho `/cost`. */
export function costReport(o: { lang: Lang; meter: SessionMeterView; pricing: ModelInfo['pricing'] | undefined; model: string }): string {
  const { lang, meter } = o;
  const lines = [
    `**${t(lang, 'sxCostTitle')}**`,
    '',
    `- ${t(lang, 'sxCostIn')}: ${fmt(meter.inputTokens, lang)}`,
    `- ${t(lang, 'sxCostOut')}: ${fmt(meter.outputTokens, lang)}`,
  ];
  if (meter.costUsd !== undefined && o.pricing) {
    lines.push(`- ${t(lang, 'sxCostEst')}: **${formatUsd(meter.costUsd)}** — ${t(lang, 'sxCostRate', { model: o.model, in: o.pricing.inputPerM, out: o.pricing.outputPerM })}`);
    lines.push('', t(lang, 'sxCostNote'));
  } else {
    lines.push('', t(lang, 'sxCostNoPrice', { model: o.model }));
  }
  return lines.join('\n');
}
