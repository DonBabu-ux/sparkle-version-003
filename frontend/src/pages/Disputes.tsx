import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ShieldAlert, Clock, CheckCircle2, XCircle, Loader2, ChevronRight } from 'lucide-react';
import api from '../api/api';
import { logger } from '../utils/logger';
import ErrorRetry from '../components/ui/ErrorRetry';
import Skeleton from '../components/ui/Skeleton';

interface Dispute {
  dispute_id: string;
  order_id: string;
  reason: string;
  description?: string;
  status: string;
  resolution_notes?: string;
  created_at: string;
  resolved_at?: string;
  listing_title?: string;
}

const REASON_LABELS: Record<string, string> = {
  item_not_as_described: 'Not as described',
  no_show: 'The other person did not show up',
  payment_issue: 'Payment problem',
  safety_concern: 'Safety concern',
  other: 'Something else',
};

const STATUS_META: Record<string, { label: string; className: string; Icon: typeof Clock }> = {
  open: { label: 'Open', className: 'bg-amber-50 text-amber-700 border-amber-100', Icon: Clock },
  investigating: { label: 'Being reviewed', className: 'bg-blue-50 text-blue-700 border-blue-100', Icon: Loader2 },
  resolved: { label: 'Resolved', className: 'bg-emerald-50 text-emerald-700 border-emerald-100', Icon: CheckCircle2 },
  closed: { label: 'Closed', className: 'bg-slate-100 text-slate-600 border-slate-200', Icon: XCircle },
};

export default function Disputes() {
  const navigate = useNavigate();
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const loadDisputes = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const response = await api.get('/marketplace/disputes');
      setDisputes(response.data.disputes || []);
    } catch (err) {
      logger.error('Failed to load disputes:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDisputes();
  }, [loadDisputes]);

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#f8e7ed] dark:bg-zinc-900 text-marketplace-text font-sans pb-[env(safe-area-inset-bottom)]">
        <header className="sticky top-0 z-[1100] bg-white dark:bg-zinc-800 border-b border-marketplace-border px-4 pb-3 pt-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center gap-4">
          <button onClick={() => navigate(-1)} className="w-11 h-11 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <h1 className="text-[19px] font-black tracking-tight">Disputes</h1>
        </header>
        <main className="max-w-4xl mx-auto px-4 pt-6 space-y-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-3xl" />
          ))}
        </main>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-dvh bg-[#f8e7ed] dark:bg-zinc-900 text-marketplace-text font-sans flex items-center justify-center px-4">
        <ErrorRetry onRetry={loadDisputes} />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#f8e7ed] dark:bg-zinc-900 text-marketplace-text font-sans pb-[env(safe-area-inset-bottom)]">
      <header className="sticky top-0 z-[1100] bg-white dark:bg-zinc-800 border-b border-marketplace-border px-4 pb-3 pt-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center gap-4">
        <button onClick={() => navigate(-1)} className="w-11 h-11 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
          <ChevronLeft size={24} strokeWidth={2.5} />
        </button>
        <h1 className="text-[19px] font-black tracking-tight">Disputes</h1>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-6">
        {disputes.length === 0 ? (
          <div className="bg-white dark:bg-zinc-800 rounded-3xl p-10 text-center">
            <ShieldAlert className="mx-auto text-marketplace-muted mb-4" size={40} />
            <h2 className="font-black mb-1">No disputes</h2>
            <p className="text-sm text-marketplace-muted">
              If something goes wrong on an order you can report it from the order page, and it will show up here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {disputes.map((d) => {
              const meta = STATUS_META[d.status] || STATUS_META.open;
              return (
                <button
                  key={d.dispute_id}
                  onClick={() => navigate(`/marketplace/orders/${d.order_id}`)}
                  className="w-full text-left bg-white dark:bg-zinc-800 rounded-3xl p-5 border border-marketplace-border active:scale-[0.99] transition-transform"
                >
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <h2 className="font-black text-[15px] leading-tight">{REASON_LABELS[d.reason] || d.reason}</h2>
                    <span className={`shrink-0 inline-flex items-center gap-1.5 text-[11px] font-black px-2.5 py-1 rounded-full border ${meta.className}`}>
                      <meta.Icon size={12} />
                      {meta.label}
                    </span>
                  </div>

                  {d.listing_title && (
                    <p className="text-xs text-marketplace-muted mb-2">{d.listing_title}</p>
                  )}

                  {d.description && (
                    <p className="text-sm text-marketplace-muted mb-3 line-clamp-2">{d.description}</p>
                  )}

                  {d.status === 'resolved' && d.resolution_notes && (
                    <div className="bg-emerald-50 rounded-2xl p-3 text-xs text-emerald-800 mb-3">
                      <span className="font-black">Resolution: </span>
                      {d.resolution_notes}
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-marketplace-muted">
                      {new Date(d.created_at).toLocaleDateString()}
                    </span>
                    <ChevronRight size={16} className="text-marketplace-muted" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}