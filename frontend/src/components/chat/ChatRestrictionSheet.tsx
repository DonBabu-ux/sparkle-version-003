import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldAlert, Lock, Clock, CheckCircle2, XCircle } from 'lucide-react';
import {
  chatRestrictionsApi,
  formatCountdown,
  type ChatRestrictionStatusDto,
} from '../../services/chatRestrictionsApi';
import { confirmDialog } from '../../store/dialogStore';
import { showError, showSuccess } from '../../utils/toast';
import Spinner from '../ui/Spinner';

const PRESET_DURATIONS = [
  { label: '1 minute', seconds: 60 },
  { label: '5 minutes', seconds: 300 },
  { label: '10 minutes', seconds: 600 },
  { label: '15 minutes', seconds: 900 },
  { label: '30 minutes', seconds: 1800 },
  { label: '1 hour', seconds: 3600 },
];

interface Props {
  chatId: string;
  partnerId: string;
  partnerName: string;
  onBack: () => void;
  onStatusChange?: (status: ChatRestrictionStatusDto) => void;
}

export default function ChatRestrictionSheet({
  chatId,
  partnerId,
  partnerName,
  onBack,
  onStatusChange,
}: Props) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ChatRestrictionStatusDto | null>(null);
  const [customMinutes, setCustomMinutes] = useState('45');
  const [remaining, setRemaining] = useState(0);

  const load = async () => {
    setLoading(true);
    try {
      const s = await chatRestrictionsApi.getStatus(chatId);
      setStatus(s);
      onStatusChange?.(s);
      if (s.partnerRestriction) {
        setRemaining(
          Math.max(0, Math.ceil((new Date(s.partnerRestriction.expiresAt).getTime() - Date.now()) / 1000))
        );
      } else {
        setRemaining(0);
      }
    } catch {
      showError('Could not load restriction status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [chatId]);

  useEffect(() => {
    const activeExp = status?.partnerRestriction?.expiresAt;
    if (!activeExp) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((new Date(activeExp).getTime() - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) {
        clearInterval(timer);
        void load();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [status?.partnerRestriction?.expiresAt]);

  const toggleContentProtection = async () => {
    if (!status || busy) return;
    setBusy(true);
    try {
      const next = !status.contentProtectionEnabled;
      await chatRestrictionsApi.setContentProtection(chatId, next);
      await load();
      showSuccess(next ? 'Content Protection enabled' : 'Content Protection turned off');
    } catch {
      showError('Failed to update Content Protection');
    } finally {
      setBusy(false);
    }
  };

  const applyTimedRestriction = async (seconds: number, label: string) => {
    if (busy) return;
    const confirmed = await confirmDialog(
      `Restrict messaging for ${label}?\n\nDuring this period, ${partnerName} will not be able to send messages or forward content into this conversation.`
    );
    if (!confirmed) return;

    setBusy(true);
    try {
      await chatRestrictionsApi.createRestriction(chatId, seconds, partnerId);
      await load();
      showSuccess(`Messaging restricted for ${label}`);
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not apply messaging restriction');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelRestriction = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await chatRestrictionsApi.cancelRestriction(chatId);
      await load();
      showSuccess('Messaging restriction lifted');
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not cancel restriction');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#1b1b24] text-white">
      <div className="px-4 py-3.5 border-b border-white/10 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </button>
        <div>
          <h3 className="text-base font-bold">Restrict</h3>
          <p className="text-[11px] text-white/50">Content protection &amp; timed messaging controls</p>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {loading || !status ? (
          <div className="py-12 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <>
            {/* A. Content Protection */}
            <section className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#ff1493]/15 text-[#ff1493] flex items-center justify-center shrink-0 mt-0.5">
                    <Lock size={18} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold">Protect conversation content</h4>
                    <p className="text-xs text-white/60 leading-relaxed mt-0.5">
                      Prevent messages and media from being forwarded or exported from this conversation. Overrides Allow Forward.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleContentProtection()}
                  className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                    status.contentProtectionEnabled ? 'bg-[#ff1493]' : 'bg-white/15'
                  }`}
                  aria-label="Toggle content protection"
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      status.contentProtectionEnabled ? 'translate-x-5' : ''
                    }`}
                  />
                </button>
              </div>
              <div className="text-[11px] font-semibold text-white/50">
                Status:{' '}
                <span className={status.contentProtectionEnabled ? 'text-emerald-400' : 'text-white/60'}>
                  {status.contentProtectionEnabled ? 'Protected (Forwarding & Export Blocked)' : 'Standard'}
                </span>
              </div>
            </section>

            {/* B. Timed Messaging Restriction */}
            <section className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldAlert size={18} />
                </div>
                <div>
                  <h4 className="text-sm font-bold">Restrict messaging</h4>
                  <p className="text-xs text-white/60 leading-relaxed mt-0.5">
                    Temporarily prevent {partnerName} from sending messages or forwarding content into this conversation.
                  </p>
                </div>
              </div>

              {status.partnerRestriction ? (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-300 flex items-center gap-1.5">
                      <Clock size={14} /> Active Restriction
                    </span>
                    <span className="font-mono font-bold text-white">{formatCountdown(remaining)}</span>
                  </div>
                  <p className="text-white/70">
                    Restricted: <strong>{partnerName}</strong> · Ends at{' '}
                    {new Date(status.partnerRestriction.expiresAt).toLocaleTimeString()}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCancelRestriction()}
                    className="w-full py-2 rounded-xl bg-white/10 hover:bg-white/15 font-bold text-white flex items-center justify-center gap-1.5"
                  >
                    <XCircle size={14} /> Lift Restriction Early
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {PRESET_DURATIONS.map((p) => (
                      <button
                        key={p.seconds}
                        type="button"
                        disabled={busy}
                        onClick={() => void applyTimedRestriction(p.seconds, p.label)}
                        className="py-2.5 px-3 rounded-xl bg-white/[0.06] hover:bg-[#ff1493]/20 border border-white/10 hover:border-[#ff1493]/40 text-xs font-semibold text-left transition-colors"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex gap-2 pt-1">
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      value={customMinutes}
                      onChange={(e) => setCustomMinutes(e.target.value)}
                      className="w-24 px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-xs text-white outline-none"
                      aria-label="Custom duration in minutes"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const mins = Math.max(1, Math.min(10080, Number(customMinutes) || 5));
                        void applyTimedRestriction(mins * 60, `${mins} minute${mins === 1 ? '' : 's'}`);
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-[#ff1493] text-white text-xs font-bold"
                    >
                      Custom Duration (min)
                    </button>
                  </div>
                </>
              )}

              {status.isRestrictedForMe && status.myRestriction && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center gap-2">
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>You are currently restricted from sending messages in this conversation.</span>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
