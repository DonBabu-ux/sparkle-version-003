import React from 'react';
import {
  BookOpen,
  Megaphone,
  ListChecks,
  Calendar,
  FileText,
  Info,
  Paperclip,
  Clock,
  Award,
  MapPin,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react';

export type StructuredCardType =
  | 'assignment'
  | 'announcement'
  | 'instructions'
  | 'event_notice'
  | 'study_material'
  | 'information_card';

export interface StructuredAttachment {
  name: string;
  url: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface StructuredCodePayload {
  version?: number;
  type: StructuredCardType;
  title?: string;
  heading?: string;
  eventName?: string;
  subject?: string;
  category?: string;
  priority?: 'normal' | 'high' | 'urgent' | string;
  description?: string;
  body?: string;
  instructions?: string[];
  steps?: string[];
  notes?: string[];
  fields?: { label: string; value: string }[];
  deadline?: string | null;
  marks?: number | null;
  date?: string;
  time?: string;
  venue?: string;
  imageUrl?: string | null;
  attachments?: StructuredAttachment[];
  publisher?: string;
  publishedAt?: string;
}

const VALID_TYPES = new Set<StructuredCardType>([
  'assignment',
  'announcement',
  'instructions',
  'event_notice',
  'study_material',
  'information_card',
]);

function parsePayload(raw: any): StructuredCodePayload | null {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (!VALID_TYPES.has(obj.type)) return null;
  return obj as StructuredCodePayload;
}

function formatReadableDate(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

export const StructuredCodeMessageCard: React.FC<{
  rawPayload: any;
  fallbackText?: string;
}> = ({ rawPayload, fallbackText }) => {
  const payload = parsePayload(rawPayload);

  if (!payload) {
    return (
      <div className="rounded-2xl bg-[#16161f] border border-amber-500/30 p-3.5 text-left max-w-full">
        <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold">
          <AlertTriangle size={14} />
          <span>Structured message could not be displayed</span>
        </div>
        {fallbackText && (
          <p className="text-xs text-white/70 mt-1 break-words">{fallbackText}</p>
        )}
      </div>
    );
  }

  const badgeAndIcon: Record<
    StructuredCardType,
    { label: string; Icon: React.ComponentType<{ size?: number; className?: string }> }
  > = {
    assignment: { label: payload.subject || 'Assignment', Icon: BookOpen },
    announcement: { label: payload.category || 'Announcement', Icon: Megaphone },
    instructions: { label: 'Instructions', Icon: ListChecks },
    event_notice: { label: 'Event Notice', Icon: Calendar },
    study_material: { label: payload.subject || payload.category || 'Study Material', Icon: FileText },
    information_card: { label: 'Information', Icon: Info },
  };

  const { label: badgeLabel, Icon } = badgeAndIcon[payload.type];
  const titleText = payload.title || payload.heading || payload.eventName || 'Notice';
  const bodyText = payload.description || payload.body || '';
  const listItems =
    payload.type === 'assignment'
      ? payload.instructions
      : payload.type === 'instructions'
      ? payload.steps
      : undefined;
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];

  return (
    <div
      className="rounded-2xl bg-[#13131d] border border-white/15 overflow-hidden text-left shadow-md max-w-full w-full"
      data-testid="structured-code-card"
    >
      {/* Compact Header */}
      <div className="px-3.5 py-2.5 bg-white/[0.04] border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-6 h-6 rounded-lg bg-[#ff1493]/15 border border-[#ff1493]/30 flex items-center justify-center shrink-0">
            <Icon size={13} className="text-[#ff1493]" />
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-pink-300 truncate">
            {badgeLabel}
          </span>
        </div>
        {payload.type === 'assignment' && payload.marks != null && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#ff1493]/20 text-pink-200 text-[10px] font-bold shrink-0">
            <Award size={11} />
            {payload.marks} MARKS
          </span>
        )}
        {payload.type === 'announcement' && payload.priority && payload.priority !== 'normal' && (
          <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold uppercase shrink-0">
            {payload.priority}
          </span>
        )}
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-2.5">
        <h4 className="text-[15px] font-bold text-white leading-snug break-words">
          {titleText}
        </h4>

        {bodyText && (
          <p className="text-xs text-white/80 leading-relaxed whitespace-pre-wrap break-words">
            {bodyText}
          </p>
        )}

        {payload.imageUrl && safeHref(payload.imageUrl) && (
          <img
            src={safeHref(payload.imageUrl)!}
            alt={titleText}
            className="w-full max-h-52 object-cover rounded-xl border border-white/10"
          />
        )}

        {/* Deadline */}
        {payload.deadline && (
          <div className="flex items-center gap-1.5 text-xs text-pink-200 bg-[#ff1493]/10 border border-[#ff1493]/25 rounded-xl px-2.5 py-1.5">
            <Clock size={13} className="text-[#ff1493] shrink-0" />
            <span className="font-semibold">Deadline:</span>
            <span className="truncate">{formatReadableDate(payload.deadline)}</span>
          </div>
        )}

        {/* Event metadata */}
        {payload.type === 'event_notice' && (payload.date || payload.time || payload.venue) && (
          <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5 space-y-1 text-xs text-white/80">
            {(payload.date || payload.time) && (
              <div className="flex items-center gap-1.5">
                <Calendar size={13} className="text-[#ff1493] shrink-0" />
                <span>{[payload.date, payload.time].filter(Boolean).join(' · ')}</span>
              </div>
            )}
            {payload.venue && (
              <div className="flex items-center gap-1.5">
                <MapPin size={13} className="text-[#ff1493] shrink-0" />
                <span className="break-words">{payload.venue}</span>
              </div>
            )}
          </div>
        )}

        {/* Instructions / Steps */}
        {Array.isArray(listItems) && listItems.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-wider text-white/60">
              {payload.type === 'assignment' ? 'Instructions' : 'Steps'}
            </p>
            <ol className="list-decimal pl-4 space-y-1 text-xs text-white/85">
              {listItems.map((step, i) => (
                <li key={i} className="leading-relaxed break-words">
                  {step}
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Notes (instructions) */}
        {Array.isArray(payload.notes) && payload.notes.length > 0 && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-2.5 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Important Notes
            </p>
            <ul className="list-disc pl-4 space-y-0.5 text-xs text-white/80">
              {payload.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Information Card fields */}
        {Array.isArray(payload.fields) && payload.fields.length > 0 && (
          <div className="rounded-xl bg-white/[0.04] border border-white/10 divide-y divide-white/10">
            {payload.fields.map((f, i) => (
              <div key={i} className="px-3 py-2 flex items-start justify-between gap-3 text-xs">
                <span className="text-white/55 font-medium shrink-0">{f.label}</span>
                <span className="text-white/90 font-semibold text-right break-words">
                  {f.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Attachments */}
        {attachments.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/50">
              Attachments
            </p>
            <div className="space-y-1">
              {attachments.map((att, i) => {
                const href = safeHref(att.url);
                if (!href) return null;
                return (
                  <a
                    key={i}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs text-white/85 transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      <Paperclip size={12} className="text-[#ff1493] shrink-0" />
                      <span className="truncate">{att.name}</span>
                    </span>
                    <ExternalLink size={12} className="text-white/45 shrink-0" />
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {/* Publisher footer */}
        {payload.publisher && (
          <div className="pt-1 border-t border-white/10 flex items-center justify-between text-[10px] text-white/45">
            <span>Published by {payload.publisher}</span>
            {payload.publishedAt && (
              <span>{new Date(payload.publishedAt).toLocaleDateString()}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
