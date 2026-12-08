import React, { useRef, useState, useEffect } from 'react';
import { motion, useMotionValue, useTransform, animate } from 'framer-motion';
import { Archive, Trash2, Pin, Sparkles, VolumeX, Bookmark, Check, Star } from 'lucide-react';
import { clsx } from 'clsx';
import { IdentityManager } from '../../utils/identityManager';
import { VerifiedBadge } from '../common/VerifiedBadge';
import { formatChatTimestamp } from '../../utils/format';
import { resolveChatListDisplay } from '../../utils/chatListDisplay';
import { useChatStore } from '../../store/chatStore';

export interface StoryAvailabilityMeta {
  userId: string;
  hasActiveStory: boolean;
  totalCount: number;
  unseenCount: number;
  viewedCount: number;
  latestCreatedAt?: string | null;
  expiresAt?: string | null;
}

interface SparkleSwipeableChatItemProps {
  chat: any;
  isSelected: boolean;
  isActive?: boolean;
  domId?: string;
  isSelectionMode: boolean;
  user: any;
  onSelect: () => void;
  onOpen: () => void;
  onLongPress: () => void;
  onArchive: () => void;
  onDelete: () => void;
  formatMessageText: (text: string) => string;
  typingUsers: { chatId: string; name: string }[];
  referenceTime?: number;
  storyStatus?: StoryAvailabilityMeta | null;
  onOpenStory?: (partnerId: string) => void;
}

export const SparkleSwipeableChatItem: React.FC<SparkleSwipeableChatItemProps> = ({
  chat,
  isSelected,
  isActive = false,
  domId,
  isSelectionMode,
  user,
  onSelect,
  onOpen,
  onLongPress,
  onArchive,
  onDelete,
  formatMessageText,
  typingUsers,
  referenceTime,
  storyStatus,
  onOpenStory,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const archiveBg = useTransform(x, [0, 80], ['rgba(147, 51, 234, 0)', 'rgba(147, 51, 234, 0.4)']);
  const deleteBg = useTransform(x, [-80, 0], ['rgba(225, 29, 72, 0.4)', 'rgba(225, 29, 72, 0)']);
  const iconScale = useTransform(x, [-120, -50, 0, 50, 120], [1.3, 1, 0.8, 1, 1.3]);
  const actionOpacity = useTransform(x, [-130, -15, 0, 15, 130], [1, 0, 0, 0, 1]);

  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isPressing, setIsPressing] = useState(false);
  // Mouse must never arm swipe/long-press actions — only touch pointers may.
  const dragPointerTypeRef = useRef<string>('mouse');

  const itemIdentity = IdentityManager.resolveIdentity(chat);
  const isSelfChat = chat.chat_type === 'self' || chat.partner_id === (user?.id || user?.user_id);
  const displayName = isSelfChat ? 'Saved Messages' : itemIdentity.displayName;

  const currentUserId = user?.id || user?.user_id;
  const displayInfo = resolveChatListDisplay({
    chat,
    currentUserId,
    referenceTime,
  });

  // Reset swipe translation whenever selection mode changes
  useEffect(() => {
    if (isSelectionMode) {
      animate(x, 0, { type: 'spring', stiffness: 500, damping: 35 });
    }
  }, [isSelectionMode, x]);

  const handleTouchStart = () => {
    setIsPressing(true);
    pressTimer.current = setTimeout(() => {
      onLongPress();
      setIsPressing(false);
    }, 350);
  };

  const handleTouchEnd = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    setIsPressing(false);
  };

  const resetSwipeState = () => {
    animate(x, 0, { type: 'spring', stiffness: 500, damping: 35 });
  };

  const handleDragEnd = (_: any, info: any) => {
    // Mouse drags may visually move the row but must never trigger actions.
    if (dragPointerTypeRef.current !== 'touch') {
      resetSwipeState();
      return;
    }
    const width = containerRef.current?.offsetWidth || 350;
    // 35% responsive threshold based on container width
    const threshold = Math.max(110, width * 0.35);

    if (info.offset.x > threshold) {
      resetSwipeState();
      onArchive();
    } else if (info.offset.x < -threshold) {
      resetSwipeState();
      onDelete();
    } else {
      // Tiny swipes < 35% spring back to 0 without triggering any action
      resetSwipeState();
    }
  };

  const timeLabel = formatChatTimestamp(chat.last_message_time || chat.last_message_at);
  // Connect-page default for users without a photo (matches /connect)
  const chatAvatar = isSelfChat
    ? null
    : (chat.avatar_url || chat.partner_avatar || chat.partner_photo || chat.profile_photo || itemIdentity.avatar);
  // Unread for THIS chat, from two sources.
  //
  // `unreadCounts` is the live map: it starts empty on every app load and is
  // only written by socket arrivals, mark-unread, and mark-read. It carries
  // nothing on first paint.
  //
  // `chat.unread_count` is the server's count, carried on the inbox row.
  //
  // Reading only the live map meant every card showed 0 on a fresh load while
  // the hub badge — which sums the server value — reported 18. Same precedence
  // rule as components/SparkleHub.tsx: the live value wins where the store has
  // one for this chat, otherwise the server's row is the answer.
  const liveUnreadRaw = useChatStore((s) => s.unreadCounts[chat.chat_id]);
  const liveUnread = typeof liveUnreadRaw === 'number' ? liveUnreadRaw : null;
  const serverUnread = Math.max(0, Number(chat.unread_count) || 0);
  const unreadCount = liveUnread !== null ? Math.max(liveUnread, serverUnread) : serverUnread;

  return (
    <div ref={containerRef} id={domId} className="relative overflow-hidden group select-none">
      {/* Background Swipe Actions Indicators - Opacity strictly 0 when unswiped */}
      <motion.div
        style={{ backgroundColor: archiveBg, opacity: actionOpacity }}
        className="absolute inset-0 flex items-center justify-start pl-6 z-0 pointer-events-none"
      >
        <motion.div style={{ scale: iconScale }} className="flex items-center gap-2 text-purple-300 font-bold text-xs">
          <Archive size={20} />
          <span>Archive</span>
        </motion.div>
      </motion.div>

      <motion.div
        style={{ backgroundColor: deleteBg, opacity: actionOpacity }}
        className="absolute inset-0 flex items-center justify-end pr-6 z-0 pointer-events-none"
      >
        <motion.div style={{ scale: iconScale }} className="flex items-center gap-2 text-rose-300 font-bold text-xs">
          <span>Delete</span>
          <Trash2 size={20} />
        </motion.div>
      </motion.div>

      {/* Foreground Flat Chat Item Row */}
      <motion.div
        drag={isSelectionMode ? false : "x"}
        dragDirectionLock={true}
        dragConstraints={{ left: -140, right: 140 }}
        dragElastic={0.15}
        onDragStart={(e: any) => { dragPointerTypeRef.current = e?.pointerType || 'mouse'; }}
        onDragEnd={handleDragEnd}
        style={{ x }}
        onPointerDown={(e) => {
          dragPointerTypeRef.current = e.pointerType || 'mouse';
          if (e.pointerType === 'touch') handleTouchStart();
        }}
        onPointerUp={handleTouchEnd}
        onPointerLeave={handleTouchEnd}
        onPointerCancel={(e) => { handleTouchEnd(); if (e.pointerType === 'touch') resetSwipeState(); }}
        onClick={() => {
          if (isSelectionMode) {
            onSelect();
          } else {
            onOpen();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={`Chat with ${displayName}${liveUnread > 0 ? `, ${liveUnread} unread` : ''}${isActive ? ' (open)' : ''}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (isSelectionMode) {
              onSelect();
            } else {
              onOpen();
            }
          }
        }}
        className={clsx(
          "relative z-10 px-5 py-3.5 transition-colors duration-150 cursor-pointer flex items-center gap-3.5 bg-white dark:bg-[#13131a]",
          isSelected
            ? 'bg-[#ff1493]/15'
            : isActive
              ? 'bg-black/[0.06] dark:bg-white/[0.07] shadow-[inset_3px_0_0_0_#ff1493]'
              : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:bg-black/[0.05] dark:active:bg-white/[0.04]',
          isPressing && 'scale-[0.99] opacity-90',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#ff1493]/60'
        )}
      >

        {/* Avatar / Presence / Selection checkmark badge */}
        <div className="relative shrink-0">
          {isSelected && (
            <div className="absolute -top-1 -left-1 z-20 w-5 h-5 bg-[#ff1493] rounded-full flex items-center justify-center text-white shadow-md animate-in zoom-in-75">
              <Check size={12} strokeWidth={3} />
            </div>
          )}
          {isSelfChat ? (
            <div className="w-[52px] h-[52px] rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center text-white shadow-md">
              <Bookmark size={22} />
            </div>
          ) : (() => {
            const isGroupChat = Boolean(chat.is_group || chat.chat_type === 'group' || chat.group_id);
            const hasStory = !isGroupChat && Boolean(storyStatus?.hasActiveStory);
            const isUnseen = hasStory && (storyStatus!.unseenCount > 0);
            const isPartial = hasStory && (storyStatus!.unseenCount > 0 && storyStatus!.viewedCount > 0);
            const isFullyViewed = hasStory && (storyStatus!.unseenCount === 0 && storyStatus!.totalCount > 0);

            const ringClass = isPartial
              ? 'rounded-full p-[2.5px] border-2 border-dashed border-[#ff1493]'
              : isUnseen
                ? 'rounded-full ring-[2.5px] ring-[#ff1493] ring-offset-2 ring-offset-white dark:ring-offset-[#13131a]'
                : isFullyViewed
                  ? 'rounded-full ring-2 ring-zinc-400/50 dark:ring-white/25 ring-offset-2 ring-offset-white dark:ring-offset-[#13131a]'
                  : '';

            const avatarImg = (
              <img
                src={(chatAvatar && chatAvatar !== '/logo.png') ? chatAvatar : '/uploads/avatars/no-profile.png'}
                className={clsx(
                  'rounded-full object-cover border border-black/10 dark:border-white/10 shadow-md',
                  isPartial ? 'w-[47px] h-[47px]' : 'w-[52px] h-[52px]'
                )}
                alt=""
              />
            );

            if (hasStory && onOpenStory && !isSelectionMode && chat.partner_id) {
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenStory(String(chat.partner_id));
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label={`View ${displayName}'s story`}
                  data-testid={`story-ring-${chat.partner_id}`}
                  className={clsx(
                    'block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff1493] active:scale-95 transition-transform',
                    ringClass
                  )}
                >
                  {avatarImg}
                </button>
              );
            }

            return <div className={ringClass}>{avatarImg}</div>;
          })()}
          {itemIdentity.presence.showPresence && itemIdentity.presence.isOnline && !isSelfChat && !isSelected && (
            <div className="absolute -bottom-0.5 -right-0.5 z-20 w-4 h-4 bg-emerald-500 border-[2.5px] border-white dark:border-[#13131a] rounded-full pointer-events-none" />
          )}
        </div>


        {/* Content & Details */}
        <div className="flex-1 min-w-0 pr-2">
          <div className="flex justify-between items-center mb-0.5">
            <h4 className={clsx(
              "text-[15px] tracking-tight truncate leading-tight flex items-center gap-1.5",
              liveUnread > 0 ? 'font-black text-[#18181b] dark:text-[#f5f5f5]' : 'font-semibold text-[#18181b]/90 dark:text-[#f5f5f5]/90'
            )}>
              {displayName}
              {!isSelfChat && (
                <VerifiedBadge accountType={itemIdentity.accountType} isVerified={itemIdentity.badge.show} color={itemIdentity.badge.color} size="xs" />
              )}
              {Boolean(chat.is_priority) && (
                <span className="inline-flex items-center text-amber-400" title="Sparkle Priority">
                  <Star size={13} className="fill-amber-400 text-amber-400 shrink-0" />
                </span>
              )}
              {Boolean(chat.is_pinned) && <Pin size={12} className="text-[#ff1493] fill-[#ff1493] shrink-0" />}
              {Boolean(chat.is_favorite) && (
                <span className="inline-flex items-center text-purple-400 animate-pulse">
                  <Sparkles size={13} className="fill-purple-400 shrink-0" />
                </span>
              )}
              {Boolean(chat.is_muted) && <VolumeX size={12} className="text-purple-400 shrink-0" />}
            </h4>

            {/* Gate on the resolved count, not the live map: the live map is
                empty until the first socket event, which is why a card with 9
                unread on the server showed no pill at all. */}
            {unreadCount > 0 && (
              <span
                className="shrink-0 inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-[#ff1493] text-white text-[11px] font-black leading-none ml-2"
                aria-label={`${unreadCount} unread messages`}
              >
                {unreadCount > 999 ? '999+' : unreadCount}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex-1 min-w-0">
              {(() => {
                const typingUser = typingUsers.find(t => t.chatId === chat.chat_id);
                if (typingUser) {
                  return (
                    <div className="flex items-center gap-1.5 truncate">
                      <p className="text-[13px] font-bold text-[#ff1493] italic truncate">
                        {typingUser.name ? `${typingUser.name} is typing • • •` : 'is typing • • •'}
                      </p>
                      <span className="text-[10px] font-bold text-black/20 dark:text-white/20 lowercase shrink-0">· {timeLabel}</span>
                    </div>
                  );
                }

                if (displayInfo.mode === 'unread_summary') {
                  return (
                    <div className="flex items-center gap-1.5 truncate">
                      <p className="text-[13px] font-bold text-black/80 dark:text-white/80 truncate flex-1">
                        {displayInfo.unreadSummary}
                      </p>
                      <span className="text-[10px] font-bold text-black/30 dark:text-white/30 lowercase shrink-0">· {timeLabel}</span>
                    </div>
                  );
                }

                const rawText = chat.last_message_type === 'attachment'
                   ? 'Story reply'
                  : chat.last_message
                  ? formatMessageText(chat.last_message)
                  : 'Sent a photo';

                const previewText = displayInfo.senderPrefix ? `${displayInfo.senderPrefix}${rawText}` : rawText;

                return (
                  <div className="flex items-center gap-1.5 truncate">
                    <p className="text-[13px] font-normal text-black/45 dark:text-white/45 truncate flex-1 min-w-0">
                      {previewText}
                    </p>
                    {displayInfo.middleLabel && (
                      <span className={clsx(
                        "text-[11px] shrink-0 font-medium",
                        displayInfo.middleLabel === 'Seen' ? "text-sky-400/90" :
                        displayInfo.middleLabel === 'Active now' ? "text-emerald-400/90" :
                        displayInfo.middleLabel === 'Failed' ? "text-rose-400/90" :
                        "text-black/50 dark:text-white/50"
                      )}>
                        · {displayInfo.middleLabel}
                      </span>
                    )}
                    {timeLabel && (
                      <span className="text-[10px] font-bold text-black/30 dark:text-white/30 lowercase shrink-0">· {timeLabel}</span>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};


