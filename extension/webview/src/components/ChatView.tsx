import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ViewState } from '../../../src/shared/protocol';
import { useApp } from '../ctx';
import { timelineMarks } from '../timelineCc';
import { Icon } from './Icons';
import { LocaithConsentCard } from './LocaithConsent';
import { OptionsBar } from './OptionsBar';
import { Welcome } from './Welcome';
import { AssistantTurn, StandaloneNotice } from './timeline/AssistantTurn';
import { DayDivider, Stamp } from './timeline/TimeMarks';
import { ChangeBar, RewindCard, RewindTrigger } from './timeline/Rewind'; // (lane:checkpoints-rewind)
import { UserMessage } from './timeline/UserMessage';

const NEAR_BOTTOM_PX = 56;

export function ChatView({ view, hasAnyKey }: { view: ViewState; hasAnyKey: boolean }) {
  const { t } = useApp();
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [showPill, setShowPill] = useState(false);

  const scrollToBottom = (smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    stick.current = near;
    setShowPill(!near);
  };

  // Theo dõi nội dung phình ra (stream) → tự cuộn xuống nếu người dùng đang ở cuối.
  useEffect(() => {
    const inner = innerRef.current;
    if (!inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current) scrollToBottom();
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // Tin nhắn mới của người dùng hoặc đổi cuộc trò chuyện → luôn nhảy xuống cuối. Màn chào (chưa có tin nào) thì ngược lại: về ĐẦU và không bám đáy — màn chào của
  // bản trình duyệt dài hơn khung (logo, thẻ mời kết nối Locaith, câu gợi ý, thẻ cấp quyền); cuộn xuống đáy làm mất tiêu đề và phần đầu thẻ ngay lần mở đầu tiên.
  const last = view.transcript[view.transcript.length - 1];
  const lastIsUser = last?.kind === 'user';
  const welcome = view.transcript.length === 0;
  useEffect(() => {
    if (welcome) {
      stick.current = false;
      scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    stick.current = true;
    scrollToBottom();
  }, [view.sessionId, welcome, lastIsUser ? last?.id : undefined]);

  // (lane:cc-timeline-ui) mốc giờ/ngày — O(n) trên số mục (không phải số khối), tính lại khi transcript đổi.
  const marks = useMemo(() => timelineMarks(view.transcript), [view.transcript]);

  const lastUserIdx = (() => {
    for (let i = view.transcript.length - 1; i >= 0; i--) if (view.transcript[i].kind === 'user') return i;
    return -1;
  })();

  // (0.7.4) CHỈ lượt trả lời CUỐI CÙNG được «sáng» (đang xử lý). Một mục dở dang còn sót trong phiên cũ (extension bị tắt giữa lúc chạy) không bao giờ
  // được làm hai lượt cùng chạy cạnh nhau — host cũng đóng chúng lúc nạp phiên (healInterrupted); đây là chốt chặn thứ hai cho dữ liệu đã lưu/Remote cũ.
  const lastAssistantIdx = (() => {
    for (let i = view.transcript.length - 1; i >= 0; i--) if (view.transcript[i].kind === 'assistant') return i;
    return -1;
  })();

  // (lane:checkpoints-rewind) id tin mở lượt (không phải tin chen giữa) của từng mục — để gắn thanh thay đổi và thẻ «Quay lại» đúng lượt.
  const turnOf: (string | null)[] = [];
  {
    let cur: string | null = null;
    for (const it of view.transcript) {
      if (it.kind === 'user' && !it.steer) cur = it.id;
      turnOf.push(cur);
    }
  }
  const rw = view.rewind ?? null;

  return (
    <div class="chat">
      <div class="timeline" ref={scrollRef} onScroll={onScroll} tabIndex={-1}>
        <div class="timeline-inner" ref={innerRef}>
          {view.transcript.length === 0 ? (
            <Welcome view={view} hasAnyKey={hasAnyKey} />
          ) : (
            view.transcript.map((item, i) => {
              const isLast = i === view.transcript.length - 1;
              // (lane:cc-timeline-ui) đường ngăn ngày khi sang ngày mới + giờ nhỏ trên mỗi tin người dùng (giờ của câu trả lời nằm trong AssistantTurn).
              const mark = marks.get(item.id);
              const before = mark && (
                <>
                  {mark.day !== undefined && <DayDivider ts={mark.day} />}
                  {item.kind === 'user' && mark.time !== undefined && <Stamp ts={mark.time} />}
                </>
              );
              const next = view.transcript[i + 1];
              const endsTurn = !next || (next.kind === 'user' && !next.steer);
              const turnId = turnOf[i];
              const main =
                item.kind === 'user' ? (
                  <UserMessage item={item} canEdit={i === lastUserIdx && !view.running} busy={view.running} />
                ) : item.kind === 'assistant' ? (
                  <AssistantTurn item={item} live={view.running && !item.done && i === lastAssistantIdx} isLast={isLast} feedback={view.feedback?.[item.id]} />
                ) : (
                  <StandaloneNotice item={item} canRetry={isLast && !view.running} />
                );
              const userHead = item.kind === 'user' && !item.steer;
              const turn = endsTurn && turnId ? view.checkpoints?.find((c) => c.promptId === turnId) : undefined;
              return (
                <Fragment key={item.id}>
                  {before}
                  {main}
                  {userHead && <RewindTrigger promptId={item.id} view={view} />}
                  {userHead && rw && !rw.recent && rw.scope !== 'turn' && rw.promptId === item.id && <RewindCard view={view} rewind={rw} />}
                  {turn && <ChangeBar turn={turn} running={view.running && isLast} />}
                  {endsTurn && rw && !rw.recent && rw.scope === 'turn' && rw.promptId === turnId && <RewindCard view={view} rewind={rw} />}
                </Fragment>
              );
            })
          )}
          {rw?.recent && <RewindCard view={view} rewind={rw} />}
          {/* (0.7.2) Bảng lựa chọn nằm NGAY SAU lượt trả lời cuối, cuộn cùng nội dung (trước đây ở chân khung, trên ô nhập). */}
          {view.transcript.length > 0 && <OptionsBar options={view.options} running={view.running} />}
          {/* Thông báo dữ liệu của mô hình Locaith: thẻ ở cuối cuộc trò chuyện, không phải hộp thoại. */}
          {view.locaith?.card && <LocaithConsentCard info={view.locaith} account={view.account} />}
        </div>
      </div>
      {showPill && view.transcript.length > 0 && (
        <button
          type="button"
          class="scroll-pill"
          onClick={() => {
            stick.current = true;
            scrollToBottom(true);
            setShowPill(false);
          }}
        >
          <Icon name="arrow-down" size={14} />
          {t('scroll.bottom')}
        </button>
      )}
    </div>
  );
}
