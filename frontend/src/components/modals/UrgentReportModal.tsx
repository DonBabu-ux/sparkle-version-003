import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, X, AlertTriangle, Send, ArrowRight } from 'lucide-react';
import api from '../../api/api';
import Spinner from '../ui/Spinner';
import { logger } from '../../utils/logger';
import { showSuccess, showError } from '../../utils/toast';
import { useModalA11y } from '../../hooks/useModalA11y';

interface UrgentReportModalProps {
  onClose: () => void;
}

const CATEGORIES = [
  { value: 'account', label: 'Account & Security' },
  { value: 'marketplace', label: 'Marketplace' },
  { value: 'moment', label: 'Moments/Feed' },
  { value: 'group', label: 'Groups' },
  { value: 'billing', label: 'Billing/Payouts' },
  { value: 'other', label: 'Other' },
];

/**
 * Urgent escalation sheet: files a support ticket with `priority: 'urgent'`.
 *
 * Previously the Messages FAB "Urgent" action navigated to the full /support
 * page, so an urgent report was three taps and a page-load away. The ticket
 * contract is identical to Support.tsx's own form (POST /support/tickets), so
 * the same backend route serves both — it just pre-sets urgency and skips the
 * route change. Keeping them on one endpoint avoids a second write path.
 */
export default function UrgentReportModal({ onClose }: UrgentReportModalProps) {
  const navigate = useNavigate();
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('account');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Closing with content would silently discard the report — confirm first.
  const attemptClose = () => {
    if ((subject.trim() || description.trim()) && !window.confirm('Discard this urgent report?')) return;
    onClose();
  };

  // Conditionally mounted by Navbar: open whenever rendered.
  const a11yRef = useModalA11y(true, attemptClose);

  const handleSubmit = async () => {
    if (!description.trim() || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.post('/support/tickets', {
        subject: subject.trim() || undefined,
        category,
        description: description.trim(),
        priority: 'urgent',
      });
      if (res.data?.success) {
        showSuccess(res.data?.message || 'Urgent report sent. Our team will review it shortly.');
        onClose();
      } else {
        showError('Could not send your report. Please try again.');
      }
    } catch (err) {
      logger.error('Urgent report failed:', err);
      showError(err?.response?.data?.error || 'Failed to send your report. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={a11yRef} role="dialog" aria-modal="true" tabIndex={-1} className="flex flex-col bg-white dark:bg-zinc-800 rounded-3xl overflow-hidden shadow-2xl relative max-h-[90vh]">

      {/* Header */}
      <div className="flex items-center justify-between px-6 py-5 border-b border-gray-50 dark:border-zinc-800 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 bg-amber-500 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-amber-500/20">
            <ShieldAlert size={20} />
          </div>
          <div>
            <h3 className="font-black text-xl text-gray-900 dark:text-zinc-100 tracking-tight uppercase italic leading-none">Urgent Report</h3>
            <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest mt-0.5">Escalated to the support team</p>
          </div>
        </div>
        <button
          className="w-9 h-9 rounded-xl bg-gray-50 dark:bg-white dark:bg-zinc-800/5 flex items-center justify-center text-gray-400 dark:text-zinc-300 hover:text-primary hover:bg-primary/5 transition-all active:scale-90"
          onClick={attemptClose}
        >
          <X size={18} strokeWidth={2.5} />
        </button>
      </div>

      {/* Body (scrollable) */}
      <div className="flex-1 overflow-y-auto no-scrollbar">
        <div className="p-6 space-y-5">

          {/* Priority notice */}
          <div className="flex items-start gap-3 p-4 bg-amber-50 rounded-2xl border border-amber-100">
            <div className="w-9 h-9 bg-white dark:bg-zinc-800 rounded-xl flex items-center justify-center text-amber-500 shadow-sm flex-shrink-0">
              <AlertTriangle size={16} />
            </div>
            <span className="text-[10px] font-bold text-amber-600/80 uppercase tracking-widest leading-relaxed">
              For anything needing immediate attention — security issues, stuck payments, or accounts in trouble. For routine questions use the Help Centre instead.
            </span>
          </div>

          {/* Subject */}
          <div>
            <label className="block text-[9px] font-black text-gray-400 dark:text-zinc-300 uppercase tracking-widest mb-2 px-1">
              Subject <span className="text-gray-300 dark:text-zinc-600">(optional)</span>
            </label>
            <input
              type="text"
              placeholder="Short summary of what's wrong"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-5 py-4 bg-gray-50 dark:bg-white dark:bg-zinc-800/5 border-2 border-transparent rounded-2xl outline-none font-semibold text-base text-gray-800 dark:text-zinc-200 placeholder:text-gray-300 dark:placeholder:text-zinc-600 focus:bg-white dark:bg-zinc-800 focus:border-primary/20 transition-all"
            />
          </div>

          {/* Category */}
          <div>
            <label className="block text-[9px] font-black text-gray-400 dark:text-zinc-300 uppercase tracking-widest mb-2 px-1">What's affected?</label>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setCategory(c.value)}
                  className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest border-2 transition-all ${
                    category === c.value
                      ? 'border-primary bg-primary text-white shadow-lg shadow-primary/20'
                      : 'border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-white dark:bg-zinc-800/5 text-gray-400 dark:text-zinc-300 hover:border-primary/20 hover:bg-white dark:bg-zinc-800'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <div className="flex items-center gap-2 mb-2 px-1">
              <AlertTriangle size={12} className="text-primary" />
              <label className="text-[9px] font-black text-gray-400 dark:text-zinc-300 uppercase tracking-widest">What happened?</label>
            </div>
            <textarea
              className="w-full p-5 bg-gray-50 dark:bg-white dark:bg-zinc-800/5 border-2 border-transparent rounded-2xl outline-none font-semibold text-lg text-gray-800 dark:text-zinc-200 placeholder:text-gray-300 dark:placeholder:text-zinc-600 dark:placeholder:text-zinc-600 focus:bg-white dark:bg-zinc-800 focus:border-primary/20 transition-all min-h-[140px] resize-none leading-snug"
              placeholder="Describe the issue in as much detail as you can..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="px-6 pb-6 pt-3 flex-shrink-0 border-t border-gray-50 dark:border-zinc-800 space-y-3">
        {/* Escape hatch to the full Help Centre, where non-urgent tickets belong */}
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10px] font-bold text-gray-400 dark:text-zinc-300 uppercase tracking-widest">Not an emergency?</span>
          <button
            type="button"
            onClick={() => {
              onClose();
              navigate('/support');
            }}
            className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-primary hover:gap-2.5 transition-all"
          >
            Help Centre
            <ArrowRight size={14} strokeWidth={2.5} />
          </button>
        </div>

        {/* Submit */}
        <button
          className="w-full h-13 rounded-2xl bg-primary text-white font-black text-sm uppercase tracking-widest shadow-lg shadow-primary/30 hover:scale-[1.02] hover:shadow-primary/50 transition-all active:scale-95 disabled:opacity-30 flex items-center justify-center gap-3 group py-3.5"
          onClick={handleSubmit}
          disabled={submitting || !description.trim()}
        >
          {submitting ? <Spinner size="medium" color="text-white" /> : (
            <>
              Send Urgent Report
              <Send size={18} strokeWidth={2.5} className="group-hover:translate-x-1 transition-transform" />
            </>
          )}
        </button>
      </div>

      <style>{`
        .no-scrollbar::-webkit-scrollbar { display: none; }
        .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>
    </div>
  );
}