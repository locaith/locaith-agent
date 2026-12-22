// Chụp ảnh giao diện webview bằng Chrome không đầu (puppeteer-core) và kiểm tra hành vi bộ gõ tiếng Việt.
//   node webview/dev/build.mjs          # build trước
//   node webview/dev/shoot.mjs          # chụp tất cả
//   node webview/dev/shoot.mjs picker   # chỉ chụp các ảnh có tên chứa "picker"
//   node webview/dev/shoot.mjs --ime    # chạy kiểm tra IME (Telex) thay vì chụp ảnh
//   node webview/dev/shoot.mjs --history # (0.7.4) kiểm tra ↑/↓ duyệt lại tin đã gõ bằng phím thật
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const require = createRequire(path.join(root, 'package.json'));
const puppeteer = require('puppeteer-core');

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const OUT = path.join(here, 'shots');
const args = process.argv.slice(2);
const imeMode = args.includes('--ime');
const historyMode = args.includes('--history');
const filter = args.find((a) => !a.startsWith('--'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * (0.7.43) Số lệnh của một dòng nhóm. Dòng nhóm giờ kể theo loại («Chạy 2 lệnh, đọc 7 tệp, tìm kiếm 13 lần · 2 lỗi»): tổng các con số TRƯỚC « · »
 * là số lệnh (bỏ tiền tố «Đang chạy Lệnh»). Nhãn chung cũ «22 lệnh gọi công cụ» cũng ra 22.
 */
const callsIn = (text) => {
  const head = text.replace(/^(Đang chạy|Running) (Lệnh|Bash|\S+)\s*/, '').split(' · ')[0].replace(/\bonce\b/g, '1');
  return (head.match(/\d[\d.,]*/g) || []).reduce((a, n) => a + Number(n.replace(/[.,]/g, '')), 0);
};

/**
 * Kiểm tra DOM thật của cảnh «nhiều việc chạy cùng lúc» (parallel-agents / parallel-narrow): ném lỗi (→ ảnh bị đánh ✘) nếu sai.
 * Một dòng tóm tắt đếm đủ lệnh gọi (gồm cả lệnh của agent con), đúng 3 dòng agent sống, mỗi dòng đúng hai dòng chữ, không tràn ngang,
 * và bộ số «token · lệnh» hiện ở đúng một nơi theo bề ngang (rộng: dòng đầu; hẹp ≤ 520px: đầu dòng hai).
 */
async function assertParallel(p, tick = false) {
  const r = await p.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(s)];
    const tl = document.querySelector('.timeline');
    const app = document.querySelector('.app');
    const rows = q('.par-agent');
    const shown = (el) => !!el && getComputedStyle(el).display !== 'none';
    return {
      width: app ? app.clientWidth : 0,
      agents: rows.length,
      // (lane:cc-timeline-ui) dòng nhóm gập của lượt đang chạy (RunHead) — agent sống hiện ngay dưới nhóm gập
      sums: q('.turn-assistant > .run-group > .cc-head .cc-count').map((e) => e.textContent.trim()),
      overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      heights: rows.map((e) => Math.round(e.getBoundingClientRect().height)),
      counts: rows.map((e) => [shown(e.querySelector('.par-st-counts')), shown(e.querySelector('.par-act-counts'))]),
      times: rows.map((e) => (e.querySelector('.par-st-time') || {}).textContent || ''),
    };
  });
  if (r.agents !== 3) throw new Error(`cần 3 dòng agent sống, thấy ${r.agents}`);
  if (r.sums.length < 2) throw new Error(`dòng tóm tắt sai: ${JSON.stringify(r.sums)}`);
  if (callsIn(r.sums[0]) !== 83) throw new Error(`tổng phải là 83 (80 lệnh + 3 agent; lệnh của agent con hiện trên dòng agent): ${r.sums[0]}`);
  if (callsIn(r.sums[1]) !== 4) throw new Error(`bước hiện tại phải là 4 lệnh: ${r.sums[1]}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
  if (r.heights.some((h) => h > 60)) throw new Error(`dòng agent cao hơn hai dòng chữ: ${r.heights.join(',')}`);
  const narrow = r.width <= 520;
  if (r.counts.some(([top, second]) => (narrow ? top || !second : !top || second))) throw new Error(`bộ số hiện sai chỗ ở bề ngang ${r.width}px: ${JSON.stringify(r.counts)}`);
  if (r.times.some((x) => !/(phút|giây|\ds|\dm)/.test(x))) throw new Error(`đồng hồ chạy không hiện: ${JSON.stringify(r.times)}`);
  if (tick) {
    // Đồng hồ giây dùng chung phải CHẠY THẬT: sau ~2,2 s mọi dòng agent đổi chữ thời gian (chỉ một setInterval cho cả ba dòng).
    await wait(2200);
    const after = await p.evaluate(() => [...document.querySelectorAll('.par-agent .par-st-time')].map((e) => e.textContent));
    if (after.length !== 3 || after.some((x, i) => x === r.times[i])) throw new Error(`đồng hồ không chạy: ${JSON.stringify(r.times)} → ${JSON.stringify(after)}`);
  }
}
const assertParallelTick = (p) => assertParallel(p, true);

/**
 * (lane:cc-timeline-ui) Cảnh «cc-timeline» gập: đúng 4 dòng nhóm (22 · 54+2 lỗi · 36+2 lỗi · đang chạy), chấm xanh/đỏ/sống đúng màu,
 * dòng agent với bộ số nằm dưới nhóm gập, dòng nén, đường ngăn ngày + giờ, chip đồng hồ dưới ô nhập, placeholder xếp hàng, không tràn ngang.
 */
/**
 * (0.7.43) Chip «+1,7k −102» trên thanh tiêu đề: tổng đúng (1.702 / 102), tên cuộc trò chuyện vẫn thấy, bấm mở danh sách tệp (nhiều dòng đổi nhất trước),
 * danh sách không tràn khỏi khung, không tràn ngang.
 */
async function assertSessionDiff(p) {
  await p.click('.sd-chip');
  await wait(250);
  const r = await p.evaluate(() => {
    const chip = document.querySelector('.sd-chip');
    const pop = document.querySelector('.sd-pop');
    const title = document.querySelector('.hdr-title');
    const app = document.querySelector('.app');
    const pr = pop ? pop.getBoundingClientRect() : null;
    return {
      chip: chip ? chip.textContent : '',
      files: pop ? [...pop.querySelectorAll('.sd-file .sd-name')].map((e) => e.textContent) : [],
      titleW: title ? title.getBoundingClientRect().width : 0,
      inside: pr ? pr.left >= 0 && pr.right <= app.clientWidth + 1 : false,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  if (!/^\+1[,.]7k\s*−102$/.test(r.chip.trim())) throw new Error(`chip sai: ${JSON.stringify(r)}`);
  if (r.files[0] !== 'engine.ts' || r.files.length !== 4) throw new Error(`danh sách tệp sai: ${JSON.stringify(r)}`);
  if (r.titleW < 40) throw new Error(`tên cuộc trò chuyện bị ép mất: ${r.titleW}px`);
  if (!r.inside) throw new Error(`bảng tệp tràn khỏi khung: ${JSON.stringify(r)}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
}

/** (0.7.44) Nói để nhập: có nút micro; dải trạng thái đúng chữ; chữ nghe được nằm trong ô nhập; không tràn ngang. */
function assertVoice(kind) {
  return async (p) => {
    await wait(250);
    const r = await p.evaluate(() => ({
      btn: !!document.querySelector('.voice-btn'),
      on: !!document.querySelector('.voice-btn.is-on'),
      strip: (document.querySelector('.voice-strip') || {}).textContent || '',
      value: (document.querySelector('.composer-input') || {}).value || '',
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    if (!r.btn) throw new Error('thiếu nút micro');
    if (kind === 'listening' && (!r.on || !/Đang nghe/.test(r.strip) || !/0:0\d/.test(r.strip) || !/Bánh Mì Cô Ba/.test(r.value))) throw new Error(`đang nghe sai: ${JSON.stringify(r)}`);
    if (kind === 'browser' && (!/trình duyệt/.test(r.strip) || !/Mở trang nghe/.test(r.strip))) throw new Error(`cách trình duyệt sai: ${JSON.stringify(r)}`);
    if (kind === 'error' && !/Không thấy micro/.test(r.strip)) throw new Error(`lỗi micro sai: ${JSON.stringify(r)}`);
    if (kind === 'idle' && (r.on || r.strip)) throw new Error(`đang nghỉ mà vẫn có dải: ${JSON.stringify(r)}`);
    if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
  };
}

/**
 * (0.7.8) Thông báo «hết dùng thử miễn phí»: «Mua gói» + «Thử lại» nằm DƯỚI chữ và thẳng hàng với chữ, chữ không bị bóp thành cột hẹp, không tràn ngang;
 * bấm «Mua gói» gửi ĐÚNG MỘT `open_external` tới địa chỉ mua gói.
 */
async function assertPlanEnded(p) {
  const r = await p.evaluate(() => {
    const n = document.querySelector('.notice.notice-has-link');
    if (!n) return { missing: true };
    const text = n.querySelector('.notice-text').getBoundingClientRect();
    const acts = n.querySelector('.notice-actions');
    const btns = acts ? [...acts.querySelectorAll('button')] : [];
    const ar = acts ? acts.getBoundingClientRect() : null;
    const tl = document.querySelector('.timeline');
    window.__ND_LOG__ = [];
    return {
      labels: btns.map((b) => b.textContent.trim()),
      below: !!ar && ar.top >= text.bottom - 1,
      aligned: !!ar && Math.abs(ar.left - text.left) <= 2,
      overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      textWidth: Math.round(text.width),
      width: document.querySelector('.app').clientWidth,
    };
  });
  if (r.missing) throw new Error('không thấy thông báo có nút (.notice-has-link)');
  if (r.labels.length !== 2 || !/^(Mua gói|Buy a plan|Nâng cấp|Upgrade)$/.test(r.labels[0]) || !/(Thử lại|Retry)/.test(r.labels[1])) throw new Error(`nút sai: ${JSON.stringify(r.labels)}`);
  if (!r.below) throw new Error('các nút phải nằm dưới chữ');
  if (!r.aligned) throw new Error('các nút phải thẳng hàng với chữ');
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px ở bề ngang ${r.width}px`);
  if (r.textWidth < r.width * 0.6) throw new Error(`chữ bị bóp còn ${r.textWidth}px ở bề ngang ${r.width}px`);
  await p.click('.notice-has-link .notice-actions button');
  await wait(150);
  const sent = await p.evaluate(() => (window.__ND_LOG__ || []).filter((m) => m.type === 'open_external').map((m) => m.url));
  if (sent.length !== 1 || sent[0] !== 'https://locaith.ai/#upgrade') throw new Error(`bấm «Mua gói» phải gửi đúng một open_external tới https://locaith.ai/#upgrade: ${JSON.stringify(sent)}`);
}

/** (0.7.9) Thông báo hết hạn mức của gói cao nhất: chỉ chữ, KHÔNG có nút «Mua gói» / «Nâng cấp». */
async function assertNoPlanButton(p) {
  const r = await p.evaluate(() => ({
    notice: !!document.querySelector('.notice-error'),
    linked: !!document.querySelector('.notice-has-link'),
    labels: [...document.querySelectorAll('.notice .btn')].map((b) => b.textContent.trim()),
  }));
  if (!r.notice) throw new Error('không thấy thông báo lỗi');
  if (r.linked || r.labels.some((l) => /Mua gói|Nâng cấp|Buy a plan|Upgrade/.test(l))) throw new Error(`gói cao nhất không được có nút mua / nâng cấp: ${JSON.stringify(r)}`);
}

/**
 * (0.7.24) Góp ý 👍/👎 như Claude (bản trình duyệt): câu đã chấm 👍 hiện nút tô đặc và luôn hiện; câu cuối luôn hiện hai nút; chạm 👎 gửi NGAY
 * đúng một message_feedback (id + down) rồi mở ô góp ý có 5 lý do, nút Gửi mờ tới khi có lý do hoặc chữ; chọn lý do + gõ chữ → Gửi bấm được,
 * không tràn ngang. `submit`: bấm Gửi → đúng một message_feedback_detail (lý do + chữ) và hiện lời cảm ơn.
 */
async function assertFeedback(p, submit = false) {
  const r = await p.evaluate(() => {
    const feet = [...document.querySelectorAll('.turn-footer')];
    const op = (el) => (el ? Number(getComputedStyle(el).opacity) : -1);
    const last = feet[feet.length - 1];
    return {
      feet: feet.length,
      firstOn: feet[0] ? [...feet[0].querySelectorAll('.fb-thumb.is-on')].map((b) => b.dataset.testid) : [],
      firstUp: op(feet[0] && feet[0].querySelector('[data-testid="feedback-up"]')),
      firstFilled: feet[0] ? getComputedStyle(feet[0].querySelector('[data-testid="feedback-up"] path')).fill : '',
      lastIsLast: !!last && last.classList.contains('is-last'),
      lastThumbs: last ? [...last.querySelectorAll('.fb-thumb')].map((b) => op(b)) : [],
    };
  });
  if (r.feet !== 2) throw new Error(`cần 2 dòng chân câu trả lời, thấy ${r.feet}`);
  if (JSON.stringify(r.firstOn) !== '["feedback-up"]') throw new Error(`câu đầu phải hiện 👍 đã chọn: ${JSON.stringify(r.firstOn)}`);
  if (r.firstUp !== 1) throw new Error(`👍 đã chọn phải luôn hiện (opacity ${r.firstUp})`);
  if (!r.firstFilled || r.firstFilled === 'none') throw new Error(`👍 đã chọn phải tô đặc (fill ${r.firstFilled})`);
  if (!r.lastIsLast || r.lastThumbs.length !== 2 || r.lastThumbs.some((o) => o !== 1)) throw new Error(`câu cuối phải luôn hiện 👍 và 👎: ${JSON.stringify(r)}`);

  await p.evaluate(() => (window.__ND_LOG__ = []));
  await p.click('.turn-footer.is-last [data-testid="feedback-down"]');
  await wait(150);
  const f = await p.evaluate(() => {
    const form = document.querySelector('[data-testid="feedback-form"]');
    return {
      sent: (window.__ND_LOG__ || []).filter((m) => m.type === 'message_feedback'),
      chips: form ? [...form.querySelectorAll('.fb-chip')].map((b) => b.textContent.trim()) : [],
      input: !!(form && form.querySelector('.fb-input')),
      disabled: !!(form && form.querySelector('button[type="submit"]') && form.querySelector('button[type="submit"]').disabled),
    };
  });
  if (f.sent.length !== 1 || f.sent[0].id !== 'a_f2' || f.sent[0].thumb !== 'down') throw new Error(`chạm 👎 phải gửi đúng một message_feedback {a_f2, down}: ${JSON.stringify(f.sent)}`);
  if (f.chips.length !== 5 || !f.input) throw new Error(`ô góp ý sau 👎 phải có 5 lý do và ô chữ: ${JSON.stringify(f)}`);
  if (!f.disabled) throw new Error('chưa chọn lý do, chưa gõ gì thì nút Gửi phải mờ');

  const chips = await p.$$('[data-testid="feedback-form"] .fb-chip');
  await chips[0].click();
  await p.type('[data-testid="feedback-form"] .fb-input', 'Giá gói sai');
  await wait(120);
  const g = await p.evaluate(() => {
    const tl = document.querySelector('.timeline');
    const btn = document.querySelector('[data-testid="feedback-form"] button[type="submit"]');
    return {
      on: document.querySelectorAll('[data-testid="feedback-form"] .fb-chip.is-on').length,
      disabled: !btn || btn.disabled,
      overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      width: document.querySelector('.app').clientWidth,
    };
  });
  if (g.on !== 1 || g.disabled) throw new Error(`chọn lý do + gõ chữ thì nút Gửi phải bấm được: ${JSON.stringify(g)}`);
  if (g.overflowX > 1) throw new Error(`tràn ngang ${g.overflowX}px ở bề ngang ${g.width}px`);
  if (!submit) return;

  await p.click('[data-testid="feedback-form"] button[type="submit"]');
  await wait(150);
  const d = await p.evaluate(() => ({
    detail: (window.__ND_LOG__ || []).filter((m) => m.type === 'message_feedback_detail'),
    thanks: (document.querySelector('[data-testid="feedback-sent"]') || {}).textContent || '',
  }));
  if (d.detail.length !== 1 || d.detail[0].id !== 'a_f2' || d.detail[0].reason !== 'wrong' || d.detail[0].text !== 'Giá gói sai') throw new Error(`Gửi phải gửi đúng một message_feedback_detail: ${JSON.stringify(d.detail)}`);
  if (!d.thanks) throw new Error('gửi xong phải hiện lời cảm ơn');
}

/** (0.7.24) Cài đặt bản trình duyệt: mục «Góp ý và đánh giá» có nút tới trang đánh giá trên Chrome Web Store, bấm gửi đúng một rating_rate. */
async function assertSettingsFeedback(p) {
  const has = await p.evaluate(() => {
    const s = document.querySelector('[data-testid="settings-feedback"]');
    if (s) s.scrollIntoView({ block: 'center' });
    return s ? { title: s.querySelector('.set-title').textContent, btn: s.querySelector('.btn').textContent.trim() } : null;
  });
  if (!has) throw new Error('không thấy mục «Góp ý và đánh giá» trong Cài đặt của bản trình duyệt');
  if (!/Chrome Web Store/.test(has.btn)) throw new Error(`nút phải nói tới Chrome Web Store: ${JSON.stringify(has)}`);
  await p.evaluate(() => (window.__ND_LOG__ = []));
  await p.click('[data-testid="settings-feedback"] .btn');
  await wait(120);
  const sent = await p.evaluate(() => (window.__ND_LOG__ || []).map((m) => m.type));
  if (sent.filter((t) => t === 'rating_rate').length !== 1) throw new Error(`bấm phải gửi đúng một rating_rate: ${JSON.stringify(sent)}`);
}

/**
 * (0.7.9) Khối hạn mức trong thẻ «Mô hình Locaith» của Cài đặt: đúng số thanh, mỗi thanh có role=progressbar và giá trị, chữ cần có, màu thanh theo mức
 * (≥80 % cam, 100 % đỏ), nút nâng cấp / mua gói có hay không theo gói và bấm gửi ĐÚNG MỘT open_external; không có số tiền; không tràn ngang.
 */
async function assertUsage(p, want) {
  const r = await p.evaluate(() => {
    const u = document.querySelector('[data-testid="locaith-usage"]');
    if (!u) return { missing: true };
    const bars = [...u.querySelectorAll('.lcu-bar')];
    const root = document.querySelector('.app');
    window.__ND_LOG__ = [];
    return {
      text: u.textContent || '',
      bars: bars.length,
      ariaOk: bars.every((b) => b.getAttribute('role') === 'progressbar' && b.getAttribute('aria-valuenow') !== null),
      full: u.querySelectorAll('.lcu-fill.is-full').length,
      high: u.querySelectorAll('.lcu-fill.is-high').length,
      upgrade: !!u.querySelector('.lcu-up'),
      overflowX: root ? root.scrollWidth - root.clientWidth : 0,
    };
  });
  if (r.missing) throw new Error('không thấy khối hạn mức [data-testid=locaith-usage]');
  if (r.bars !== want.bars || !r.ariaOk) throw new Error(`số thanh / aria sai: ${JSON.stringify(r)}`);
  for (const t of want.texts) if (!r.text.includes(t)) throw new Error(`thiếu chữ «${t}» trong khối hạn mức: ${r.text}`);
  if (/\$|usd|dollar/i.test(r.text)) throw new Error(`khối hạn mức không được có số tiền: ${r.text}`);
  if (want.full !== undefined && r.full !== want.full) throw new Error(`số thanh đỏ (hết) phải là ${want.full}: ${JSON.stringify(r)}`);
  if (want.high !== undefined && r.high !== want.high) throw new Error(`số thanh cam (≥80 %) phải là ${want.high}: ${JSON.stringify(r)}`);
  if (r.upgrade !== want.upgrade) throw new Error(`nút nâng cấp / mua gói: cần ${want.upgrade}, thấy ${r.upgrade}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
  if (want.upgrade) {
    await p.click('.lcu-up');
    await wait(150);
    const sent = await p.evaluate(() => (window.__ND_LOG__ || []).filter((m) => m.type === 'open_external').map((m) => m.url));
    if (sent.length !== 1 || sent[0] !== 'https://locaith.ai/#upgrade') throw new Error(`bấm nút phải gửi đúng một open_external tới https://locaith.ai/#upgrade: ${JSON.stringify(sent)}`);
  }
}

/**
 * (0.7.10) Thẻ «Tài khoản Locaith (tuỳ chọn)» của bản Chrome / Edge: KHÔNG có màn đăng nhập chặn (đăng nhập tuỳ chọn), thẻ có trạng thái đúng, ô dán mã là ô mật khẩu,
 * nút «Kết nối» chỉ bật khi đã có chữ, lỗi hiện đúng chỗ, và dán mã thì host nhận đúng MỘT account_enter_code mang mã đó.
 */
async function assertConnect(p, want) {
  const r = await p.evaluate(() => {
    const c = document.querySelector('[data-testid="account-connect"]');
    const root = document.querySelector('.app');
    return {
      gate: !!document.querySelector('.screen-account, .acct-gate'),
      card: !!c,
      state: c ? c.getAttribute('data-state') : '',
      text: c ? c.textContent || '' : '',
      input: c ? { type: (c.querySelector('input') || {}).type, ac: (c.querySelector('input') || {}).autocomplete, disabled: !!(c.querySelector('input') || {}).disabled } : null,
      connectDisabled: c ? !!(c.querySelector('.field-row .btn') || {}).disabled : null,
      alerts: c ? [...c.querySelectorAll('[role="alert"]')].map((e) => e.textContent.trim()) : [],
      statuses: c ? [...c.querySelectorAll('[role="status"]')].map((e) => e.textContent.trim()) : [],
      providerCards: [...document.querySelectorAll('.prov-card .prov-label')].map((e) => e.textContent.trim()),
      overflowX: root ? root.scrollWidth - root.clientWidth : 0,
      accountCard: !!document.querySelector('.acct-set .acct-user'),
    };
  });
  if (r.gate) throw new Error('đăng nhập là TUỲ CHỌN ở bản trình duyệt: không được hiện màn đăng nhập chặn');
  if (want.card === false) {
    if (r.card) throw new Error('đã kết nối thì không còn thẻ dán mã');
    return r;
  }
  if (!r.card) throw new Error('không thấy thẻ [data-testid=account-connect]');
  if (r.state !== want.state) throw new Error(`trạng thái thẻ cần «${want.state}», thấy «${r.state}»`);
  for (const t of want.texts ?? []) if (!r.text.includes(t)) throw new Error(`thiếu chữ «${t}» trong thẻ: ${r.text}`);
  if (!r.input || r.input.type !== 'password' || r.input.ac !== 'off') throw new Error(`ô dán mã phải là ô mật khẩu autocomplete=off: ${JSON.stringify(r.input)}`);
  if (r.providerCards.some((x) => /Locaith/.test(x))) throw new Error(`Locaith dùng tài khoản — không được có thẻ nhập khoá API: ${JSON.stringify(r.providerCards)}`);
  if (want.error) {
    if (!r.alerts.some((a) => a.includes(want.error))) throw new Error(`thiếu lỗi «${want.error}»: ${JSON.stringify(r.alerts)}`);
  } else if (r.alerts.length) throw new Error(`không được có lỗi: ${JSON.stringify(r.alerts)}`);
  if (want.banner && !r.statuses.some((a) => a.includes(want.banner))) throw new Error(`thiếu dải «${want.banner}»: ${JSON.stringify(r.statuses)}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
  if (!want.type) return r;
  if (!r.connectDisabled) throw new Error('chưa có chữ trong ô thì nút «Kết nối» phải tắt');
  await p.type('[data-testid="account-connect"] input', want.type);
  await wait(60);
  const after = await p.evaluate(() => ({ disabled: !!document.querySelector('[data-testid="account-connect"] .field-row .btn').disabled, value: document.querySelector('[data-testid="account-connect"] input').value }));
  if (after.disabled) throw new Error('có chữ trong ô rồi mà nút «Kết nối» vẫn tắt');
  await p.evaluate(() => (window.__ND_LOG__ = []));
  await p.click('[data-testid="account-connect"] .field-row .btn');
  await wait(120);
  const sent = await p.evaluate(() => (window.__ND_LOG__ || []).filter((m) => m.type === 'account_enter_code'));
  if (sent.length !== 1 || sent[0].code !== want.type) throw new Error(`bấm «Kết nối» phải gửi đúng một account_enter_code mang mã đã dán: ${JSON.stringify(sent)}`);
  return r;
}

/** (0.7.10) Màn chào của bản trình duyệt khi chưa có khoá nào: có lời mời kết nối tài khoản Locaith (tuỳ chọn); có khoá rồi thì không có. */
async function assertBrowserWelcome(p, want) {
  const r = await p.evaluate(() => {
    const c = document.querySelector('[data-testid="welcome-account"]');
    const s = document.querySelector('.welcome .suggest');
    const root = document.querySelector('.app');
    const tl = document.querySelector('.timeline');
    return {
      timeline: tl ? { top: tl.scrollTop, over: tl.scrollHeight - tl.clientHeight } : null,
      callout: !!c,
      text: c ? c.textContent || '' : '',
      cta: c ? [...c.querySelectorAll('.btn')].map((b) => b.textContent.trim()) : [],
      suggest: !!s,
      calloutFirst: c && s ? !!(c.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
      overflowX: root ? root.scrollWidth - root.clientWidth : 0,
    };
  });
  if (r.callout !== want.callout) throw new Error(`lời mời kết nối Locaith: cần ${want.callout}, thấy ${r.callout}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
  if (!want.callout) return;
  // (0.7.11) Như bản cài thật: chế độ demo được tính là «có khoá» nên câu gợi ý có mặt, và lời mời phải đứng TRƯỚC chúng
  if (!r.suggest) throw new Error('màn chào phải có câu gợi ý (chế độ demo luôn được tính là có khoá) — cảnh harness chưa giống bản cài thật');
  if (r.calloutFirst !== true) throw new Error('lời mời kết nối Locaith phải đứng trước các câu gợi ý');
  // (0.7.11) Màn chào dài hơn khung (khung thấp / nhiều thẻ) phải mở ở ĐẦU trang, không bị cuộn xuống đáy như một cuộc trò chuyện đang chạy
  if (want.top) {
    if (!r.timeline || r.timeline.over < 40) throw new Error(`cảnh phải dài hơn khung để kiểm việc mở ở đầu trang: ${JSON.stringify(r.timeline)}`);
    if (r.timeline.top !== 0) throw new Error(`màn chào dài hơn khung phải mở ở ĐẦU trang, thấy scrollTop=${r.timeline.top}`);
  }
  for (const t of want.texts ?? []) if (!r.text.includes(t)) throw new Error(`thiếu chữ «${t}»: ${r.text}`);
  if (!want.click) return;
  await p.evaluate(() => (window.__ND_LOG__ = []));
  await p.click('[data-testid="welcome-account"] .btn');
  await wait(150);
  const sent = await p.evaluate(() => (window.__ND_LOG__ || []).map((m) => m.type));
  if (!sent.includes('account_sign_in')) throw new Error(`bấm lời mời phải gửi account_sign_in: ${JSON.stringify(sent)}`);
  const settings = await p.evaluate(() => !!document.querySelector('.screen-settings'));
  if (!settings) throw new Error('bấm lời mời phải mở Cài đặt (thẻ kết nối nằm ở đầu trang)');
}

/** (0.7.10) Bộ chọn model của bản trình duyệt khi chưa kết nối: nhóm Locaith có «Đăng nhập…» và «Cần tài khoản Locaith», KHÔNG có «Thêm khóa…». */
async function assertPickerSignedOut(p) {
  await p.click('.picker-model');
  await wait(200);
  const r = await p.evaluate(() => {
    const g = [...document.querySelectorAll('.model-group')].find((x) => /Locaith/.test(x.querySelector('.model-group-name')?.textContent || ''));
    return g
      ? { found: true, link: (g.querySelector('.link-btn') || {}).textContent || '', nokey: (g.querySelector('.model-nokey') || {}).textContent || '', logo: !!g.querySelector('.model-group-head svg, .model-group-head img'), models: [...g.querySelectorAll('.model-name')].map((e) => e.textContent) }
      : { found: false };
  });
  if (!r.found) throw new Error('không thấy nhóm Locaith trong bộ chọn model');
  if (!/Đăng nhập|Sign in/.test(r.link) || /khóa|key/i.test(r.link)) throw new Error(`nhóm Locaith chưa kết nối phải mời «Đăng nhập…», không «Thêm khóa…»: ${JSON.stringify(r)}`);
  if (!/tài khoản Locaith|Locaith account/.test(r.nokey)) throw new Error(`dòng chú thích phải nói cần tài khoản Locaith: ${JSON.stringify(r)}`);
  if (!r.logo) throw new Error('mô hình Locaith luôn có logo (quy ước): nhóm Locaith thiếu logo');
  // Như mọi nhà cung cấp chưa có khoá: không liệt kê model để chọn, nhưng dòng chú thích nói rõ bên trong có gì.
  // (0.7.43) từ 16/12/2026 là Locaith-v5.1-flash / Locaith-v5.1-SI (kiểm cũ còn đòi tên v5 nên báo lỗi oan)
  if (!/Locaith-v5\.1-flash/.test(r.nokey) || !/Locaith-v5\.1-SI/.test(r.nokey)) throw new Error(`dòng chú thích phải nêu hai model Locaith-v5.1: ${JSON.stringify(r)}`);
  if (r.models.length) throw new Error(`chưa kết nối thì không liệt kê model để chọn: ${JSON.stringify(r.models)}`);
}

async function assertCcCollapsed(p) {
  const r = await p.evaluate(() => {
    const q = (s) => [...document.querySelectorAll(s)];
    const tl = document.querySelector('.timeline');
    // dòng nhóm cấp lượt: «quá trình» của lượt đã xong (work-sum), cụm gộp (run-group) hoặc một dòng tóm tắt lẻ (par-sum) của lượt đang chạy
    const heads = q('.turn-assistant > .act.work-sum .cc-head, .turn-assistant > .run-group > .cc-head, .turn-assistant > .act > .par-sum > .cc-head');
    return {
      heads: heads.map((h) => ({ text: h.querySelector('.cc-line').textContent.trim(), dot: [...h.querySelector('.cc-dot').classList].find((c) => c.startsWith('is-')), sub: (h.querySelector('.cc-sub') || {}).textContent || '' })),
      agents: q('.par-agent').map((e) => ({ title: e.querySelector('.par-agent-title').textContent, stats: e.querySelector('.par-agent-stats').textContent, h: Math.round(e.getBoundingClientRect().height) })),
      compact: q('.cc-compact-head').map((e) => e.textContent.trim()),
      days: q('.cc-day-label').map((e) => e.textContent),
      stamps: q('.cc-stamp').map((e) => e.textContent),
      clock: (document.querySelector('.cc-clock-text') || {}).textContent || '',
      placeholder: (document.querySelector('.composer-input') || {}).placeholder || '',
      browser: /platform=browser/.test(location.search),
      icons: q('.act-row .act-icon svg').length,
      overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      width: document.querySelector('.app').clientWidth,
    };
  });
  if (r.heads.length !== 4) throw new Error(`cần 4 dòng nhóm, thấy ${r.heads.length}: ${JSON.stringify(r.heads)}`);
  const [g22, g54, g36, gLive] = r.heads;
  // (0.7.43) dòng nhóm kể theo loại việc: tổng các loại = số lệnh của nhóm
  if (callsIn(g22.text) !== 22 || !/(Chạy|Ran) 2 /.test(g22.text) || g22.dot !== 'is-ok') throw new Error(`nhóm 1 phải kể 22 lệnh («Chạy 2 lệnh, …») chấm xanh: ${JSON.stringify(g22)}`);
  if (callsIn(g54.text) !== 54 || !/ · 2 (lỗi|failed)/.test(g54.text) || g54.dot !== 'is-fail') throw new Error(`nhóm 2 phải kể 54 lệnh « · 2 lỗi» chấm đỏ: ${JSON.stringify(g54)}`);
  if (callsIn(g36.text) !== 36 || !/(sửa|edited) 3 /.test(g36.text) || !/ · 2 (lỗi|failed)/.test(g36.text) || g36.dot !== 'is-fail') throw new Error(`nhóm 3 phải kể 36 lệnh có «sửa 3 tệp» « · 2 lỗi» chấm đỏ: ${JSON.stringify(g36)}`);
  if (!/^(Đang chạy|Running) (Lệnh|Bash)/.test(gLive.text) || callsIn(gLive.text) !== 10 || gLive.dot !== 'is-live') throw new Error(`nhóm đang chạy sai: ${JSON.stringify(gLive)}`);
  if (!/(Chạy nền|Run in background)/.test(gLive.sub)) throw new Error(`thiếu dòng phụ «Chạy nền»: ${JSON.stringify(gLive)}`);
  if (r.agents.length !== 1 || !/654,9k|654\.9k/.test(r.agents[0].stats) || !/249/.test(r.agents[0].stats) || !/39( phút|m)/.test(r.agents[0].stats)) throw new Error(`dòng agent sai: ${JSON.stringify(r.agents)}`);
  if (r.agents[0].h > 60) throw new Error(`dòng agent cao hơn hai dòng chữ: ${r.agents[0].h}`);
  if (r.compact.length !== 1 || !/968k/.test(r.compact[0])) throw new Error(`dòng nén sai: ${JSON.stringify(r.compact)}`);
  if (r.days.length !== 1) throw new Error(`cần đúng 1 đường ngăn ngày: ${JSON.stringify(r.days)}`);
  if (r.stamps.length < 5) throw new Error(`thiếu dấu giờ: ${JSON.stringify(r.stamps)}`);
  if (!/^\d+[smh]/.test(r.clock)) throw new Error(`chip đồng hồ không hiện: ${JSON.stringify(r.clock)}`);
  // Bản Chrome chưa có hàng chờ tin nhắn → placeholder «đang làm việc» như cũ; VS Code → «Xếp hàng tin nhắn khác…».
  if (!r.browser && !/(Xếp hàng|Queue)/.test(r.placeholder)) throw new Error(`placeholder phải nói xếp hàng: ${r.placeholder}`);
  if (r.icons !== 0) throw new Error(`dòng thời gian gập không được có biểu tượng SVG ở cột chấm: ${r.icons}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px ở bề ngang ${r.width}px`);
}

/**
 * (0.7.25) «Khi bị 1 lỗi đỏ là tất cả màu đều bị đỏ» — lỗi người dùng báo. Mở HẾT các nhóm gập, duyệt MỌI phần tử trong dòng thời gian, tính màu thật
 * (chữ, nền, viền, bóng) và liệt kê những cái đang ĐỎ. Cảnh `cc-mixed-fail` có đúng MỘT lệnh test lỗi + MỘT lần sửa tệp lỗi giữa 9 lệnh thành công,
 * nên chỉ được đỏ: chấm/biểu tượng/tên/khung của đúng hai dòng lỗi đó, con số «N lỗi» trên dòng nhóm và chấm của nhóm có lỗi. Mọi thứ khác — tên lệnh, đường dẫn,
 * mô tả, đầu ra, các dòng thành công, chữ «Output»/«IN»/«OUT» của lệnh thành công, các nhóm không có lỗi — phải giữ màu thường.
 */
/** Mở HẾT các nhóm gập (lặp vì mở nhóm ngoài mới lộ nhóm trong). */
async function openAllCcGroups(p) {
  for (let round = 0; round < 4; round++) {
    const closed = await p.$$('.cc-head[aria-expanded="false"]');
    if (!closed.length) break;
    for (const b of closed) await b.click().catch(() => undefined);
    await wait(200);
  }
}

async function assertOnlyFailRed(p) {
  await openAllCcGroups(p);
  const r = await p.evaluate(() => {
    const parse = (c) => {
      const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)/.exec(c || '');
      return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
    };
    // «đỏ» = kênh đỏ vượt xa hai kênh còn lại; màu xám/trắng/xanh/vàng không tính. Bắt cả màu pha (color-mix) nghiêng về đỏ.
    const isRed = (c) => {
      const x = parse(c);
      return !!x && x.a > 0.04 && x.r >= 120 && x.r - Math.max(x.g, x.b) >= 48;
    };
    const tl = document.querySelector('.timeline');
    const describe = (e) => {
      const cls = [...e.classList].slice(0, 4).join('.');
      const txt = (e.childElementCount === 0 ? e.textContent : '').trim().slice(0, 28);
      return `${e.tagName.toLowerCase()}${cls ? '.' + cls : ''}${txt ? ` «${txt}»` : ''}`;
    };
    const red = [];
    for (const e of tl.querySelectorAll('*')) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const hasText = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const why = [];
      if (hasText && isRed(cs.color)) why.push('chữ');
      if (isRed(cs.backgroundColor)) why.push('nền');
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== 'none' && isRed(cs[`border${side}Color`])) why.push(`viền-${side.toLowerCase()}`);
      if (cs.boxShadow !== 'none' && /rgba?\([^)]*\)/.test(cs.boxShadow) && isRed((/rgba?\([^)]*\)/.exec(cs.boxShadow) || [])[0])) why.push('bóng');
      if (e instanceof SVGElement && isRed(cs.fill) && cs.fill !== 'none') why.push('fill');
      if (e instanceof SVGElement && isRed(cs.stroke) && cs.stroke !== 'none') why.push('stroke');
      if (!why.length) continue;
      // DANH SÁCH CHO PHÉP ĐỎ — theo CHÍNH phần tử, không theo «tổ tiên có lớp lỗi» (cách cũ cho cả khối đỏ theo là đúng cái lỗi cần bắt):
      //  1) bên trong ĐÚNG dòng công cụ lỗi (lá, không chứa dòng khác): chấm, tên lệnh, «Lỗi», đầu ra lỗi;
      //  2) dấu hiệu lỗi ở ĐẦU NHÓM: chấm `.cc-dot.is-fail` và con số «N lỗi» (`.tool-state.tone-danger`, `.work-part.is-fail`, `.cc-fail`);
      //  3) màu NGỮ NGHĨA của diff: dòng/số bị xoá (`−3`, dấu `−`) luôn đỏ vì là dòng đã xoá — không liên quan lỗi.
      const failLeaf = e.closest('.cc-tool.state-error');
      const failBit = e.matches('.cc-dot.is-fail, .tool-state.tone-danger, .work-part.is-fail, .cc-fail') || !!e.closest('.tool-state.tone-danger, .work-part.is-fail, .cc-fail');
      const diffSemantic = !!e.closest('[class*="diff"]');
      const group = e.closest('.cc-group, .task-group, .tool-group, .work-row, .run-group');
      red.push({ el: describe(e), why: why.join('+'), allowed: !!failLeaf || failBit || diffSemantic, kind: failLeaf ? 'dòng lỗi' : failBit ? 'đầu nhóm' : diffSemantic ? 'diff' : '—', path: group ? describe(group) : '(ngoài nhóm)' });
    }
    const allRows = tl.querySelectorAll('.cc-tool').length;
    const failLeaves = tl.querySelectorAll('.cc-tool.state-error').length;
    const failGroups = tl.querySelectorAll('.has-fail').length;
    const taskGroups = tl.querySelectorAll('.task-group').length;
    return { red, allRows, failLeaves, failGroups, taskGroups };
  });
  // Cảnh phải thật sự có cả dòng thành công lẫn dòng lỗi lẫn nhóm có lỗi, nếu không phép thử vô nghĩa.
  if (r.allRows < 12) throw new Error(`cảnh phải có ≥ 12 dòng công cụ để thử «một lỗi giữa nhiều thành công», thấy ${r.allRows}`);
  if (r.failLeaves < 2) throw new Error(`cảnh phải có ≥ 2 dòng lỗi thật, thấy ${r.failLeaves}`);
  if (r.failGroups < 1) throw new Error('cảnh phải có ít nhất một nhóm mang cờ has-fail (nơi lỗi từng lan màu), thấy 0');
  if (r.taskGroups < 1) throw new Error('cảnh phải có khối «Việc» (task-group) — nơi lỗi đỏ từng lan ra toàn khối');
  const stray = r.red.filter((x) => !x.allowed);
  if (stray.length) {
    const sample = stray.slice(0, 10).map((x) => `${x.el} [${x.why}] trong ${x.path}`).join('\n      ');
    throw new Error(`${stray.length} phần tử bị ĐỎ dù không thuộc dòng lỗi (một lỗi không được kéo cả khối sang đỏ):\n      ${sample}`);
  }
  // Chiều ngược lại: dấu hiệu lỗi PHẢI còn đỏ (chấm nhóm, con số «N lỗi», dòng lỗi) — sửa quá tay làm mất cảnh báo cũng là lỗi.
  const bits = r.red.filter((x) => x.kind === 'dòng lỗi').length;
  const heads = r.red.filter((x) => x.kind === 'đầu nhóm').length;
  if (bits === 0) throw new Error('dòng LỖI không hiện đỏ chút nào — dấu hiệu lỗi bị mất');
  if (heads === 0) throw new Error('đầu nhóm có lỗi không còn chấm/«N lỗi» đỏ — dấu hiệu lỗi ở nhóm bị mất');
}

/**
 * (0.7.7) Dòng công cụ có URL/chuỗi rất dài không dấu cách (Chrome: địa chỉ sau chuyển hướng ở chữ phụ bên phải, đối số `url` ở mô tả): chữ phụ KHÔNG được
 * đè lên tên hành động hay tràn ra ngoài khung, mọi dòng giữ trong một hàng ngang, và không có thanh cuộn ngang. Lỗi người dùng báo 10/11.
 */
async function assertNoRowOverlap(p) {
  // Mở hết các nhóm gập để dòng «Trang» hiện ra.
  for (const b of await p.$$('.cc-head[aria-expanded="false"], button.tool-head[aria-expanded="false"].cc-head')) await b.click().catch(() => undefined);
  await wait(250);
  const r = await p.evaluate(() => {
    const rect = (e) => (e ? e.getBoundingClientRect() : null);
    const tl = document.querySelector('.timeline');
    const app = document.querySelector('.app');
    const rows = [...document.querySelectorAll('.cc-tool')];
    const bad = [];
    for (const row of rows) {
      const line = row.querySelector('.tool-line');
      const lr = rect(line);
      const action = rect(row.querySelector('.cc-action'));
      const desc = rect(row.querySelector('.cc-desc'));
      const meta = rect(row.querySelector('.tool-meta-text'));
      const name = (row.querySelector('.cc-action') || {}).textContent;
      const hit = (a, b) => a && b && a.width > 0 && b.width > 0 && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      if (hit(action, meta)) bad.push(`${name}: chữ phụ đè lên tên hành động`);
      if (hit(desc, meta)) bad.push(`${name}: chữ phụ đè lên mô tả`);
      if (lr && meta && meta.right > lr.right + 1) bad.push(`${name}: chữ phụ tràn phải ${Math.round(meta.right - lr.right)}px`);
      if (lr && meta && meta.left < lr.left - 1) bad.push(`${name}: chữ phụ tràn trái ${Math.round(lr.left - meta.left)}px`);
      if (lr && desc && desc.right > lr.right + 1) bad.push(`${name}: mô tả tràn phải ${Math.round(desc.right - lr.right)}px`);
    }
    return { rows: rows.length, bad, overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1, width: app ? app.clientWidth : 0 };
  });
  if (r.rows < 5) throw new Error(`thiếu dòng công cụ (thấy ${r.rows}) — nhóm gập chưa mở?`);
  if (r.bad.length) throw new Error(`dòng công cụ đè/tràn ở bề ngang ${r.width}px: ${JSON.stringify(r.bad.slice(0, 6))}`);
  if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px ở bề ngang ${r.width}px`);
}

/**
 * (0.7.7) Bảng agent (hộp «Agents in this turn»): bấm chip → hộp mở GIỮA màn hình, nằm trọn trong khung nhìn và ĐỨNG YÊN (trước đây animation nd-rise ghi đè transform → hộp bay từ góc);
 * không tràn ngang; mỗi dòng agent một hàng (chữ dài co «…»); tổng «chạy · chờ · xong · lỗi» khớp số đếm; nhiều agent thì gập «+N đã xong»; bộ lọc hoạt động; không vạch dọc;
 * rời chuột KHÔNG tự đóng (đang đọc bảng cao), Esc mới đóng.
 */
function assertAgentBoard({ expectFold = true, expectLimit = false, small = false } = {}) {
  return async (p) => {
    await p.click('.agent-chip .picker-btn');
    await wait(450);
    const rectOf = () => p.evaluate(() => {
      const e = document.querySelector('.agent-pop');
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: window.innerWidth, h: window.innerHeight, sw: e.scrollWidth, cw: e.clientWidth };
    });
    const a = await rectOf();
    if (!a) throw new Error('hộp agent không mở');
    await wait(400);
    const b = await rectOf();
    if (a.l !== b.l || a.t !== b.t) throw new Error(`hộp agent không đứng yên: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
    if (b.l < 0 || b.t < 0 || b.r > b.w + 1 || b.b > b.h + 1) throw new Error(`hộp agent tràn khỏi khung nhìn: ${JSON.stringify(b)}`);
    if (b.sw > b.cw + 1) throw new Error(`hộp agent tràn ngang: scrollWidth ${b.sw} > ${b.cw}`);
    const info = await p.evaluate(() => {
      const q = (s) => [...document.querySelectorAll(s)];
      const rows = q('.ab-row-main');
      return {
        rows: rows.length,
        // khung hẹp (≤ 540 px): số liệu xuống dòng thứ hai nên một dòng agent cao tới hai hàng chữ; khung rộng: đúng một hàng
        tall: rows.filter((e) => e.getBoundingClientRect().height > (window.innerWidth <= 540 ? 72 : 40)).length,
        wide: rows.filter((e) => e.scrollWidth > e.clientWidth + 1).length,
        sum: (document.querySelector('.ab-sum') || {}).textContent || '',
        more: q('.ab-more').map((e) => e.textContent.trim()),
        limit: (document.querySelector('.ab-limit') || {}).textContent || '',
        chips: q('.ab-chip').map((e) => e.textContent.trim()),
        phases: q('.ab-group-head').map((e) => e.textContent.trim()),
        meter: q('.ab-seg').length,
        dots: q('.ab-dot').map((e) => e.getAttribute('data-state')),
        rails: q('.agent-pop *').filter((e) => { const c = getComputedStyle(e); return parseFloat(c.borderLeftWidth) > 0 && c.borderLeftStyle !== 'none' && parseFloat(c.borderTopWidth) === 0 && parseFloat(c.borderBottomWidth) === 0; }).map((e) => String(e.className)),
        hardcoded: /Locaith-v5-flash · điều phối/.test((document.querySelector('.agent-pop') || {}).textContent || ''),
      };
    });
    if (info.rows < 1) throw new Error('bảng agent không có dòng nào');
    if (info.tall > 0) throw new Error(`${info.tall} dòng agent cao hơn một hàng (chữ dài không co lại)`);
    if (info.wide > 0) throw new Error(`${info.wide} dòng agent tràn ngang`);
    if (!/(chạy|running)/.test(info.sum) && !small) throw new Error(`dòng tổng thiếu «chạy»: ${info.sum}`);
    if (info.chips.length !== 4) throw new Error(`cần 4 nút lọc: ${JSON.stringify(info.chips)}`);
    if (info.meter < 1) throw new Error('thiếu thanh tiến độ');
    if (info.rails.length) throw new Error(`còn vạch dọc trong bảng agent: ${JSON.stringify(info.rails)}`);
    if (expectFold && !info.more.some((m) => /\+\d+/.test(m))) throw new Error(`nhiều agent mà không gập «+N đã xong»: ${JSON.stringify(info.more)}`);
    if (expectLimit && !/(500|5M|5\.000|5,0)/.test(info.limit) && !/(bỏ qua|skipped)/.test(info.limit)) throw new Error(`thiếu dải «chạm giới hạn»: ${info.limit}`);
    if (!expectLimit && info.limit) throw new Error(`không chạm giới hạn mà vẫn hiện dải cảnh báo: ${info.limit}`);
    // Bộ lọc «Lỗi»: chỉ còn dòng lỗi (nếu có).
    if (!small) {
      const filt = await p.$$('.ab-chip');
      await filt[2].click();
      await wait(120);
      const errOnly = await p.evaluate(() => [...document.querySelectorAll('.ab-dot')].map((e) => e.getAttribute('data-state')));
      if (errOnly.some((s) => s !== 'error' && s !== 'stopped')) throw new Error(`bộ lọc «Lỗi» còn dòng khác: ${JSON.stringify(errOnly)}`);
      await filt[0].click();
      await wait(120);
    }
    // Rời chuột KHÔNG làm hộp đóng; Esc đóng.
    await p.mouse.move(2, 2);
    await wait(600);
    if (!(await rectOf())) throw new Error('hộp agent tự đóng khi rời chuột');
    await p.keyboard.press('Escape');
    await wait(150);
    if (await rectOf()) throw new Error('Esc không đóng hộp agent');
    // Mở lại để ảnh chụp thấy bảng.
    await p.click('.agent-chip .picker-btn');
    await wait(400);
  };
}

/** Nhãn đang chạy cuối lượt: từ khoá đậm + logo Lo, không dấu «…». */
async function assertCcWorking(p) {
  const r = await p.evaluate(() => {
    const w = document.querySelector('.cc-working');
    return { label: w ? w.querySelector('.cc-working-label').textContent : null, logo: !!(w && w.querySelector('.lo-spin')), weight: w ? getComputedStyle(w.querySelector('.cc-working-label')).fontWeight : '' };
  });
  if (!r.label || /…/.test(r.label) || !r.logo || Number(r.weight) < 600) throw new Error(`nhãn đang chạy sai: ${JSON.stringify(r)}`);
}

/**
 * (0.7.3) Từ trạng thái GÕ TỪNG CHỮ RA ở dòng đang chạy. Kiểm DOM thật:
 *  - bản ẩn (.tw-ghost) giữ chỗ bằng từ đầy đủ; chữ đang gõ (.tw-live) luôn là TIỀN TỐ của từ đó và aria-hidden; nhãn gốc nằm trong .sr-only và KHÔNG đổi;
 *  - trong lúc gõ một từ, vị trí chữ «~token · giây» bên phải và bề ngang nhãn KHÔNG nhảy; không tràn ngang; có con trỏ.
 * Chờ tới khi từ đầu qua đi và từ thứ hai vừa bắt đầu gõ rồi lấy mẫu liên tiếp.
 */
function assertTyped({ en = false } = {}) {
  const base = en ? 'Working' : 'Đang xử lý';
  return async (p) => {
    const read = () =>
      p.evaluate(() => {
        const w = document.querySelector('.cc-working');
        const l = w && w.querySelector('.cc-working-label.tw');
        const live = l && l.querySelector('.tw-live');
        const stat = w && w.querySelector('.work-stat');
        const tl = document.querySelector('.timeline');
        return {
          has: !!l,
          ghost: l && l.querySelector('.tw-ghost') ? l.querySelector('.tw-ghost').textContent : '',
          live: live ? (live.textContent || '') : '',
          phase: l ? l.getAttribute('data-phase') : '',
          caret: !!(live && live.querySelector('.tw-caret')),
          liveHidden: !!(live && live.getAttribute('aria-hidden') === 'true'),
          sr: l && l.querySelector('.sr-only') ? l.querySelector('.sr-only').textContent : '',
          statLeft: stat ? Math.round(stat.getBoundingClientRect().left * 10) / 10 : null,
          labelW: l ? Math.round(l.getBoundingClientRect().width * 10) / 10 : 0,
          overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
        };
      });
    const first = await read();
    if (!first.has) throw new Error('thiếu .cc-working-label.tw (từ gõ từng chữ) ở dòng chờ');
    if (first.sr !== base) throw new Error('nhãn đọc màn hình phải là nhãn gốc «' + base + '», thấy «' + first.sr + '»');
    if (!first.liveHidden) throw new Error('chữ đang gõ phải aria-hidden (khỏi bị đọc từng chữ)');
    // chờ từ thứ hai bắt đầu gõ (ghost đổi khỏi nhãn gốc, mới có 0–2 chữ)
    let t0 = Date.now();
    for (;;) {
      const r = await read();
      if (r.ghost && r.ghost !== base && r.live.length <= 2) break;
      if (Date.now() - t0 > 9000) throw new Error('không thấy từ thứ hai bắt đầu gõ sau 9 giây: ' + JSON.stringify(r));
      await wait(30);
    }
    const samples = [];
    for (let i = 0; i < 8; i++) {
      samples.push(await read());
      await wait(55);
    }
    const g = samples[0].ghost;
    for (const r of samples) {
      if (r.ghost !== g) break; // sang từ khác: dừng kiểm phần còn lại
      if (!g.normalize('NFC').startsWith(r.live.normalize('NFC'))) throw new Error('chữ đang gõ «' + r.live + '» không phải tiền tố của «' + g + '»');
      if (!r.caret) throw new Error('thiếu con trỏ');
      if (r.sr !== base) throw new Error('nhãn đọc màn hình bị đổi: ' + r.sr);
      if (r.overflowX > 1) throw new Error('tràn ngang ' + r.overflowX + 'px');
    }
    const same = samples.filter((r) => r.ghost === g);
    if (same.length < 4) throw new Error('cần ≥ 4 mẫu trong cùng một từ, có ' + same.length);
    const lefts = same.map((r) => r.statLeft);
    const widths = same.map((r) => r.labelW);
    if (lefts.some((x) => x === null)) throw new Error('chữ «~token · giây» chưa hiện (' + JSON.stringify(lefts) + ')');
    if (Math.max(...lefts) - Math.min(...lefts) > 0.6) throw new Error('chữ bên phải NHẢY khi gõ: ' + JSON.stringify(lefts));
    if (Math.max(...widths) - Math.min(...widths) > 0.6) throw new Error('bề ngang nhãn đổi khi gõ: ' + JSON.stringify(widths));
    if (same[same.length - 1].live.length <= same[0].live.length) throw new Error('chữ không dài thêm trong lúc gõ: ' + same.map((r) => r.live).join(' | '));
  };
}

/** (0.7.3) Chế độ nhẹ / giảm chuyển động: nhãn TĨNH y như cũ — không .tw, không con trỏ, không đổi chữ theo thời gian. */
function assertTypedStatic({ en = false } = {}) {
  const base = en ? 'Working' : 'Đang xử lý';
  return async (p) => {
    const a = await p.evaluate(() => {
      const l = document.querySelector('.cc-working .cc-working-label');
      return { text: l ? l.textContent : null, tw: !!document.querySelector('.cc-working .tw'), caret: !!document.querySelector('.cc-working .tw-caret') };
    });
    await wait(1400);
    const b = await p.evaluate(() => {
      const l = document.querySelector('.cc-working .cc-working-label');
      return l ? l.textContent : null;
    });
    if (a.tw || a.caret) throw new Error('chế độ tĩnh không được có .tw / con trỏ: ' + JSON.stringify(a));
    if (a.text !== base || b !== base) throw new Error('nhãn tĩnh phải là «' + base + '»: ' + JSON.stringify([a.text, b]));
  };
}

/**
 * (0.7.2) Nhân vật chờ ở dòng đang chạy. Kiểm DOM: ô nhân vật đúng 20×20 px, chiều cao dòng chờ KHÔNG phụ thuộc ô (bằng đúng dòng chữ),
 * không tràn ngang. `freezeFrame` (0–5) đóng băng hoạt hoạ ở khung đó (tham số truy vấn `actor=` khoá cảnh; xem LoActor.tsx).
 */
function assertActor(freezeFrame) {
  return async (p) => {
    const r = await p.evaluate(() => {
      const w = document.querySelector('.cc-working');
      const a = w && w.querySelector('.lo-actor');
      const tl = document.querySelector('.timeline');
      const box = a ? a.getBoundingClientRect() : null;
      return {
        has: !!a,
        wh: w ? w.getBoundingClientRect().height : 0,
        lh: w ? w.querySelector('.cc-working-label').getBoundingClientRect().height + parseFloat(getComputedStyle(w).paddingTop) + parseFloat(getComputedStyle(w).paddingBottom) : 0,
        w: box ? Math.round(box.width * 10) / 10 : 0,
        h: box ? Math.round(box.height * 10) / 10 : 0,
        overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
        char: !!(a && a.querySelector('.lo-actor-char')),
        frames: a ? a.querySelectorAll('.lo-fr').length : 0,
      };
    });
    if (!r.has) throw new Error('thiếu .lo-actor ở dòng chờ');
    if (r.w !== 20 || r.h !== 20) throw new Error(`ô nhân vật phải 20×20: ${r.w}×${r.h}`);
    if (Math.abs(r.wh - r.lh) > 0.6) throw new Error(`chiều cao dòng chờ (${r.wh}) khác dòng chữ + đệm (${r.lh}) — ô nhân vật làm đổi chiều cao`);
    if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
    if (r.char && r.frames !== 6) throw new Error(`nhân vật phải có 6 khung: ${r.frames}`);
    if (freezeFrame !== undefined) {
      await p.evaluate((k) => {
        for (const an of document.getAnimations()) {
          an.pause();
          an.currentTime = k * 150 + 75;
        }
      }, freezeFrame);
    }
  };
}

/**
 * (0.7.2) Tờ liên hoàn phóng 4,5×: `mode` = 'frames' → 6 khung của vòng lặp; 'wipe' → chuyển cảnh vào ở 0/20/40/60/80/100%; 'wipe-out' → ra.
 * Mỗi ô là một bản sao của ô thật (cùng CSS) bị đóng băng ở thời điểm cần xem.
 */
function actorSheet(mode) {
  return async (p) => {
    await assertActor()(p);
    await p.evaluate((mode) => {
      const src = document.querySelector('.cc-working .lo-actor');
      const row = document.createElement('div');
      row.id = 'actor-sheet';
      row.style.cssText = 'position:fixed;left:0;right:0;top:80px;z-index:9999;display:flex;gap:4px;flex-wrap:wrap;padding:14px 8px;background:var(--vscode-editor-background);';
      document.querySelector('.cc-working').after(row);
      const times = mode === 'frames' ? [0, 1, 2, 3, 4, 5].map((k) => k * 150 + 75) : [0, 0.2, 0.4, 0.6, 0.8, 1].map((q) => q * 500);
      for (const t of times) {
        const cell = document.createElement('div');
        cell.style.cssText = 'width:60px;height:60px;display:flex;align-items:center;justify-content:center;border-radius:10px;background:color-mix(in srgb, var(--fg) 7%, transparent);';
        const c = src.cloneNode(true);
        c.style.transform = 'scale(2.7)';
        cell.appendChild(c);
        row.appendChild(cell);
        for (const an of c.getAnimations({ subtree: true })) {
          an.pause();
          an.currentTime = t;
        }
      }
      src.style.visibility = 'hidden';
    }, mode);
    await wait(150);
  };
}

/** Mở nhóm thứ i (0 = «22», 2 = «36 · 2 lỗi» có Write/Edit/Bash) và kiểm cấu trúc bên trong: thanh dọc, IN/OUT, xem trước tệp, nút Thu gọn ở cuối. */
function expandCcGroup(i) {
  return async (p) => {
    const heads = await p.$$('.turn-assistant > .act.work-sum .cc-head, .turn-assistant > .run-group > .cc-head, .turn-assistant > .act > .par-sum > .cc-head');
    await heads[i].click();
    await wait(300);
    const r = await p.evaluate(() => {
      const q = (s) => [...document.querySelectorAll(s)];
      const body = document.querySelector('.work-body');
      const tl = document.querySelector('.timeline');
      return {
        body: !!body,
        border: body ? getComputedStyle(body).borderLeftWidth : '',
        // «Phẳng»: KHÔNG phần tử nào trong lượt trả lời có viền trái MỘT BÊN (thanh dọc) — hộp IN/OUT, khung mã, trích dẫn có viền đủ 4 cạnh/ngoại lệ riêng.
        rails: q('.turn-assistant *')
          .filter((e) => {
            const c = getComputedStyle(e);
            return parseFloat(c.borderLeftWidth) > 0 && c.borderLeftStyle !== 'none' && parseFloat(c.borderTopWidth) === 0 && parseFloat(c.borderBottomWidth) === 0 && !e.closest('blockquote');
          })
          .map((e) => e.className || e.tagName),
        indent: body ? parseFloat(getComputedStyle(body).marginLeft) + parseFloat(getComputedStyle(body).paddingLeft) : -1,
        thought: q('.cc-think').map((e) => e.textContent),
        actions: q('.work-body .cc-action').map((e) => e.textContent),
        io: q('.cc-io-label').map((e) => e.textContent),
        previews: q('.cc-preview').length,
        lines: q('.cc-lines').map((e) => e.textContent),
        paths: q('.cc-path').length,
        errOut: q('.cc-io.is-error').length,
        foot: q('.work-body > .collapse-foot').length,
        overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      };
    });
    if (!r.body) throw new Error(`thiếu thân nhóm sau khi mở: ${JSON.stringify(r)}`);
    if (r.border !== '0px' || r.rails.length) throw new Error(`thân nhóm phải PHẲNG (không thanh dọc): ${JSON.stringify({ border: r.border, rails: r.rails })}`);
    if (r.indent !== 0) throw new Error(`thân nhóm không được thụt lề (chấm thẳng một cột): ${r.indent}`);
    if (r.foot !== 1) throw new Error('thiếu nút Thu gọn ở cuối thân nhóm');
    if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
    if (i === 0) {
      if (!r.thought.some((x) => /(Đã suy nghĩ 14 giây|Thought for 14s)/.test(x))) throw new Error(`thiếu «Đã suy nghĩ 14 giây»: ${JSON.stringify(r.thought)}`);
      if (!r.actions.some((a) => /^(Lệnh|Bash)$/.test(a))) throw new Error(`thiếu dòng Lệnh/Bash: ${JSON.stringify(r.actions)}`);
      if (r.io.filter((x) => x === 'IN').length < 2 || r.io.filter((x) => x === 'OUT').length < 2) throw new Error(`thiếu ô IN/OUT: ${JSON.stringify(r.io)}`);
    }
    if (i === 2) {
      if (!r.actions.some((a) => /^(Ghi|Write)$/.test(a)) || r.previews < 2) throw new Error(`thiếu dòng Ghi + xem trước tệp: ${JSON.stringify(r)}`);
      if (!r.lines.some((x) => /58/.test(x))) throw new Error(`thiếu «58 dòng»: ${JSON.stringify(r.lines)}`);
      if (r.paths < 3) throw new Error(`đường dẫn màu liên kết phải có ở Ghi/Sửa: ${r.paths}`);
      if (r.errOut !== 1) throw new Error(`đầu ra lỗi (chữ đỏ) phải có đúng 1: ${r.errOut}`);
    }
  };
}

/** @type {{name:string, q:Record<string,string>, w?:number, h?:number, full?:boolean, page?:string, act?:(p:any)=>Promise<void>}[]} */
const SHOTS = [
  { name: '01-welcome-dark-420', q: { scenario: 'welcome', theme: 'dark' }, w: 420, h: 780 },
  { name: 'acct-out-dark-420', q: { scenario: 'acct-out', theme: 'dark' }, w: 420, h: 780 },
  { name: 'acct-out-light-420', q: { scenario: 'acct-out', theme: 'light' }, w: 420, h: 780 },
  { name: 'acct-out-dark-300', q: { scenario: 'acct-out', theme: 'dark' }, w: 300, h: 780 },
  { name: 'acct-wait-dark-420', q: { scenario: 'acct-wait', theme: 'dark' }, w: 420, h: 780 },
  { name: 'acct-wait-manual-light-420', q: { scenario: 'acct-wait-manual', theme: 'light' }, w: 420, h: 780 },
  { name: 'acct-expired-dark-420', q: { scenario: 'acct-expired', theme: 'dark' }, w: 420, h: 780 },
  { name: 'acct-error-light-420', q: { scenario: 'acct-error', theme: 'light' }, w: 420, h: 780 },
  { name: 'acct-out-en-hc-420', q: { scenario: 'acct-out', theme: 'hc', lang: 'en' }, w: 420, h: 780 },
  { name: 'acct-settings-dark-420', q: { scenario: 'acct-settings', theme: 'dark' }, w: 420, h: 900 },
  { name: 'acct-settings-offline-light-420', q: { scenario: 'acct-settings-offline', theme: 'light' }, w: 420, h: 900 },
  { name: 'remote-queue-dark-420', q: { scenario: 'remote-queue', theme: 'dark' }, w: 420, h: 780 },
  { name: 'remote-queue-light-420', q: { scenario: 'remote-queue', theme: 'light' }, w: 420, h: 780 },
  { name: 'remote-queue-dark-300', q: { scenario: 'remote-queue', theme: 'dark' }, w: 300, h: 780 },
  { name: 'remote-queue-fresh-dark-420', q: { scenario: 'remote-queue-fresh', theme: 'dark' }, w: 420, h: 780 },
  { name: 'remote-queue-trying-light-420', q: { scenario: 'remote-queue-trying', theme: 'light' }, w: 420, h: 780 },
  { name: 'remote-queue-en-hc-420', q: { scenario: 'remote-queue', theme: 'hc', lang: 'en' }, w: 420, h: 780 },
  { name: 'remote-settings-dark-420', q: { scenario: 'remote-settings', theme: 'dark' }, w: 420, h: 1100 },
  { name: 'remote-settings-queued-light-420', q: { scenario: 'remote-settings-queued', theme: 'light' }, w: 420, h: 1100 },
  { name: 'remote-settings-off-dark-300', q: { scenario: 'remote-settings-off', theme: 'dark' }, w: 300, h: 1100 },
  { name: 'locaith-welcome-dark-420', q: { scenario: 'locaith-welcome', theme: 'dark' }, w: 420, h: 780 },
  { name: 'locaith-queue-dark-420', q: { scenario: 'locaith-queue', theme: 'dark' }, w: 420, h: 780 },
  { name: 'locaith-queue-light-420', q: { scenario: 'locaith-queue', theme: 'light' }, w: 420, h: 780 },
  { name: 'locaith-queue-dark-300', q: { scenario: 'locaith-queue', theme: 'dark' }, w: 300, h: 780 },
  { name: 'locaith-queue-fresh-dark-420', q: { scenario: 'locaith-queue-fresh', theme: 'dark' }, w: 420, h: 780 },
  { name: 'locaith-queue-trying-light-420', q: { scenario: 'locaith-queue-trying', theme: 'light' }, w: 420, h: 780 },
  { name: 'locaith-queue-en-hc-420', q: { scenario: 'locaith-queue', theme: 'hc', lang: 'en' }, w: 420, h: 780 },
  { name: 'locaith-consent-dark-420', q: { scenario: 'locaith-consent', theme: 'dark' }, w: 420, h: 900 },
  { name: 'locaith-consent-light-420', q: { scenario: 'locaith-consent', theme: 'light' }, w: 420, h: 900 },
  { name: 'locaith-consent-dark-300', q: { scenario: 'locaith-consent', theme: 'dark' }, w: 300, h: 1100 },
  { name: 'locaith-consent-conv-dark-420', q: { scenario: 'locaith-consent-conv', theme: 'dark' }, w: 420, h: 900 },
  { name: 'locaith-consent-saving-dark-420', q: { scenario: 'locaith-consent-saving', theme: 'dark' }, w: 420, h: 900 },
  { name: 'locaith-consent-error-light-420', q: { scenario: 'locaith-consent-error', theme: 'light' }, w: 420, h: 900 },
  { name: 'locaith-consent-outdated-dark-420', q: { scenario: 'locaith-consent-outdated', theme: 'dark', lang: 'en' }, w: 420, h: 900 },
  { name: 'locaith-settings-dark-420', q: { scenario: 'locaith-settings', theme: 'dark' }, w: 420, h: 1000 },
  { name: 'locaith-settings-pending-light-420', q: { scenario: 'locaith-settings-pending', theme: 'light' }, w: 420, h: 1000 },
  { name: '02-onboarding-dark-320', q: { scenario: 'onboarding', theme: 'dark' }, w: 320, h: 780 },
  // (lane:blind-verifier)
  // (0.7.8) Hết dùng thử miễn phí: «Mua gói» + «Thử lại» cạnh thông báo lỗi; kiểm bằng DOM thật (nút có đủ, bấm gửi open_external đúng địa chỉ)
  { name: 'plan-ended-dark-420', q: { scenario: 'plan-ended', theme: 'dark' }, w: 420, h: 520, act: assertPlanEnded },
  { name: 'plan-ended-en-light-320', q: { scenario: 'plan-ended', theme: 'light', lang: 'en' }, w: 320, h: 520, act: assertPlanEnded },
  { name: 'plan-ended-hc-420', q: { scenario: 'plan-ended', theme: 'hc' }, w: 420, h: 520, act: assertPlanEnded },
  // (0.7.9) hết hạn mức 5 giờ của gói Plus → «Nâng cấp»; hết tuần của gói cao nhất → chỉ chữ, không nút
  { name: 'plan-limit-session-dark-420', q: { scenario: 'plan-limit-session', theme: 'dark' }, w: 420, h: 560, act: assertPlanEnded },
  { name: 'plan-limit-session-en-light-320', q: { scenario: 'plan-limit-session', theme: 'light', lang: 'en' }, w: 320, h: 600, act: assertPlanEnded },
  { name: 'plan-limit-top-dark-420', q: { scenario: 'plan-limit-top', theme: 'dark' }, w: 420, h: 520, act: assertNoPlanButton },
  // (0.7.9) thẻ «Mô hình Locaith» có mức dùng: gói trả phí (phiên + tuần), hết phiên, gói cao nhất, tài khoản miễn phí (token miễn phí một lần)
  // (0.7.10) bản Chrome / Edge: tài khoản Locaith TUỲ CHỌN (mã kết nối), bộ chọn model, màn chào, thẻ đồng ý nói về trang web
  { name: 'browser-account-out-dark-420', q: { scenario: 'browser-account-out', theme: 'dark' }, w: 420, h: 760, full: true, act: (p) => assertConnect(p, { state: 'signedOut', texts: ['Tài khoản Locaith (tuỳ chọn)', 'Lấy mã kết nối', 'không cần đăng nhập', 'không mã hoá'] }) },
  { name: 'browser-account-paste-dark-420', q: { scenario: 'browser-account-out', theme: 'dark' }, w: 420, h: 760, full: true, act: (p) => assertConnect(p, { state: 'signedOut', type: 'lat_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v' }) },
  { name: 'browser-account-out-en-light-320', q: { scenario: 'browser-account-out', theme: 'light', lang: 'en' }, w: 320, h: 900, full: true, act: (p) => assertConnect(p, { state: 'signedOut', texts: ['Locaith account (optional)', 'Get connection code', 'Connect'] }) },
  { name: 'browser-account-waiting-light-320', q: { scenario: 'browser-account-waiting', theme: 'light' }, w: 320, h: 900, full: true, act: (p) => assertConnect(p, { state: 'signingIn', texts: ['Mở lại trang locaith.ai', 'Huỷ'] }) },
  { name: 'browser-account-error-dark-420', q: { scenario: 'browser-account-error', theme: 'dark' }, w: 420, h: 760, full: true, act: (p) => assertConnect(p, { state: 'signingIn', error: 'đã bị thu hồi hoặc đã hết hạn' }) },
  { name: 'browser-account-expired-en-dark-420', q: { scenario: 'browser-account-expired', theme: 'dark', lang: 'en' }, w: 420, h: 800, full: true, act: (p) => assertConnect(p, { state: 'expired', banner: 'revoked or has expired' }) },
  { name: 'browser-account-out-hc-300', q: { scenario: 'browser-account-out', theme: 'hc' }, w: 300, h: 1000, full: true, act: (p) => assertConnect(p, { state: 'signedOut', texts: ['Lấy mã kết nối'] }) },
  {
    name: 'browser-account-in-dark-420',
    q: { scenario: 'browser-account-in', theme: 'dark' },
    w: 420,
    h: 1000,
    full: true,
    act: async (p) => {
      await assertConnect(p, { card: false });
      const r = await p.evaluate(() => ({ account: !!document.querySelector('.acct-set .acct-user'), hint: (document.querySelector('.acct-set .set-hint') || {}).textContent || '', usage: !!document.querySelector('[data-testid="locaith-usage"]'), text: document.querySelector('.acct-set')?.textContent || '' }));
      if (!r.account || !r.usage) throw new Error(`đã kết nối: phải có thẻ tài khoản và khối hạn mức: ${JSON.stringify(r)}`);
      if (/VS Code/.test(r.hint) || !/trình duyệt/.test(r.hint)) throw new Error(`gợi ý đăng xuất của bản trình duyệt phải nói «trình duyệt», không nói VS Code: ${r.hint}`);
    },
  },
  { name: 'browser-welcome-dark-420', q: { scenario: 'browser-welcome', theme: 'dark' }, w: 420, h: 760, act: (p) => assertBrowserWelcome(p, { callout: true, texts: ['không cần API key', 'Kết nối tài khoản Locaith'] }) },
  { name: 'browser-welcome-en-light-320', q: { scenario: 'browser-welcome', theme: 'light', lang: 'en' }, w: 320, h: 900, act: (p) => assertBrowserWelcome(p, { callout: true, texts: ['no API key needed', 'Connect a Locaith account'] }) },
  { name: 'browser-welcome-click-dark-420', q: { scenario: 'browser-welcome', theme: 'dark' }, w: 420, h: 900, full: true, act: (p) => assertBrowserWelcome(p, { callout: true, click: true }) },
  { name: 'browser-welcome-short-dark-420', q: { scenario: 'browser-welcome', theme: 'dark' }, w: 420, h: 520, act: (p) => assertBrowserWelcome(p, { callout: true, top: true }) },
  { name: 'browser-welcome-has-keys-dark-420', q: { scenario: 'browser-welcome-keys', theme: 'dark' }, w: 420, h: 760, act: (p) => assertBrowserWelcome(p, { callout: false }) },
  { name: 'browser-picker-signed-out-dark-420', q: { scenario: 'browser-welcome', theme: 'dark' }, w: 420, h: 800, act: assertPickerSignedOut },
  {
    name: 'browser-consent-light-420',
    q: { scenario: 'browser-consent', theme: 'light' },
    w: 420,
    h: 900,
    full: true,
    act: async (p) => {
      const r = await p.evaluate(() => ({ card: !!document.querySelector('[data-testid="locaith-consent"]'), p1: (document.querySelector('.lcn-list li') || {}).textContent || '' }));
      if (!r.card) throw new Error('không thấy thẻ thông báo dữ liệu');
      if (!/trang web/.test(r.p1)) throw new Error(`thông báo dữ liệu của bản trình duyệt phải nói nội dung TRANG WEB được gửi tới Locaith: ${r.p1}`);
    },
  },
  { name: 'locaith-usage-plus-dark-420', q: { scenario: 'locaith-usage-plus', theme: 'dark' }, w: 420, h: 900, full: true, act: (p) => assertUsage(p, { bars: 2, texts: ['Gói Plus', '37%', '12%', 'làm mới sau 2 giờ 10 phút', 'làm mới sau 5 ngày 3 giờ'], upgrade: true }) },
  { name: 'locaith-usage-plus-en-light-320', q: { scenario: 'locaith-usage-plus', theme: 'light', lang: 'en' }, w: 320, h: 1000, full: true, act: (p) => assertUsage(p, { bars: 2, texts: ['Plus plan', '5-hour session', 'renews in 2 h 10 min'], upgrade: true }) },
  { name: 'locaith-usage-limit-dark-420', q: { scenario: 'locaith-usage-limit', theme: 'dark' }, w: 420, h: 900, full: true, act: (p) => assertUsage(p, { bars: 2, texts: ['Gói Pro', '100%', '84%'], full: 1, high: 1, upgrade: true }) },
  { name: 'locaith-usage-ultra-hc-420', q: { scenario: 'locaith-usage-ultra', theme: 'hc' }, w: 420, h: 900, full: true, act: (p) => assertUsage(p, { bars: 2, texts: ['Gói Ultra', '8%', '3%', 'bắt đầu tính từ lần dùng đầu tiên'], upgrade: false }) },
  { name: 'locaith-usage-free-dark-420', q: { scenario: 'locaith-usage-free', theme: 'dark' }, w: 420, h: 900, full: true, act: (p) => assertUsage(p, { bars: 1, texts: ['Tài khoản miễn phí', 'Token miễn phí', '60%', 'dùng một lần, không làm mới'], upgrade: true }) },
  { name: 'locaith-usage-free-out-light-300', q: { scenario: 'locaith-usage-free-out', theme: 'light' }, w: 300, h: 1100, full: true, act: (p) => assertUsage(p, { bars: 1, texts: ['100%'], full: 1, upgrade: true }) },
  { name: 'verify-fail-dark-420', q: { scenario: 'verify', theme: 'dark' }, w: 420, h: 820, act: async (p) => { await p.click('[data-testid="verify-row"] .tool-head'); await wait(200); } },
  { name: 'verify-fail-collapsed-dark-420', q: { scenario: 'verify', theme: 'dark' }, w: 420, h: 820 },
  { name: 'verify-pass-dark-420', q: { scenario: 'verify-pass', theme: 'dark' }, w: 420, h: 820 },
  { name: 'verify-outstanding-light-420', q: { scenario: 'verify-outstanding', theme: 'light' }, w: 420, h: 820, act: async (p) => { await p.click('[data-testid="verify-row"] .tool-head'); await wait(200); } },
  { name: 'verify-running-dark-320', q: { scenario: 'verify-running', theme: 'dark' }, w: 320, h: 820 },
  { name: 'verify-fail-en-hc-420', q: { scenario: 'verify', theme: 'hc', lang: 'en' }, w: 420, h: 820, act: async (p) => { await p.click('[data-testid="verify-row"] .tool-head'); await wait(200); } },
  { name: '03-research-done-dark-420-full', q: { scenario: 'research', theme: 'dark', speed: '0', expand: '1' }, w: 420, h: 900, full: true },
  { name: '04-research-searching-dark-420', q: { scenario: 'research', theme: 'dark', speed: '0', stop: 'searching' }, w: 420, h: 820 },
  { name: '05-research-pills-dark-420', q: { scenario: 'research', theme: 'dark', speed: '0', stop: 'pills' }, w: 420, h: 820 },
  { name: '06-research-writing-dark-420', q: { scenario: 'research', theme: 'dark', speed: '0', stop: 'writing' }, w: 420, h: 820 },
  { name: '07-research-streaming-dark-420', q: { scenario: 'research', theme: 'dark', speed: '0', stop: 'streaming' }, w: 420, h: 900 },
  { name: '08-research-done-light-420-full', q: { scenario: 'research', theme: 'light', speed: '0', expand: '1' }, w: 420, h: 900, full: true },
  { name: '09-research-done-hc-420', q: { scenario: 'research', theme: 'hc', speed: '0' }, w: 420, h: 900 },
  { name: '10-research-wide-dark-900', q: { scenario: 'research', theme: 'dark', speed: '0' }, w: 900, h: 900 },
  { name: '11-long-dark-420-full', q: { scenario: 'long', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true },
  // (lane:checkpoints-rewind)
  { name: 'rewind-bar-dark-420', q: { scenario: 'rewind-bar', theme: 'dark' }, w: 420, h: 900 },
  { name: 'rewind-menu-dark-420', q: { scenario: 'rewind-menu', theme: 'dark' }, w: 420, h: 900 },
  { name: 'rewind-plan-dark-420', q: { scenario: 'rewind-plan', theme: 'dark' }, w: 420, h: 900 },
  { name: 'rewind-plan-light-320', q: { scenario: 'rewind-plan', theme: 'light' }, w: 320, h: 900 },
  { name: 'rewind-done-dark-420', q: { scenario: 'rewind-done', theme: 'dark' }, w: 420, h: 900 },
  { name: 'rewind-recent-hc-420', q: { scenario: 'rewind-recent', theme: 'hc' }, w: 420, h: 900 },
  { name: '12-perm-edit-dark-420', q: { scenario: 'perm-edit', theme: 'dark' }, w: 420, h: 900 },
  { name: '13-perm-cmd-light-420', q: { scenario: 'perm-cmd', theme: 'light' }, w: 420, h: 760 },
  { name: '14-perm-plan-dark-420', q: { scenario: 'perm-plan', theme: 'dark' }, w: 420, h: 900 },
  { name: '15-error-dark-420', q: { scenario: 'error', theme: 'dark' }, w: 420, h: 640 },
  // (lane:output-timeouts)
  // (0.7.2) bảng lựa chọn cuối hội thoại: nằm TRONG dòng hội thoại (không ở chân khung), có chip «Tất cả», phẳng
  // (0.7.2) Dọn bộ nhớ trong Cài đặt + chế độ nhẹ
  { name: 'cleanup-click-dark-420', q: { scenario: 'settings', theme: 'dark' }, w: 420, h: 900, act: assertCleanup({ click: true }) },
  { name: 'cleanup-dark-420', q: { scenario: 'settings', theme: 'dark' }, w: 420, h: 900, act: assertCleanup() },
  { name: 'cleanup-light-320', q: { scenario: 'settings', theme: 'light' }, w: 320, h: 900, act: assertCleanup() },
  { name: 'cleanup-en-hc-420', q: { scenario: 'settings', theme: 'hc', lang: 'en' }, w: 420, h: 900, act: assertCleanup() },
  { name: 'lite-media-dark-420', q: { scenario: 'media', theme: 'dark', lite: '1' }, w: 420, h: 900, act: assertLiteMedia },
  { name: 'options-all-dark-420', q: { scenario: 'options-directions', theme: 'dark' }, w: 420, h: 900, act: assertOptions({ all: true }) },
  { name: 'options-all-click-dark-420', q: { scenario: 'options-directions', theme: 'dark' }, w: 420, h: 900, act: assertOptions({ all: true, click: true }) },
  { name: 'options-all-light-420', q: { scenario: 'options-directions', theme: 'light' }, w: 420, h: 900, act: assertOptions({ all: true }) },
  { name: 'options-all-dark-300', q: { scenario: 'options-directions', theme: 'dark' }, w: 300, h: 900, act: assertOptions({ all: true }) },
  { name: 'options-all-en-light-320', q: { scenario: 'options-directions', theme: 'light', lang: 'en' }, w: 320, h: 900, act: assertOptions({ all: true, en: true }) },
  { name: 'options-continue-inline-dark-420', q: { scenario: 'cut-continue', theme: 'dark' }, w: 420, h: 900, act: assertOptions({ all: false }) },
  { name: 'cut-continue-dark-420', q: { scenario: 'cut-continue', theme: 'dark' }, w: 420, h: 900 },
  { name: 'cut-continue-light-320', q: { scenario: 'cut-continue', theme: 'light' }, w: 320, h: 900 },
  { name: 'cut-forced-dark-420', q: { scenario: 'cut-forced', theme: 'dark' }, w: 420, h: 900 },
  { name: 'cut-continue-en-hc-420', q: { scenario: 'cut-continue', theme: 'hc', lang: 'en' }, w: 420, h: 900 },
  { name: '16-history-dark-420', q: { scenario: 'history', theme: 'dark' }, w: 420, h: 700 },
  // (lane:sessions-ux)
  { name: '16b-sessions-history-dark-420', q: { scenario: 'sessions-ux-history', theme: 'dark' }, w: 420, h: 760 },
  {
    name: '16c-sessions-meter-dark-420',
    q: { scenario: 'sessions-ux', theme: 'dark' },
    w: 420,
    h: 520,
    act: async (p) => {
      await p.click('.meter-chip');
      await wait(250);
    },
  },
  {
    name: '16d-sessions-msgmenu-dark-320',
    q: { scenario: 'sessions-ux', theme: 'dark' },
    w: 320,
    h: 520,
    act: async (p) => {
      await p.click('.msg-menu-btn');
      await wait(250);
    },
  },
  { name: '17-settings-dark-420-full', q: { scenario: 'settings', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true },
  { name: '18-settings-nokeys-light-420', q: { scenario: 'settings-nokeys', theme: 'light' }, w: 420, h: 900 },
  {
    name: '19-model-picker-dark-420',
    q: { scenario: 'long', theme: 'dark' },
    w: 420,
    h: 900,
    act: async (p) => {
      await p.click('.picker-btn');
      await wait(250);
    },
  },
  {
    name: '20-mode-picker-dark-420',
    q: { scenario: 'long', theme: 'dark', bypass: '1' },
    w: 420,
    h: 820,
    act: async (p) => {
      const btns = await p.$$('.picker-btn');
      await btns[1].click();
      await wait(250);
    },
  },
  {
    // (0.7.43) mức suy luận nằm ở chân bảng chọn model (chip gộp «model · mức suy luận»)
    name: '21-think-picker-light-420',
    q: { scenario: 'long', theme: 'light' },
    w: 420,
    h: 820,
    act: async (p) => {
      await p.click('.picker-model');
      await wait(250);
    },
  },
  {
    name: '23-bg-tasks-dark-420', // (lane:bg-tasks)
    q: { scenario: 'bg-tasks', theme: 'dark' },
    w: 420,
    h: 820,
    act: async (p) => {
      await p.click('.bgt-chip');
      await wait(250);
    },
  },
  {
    name: '22-ctx-popover-dark-420',
    q: { scenario: 'high-context', theme: 'dark' },
    w: 420,
    h: 820,
    act: async (p) => {
      await p.click('.ctx-btn');
      await wait(250);
    },
  },
  {
    name: '23-mention-menu-dark-420',
    q: { scenario: 'long', theme: 'dark' },
    w: 420,
    h: 820,
    act: async (p) => {
      await p.click('.composer-input');
      await p.keyboard.type('Xem giúp mình @bao', { delay: 20 });
      await wait(700);
    },
  },
  {
    name: '24-slash-menu-dark-420',
    q: { scenario: 'welcome', theme: 'dark' },
    w: 420,
    h: 780,
    act: async (p) => {
      await p.click('.composer-input');
      await p.keyboard.type('/', { delay: 20 });
      await wait(300);
    },
  },
  { name: '25-research-done-dark-320', q: { scenario: 'research', theme: 'dark', speed: '0' }, w: 320, h: 900 },
  { name: '26-research-en-dark-420-full', q: { scenario: 'research', theme: 'dark', speed: '0', expand: '1', lang: 'en' }, w: 420, h: 900, full: true },
  { name: '27-research-manrope-dark-420', q: { scenario: 'research', theme: 'dark', speed: '0', font: 'manrope' }, w: 420, h: 900 },
  { name: '28-research-hclight-420', q: { scenario: 'research', theme: 'hclight', speed: '0' }, w: 420, h: 900 },
  { name: '29-icons', q: {}, w: 900, h: 700, page: 'icons.html' },
  // ── (lane:cc-timeline-ui) dòng thời gian gọn kiểu Claude Code: tái hiện ba ảnh mẫu ──
  // (0.7.25) một lệnh lỗi giữa nhiều lệnh thành công: chỉ đúng dòng lỗi được đỏ (kiểm bằng màu tính toán thật của MỌI phần tử)
  { name: 'cc-mixed-fail-view-closed-dark-420', q: { scenario: 'cc-mixed-fail', theme: 'dark' }, w: 420, h: 900, full: true },
  { name: 'cc-mixed-fail-view-open-dark-420', q: { scenario: 'cc-mixed-fail', theme: 'dark' }, w: 420, h: 900, full: true, act: openAllCcGroups },
  // đầu khối «Việc» (cuộn lên đầu khung): chấm + «N lỗi» đỏ, các dòng thành công bên dưới giữ màu thường
  { name: 'cc-mixed-fail-view-taskhead-dark-420', q: { scenario: 'cc-mixed-fail', theme: 'dark' }, w: 420, h: 760, act: async (p) => { await openAllCcGroups(p); await p.evaluate(() => document.querySelector('.task-group')?.scrollIntoView({ block: 'start' })); await wait(200); } },
  { name: 'cc-mixed-fail-view-taskhead-light-420', q: { scenario: 'cc-mixed-fail', theme: 'light' }, w: 420, h: 760, act: async (p) => { await openAllCcGroups(p); await p.evaluate(() => document.querySelector('.task-group')?.scrollIntoView({ block: 'start' })); await wait(200); } },
  { name: 'cc-mixed-fail-dark-420', q: { scenario: 'cc-mixed-fail', theme: 'dark' }, w: 420, h: 900, full: true, act: assertOnlyFailRed },
  { name: 'cc-mixed-fail-light-420', q: { scenario: 'cc-mixed-fail', theme: 'light' }, w: 420, h: 900, full: true, act: assertOnlyFailRed },
  { name: 'cc-mixed-fail-hc-420', q: { scenario: 'cc-mixed-fail', theme: 'hc' }, w: 420, h: 900, full: true, act: assertOnlyFailRed },
  { name: 'cc-mixed-fail-dark-300', q: { scenario: 'cc-mixed-fail', theme: 'dark' }, w: 300, h: 900, full: true, act: assertOnlyFailRed },
  { name: 'cc-1-collapsed-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true, act: assertCcCollapsed },
  { name: 'cc-1-collapsed-light-420', q: { scenario: 'cc-timeline', theme: 'light', expand: '1' }, w: 420, h: 900, full: true },
  { name: 'cc-1-collapsed-hc-420', q: { scenario: 'cc-timeline', theme: 'hc', expand: '1' }, w: 420, h: 900, full: true },
  { name: 'cc-1-collapsed-en-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1', lang: 'en' }, w: 420, h: 900, full: true, act: assertCcCollapsed },
  { name: 'cc-1-collapsed-dark-300', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1' }, w: 300, h: 900, full: true, act: assertCcCollapsed },
  { name: 'cc-1-collapsed-browser-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1', platform: 'browser' }, w: 420, h: 900, full: true, act: assertCcCollapsed },
  // ── (0.7.7) bảng agent kiểu Claude Code ──
  { name: 'agents-board-dark-900', q: { scenario: 'agents-board', theme: 'dark' }, w: 900, h: 900, act: assertAgentBoard() },
  { name: 'agents-board-dark-536', q: { scenario: 'agents-board', theme: 'dark', platform: 'browser' }, w: 536, h: 900, act: assertAgentBoard() },
  { name: 'agents-board-light-420', q: { scenario: 'agents-board', theme: 'light' }, w: 420, h: 800, act: assertAgentBoard() },
  { name: 'agents-board-hc-700', q: { scenario: 'agents-board', theme: 'hc' }, w: 700, h: 800, act: assertAgentBoard() },
  { name: 'agents-board-en-dark-700', q: { scenario: 'agents-board', theme: 'dark', lang: 'en' }, w: 700, h: 900, act: assertAgentBoard() },
  { name: 'agents-board-hit-dark-700', q: { scenario: 'agents-board-hit', theme: 'dark' }, w: 700, h: 900, act: assertAgentBoard({ expectLimit: true }) },
  { name: 'agents-board-big-dark-700', q: { scenario: 'agents-board-big', theme: 'dark' }, w: 700, h: 900, act: assertAgentBoard() },
  { name: 'agents-board-small-dark-420', q: { scenario: 'agents-board-small', theme: 'dark' }, w: 420, h: 700, act: assertAgentBoard({ expectFold: false, small: true }) },
  { name: 'agents-board-claude-model-dark-700', q: { scenario: 'agents-board', theme: 'dark', model: 'claude-opus-5-5' }, w: 700, h: 800, act: assertAgentBoard() },
  // ── (0.7.7) URL rất dài ở dòng công cụ Chrome không được đè chữ ──
  { name: 'chrome-long-browser-dark-536', q: { scenario: 'chrome-long', theme: 'dark', expand: '1', platform: 'browser' }, w: 536, h: 900, full: true, act: assertNoRowOverlap },
  { name: 'chrome-long-browser-dark-420', q: { scenario: 'chrome-long', theme: 'dark', expand: '1', platform: 'browser' }, w: 420, h: 900, full: true, act: assertNoRowOverlap },
  { name: 'chrome-long-browser-light-320', q: { scenario: 'chrome-long', theme: 'light', expand: '1', platform: 'browser' }, w: 320, h: 900, full: true, act: assertNoRowOverlap },
  { name: 'chrome-long-vscode-dark-420', q: { scenario: 'chrome-long', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true, act: assertNoRowOverlap },
  // ── (0.7.2) nhân vật chờ ──
  { name: 'actor-dog-frames-dark-420',q: { scenario: 'cc-working', theme: 'dark', actor: 'dog:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-dog-frames-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'dog:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-dog-frames-hc-420', q: { scenario: 'cc-working', theme: 'hc', actor: 'dog:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-dog-real-dark-300', q: { scenario: 'cc-working', theme: 'dark', actor: 'dog:char' }, w: 300, h: 420, act: assertActor(1) },
  { name: 'actor-dog-real-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'dog:char' }, w: 420, h: 420, act: assertActor(2) },
  { name: 'actor-dog-real-hc-800', q: { scenario: 'cc-working', theme: 'hc', actor: 'dog:char' }, w: 800, h: 420, act: assertActor(4) },
  { name: 'actor-bot-frames-dark-420', q: { scenario: 'cc-working', theme: 'dark', actor: 'bot:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-bot-frames-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'bot:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-bot-frames-hc-420', q: { scenario: 'cc-working', theme: 'hc', actor: 'bot:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-bot-real-dark-300', q: { scenario: 'cc-working', theme: 'dark', actor: 'bot:char' }, w: 300, h: 420, act: assertActor(1) },
  { name: 'actor-bot-real-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'bot:char' }, w: 420, h: 420, act: assertActor(2) },
  { name: 'actor-bot-real-hc-800', q: { scenario: 'cc-working', theme: 'hc', actor: 'bot:char' }, w: 800, h: 420, act: assertActor(4) },
  { name: 'actor-drone-frames-dark-420', q: { scenario: 'cc-working', theme: 'dark', actor: 'drone:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-drone-frames-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'drone:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-drone-frames-hc-420', q: { scenario: 'cc-working', theme: 'hc', actor: 'drone:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-drone-real-dark-300', q: { scenario: 'cc-working', theme: 'dark', actor: 'drone:char' }, w: 300, h: 420, act: assertActor(1) },
  { name: 'actor-drone-real-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'drone:char' }, w: 420, h: 420, act: assertActor(2) },
  { name: 'actor-drone-real-hc-800', q: { scenario: 'cc-working', theme: 'hc', actor: 'drone:char' }, w: 800, h: 420, act: assertActor(4) },
  { name: 'actor-rocket-frames-dark-420', q: { scenario: 'cc-working', theme: 'dark', actor: 'rocket:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-rocket-frames-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'rocket:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-rocket-frames-hc-420', q: { scenario: 'cc-working', theme: 'hc', actor: 'rocket:char' }, w: 420, h: 360, act: actorSheet('frames') },
  { name: 'actor-rocket-real-dark-300', q: { scenario: 'cc-working', theme: 'dark', actor: 'rocket:char' }, w: 300, h: 420, act: assertActor(1) },
  { name: 'actor-rocket-real-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'rocket:char' }, w: 420, h: 420, act: assertActor(2) },
  { name: 'actor-rocket-real-hc-800', q: { scenario: 'cc-working', theme: 'hc', actor: 'rocket:char' }, w: 800, h: 420, act: assertActor(4) },
  { name: 'actor-dog-wipein-dark-420', q: { scenario: 'cc-working', theme: 'dark', actor: 'dog:in' }, w: 420, h: 360, act: actorSheet('wipe') },
  { name: 'actor-bot-wipein-dark-420', q: { scenario: 'cc-working', theme: 'dark', actor: 'bot:in' }, w: 420, h: 360, act: actorSheet('wipe') },
  { name: 'actor-rocket-wipeout-light-420', q: { scenario: 'cc-working', theme: 'light', actor: 'rocket:out' }, w: 420, h: 360, act: actorSheet('wipe') },
  { name: 'actor-logo-dark-420', q: { scenario: 'cc-working', theme: 'dark' }, w: 420, h: 420, act: assertActor() },
  { name: 'cc-working-dark-420', q: { scenario: 'cc-working', theme: 'dark' }, w: 420, h: 820, act: assertCcWorking },
  // ── (0.7.3) từ trạng thái gõ từng chữ ──
  { name: 'typed-dark-420', q: { scenario: 'cc-working', theme: 'dark' }, w: 420, h: 420, act: assertTyped() },
  { name: 'typed-dark-260', q: { scenario: 'cc-working', theme: 'dark' }, w: 260, h: 420, act: assertTyped() },
  { name: 'typed-light-300', q: { scenario: 'cc-working', theme: 'light' }, w: 300, h: 420, act: assertTyped() },
  { name: 'typed-hc-800', q: { scenario: 'cc-working', theme: 'hc' }, w: 800, h: 420, act: assertTyped() },
  { name: 'typed-en-dark-420', q: { scenario: 'cc-working', theme: 'dark', lang: 'en' }, w: 420, h: 420, act: assertTyped({ en: true }) },
  { name: 'typed-lite-dark-420', q: { scenario: 'cc-working', theme: 'dark', lite: '1' }, w: 420, h: 420, act: assertTypedStatic() },
  { name: 'typed-reduced-dark-420', q: { scenario: 'cc-working', theme: 'dark' }, reduced: true, w: 420, h: 420, act: assertTypedStatic() },
  { name: 'typed-reduced-en-light-300', q: { scenario: 'cc-working', theme: 'light', lang: 'en' }, reduced: true, w: 300, h: 420, act: assertTypedStatic({ en: true }) },
  { name: 'cc-2-expanded-bash-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true, act: expandCcGroup(0) },
  { name: 'cc-3-expanded-write-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true, act: expandCcGroup(2) },
  { name: 'cc-3-expanded-write-light-300', q: { scenario: 'cc-timeline', theme: 'light', expand: '1' }, w: 300, h: 900, full: true, act: expandCcGroup(2) },
  // (0.7.27) so với ảnh mẫu Claude Code: cùng cảnh với phông «Hệ thống (VS Code)» (Segoe UI) — chỉ để xem, không kiểm DOM
  { name: 'cc-2-expanded-bash-sysfont-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1', font: 'system' }, w: 420, h: 900, full: true, act: expandCcGroup(0) },
  { name: 'cc-3-expanded-write-hc-420', q: { scenario: 'cc-timeline', theme: 'hc', expand: '1' }, w: 420, h: 900, full: true, act: expandCcGroup(2) },
  { name: 'cc-compact-open-dark-420', q: { scenario: 'cc-timeline', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true, act: async (p) => { await p.click('.cc-compact-head'); await wait(200); } },
  // (0.7.44) nói để nhập: nút micro + dải trạng thái
  { name: 'voice-idle-dark-420', q: { scenario: 'long', theme: 'dark' }, w: 420, h: 620, act: assertVoice('idle') },
  { name: 'voice-listening-dark-420', q: { scenario: 'long', theme: 'dark', voice: 'listening' }, w: 420, h: 620, act: assertVoice('listening') },
  { name: 'voice-listening-light-760', q: { scenario: 'long', theme: 'light', voice: 'listening' }, w: 760, h: 620, act: assertVoice('listening') },
  { name: 'voice-browser-dark-420', q: { scenario: 'long', theme: 'dark', voice: 'browser' }, w: 420, h: 620, act: assertVoice('browser') },
  { name: 'voice-error-hc-420', q: { scenario: 'long', theme: 'hc', voice: 'error' }, w: 420, h: 620, act: assertVoice('error') },
  // (0.7.43) chip «+1,7k −102» tổng thay đổi của phiên, mở danh sách tệp
  { name: 'cc-session-diff-dark-420', q: { scenario: 'cc-timeline', theme: 'dark' }, w: 420, h: 700, act: assertSessionDiff },
  { name: 'cc-session-diff-light-760', q: { scenario: 'cc-timeline', theme: 'light' }, w: 760, h: 700, act: assertSessionDiff },
  { name: 'cc-session-diff-en-hc-420', q: { scenario: 'cc-timeline', theme: 'hc', lang: 'en' }, w: 420, h: 700, act: assertSessionDiff },
  // ── nhiều việc chạy cùng lúc (0.6.0): dòng tóm tắt «N lệnh gọi công cụ» + dòng agent con sống ──
  { name: 'parallel-agents-dark-420', q: { scenario: 'parallel-agents', theme: 'dark' }, w: 420, h: 900, act: assertParallelTick },
  { name: 'parallel-agents-light-420', q: { scenario: 'parallel-agents', theme: 'light' }, w: 420, h: 900, act: assertParallel },
  { name: 'parallel-agents-hc-420', q: { scenario: 'parallel-agents', theme: 'hc' }, w: 420, h: 900, act: assertParallel },
  { name: 'parallel-agents-hclight-420', q: { scenario: 'parallel-agents', theme: 'hclight' }, w: 420, h: 900, act: assertParallel },
  { name: 'parallel-agents-en-dark-420', q: { scenario: 'parallel-agents', theme: 'dark', lang: 'en' }, w: 420, h: 900, act: assertParallel },
  {
    name: 'parallel-agents-expanded-dark-420',
    q: { scenario: 'parallel-agents', theme: 'dark' },
    w: 420,
    h: 1200,
    act: async (p) => {
      await p.click('.turn-assistant > .run-group > .cc-head');
      await wait(250);
    },
  },
  { name: 'before-after-dark-420', q: { scenario: 'before-after', theme: 'dark', expand: '1' }, w: 420, h: 700 },
  // Ảnh nguồn cho ảnh chụp màn hình trang cửa hàng Chrome (nền sáng, nền tảng browser): _work/chrome-store-shots-07.mjs ghép lại.
  { name: 'store-timeline-light-420', q: { scenario: 'cc-timeline', theme: 'light', platform: 'browser' }, w: 420, h: 760 },
  { name: 'store-research-light-420', q: { scenario: 'research', theme: 'light', speed: '0', platform: 'browser' }, w: 420, h: 760 },
  // Kiểm «phẳng» (không thanh dọc) cho nhóm «Việc: …» và khối suy nghĩ bung ra
  { name: 'flat-taskflow-expanded-dark-420', q: { scenario: 'taskflow', theme: 'dark', expand: '1' }, w: 420, h: 900, full: true },
  { name: 'flat-taskflow-expanded-light-300', q: { scenario: 'taskflow', theme: 'light', expand: '1' }, w: 300, h: 900, full: true },
  { name: 'flat-thinking-dark-420', q: { scenario: 'thinking', theme: 'dark', expand: '1' }, w: 420, h: 700 },
  // (0.7.24) Góp ý 👍/👎 như Claude: ô góp ý 👎 đang mở (lý do + chữ), và sau khi Gửi (lời cảm ơn) ở khung hẹp.
  { name: 'feedback-form-dark-420', q: { scenario: 'feedback', theme: 'dark', platform: 'browser' }, w: 420, h: 560, act: (p) => assertFeedback(p) },
  { name: 'feedback-sent-light-300', q: { scenario: 'feedback', theme: 'light', platform: 'browser' }, w: 300, h: 600, act: (p) => assertFeedback(p, true) },
  { name: 'settings-browser-feedback-dark-420', q: { scenario: 'settings-browser', theme: 'dark', platform: 'browser' }, w: 420, h: 900, act: assertSettingsFeedback },
  { name: 'before-after-narrow-dark-300', q: { scenario: 'before-after', theme: 'dark', expand: '1' }, w: 300, h: 900 },
  { name: 'before-after-light-720', q: { scenario: 'before-after', theme: 'light', expand: '1' }, w: 720, h: 600 },
  { name: 'parallel-narrow-dark-260', q: { scenario: 'parallel-narrow', theme: 'dark' }, w: 260, h: 900, act: assertParallel },
  { name: 'parallel-narrow-light-300', q: { scenario: 'parallel-narrow', theme: 'light' }, w: 300, h: 900, act: assertParallel },
  { name: 'parallel-wide-dark-900', q: { scenario: 'parallel-narrow', theme: 'dark' }, w: 900, h: 900, act: assertParallel },
  {
    name: '35-scroll-pill-dark-420',
    q: { scenario: 'long', theme: 'dark' },
    w: 420,
    h: 820,
    act: async (p) => {
      await p.$eval('.timeline', (el) => {
        el.scrollTop = Math.max(0, el.scrollHeight / 3);
        el.dispatchEvent(new Event('scroll'));
      });
      await wait(300);
    },
  },
  {
    name: '36-toast-error-dark-420',
    q: { scenario: 'error', theme: 'dark' },
    w: 420,
    h: 640,
    act: async (p) => {
      await p.click('.notice .btn');
      await wait(400);
    },
  },
  {
    name: '37-settings-test-fail-dark-420',
    q: { scenario: 'settings', theme: 'dark' },
    w: 420,
    h: 900,
    act: async (p) => {
      await p.evaluate(() => document.querySelector('#key-deepseek')?.scrollIntoView({ block: 'start' }));
      const btns = await p.$$('.prov-card .field-actions .btn-secondary');
      // thẻ DeepSeek là thẻ thứ 4 (Claude, ChatGPT, Gemini, DeepSeek) → nút "Kiểm tra kết nối" thứ 3 có khóa
      const cards = await p.$$('.prov-card');
      const btn = await cards[3].$('.field-actions .btn-secondary');
      await btn.click();
      await wait(1300);
      await p.evaluate(() => document.querySelector('#key-deepseek')?.scrollIntoView({ block: 'start' }));
      await wait(200);
      void btns;
    },
  },
  {
    name: '34-long-expanded-dark-420-full',
    q: { scenario: 'long', theme: 'dark', expand: '1' },
    w: 420,
    h: 900,
    full: true,
    act: async (p) => {
      // mở dòng «quá trình» của lượt đã xong (lane:cc-timeline-ui: RunHead) rồi các dòng tóm tắt bên trong, rồi từng dòng công cụ / suy nghĩ
      for (const s of await p.$$('.work-sum .cc-head')) await s.click();
      await wait(150);
      for (const s of await p.$$('.par-sum > button.tool-head[aria-expanded="false"]')) await s.click();
      await wait(150);
      const heads = await p.$$('.act-row:not(.tool-group) > .tool-line > button.tool-head, .act-thinking > button.tool-head');
      for (const h of heads) await h.click();
      await wait(250);
    },
  },
  {
    name: '30-composer-text-dark-320',
    q: { scenario: 'welcome', theme: 'dark' },
    w: 320,
    h: 700,
    act: async (p) => {
      await p.click('.composer-input');
      await p.keyboard.type('Tổng hợp giúp mình báo cáo quảng cáo Facebook tháng 10, nhớ ghi rõ chưa bao gồm thuế GTGT 10%.', { delay: 4 });
      await wait(200);
    },
  },
];

async function newPage(browser, w, h) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) problems.push(`console.${m.type()}: ${m.text()}`);
  });
  page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url().slice(-80)}`));
  return { page, problems };
}

async function openPage(page, file, q) {
  const url = new URL(pathToFileURL(path.join(here, file)).href);
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
  await page.goto(url.href, { waitUntil: 'load' });
  await page.waitForFunction('window.__ND_READY__ === true', { timeout: 40000 });
  await page.evaluate(() => document.fonts.ready);
  await wait(250);
}

/**
 * (0.7.2) Bảng lựa chọn cuối hội thoại: nằm TRONG `.timeline-inner` (sau lượt trả lời cuối, cuộn cùng nội dung), KHÔNG còn ở chân khung;
 * chip «Tất cả» chỉ có với kiểu «hướng đi»; bấm «Tất cả» gửi MỘT tin liệt kê đủ các hướng; «×» ẩn được; không tràn ngang.
 */
function assertOptions({ all, en = false, click = false }) {
  return async (p) => {
    const r = await p.evaluate(() => {
      const bar = document.querySelector('.timeline-inner .options');
      const inFooter = !!document.querySelector('.app-foot .options');
      const tl = document.querySelector('.timeline');
      const chip = document.querySelector('.timeline-inner .option-all');
      const lastTurn = [...document.querySelectorAll('.timeline-inner > *')].filter((e) => !e.classList.contains('options'));
      const before = bar && lastTurn.length ? lastTurn[lastTurn.length - 1].compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING : 0;
      const cs = bar ? getComputedStyle(bar) : null;
      return {
        inTimeline: !!bar,
        inFooter,
        hasAll: !!chip,
        allText: chip ? chip.textContent.trim() : '',
        chips: document.querySelectorAll('.timeline-inner .option-chip').length,
        after: !!before,
        boxed: cs ? parseFloat(cs.borderTopWidth) > 0 || cs.backgroundColor !== 'rgba(0, 0, 0, 0)' : false,
        overflowX: tl ? tl.scrollWidth - tl.clientWidth : -1,
      };
    });
    if (!r.inTimeline) throw new Error('bảng lựa chọn phải nằm trong dòng hội thoại (.timeline-inner)');
    if (r.inFooter) throw new Error('bảng lựa chọn không được lặp ở chân khung (.app-foot)');
    if (!r.after) throw new Error('bảng lựa chọn phải đứng SAU lượt trả lời cuối');
    if (r.boxed) throw new Error('bảng lựa chọn trong hội thoại phải phẳng (không khung/nền)');
    if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
    if (all) {
      if (!r.hasAll) throw new Error('thiếu chip «Tất cả»');
      if (r.allText !== (en ? 'All' : 'Tất cả')) throw new Error(`nhãn chip sai: ${r.allText}`);
      if (r.chips !== 4) throw new Error(`cần 3 hướng + chip Tất cả, thấy ${r.chips}`);
      if (!click) return;
      await p.evaluate(() => { window.__ND_LOG__ = []; });
      await p.click('.timeline-inner .option-all');
      await wait(150);
      const sent = await p.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'send').map((m) => m.text));
      if (sent.length !== 1) throw new Error(`bấm «Tất cả» phải gửi đúng 1 tin, gửi ${sent.length}`);
      if (!/1\) .*2\) .*3\) /.test(sent[0])) throw new Error(`tin «Tất cả» thiếu hướng: ${sent[0]}`);
      if (!sent[0].startsWith(en ? 'Do all of the following' : 'Làm tất cả các hướng sau')) throw new Error(`mở đầu sai: ${sent[0].slice(0, 60)}`);
    } else if (r.hasAll) throw new Error('kiểu «Chạy tiếp» không được có chip «Tất cả»');
  };
}

/** (0.7.2) Thẻ «Dọn dẹp bộ nhớ»: đủ 4 việc, có số liệu (MB), không tràn ngang; bấm nút gửi đúng `cleanup_run`. */
function assertCleanup({ click = false } = {}) {
  return async (p) => {
    await p.waitForSelector('#cleanup .cleanup-figure', { timeout: 4000 });
    await wait(400);
    await p.evaluate(() => document.querySelector('#cleanup')?.scrollIntoView({ block: 'start' }));
    await wait(200);
    const r = await p.evaluate(() => {
      const card = document.querySelector('#cleanup');
      const sc = document.querySelector('.pane-scroll') || document.scrollingElement;
      return {
        rows: card ? card.querySelectorAll('.cleanup-row').length : 0,
        figs: card ? [...card.querySelectorAll('.cleanup-figure')].map((e) => e.textContent.trim()) : [],
        total: card?.querySelector('.cleanup-total strong')?.textContent.trim() ?? '',
        overflowX: sc ? sc.scrollWidth - sc.clientWidth : -1,
      };
    });
    if (r.rows !== 4) throw new Error(`cần 4 việc dọn, thấy ${r.rows}`);
    if (r.figs.some((f) => !/(MB|KB)/.test(f))) throw new Error(`thiếu số liệu: ${JSON.stringify(r.figs)}`);
    if (!/MB/.test(r.total)) throw new Error(`tổng sai: ${r.total}`);
    if (r.overflowX > 1) throw new Error(`tràn ngang ${r.overflowX}px`);
    if (!click) return;
    await p.evaluate(() => { window.__ND_LOG__ = []; });
    await p.click('#cleanup .cleanup-row .btn');
    await wait(150);
    const sent = await p.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'cleanup_run'));
    if (sent.length !== 1 || sent[0].action !== 'images' || sent[0].days !== 30) throw new Error(`bấm «Xoá ảnh» phải gửi cleanup_run images 30, gửi ${JSON.stringify(sent)}`);
  };
}

/** (0.7.2) Chế độ nhẹ: không tự nạp xem trước media; có nút «Xem trước»; <html> có lớp lite. */
async function assertLiteMedia(p) {
  await wait(500);
  const r = await p.evaluate(() => ({
    lite: document.documentElement.classList.contains('lite'),
    tiles: document.querySelectorAll('.media-tile, .media-card').length,
    buttons: document.querySelectorAll('.media-lite').length,
  }));
  if (!r.lite) throw new Error('thiếu lớp lite trên <html>');
  if (r.tiles !== 0) throw new Error(`chế độ nhẹ vẫn tự xem trước ${r.tiles} tệp`);
  if (r.buttons < 1) throw new Error('thiếu nút «Xem trước» trong chế độ nhẹ');
}

async function runShots(browser) {
  await mkdir(OUT, { recursive: true });
  let failures = 0;
  for (const s of SHOTS) {
    if (filter && !s.name.includes(filter)) continue;
    const { page, problems } = await newPage(browser, s.w ?? 420, s.h ?? 800);
    try {
      if (s.reduced) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await openPage(page, s.page ?? 'harness.html', s.q);
      if (s.act) await s.act(page);
      // «Phẳng» TOÀN CỤC (anh chê «nhiều viền dọc quá» 07/11/2026): không phần tử nào trong dòng thời gian có viền trái MỘT BÊN (thanh dọc).
      // Ngoại lệ có chủ đích: trích dẫn markdown (blockquote), dải trạng thái hàng chờ (queue), chế độ tương phản cao.
      if ((s.page ?? 'harness.html') === 'harness.html') {
        const rails = await page.evaluate(() =>
          [...document.querySelectorAll('.timeline *')]
            .filter((e) => {
              const c = getComputedStyle(e);
              return parseFloat(c.borderLeftWidth) > 0 && c.borderLeftStyle !== 'none' && parseFloat(c.borderTopWidth) === 0 && parseFloat(c.borderBottomWidth) === 0;
            })
            .filter((e) => !e.closest('blockquote, .queue, .queue-strip, .rmt'))
            .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').join('.')}`),
        );
        if (rails.length) throw new Error(`còn thanh dọc (viền trái một bên): ${JSON.stringify([...new Set(rails)].slice(0, 8))}`);
      }
      const file = path.join(OUT, `${s.name}.png`);
      await page.screenshot({ path: file, fullPage: Boolean(s.full) });
      // Ảnh toàn trang rất dài → cắt thành các lát dễ đọc (mỗi lát `slice` px CSS).
      if (s.full) {
        const sliceH = s.slice ?? 760;
        const total = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0, i = 1; y < total; y += sliceH, i++) {
          await page.screenshot({
            path: path.join(OUT, `${s.name}-part${i}.png`),
            captureBeyondViewport: true,
            clip: { x: 0, y, width: s.w ?? 420, height: Math.min(sliceH, total - y) },
          });
        }
      }
      console.log(`✔ ${s.name}${problems.length ? `  (${problems.length} cảnh báo)` : ''}`);
      problems.forEach((p) => console.log(`    ${p}`));
    } catch (e) {
      failures++;
      console.log(`✘ ${s.name}: ${e.message}`);
      problems.forEach((p) => console.log(`    ${p}`));
    } finally {
      await page.close();
    }
  }
  return failures;
}

// ── kiểm tra bộ gõ tiếng Việt (IME / Telex) ─────────────────────────────────

async function runImeTests(browser) {
  const { page, problems } = await newPage(browser, 420, 760);
  // speed=0: host giả lập trả lời tức thì → không bị khoá gửi vì "đang chạy".
  await openPage(page, 'harness.html', { scenario: 'welcome', theme: 'dark', speed: '0' });
  const sends = () => page.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'send').length);
  const client = await page.createCDPSession();
  const results = [];
  const check = (name, ok, extra = '') => {
    results.push(ok);
    console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  };

  await page.click('.composer-input');

  // 1) Bộ gõ thật (CDP): đang ghép chữ "tiê" rồi nhấn Enter → KHÔNG được gửi.
  await client.send('Input.imeSetComposition', { text: 'tiê', selectionStart: 3, selectionEnd: 3 });
  await page.keyboard.press('Enter');
  await wait(80);
  check('Enter khi đang ghép chữ (CDP IME) không gửi tin', (await sends()) === 0);

  // 2) Chốt chữ rồi Enter → gửi.
  await client.send('Input.insertText', { text: 'tiếng Việt' });
  await wait(60);
  const value = await page.$eval('.composer-input', (el) => el.value);
  check('Chữ đã chốt nằm đúng trong ô nhập', value.includes('tiếng Việt'), JSON.stringify(value));
  await page.keyboard.press('Enter');
  await wait(300);
  check('Enter sau khi chốt chữ sẽ gửi tin', (await sends()) === 1);

  // 3) Sự kiện tổng hợp: compositionstart + keydown Enter (isComposing/keyCode 229).
  await page.click('.composer-input');
  await page.$eval('.composer-input', (el) => {
    el.value = 'xin chào';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, keyCode: 229, bubbles: true, cancelable: true }));
  });
  await wait(80);
  check('keydown Enter (isComposing) trong lúc compositionstart không gửi', (await sends()) === 1);
  await page.$eval('.composer-input', (el) => {
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  await wait(80); // vượt qua cửa sổ chặn 40 ms ngay sau compositionend
  await page.keyboard.press('Enter');
  await wait(300);
  check('Sau compositionend + chờ, Enter gửi tin', (await sends()) === 2);

  // 3b) Safari/WebKit bắn keydown Enter NGAY sau compositionend → không được gửi (cửa sổ chặn 40 ms).
  await page.click('.composer-input');
  await page.$eval('.composer-input', (el) => {
    el.value = 'chữ vừa chốt';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await wait(300);
  check('keydown Enter ngay sau compositionend không gửi', (await sends()) === 2);
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 4) Giữ nguyên chữ đang soạn khi giao diện cập nhật (ô nhập không kiểm soát).
  await page.click('.composer-input');
  await client.send('Input.imeSetComposition', { text: 'Việ', selectionStart: 3, selectionEnd: 3 });
  await page.evaluate(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'patch', patch: { title: 'Cập nhật giữa lúc gõ' } } }));
  });
  await wait(150);
  const composing = await page.$eval('.composer-input', (el) => el.value);
  check('Bản vá trạng thái từ host không xoá chữ đang ghép', composing.includes('Việ'), JSON.stringify(composing));

  // 5) Shift+Enter xuống dòng, không gửi.
  await client.send('Input.insertText', { text: 't' });
  await page.keyboard.down('Shift');
  await page.keyboard.press('Enter');
  await page.keyboard.up('Shift');
  await wait(80);
  check('Shift+Enter không gửi tin', (await sends()) === 2);

  // 6) Dán ảnh từ clipboard → hiện chip ảnh (không chèn chữ vào ô nhập).
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'anh.png', { type: 'image/png' }));
    el.focus();
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await wait(300);
  check('Dán ảnh tạo chip ảnh', (await page.$$('.composer .chip-image')).length === 1);
  await page.click('.composer .chip-x');
  await wait(100);
  check('Bấm × gỡ được chip', (await page.$$('.composer .chip-image')).length === 0);

  // 7) @mention bằng bàn phím: gõ "@bao" (không dấu) → tìm ra "báo-…", Enter chọn → chèn @đường-dẫn + chip tệp.
  await page.click('.composer-input');
  await page.keyboard.type('xem @bao', { delay: 15 });
  await page.waitForSelector('.popover-menu .menu-row', { timeout: 3000 });
  const firstHit = await page.$eval('.popover-menu .menu-row .menu-name', (n) => n.textContent);
  check('Gõ không dấu "bao" vẫn tìm ra tệp có dấu', /báo/.test(firstHit ?? ''), firstHit ?? '');
  await page.keyboard.press('Enter');
  await wait(150);
  const afterMention = await page.$eval('.composer-input', (el) => el.value);
  check('Enter chọn tệp: chèn @đường-dẫn vào văn bản', /@\S*báo\S*/.test(afterMention), JSON.stringify(afterMention));
  check('Enter chọn tệp: thêm chip tệp', (await page.$$('.composer .chip-file')).length === 1);
  check('Chọn @mention không làm gửi tin', (await sends()) === 2);
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('.composer .chip-x');

  // 8) Lệnh /: gõ "/new" + Enter → gửi thông điệp slash (không gửi như tin nhắn thường).
  await page.click('.composer-input');
  await page.keyboard.type('/new', { delay: 15 });
  await page.keyboard.press('Enter');
  await wait(200);
  const slashMsgs = await page.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'slash'));
  check('"/new" + Enter gửi lệnh slash', slashMsgs.length >= 1 && slashMsgs.at(-1).command === 'new', JSON.stringify(slashMsgs.at(-1)));
  check('Lệnh slash không bị gửi như tin nhắn thường', (await sends()) === 2);

  // 9) Điều hướng bàn phím trong bộ chọn model: ↓ rồi Enter → đổi sang model kế tiếp.
  await page.click('.picker-model');
  await wait(250);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await wait(200);
  const setModel = await page.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'set_model').at(-1));
  check('Bộ chọn model: ↓ + Enter chọn model kế tiếp', setModel?.model === 'claude-sonnet-5-5', JSON.stringify(setModel));

  // 10) Esc đóng menu mà không dừng/không gửi gì.
  await page.click('.picker-model');
  await wait(200);
  await page.keyboard.press('Escape');
  await wait(150);
  check('Esc đóng bộ chọn model', (await page.$$('.popover-model')).length === 0);

  problems.forEach((p) => console.log(`    ${p}`));
  await page.close();
  return results.filter((ok) => !ok).length;
}

// ── (0.7.4) lịch sử các tin đã gõ: ↑/↓ ở ô nhập, bằng phím THẬT trong Chrome ────────────────────────────────

async function runHistoryTests(browser) {
  const { page, problems } = await newPage(browser, 420, 760);
  await openPage(page, 'harness.html', { scenario: 'welcome', theme: 'dark', speed: '0' });
  const log = (type) => page.evaluate((t) => (window.__ND_LOG__ ?? []).filter((m) => m.type === t), type);
  const results = [];
  const check = (name, ok, extra = '') => {
    results.push(ok);
    console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  };
  const val = () => page.$eval('.composer-input', (el) => el.value);
  const caret = () => page.$eval('.composer-input', (el) => [el.selectionStart, el.selectionEnd]);
  const key = async (k, mods = []) => {
    for (const m of mods) await page.keyboard.down(m);
    await page.keyboard.press(k);
    for (const m of mods.reverse()) await page.keyboard.up(m);
    await wait(40);
  };
  const type = async (s) => page.keyboard.type(s, { delay: 8 });
  const newline = () => key('Enter', ['Shift']);
  const send = async () => {
    await page.keyboard.press('Enter');
    await wait(250);
  };

  await page.click('.composer-input');
  // 1) Gửi hai tin: một dòng, rồi hai dòng.
  await type('tin một');
  await send();
  await type('tin hai');
  await newline();
  await type('dòng hai của tin hai');
  await send();
  check('Hai tin đã gửi', (await log('send')).length === 2 && (await val()) === '');

  // 2) ↑ ở ô trống = tin mới nhất (nhiều dòng), con trỏ cuối DÒNG ĐẦU; KHÔNG gửi `edit_last`.
  await key('ArrowUp');
  check('↑ ở ô trống gọi lại tin mới nhất', (await val()) === 'tin hai\ndòng hai của tin hai', JSON.stringify(await val()));
  check('↑ đặt con trỏ cuối dòng đầu (↑ kế tiếp đi tiếp ngay)', (await caret()).join() === '7,7', (await caret()).join());
  check('↑ ở ô trống KHÔNG còn gửi edit_last (phá huỷ)', (await log('edit_last')).length === 0);
  await key('ArrowUp');
  check('↑ lần hai: lùi tới tin cũ hơn', (await val()) === 'tin một', JSON.stringify(await val()));
  await key('ArrowUp');
  check('↑ khi đã ở tin cũ nhất: giữ nguyên', (await val()) === 'tin một');

  // 3) ↓ tiến dần; tin nhiều dòng cần ↓ hai lần (lần đầu di con trỏ xuống dòng cuối); qua tin mới nhất thì ô trống lại.
  await key('ArrowDown');
  check('↓ tiến tới tin kế tiếp', (await val()) === 'tin hai\ndòng hai của tin hai');
  check('↓ đặt con trỏ cuối chữ', (await caret())[0] === (await val()).length);
  await key('ArrowDown');
  check('↓ qua tin mới nhất trả ô nhập về bản nháp (trống)', (await val()) === '', JSON.stringify(await val()));

  // 4) Bản nháp đang gõ được giữ và trả lại.
  await type('nháp đang gõ');
  await key('ArrowUp');
  check('↑ khi đang có nháp: thay bằng tin gần nhất', (await val()).startsWith('tin hai'));
  await key('ArrowDown');
  await key('ArrowDown');
  check('↓ qua tin mới nhất: bản nháp quay lại nguyên vẹn', (await val()) === 'nháp đang gõ', JSON.stringify(await val()));

  // 5) Sửa chữ đang gọi lại → thoát chế độ duyệt; ↑ kế tiếp bắt đầu lại từ tin mới nhất, bản sửa là nháp mới.
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await key('ArrowUp'); // tin hai (nhiều dòng)
  await key('ArrowUp'); // tin một
  await page.keyboard.press('End');
  await type('!');
  check('Sửa tin vừa gọi lại', (await val()) === 'tin một!');
  await key('ArrowUp');
  check('↑ sau khi sửa: bắt đầu lại từ tin mới nhất', (await val()).startsWith('tin hai'), JSON.stringify(await val()));
  await key('ArrowDown');
  await key('ArrowDown');
  check('Bản sửa trở thành nháp và quay lại khi ↓ qua tin mới nhất', (await val()) === 'tin một!', JSON.stringify(await val()));

  // 6) Phím bị bỏ qua: Shift+↑ và đang chọn vùng chữ không gọi lại tin.
  await key('ArrowUp', ['Shift']);
  check('Shift+↑ không gọi lại tin', (await val()) === 'tin một!');
  await page.keyboard.down('Shift');
  await page.keyboard.press('Home');
  await page.keyboard.up('Shift');
  await key('ArrowUp');
  check('Đang chọn vùng chữ: ↑ không gọi lại tin', (await val()) === 'tin một!');
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 7) Menu «/» đang mở thì ↑/↓ thuộc về menu, không gọi lịch sử.
  await type('/');
  await page.waitForSelector('.popover-menu .menu-row', { timeout: 3000 });
  await key('ArrowUp');
  check('Menu «/» mở: ↑ không thay chữ bằng lịch sử', (await val()) === '/', JSON.stringify(await val()));
  await page.keyboard.press('Escape');
  await page.$eval('.composer-input', (el) => {
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // 8) Host gửi lịch sử đã lưu (qua lần khởi động): ghép với tin vừa gõ ở phiên giao diện này.
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'prompt_history', items: ['cũ một', 'cũ hai'] } })));
  await wait(60);
  await key('ArrowUp');
  check('Sau khi host gửi lịch sử, tin vừa gõ vẫn là mới nhất', (await val()).startsWith('tin hai'), JSON.stringify(await val()));
  await key('ArrowUp'); // tin một (gõ ở phiên này)
  await key('ArrowUp'); // cũ hai (đã lưu từ lần chạy trước)
  check('…và lùi được tới tin đã lưu từ lần chạy trước', (await val()) === 'cũ hai', JSON.stringify(await val()));

  // 9) Gửi một tin được gọi lại: không lặp trong lịch sử (chuyển xuống cuối), thoát chế độ duyệt.
  await key('ArrowUp');
  check('Lùi tới «cũ một»', (await val()) === 'cũ một');
  await send();
  const sent = await log('send');
  check('Gửi tin vừa gọi lại', sent.at(-1)?.text === 'cũ một' && (await val()) === '');
  await key('ArrowUp');
  check('Tin vừa gửi lại là tin mới nhất', (await val()) === 'cũ một', JSON.stringify(await val()));

  problems.forEach((p) => console.log(`    ${p}`));
  await page.close();
  return results.filter((ok) => !ok).length;
}

/**
 * (0.7.7) Hủy một tin đang chờ (nút ×) phải TRẢ chữ về ô nhập — trước đây xoá mất hẳn, người dùng gõ lại từ đầu. Cả tin có tệp đính kèm; ô nhập đang có chữ thì NỐI
 * thêm chứ không ghi đè; bấm vào chữ của tin (sửa) cũng trả về như cũ.
 */
async function runQueueTests(browser) {
  const { page, problems } = await newPage(browser, 420, 900);
  await openPage(page, 'harness.html', { scenario: 'queue', theme: 'dark', speed: '0' });
  const results = [];
  const check = (name, ok, extra = '') => {
    results.push(ok);
    console.log(`${ok ? '✔' : '✘'} ${name}${extra ? ` — ${extra}` : ''}`);
  };
  const val = () => page.$eval('.composer-input', (el) => el.value);
  const items = () => page.$$eval('.queue-item', (els) => els.map((e) => e.querySelector('.queue-text').textContent.trim()));
  const attLabels = () => page.$$eval('.composer .attach-chip, .composer .chip-att, .attachments .att', (els) => els.map((e) => e.textContent.trim())).catch(() => []);

  check('Hàng chờ có 2 tin', (await items()).length === 2, JSON.stringify(await items()));
  // 1) × trên tin thứ nhất → ô nhập (đang trống) nhận đúng chữ, tin biến khỏi hàng chờ.
  await page.click('.queue-item:nth-child(1) .queue-x');
  await wait(200);
  check('× trả chữ của tin về ô nhập', (await val()).includes('Sau đó viết thêm test cho phần điều phối'), JSON.stringify(await val()));
  check('Tin đã rời hàng chờ', (await items()).length === 1);
  // 2) Ô nhập đang có chữ → × tin thứ hai NỐI thêm, không ghi đè.
  const before = await val();
  await page.click('.queue-item:nth-child(1) .queue-x');
  await wait(200);
  const after = await val();
  check('× khi ô nhập đang có chữ: giữ chữ cũ và nối thêm', after.startsWith(before.trim()) && after.includes('cập nhật CHANGELOG'), JSON.stringify(after));
  check('Hàng chờ trống', (await items()).length === 0);
  // 3) Tin gửi đi KHÔNG bị gửi: không có lệnh send nào trong nhật ký host giả.
  const sent = await page.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'send').length);
  check('Hủy tin chờ không gửi gì đi', sent === 0, String(sent));
  // 4) Lệnh gửi lên host mang edit:true (host thật mới trả chữ về).
  const removes = await page.evaluate(() => (window.__ND_LOG__ ?? []).filter((m) => m.type === 'queue_remove').map((m) => !!m.edit));
  check('Nút × gửi queue_remove có edit:true', removes.length === 2 && removes.every(Boolean), JSON.stringify(removes));
  problems.forEach((p) => console.log(`    ${p}`));
  await page.close();
  return results.filter((ok) => !ok).length;
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--allow-file-access-from-files', '--no-sandbox', '--force-color-profile=srgb'],
});
let failures = 0;
try {
  failures = args.includes('--queue') ? await runQueueTests(browser) : historyMode ? await runHistoryTests(browser) : imeMode ? await runImeTests(browser) : await runShots(browser);
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} mục lỗi` : '\nXong, không có lỗi.');
process.exit(failures ? 1 : 0);
