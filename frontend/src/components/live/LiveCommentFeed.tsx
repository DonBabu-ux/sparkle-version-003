import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Pin, ChevronDown } from 'lucide-react';
import type { StreamComment } from './types';

interface LiveCommentFeedProps {
  comments: StreamComment[];
  pinnedComment: StreamComment | null;
  onSelectComment?: (comment: StreamComment) => void;
  bottomOffsetClass?: string;
}

const CommentRow = React.memo(({
  comment,
  onSelect,
}: {
  comment: StreamComment;
  onSelect?: (c: StreamComment) => void;
}) => {
  if (comment.isSystem) {
    return (
      <div className="bg-black/35 backdrop-blur-sm rounded-full px-3 py-1 self-start max-w-[85%] border border-white/5">
        <span className="text-[11px] font-semibold text-[#ff70b8]">@{comment.username}</span>{' '}
        <span className="text-[11px] text-white/80">{comment.content}</span>
      </div>
    );
  }

  const avatar =
    comment.avatar_url ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(comment.username)}&background=ff1493&color=fff&size=48`;

  return (
    <button
      type="button"
      onClick={() => onSelect?.(comment)}
      className="bg-black/45 backdrop-blur-md rounded-2xl px-2.5 py-1.5 self-start max-w-[90%] text-left border border-white/5 hover:border-white/20 transition-colors flex items-start gap-2"
    >
      <img
        src={avatar}
        alt=""
        className="w-5 h-5 rounded-full object-cover shrink-0 mt-0.5 border border-white/15"
      />
      <div className="min-w-0 flex-1 leading-snug">
        <span className="inline-flex items-center gap-1 mr-1.5 align-middle">
          <span className="text-[11px] font-bold text-white/75">@{comment.username}</span>
          {comment.isHost && (
            <span className="bg-[#ff1493] text-white px-1.5 py-0.2 rounded text-[8px] font-black uppercase">
              Host
            </span>
          )}
          {comment.isGuest && (
            <span className="bg-cyan-500 text-black px-1.5 py-0.2 rounded text-[8px] font-black uppercase">
              Guest
            </span>
          )}
          {comment.isModerator && (
            <span className="bg-emerald-500 text-black px-1.5 py-0.2 rounded text-[8px] font-black uppercase">
              Mod
            </span>
          )}
        </span>
        <span className="text-xs text-white font-normal break-words">{comment.content}</span>
      </div>
    </button>
  );
});

export const LiveCommentFeed: React.FC<LiveCommentFeedProps> = React.memo(({
  comments,
  pinnedComment,
  onSelectComment,
  bottomOffsetClass = 'bottom-[calc(var(--ime-height,0px)+var(--safe-area-inset-bottom,0px)+84px)]',
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom < 36;
    setAutoScroll(isNearBottom);
    if (isNearBottom) {
      setHasUnreadBelow(false);
    }
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setAutoScroll(true);
    setHasUnreadBelow(false);
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (autoScroll) {
      el.scrollTop = el.scrollHeight;
    } else if (comments.length > 0) {
      setHasUnreadBelow(true);
    }
  }, [comments, autoScroll]);

  const visibleComments = comments.slice(-60);

  return (
    <div className={`absolute ${bottomOffsetClass} left-3 right-16 z-20 flex flex-col gap-1.5 pointer-events-auto transition-[bottom] duration-150`}>
      {pinnedComment && (
        <div className="bg-[#141420]/90 border border-[#ff1493]/60 rounded-xl px-3 py-2 backdrop-blur-md flex items-start gap-2 max-w-sm shadow-lg">
          <Pin size={13} className="text-[#ff1493] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-black text-[#ff1493] uppercase tracking-wider">Pinned</span>
              <span className="text-[10px] font-bold text-white/55">@{pinnedComment.username}</span>
            </div>
            <p className="text-xs text-white font-medium break-words mt-0.5">{pinnedComment.content}</p>
          </div>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="max-h-[240px] overflow-y-auto no-scrollbar flex flex-col gap-1.5 pr-1"
      >
        {visibleComments.map((c) => (
          <CommentRow key={c.id} comment={c} onSelect={onSelectComment} />
        ))}
      </div>

      {hasUnreadBelow && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="self-start bg-[#ff1493] text-white text-[10px] font-bold px-2.5 py-1 rounded-full flex items-center gap-1 shadow-md active:scale-95"
        >
          <span>New comments</span>
          <ChevronDown size={12} />
        </button>
      )}
    </div>
  );
});
