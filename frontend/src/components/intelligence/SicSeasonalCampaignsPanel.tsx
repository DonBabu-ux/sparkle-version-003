import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Calendar, Eye, Plus, Sparkles, CheckCircle2, PauseCircle } from 'lucide-react';
import api from '../../api/api';
import { showError, showSuccess } from '../../utils/toast';

interface SeasonalCampaignRow {
  campaign_id: string;
  occasion_key: string;
  occasion_name: string;
  occasion_category: string;
  title: string;
  body: string;
  secondary_caption: string | null;
  delivery_window: string;
  target_date: string | null;
  region: string;
  language: string;
  campaign_version: number;
  status: 'draft' | 'active' | 'inactive';
}

export function SicSeasonalCampaignsPanel({ canMutate }: { canMutate: boolean }) {
  const [campaigns, setCampaigns] = useState<SeasonalCampaignRow[]>([]);
  const [previewItem, setPreviewItem] = useState<SeasonalCampaignRow | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [occasionName, setOccasionName] = useState('');
  const [occasionKey, setOccasionKey] = useState('');
  const [category, setCategory] = useState('national');
  const [targetDate, setTargetDate] = useState('2026-12-12');
  const [deliveryWindow, setDeliveryWindow] = useState('morning');
  const [stepUpPw, setStepUpPw] = useState('');
  const [pendingFn, setPendingFn] = useState<null | ((token: string) => Promise<void>)>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ success: boolean; campaigns: SeasonalCampaignRow[] }>('/admin/intelligence/sic/campaigns');
      const list = res.data?.campaigns || [];
      setCampaigns(list);
      if (!previewItem && list.length > 0) setPreviewItem(list[0]);
    } catch {
      // ignore
    }
  }, [previewItem]);

  useEffect(() => {
    void load();
  }, [load]);

  const runWithStepUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingFn || !stepUpPw) return;
    try {
      const init = await api.post('/security/transaction/initiate', { purpose: 'admin_step_up', factor_type: 'password' });
      const ver = await api.post('/security/transaction/verify', {
        transaction_id: init.data.data.transaction_id,
        code: stepUpPw,
        factor_type: 'password',
      });
      await pendingFn(ver.data.data.verification_token);
      setPendingFn(null);
      setStepUpPw('');
      await load();
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Step-up failed');
    }
  };

  return (
    <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
      <div className="flex items-center gap-2">
        <Calendar className="w-4 h-4 text-[#ff1493]" />
        <div>
          <h2 className="text-sm font-bold">Seasonal &amp; Cultural Celebration Campaigns</h2>
          <p className="text-xs text-slate-500">
            Manage Kenyan national, Christmas, New Year &amp; cultural local notification campaigns with live lock-screen preview.
          </p>
        </div>
      </div>

      {/* Live Collapsed + Expanded Preview */}
      {previewItem && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-zinc-950 text-white text-xs border border-white/10">
          <div className="space-y-1.5">
            <span className="text-[10px] uppercase tracking-wider text-zinc-400">Collapsed Notification Preview</span>
            <div className="p-3 rounded-xl bg-zinc-900 border border-white/10">
              <div className="flex items-center gap-2 text-[11px] text-[#ff1493] font-bold">
                <Sparkles className="w-3 h-3" /> Sparkle · {previewItem.delivery_window}
              </div>
              <p className="font-bold text-sm mt-0.5">{previewItem.title}</p>
              <p className="text-zinc-300 line-clamp-1">{previewItem.body}</p>
            </div>
          </div>
          <div className="space-y-1.5">
            <span className="text-[10px] uppercase tracking-wider text-zinc-400">Expanded BigPicture Card Preview</span>
            <div className="p-3 rounded-xl bg-zinc-900 border border-white/10 space-y-2">
              <p className="font-bold text-sm">{previewItem.title}</p>
              <p className="text-zinc-300">{previewItem.body}</p>
              <div className="h-20 rounded-lg bg-[#18141e] border border-[#ff1493]/40 flex flex-col justify-center px-3">
                <span className="text-[10px] font-bold text-[#ff1493] uppercase">{previewItem.occasion_name}</span>
                <span className="text-xs font-bold text-white">{previewItem.secondary_caption || previewItem.title}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {canMutate && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPendingFn(() => async (token: string) => {
              await api.post('/admin/intelligence/sic/campaigns', {
                verification_token: token,
                occasion_key: occasionKey || occasionName.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
                occasion_name: occasionName,
                occasion_category: category,
                title,
                body,
                target_date: targetDate,
                delivery_window: deliveryWindow,
                region: 'KE',
                language: 'en',
                status: 'active',
              });
              setTitle('');
              setBody('');
              setOccasionName('');
              setOccasionKey('');
              showSuccess('Seasonal campaign saved');
            });
          }}
          className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/50 text-xs"
        >
          <input required placeholder="Occasion name (e.g. Jamhuri Day)" value={occasionName} onChange={(e) => setOccasionName(e.target.value)} className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700" />
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700">
            <option value="national">Kenyan National</option>
            <option value="christmas">Christmas</option>
            <option value="new_year">New Year</option>
            <option value="cultural">Cultural</option>
            <option value="religious">Religious</option>
            <option value="international">International</option>
          </select>
          <div className="flex gap-1.5">
            <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 flex-1" />
            <select value={deliveryWindow} onChange={(e) => setDeliveryWindow(e.target.value)} className="px-2 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700">
              <option value="morning">Morning</option>
              <option value="afternoon">Afternoon</option>
              <option value="evening">Evening</option>
              <option value="midnight">Midnight</option>
            </select>
          </div>
          <input required placeholder="Notification title" value={title} onChange={(e) => setTitle(e.target.value)} className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700" />
          <input required placeholder="Notification message body" value={body} onChange={(e) => setBody(e.target.value)} className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700" />
          <button type="submit" className="px-3 py-2 rounded-lg bg-[#ff1493] text-white font-bold flex items-center justify-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Create / Update Campaign
          </button>
        </form>
      )}

      <div className="space-y-2 max-h-72 overflow-y-auto">
        {campaigns.map((c) => (
          <div key={c.campaign_id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between gap-2 text-xs">
            <div>
              <p className="font-bold">
                {c.occasion_name} <span className="text-slate-500">({c.target_date?.slice(0, 10) || 'recurring'} · {c.delivery_window} · v{c.campaign_version})</span>
              </p>
              <p className="text-slate-600 dark:text-zinc-300">{c.title} — {c.body}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={() => setPreviewItem(c)} className="p-1.5 rounded-lg bg-slate-200 dark:bg-zinc-700" title="Preview">
                <Eye className="w-3.5 h-3.5" />
              </button>
              {canMutate && (
                <button
                  onClick={() =>
                    setPendingFn(() => async (token: string) => {
                      const nextStatus = c.status === 'active' ? 'inactive' : 'active';
                      await api.patch(`/admin/intelligence/sic/campaigns/${encodeURIComponent(c.campaign_id)}/status`, {
                        verification_token: token,
                        status: nextStatus,
                      });
                      showSuccess(`Campaign set to ${nextStatus}`);
                    })
                  }
                  className={`px-2 py-1 rounded-lg font-bold flex items-center gap-1 ${c.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-200 text-slate-600'}`}
                >
                  {c.status === 'active' ? <CheckCircle2 className="w-3 h-3" /> : <PauseCircle className="w-3 h-3" />}
                  {c.status}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {pendingFn && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={runWithStepUp} className="w-full max-w-sm p-5 rounded-2xl bg-white dark:bg-zinc-900 space-y-3">
            <h3 className="text-sm font-bold">Confirm Seasonal Campaign Change</h3>
            <input type="password" required placeholder="Admin password" value={stepUpPw} onChange={(e) => setStepUpPw(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPendingFn(null)} className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-xs font-bold">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded-lg bg-[#ff1493] text-white text-xs font-bold">Confirm</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
