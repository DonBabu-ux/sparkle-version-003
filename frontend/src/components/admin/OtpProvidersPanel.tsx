import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { MessageSquare, RefreshCw, Send, ShieldCheck, AlertTriangle } from 'lucide-react';
import api from '../../api/api';
import Spinner from '../ui/Spinner';
import { showError, showSuccess } from '../../utils/toast';

interface OtpOverview {
  config: {
    primary_provider: 'infobip' | 'reawap';
    routing_mode: 'infobip_primary' | 'reawap_primary' | 'auto_fallback' | 'test';
    reawap_enabled: number;
    infobip_enabled: number;
    sms_sender_id: string;
    sender_id_status: 'pending_registration' | 'approved' | 'rejected' | 'unverified';
  };
  providers: {
    reawap: {
      connected: boolean;
      configured: boolean;
      sendEndpointConfigured: boolean;
      profileName?: string | null;
      country?: string | null;
      status?: string;
      channel: string;
      baseUrl: string;
      reason?: string;
    };
    infobip: {
      configured: boolean;
      channel: string;
      senderId: string;
    };
  };
  stats: Array<{
    provider: string;
    total: number;
    accepted_or_sent: number;
    delivered: number;
    failed: number;
  }>;
  recentLogs: Array<{
    delivery_id: string;
    otp_transaction_id: string;
    provider: string;
    channel: string;
    recipient_masked: string;
    sender_id_requested: string | null;
    delivery_status: string;
    attempt_number: number;
    failure_reason: string | null;
    created_at: string;
  }>;
}

export default function OtpProvidersPanel() {
  const [data, setData] = useState<OtpOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [testPhone, setTestPhone] = useState('');
  const [testProvider, setTestProvider] = useState<'infobip' | 'reawap'>('reawap');
  const [adminPassword, setAdminPassword] = useState('');
  const [pendingAction, setPendingAction] = useState<null | ((token: string) => Promise<void>)>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<OtpOverview & { success: boolean }>('/admin/otp/providers');
      setData(res.data);
    } catch {
      showError('Could not load OTP provider overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const executeStepUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingAction || !adminPassword) return;
    setBusy(true);
    try {
      const init = await api.post('/security/transaction/initiate', {
        purpose: 'admin_step_up',
        factor_type: 'password',
      });
      const ver = await api.post('/security/transaction/verify', {
        transaction_id: init.data.data.transaction_id,
        code: adminPassword,
        factor_type: 'password',
      });
      await pendingAction(ver.data.data.verification_token);
      setPendingAction(null);
      setAdminPassword('');
      await load();
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Step-up verification failed');
    } finally {
      setBusy(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="py-12 flex justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold">Authentication → OTP &amp; Messaging Providers</h2>
          <p className="text-xs text-slate-500">
            Infobip SMS (Sender ID: {data.config.sms_sender_id}) &amp; Reawap WhatsApp ({data.providers.reawap.baseUrl})
          </p>
        </div>
        <button
          onClick={() => void load()}
          className="px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-semibold flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Provider Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-[#ff1493]" /> Reawap (WhatsApp API)
            </span>
            <span className={`px-2 py-0.5 rounded-full font-bold ${data.providers.reawap.connected ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'}`}>
              {data.providers.reawap.connected ? 'Connected' : data.providers.reawap.status || 'Disconnected'}
            </span>
          </div>
          <p className="text-slate-500">
            Profile: <strong>{data.providers.reawap.profileName || '—'}</strong> · Country: {data.providers.reawap.country || 'KE'}
          </p>
          {!data.providers.reawap.sendEndpointConfigured && (
            <p className="text-amber-600 flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Set <code>REAWAP_SEND_ENDPOINT</code> in backend env to enable live WhatsApp dispatch.
            </p>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#ff1493]" /> Infobip (SMS Gateway)
            </span>
            <span className={`px-2 py-0.5 rounded-full font-bold ${data.providers.infobip.configured ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-200 text-slate-600'}`}>
              {data.providers.infobip.configured ? 'Configured' : 'Not Configured'}
            </span>
          </div>
          <p className="text-slate-500">
            Requested SMS Sender ID: <strong>{data.config.sms_sender_id}</strong> · Status: <strong>{data.config.sender_id_status}</strong>
          </p>
          <p className="text-slate-500">
            Routing mode: <strong>{data.config.routing_mode}</strong>
          </p>
        </div>
      </div>

      {/* Routing & Test Controls */}
      <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold mr-2">Routing Mode:</span>
          {(['infobip_primary', 'reawap_primary', 'auto_fallback', 'test'] as const).map((mode) => (
            <button
              key={mode}
              onClick={() =>
                setPendingAction(() => async (token: string) => {
                  await api.put('/admin/otp/providers', { verification_token: token, routing_mode: mode });
                  showSuccess(`Routing mode set to ${mode}`);
                })
              }
              className={`px-3 py-1.5 rounded-lg font-bold ${data.config.routing_mode === mode ? 'bg-[#ff1493] text-white' : 'bg-slate-100 dark:bg-zinc-800'}`}
            >
              {mode}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!testPhone.trim()) return;
            setPendingAction(() => async (token: string) => {
              const res = await api.post('/admin/otp/test-send', {
                verification_token: token,
                phone: testPhone.trim(),
                provider: testProvider,
              });
              showSuccess(`Test OTP dispatched via ${res.data.provider} (${res.data.status})`);
            });
          }}
          className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800"
        >
          <input
            type="tel"
            required
            value={testPhone}
            onChange={(e) => setTestPhone(e.target.value)}
            placeholder="Authorised test phone (+2547...)"
            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 flex-1 min-w-[200px]"
          />
          <select
            value={testProvider}
            onChange={(e) => setTestProvider(e.target.value as 'infobip' | 'reawap')}
            className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700"
          >
            <option value="reawap">Reawap (WhatsApp)</option>
            <option value="infobip">Infobip (SMS)</option>
          </select>
          <button type="submit" className="px-4 py-2 rounded-xl bg-[#ff1493] text-white font-bold flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> Send Test OTP
          </button>
        </form>
      </div>

      {/* Masked Delivery Logs */}
      <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 space-y-2 text-xs">
        <h3 className="font-bold text-sm">Recent Masked OTP Delivery Logs</h3>
        {data.recentLogs.length === 0 ? (
          <p className="text-slate-500 py-4 text-center">No OTP delivery attempts logged yet.</p>
        ) : (
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {data.recentLogs.map((l) => (
              <div key={l.delivery_id} className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold uppercase">{l.provider}</span> ({l.channel}) → {l.recipient_masked}
                  <p className="text-slate-500">
                    Sender: {l.sender_id_requested || '—'} · Attempt #{l.attempt_number} {l.failure_reason ? `· ${l.failure_reason}` : ''}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-zinc-700 font-bold">{l.delivery_status}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {pendingAction && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={executeStepUp} className="w-full max-w-sm p-5 rounded-2xl bg-white dark:bg-zinc-900 space-y-3">
            <h3 className="text-sm font-bold">Confirm Admin Step-Up</h3>
            <input
              type="password"
              required
              placeholder="Admin password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPendingAction(null)} className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-xs font-bold">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg bg-[#ff1493] text-white text-xs font-bold">
                {busy ? 'Working...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
