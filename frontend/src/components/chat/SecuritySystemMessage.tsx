import { useNavigate } from 'react-router-dom';
import { Shield, Clock, ShieldAlert } from 'lucide-react';

export interface SecuritySystemMessageProps {
  message: {
    message_id?: string;
    id?: string;
    content?: string;
    sent_at?: string;
    created_at?: string;
    metadata?: any;
  };
  onChangeDisappearing?: () => void;
}

function parseMeta(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return raw;
}

function formatEventTime(ts?: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * WhatsApp-style centered conversation system-message card.
 * Participates in normal timeline flow (never fixed/floating) and wraps cleanly on narrow screens.
 */
export default function SecuritySystemMessage({ message, onChangeDisappearing }: SecuritySystemMessageProps) {
  const navigate = useNavigate();
  const meta = parseMeta(message?.metadata);

  const systemType = meta?.system_type || '';
  const isDisappearing =
    systemType === 'disappearing_messages_change' ||
    String(meta?.setting_key || '').includes('disappearing');
  const isActivityAlert =
    meta?.event_type === 'screenshot_detected' ||
    meta?.event_type === 'screen_recording_detected';

  const title =
    meta?.title ||
    (isDisappearing
      ? 'Disappearing Messages'
      : isActivityAlert
      ? 'Security Activity'
      : 'Security Features & Message Control');

  const description = meta?.description || message?.content || 'Security settings updated.';
  const learnMoreTopic =
    meta?.learn_more_topic ||
    (isDisappearing ? 'disappearing-messages' : 'content-protection');
  const timeLabel = formatEventTime(message?.sent_at || message?.created_at || meta?.updated_at);

  const Icon = isDisappearing ? Clock : isActivityAlert ? ShieldAlert : Shield;
  const iconClass = isActivityAlert
    ? 'text-amber-400'
    : 'text-[#ff1493]/90';

  return (
    <div
      className="w-full flex justify-center my-2.5 px-3"
      data-testid="security-system-message"
    >
      <div className="max-w-[92%] sm:max-w-[440px] rounded-2xl bg-zinc-100/95 dark:bg-[#16161f]/90 border border-zinc-200 dark:border-white/10 px-4 py-2.5 text-center shadow-sm backdrop-blur-sm">
        <div className="inline-flex items-center justify-center gap-1.5 mb-1">
          <Icon size={14} className={iconClass} />
          <span className="text-[11px] font-semibold tracking-wide text-zinc-900 dark:text-white/90">
            {title}
          </span>
        </div>
        <p className="text-xs text-zinc-700 dark:text-white/75 leading-relaxed break-words">
          {description}
        </p>
        <div className="mt-1.5 flex items-center justify-center gap-2 text-[11px]">
          {timeLabel && <span className="text-zinc-500 dark:text-white/40">{timeLabel}</span>}
          {isDisappearing && onChangeDisappearing && (
            <button
              type="button"
              onClick={onChangeDisappearing}
              className="text-[#ff1493] hover:text-[#ff4ab0] font-semibold underline-offset-2 hover:underline transition-colors cursor-pointer"
            >
              Change
            </button>
          )}
          {learnMoreTopic && (
            <button
              type="button"
              onClick={() => navigate(`/messages/security-info/${learnMoreTopic}`)}
              className="text-[#ff1493] hover:text-[#ff4ab0] font-medium underline-offset-2 hover:underline transition-colors"
            >
              Learn more
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
