import { useEffect, useState, useCallback, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Shield,
  Activity,
  Cpu,
  Smartphone,
  Lock,
  KeyRound,
  RefreshCw,
  Eye,
  Database,
  TrendingUp,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  FlaskConical,
  HeartPulse,
} from 'lucide-react';
import api from '../../api/api';
import { BarSeries, LineSeries } from '../../components/admin/AdminCharts';
import { SicAdminPanels, type SicSummaryPayload } from '../../components/intelligence/SicAdminPanels';
import Spinner from '../../components/ui/Spinner';
import { showError, showSuccess } from '../../utils/toast';

interface RollupRow {
  rollup_date: string;
  dau: number;
  total_sessions: number;
  avg_session_sec: number;
  total_events: number;
  notif_delivered: number;
  notif_opened: number;
  msg_responses: number;
  post_opens: number;
  post_likes: number;
  post_comments: number;
  post_shares: number;
  reel_views: number;
  reel_completions: number;
  story_views: number;
  story_completions: number;
  offline_events: number;
  wifi_events: number;
  mobile_events: number;
  charging_events: number;
  low_battery_events: number;
}

interface OverviewPayload {
  role: string;
  rangeDays: number;
  activeUsers: { dau_synced: number; wau_synced: number; mau_synced: number };
  rollups: RollupRow[];
  features: Array<{
    feature_name: string;
    visits: number;
    total_duration_sec: number;
    completions: number;
    abandonments: number;
    failed_interactions: number;
  }>;
  transitions: Array<{ from_screen: string; to_screen: string; count: number }>;
  deviceTelemetry: Array<{
    perf_class: string;
    network_type: string;
    battery_bucket: string;
    is_charging: number;
    samples: number;
  }>;
  synchronisation: {
    registered_devices: number;
    total_batches: number;
    queued_batches: number;
    decrypted_batches: number;
    failed_batches: number;
    last_sync_at: string | null;
  };
  keys: Array<{
    key_id: string;
    key_version: number;
    algorithm: string;
    status: string;
    created_at: string;
    rotated_at: string | null;
  }>;
  predictionAverages: {
    profiled_users?: number;
    avg_session_sec?: number;
    avg_confidence?: number;
    avg_notif_open_prob?: number;
    avg_msg_reply_prob?: number;
    avg_post_open_prob?: number;
    avg_reel_complete_prob?: number;
  };
}

interface AuditLogRow {
  audit_id: string;
  actor_id: string;
  actor_role: string;
  operation: string;
  target_id: string | null;
  key_id: string | null;
  purpose: string | null;
  status: string;
  reason: string | null;
  created_at: string;
}

export default function AdminIntelligenceDashboard() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<
    'overview' | 'features' | 'predictions' | 'devices' | 'notifications' | 'product_health' | 'experiments_models' | 'insights' | 'security'
  >('overview');
  const [days, setDays] = useState<number>(14);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [sicData, setSicData] = useState<SicSummaryPayload | null>(null);
  const [notifTelemetry, setNotifTelemetry] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [lookupId, setLookupId] = useState('');
  const [lookupPurpose, setLookupPurpose] = useState('');
  const [lookupResult, setLookupResult] = useState<Record<string, unknown> | null>(null);

  // Step-up modal for decrypt-pending & key rotation
  const [stepUpOp, setStepUpOp] = useState<'decrypt' | 'rotate' | null>(null);
  const [adminSecret, setAdminSecret] = useState('');
  const [stepUpBusy, setStepUpBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, sicRes, notifRes] = await Promise.all([
        api.get(`/admin/intelligence/overview?days=${days}`),
        api.get(`/admin/intelligence/sic/summary?days=${days}`).catch(() => ({ data: null })),
        api.get(`/admin/intelligence/sic/notifications?days=${days}`).catch(() => ({ data: null })),
      ]);
      setData(res.data);
      setSicData(sicRes.data);
      setNotifTelemetry(notifRes.data);

      if (res.data?.role === 'super_admin' || res.data?.role === 'security_auditor') {
        const auditRes = await api.get('/admin/intelligence/audit?limit=40').catch(() => ({ data: { logs: [] } }));
        setAuditLogs(auditRes.data?.logs || []);
      }
    } catch (err: any) {
      if (err?.response?.data?.code === 'ADMIN_SESSION_REQUIRED') {
        navigate('/admin/login', { replace: true });
        return;
      }
      showError(err?.response?.data?.error || 'Could not load intelligence analytics');
    } finally {
      setLoading(false);
    }
  }, [days, navigate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleIndividualLookup = async (e: FormEvent) => {
    e.preventDefault();
    if (!lookupId.trim() || lookupPurpose.trim().length < 5) {
      showError('Enter both User Intelligence ID and a purpose (min 5 chars)');
      return;
    }
    try {
      const res = await api.get(
        `/admin/intelligence/profile/${encodeURIComponent(lookupId.trim())}?purpose=${encodeURIComponent(lookupPurpose.trim())}`
      );
      setLookupResult(res.data?.summary || null);
      showSuccess('Individual intelligence lookup logged and retrieved');
    } catch (err: any) {
      setLookupResult(null);
      showError(err?.response?.data?.error || 'Lookup denied or not found');
    }
  };

  const handleExecuteStepUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!stepUpOp || !adminSecret) return;
    setStepUpBusy(true);
    try {
      const init = await api.post('/security/transaction/initiate', {
        purpose: 'admin_step_up',
        factor_type: 'password',
      });
      const txId = init.data.data.transaction_id;
      const verified = await api.post('/security/transaction/verify', {
        transaction_id: txId,
        code: adminSecret,
        factor_type: 'password',
      });
      const verificationToken = verified.data.data.verification_token;

      if (stepUpOp === 'decrypt') {
        const res = await api.post('/admin/intelligence/decrypt-pending', {
          verification_token: verificationToken,
        });
        showSuccess(`Decrypted ${res.data.decrypted}/${res.data.scanned} queued batches`);
      } else {
        const res = await api.post('/admin/intelligence/keys/rotate', {
          verification_token: verificationToken,
        });
        showSuccess(`Envelope key rotated to ${res.data.keyId} (v${res.data.keyVersion})`);
      }

      setStepUpOp(null);
      setAdminSecret('');
      await loadData();
    } catch (err: any) {
      showError(err?.response?.data?.error || err?.response?.data?.message || 'Step-up verification failed');
    } finally {
      setStepUpBusy(false);
    }
  };

  const totals = (data?.rollups || []).reduce(
    (acc, r) => ({
      sessions: acc.sessions + (r.total_sessions || 0),
      events: acc.events + (r.total_events || 0),
      notifDelivered: acc.notifDelivered + (r.notif_delivered || 0),
      notifOpened: acc.notifOpened + (r.notif_opened || 0),
      msgResponses: acc.msgResponses + (r.msg_responses || 0),
      postOpens: acc.postOpens + (r.post_opens || 0),
      postLikes: acc.postLikes + (r.post_likes || 0),
      postComments: acc.postComments + (r.post_comments || 0),
      postShares: acc.postShares + (r.post_shares || 0),
      reelViews: acc.reelViews + (r.reel_views || 0),
      reelCompletes: acc.reelCompletes + (r.reel_completions || 0),
      wifi: acc.wifi + (r.wifi_events || 0),
      mobile: acc.mobile + (r.mobile_events || 0),
      offline: acc.offline + (r.offline_events || 0),
      charging: acc.charging + (r.charging_events || 0),
      lowBat: acc.lowBat + (r.low_battery_events || 0),
    }),
    {
      sessions: 0, events: 0, notifDelivered: 0, notifOpened: 0, msgResponses: 0,
      postOpens: 0, postLikes: 0, postComments: 0, postShares: 0,
      reelViews: 0, reelCompletes: 0, wifi: 0, mobile: 0, offline: 0, charging: 0, lowBat: 0,
    }
  );

  const canAudit = data?.role === 'super_admin' || data?.role === 'security_auditor';
  const canInspectIndividual = data?.role === 'super_admin' || data?.role === 'analytics_admin';

  return (
    <div className="min-h-dvh bg-[#fdf2f4] dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pb-24">
      <main className="max-w-6xl mx-auto px-4 pt-6 space-y-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate('/admin')}
              className="w-10 h-10 rounded-full bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 flex items-center justify-center"
              aria-label="Back to Admin Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black tracking-tight">Encrypted Intelligence Console</h1>
                {data?.role && (
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-pink-500/10 text-[#ff1493] border border-pink-500/20">
                    {data.role}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                Aggregate authorised insights from KMS-decrypted behavioural batches (zero raw plaintext in ingestion)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 text-xs font-semibold"
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
            <button
              onClick={() => void loadData()}
              className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 text-xs font-semibold flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>
        </div>

        {/* Navigation tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'overview', label: 'Application & Engagement', icon: Activity },
            { id: 'features', label: 'Features & Navigation', icon: TrendingUp },
            { id: 'predictions', label: 'Prediction Intelligence', icon: Cpu },
            { id: 'devices', label: 'Device & Network', icon: Smartphone },
            { id: 'notifications', label: 'Notification Telemetry', icon: Activity },
            { id: 'product_health', label: 'Product Health & Monetisation', icon: HeartPulse },
            { id: 'experiments_models', label: 'Models & Experiments', icon: FlaskConical },
            { id: 'insights', label: 'Actionable Insights', icon: Sparkles },
            { id: 'security', label: 'Sync, Keys & Audit', icon: Lock },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id as typeof tab)}
                className={`px-4 py-2 rounded-full text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#ff1493] text-white'
                    : 'bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {item.label}
              </button>
            );
          })}
        </div>

        {loading && !data ? (
          <div className="py-16 flex justify-center">
            <Spinner />
          </div>
        ) : (
          <>
            {tab === 'notifications' && (
              <div className="space-y-5">
                <div className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h2 className="text-sm font-bold">SIC Notification Behaviour & Context Telemetry</h2>
                    <span className="text-xs text-slate-500">
                      Min cohort: {notifTelemetry?.minCohortSize ?? 5} users · Raw retention: {notifTelemetry?.retentionPolicy?.rawEventsDays ?? 30}d
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    {notifTelemetry?.disclaimer || 'Context correlations are statistical aggregates only and never infer physical or mental state.'}
                  </p>
                </div>

                <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'Total Telemetry Events', value: notifTelemetry?.dataQualityAndConversions?.total_events ?? 0 },
                    { label: 'Shade vs In-App Taps', value: `${notifTelemetry?.dataQualityAndConversions?.shade_taps ?? 0} / ${notifTelemetry?.dataQualityAndConversions?.in_app_taps ?? 0}` },
                    { label: 'Notif-Attributed Opens', value: notifTelemetry?.dataQualityAndConversions?.notif_attributed_opens ?? 0 },
                    { label: 'Unknown Volume / Audio', value: `${notifTelemetry?.dataQualityAndConversions?.missing_volume_count ?? 0} / ${notifTelemetry?.dataQualityAndConversions?.missing_audio_route_count ?? 0}` },
                  ].map((k) => (
                    <div key={k.label} className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <p className="text-xs text-slate-500 dark:text-zinc-400">{k.label}</p>
                      <p className="text-xl font-black mt-2">{k.value}</p>
                    </div>
                  ))}
                </section>

                <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-x-auto">
                    <h3 className="text-sm font-bold mb-3">Category Engagement, Dismissals & Latency</h3>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-zinc-800">
                          <th className="py-2">Category</th>
                          <th className="py-2">Delivered</th>
                          <th className="py-2">Tapped</th>
                          <th className="py-2">Dismissed</th>
                          <th className="py-2">Replies</th>
                          <th className="py-2">Avg Latency</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(notifTelemetry?.categoryPerformance || []).map((row: any) => (
                          <tr key={row.notification_category} className="border-b border-slate-100 dark:border-zinc-800/60">
                            <td className="py-2 font-semibold">{row.notification_category}</td>
                            <td className="py-2">{row.delivered_count}</td>
                            <td className="py-2">{row.tapped_count}</td>
                            <td className="py-2">{row.dismissed_count}</td>
                            <td className="py-2">{row.inline_reply_count}</td>
                            <td className="py-2">{row.avg_latency_ms ? `${row.avg_latency_ms}ms` : '—'}</td>
                          </tr>
                        ))}
                        {(!notifTelemetry?.categoryPerformance || notifTelemetry.categoryPerformance.length === 0) && (
                          <tr><td colSpan={6} className="py-4 text-center text-slate-400">No cohorts meeting minimum size yet.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-x-auto">
                    <h3 className="text-sm font-bold mb-3">Audio Route & Volume Correlations</h3>
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-zinc-800">
                          <th className="py-2">Audio Route</th>
                          <th className="py-2">Volume</th>
                          <th className="py-2">Tapped</th>
                          <th className="py-2">Dismissed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(notifTelemetry?.soundAndAudioCorrelations || []).map((row: any, i: number) => (
                          <tr key={i} className="border-b border-slate-100 dark:border-zinc-800/60">
                            <td className="py-2 font-semibold">{row.audio_route_category}</td>
                            <td className="py-2">{row.notification_volume_category}</td>
                            <td className="py-2">{row.tapped_count}</td>
                            <td className="py-2">{row.dismissed_count}</td>
                          </tr>
                        ))}
                        {(!notifTelemetry?.soundAndAudioCorrelations || notifTelemetry.soundAndAudioCorrelations.length === 0) && (
                          <tr><td colSpan={4} className="py-4 text-center text-slate-400">No cohorts meeting minimum size yet.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}

            {tab === 'overview' && (
              <div className="space-y-5">
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'DAU / WAU / MAU (Synced)', value: `${data?.activeUsers?.dau_synced ?? 0} / ${data?.activeUsers?.wau_synced ?? 0} / ${data?.activeUsers?.mau_synced ?? 0}` },
                    { label: 'Sessions Recorded', value: totals.sessions.toLocaleString() },
                    { label: 'Avg Session Duration', value: `${Math.round(data?.predictionAverages?.avg_session_sec || 0)}s` },
                    { label: 'Encrypted Events Processed', value: totals.events.toLocaleString() },
                  ].map((k) => (
                    <div key={k.label} className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <p className="text-xs text-slate-500 dark:text-zinc-400">{k.label}</p>
                      <p className="text-2xl font-black mt-2">{k.value}</p>
                    </div>
                  ))}
                </section>

                <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    <h2 className="text-sm font-bold mb-1">Daily Behavioural Events</h2>
                    <p className="text-xs text-slate-500 mb-4">Authorized decrypted volume</p>
                    <BarSeries data={(data?.rollups || []).map((r) => ({ day: r.rollup_date, count: r.total_events }))} />
                  </div>
                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    <h2 className="text-sm font-bold mb-1">Engagement Signals</h2>
                    <p className="text-xs text-slate-500 mb-4">Posts, notifications & reel completions</p>
                    <LineSeries
                      data={(data?.rollups || []).map((r) => ({
                        day: r.rollup_date,
                        count: r.post_likes + r.post_comments + r.notif_opened + r.reel_completions,
                      }))}
                    />
                  </div>
                </section>

                <section className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <h2 className="text-sm font-bold mb-3">Engagement Funnel Totals ({days}d)</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
                    {[
                      { label: 'Notif Open Rate', val: `${totals.notifDelivered ? Math.round((totals.notifOpened / totals.notifDelivered) * 100) : 0}%` },
                      { label: 'Msg Replies (Meta)', val: totals.msgResponses.toLocaleString() },
                      { label: 'Post Opens / Likes', val: `${totals.postOpens} / ${totals.postLikes}` },
                      { label: 'Comments / Shares', val: `${totals.postComments} / ${totals.postShares}` },
                      { label: 'Reel Completion', val: `${totals.reelViews ? Math.round((totals.reelCompletes / totals.reelViews) * 100) : 0}%` },
                    ].map((x) => (
                      <div key={x.label} className="p-3 rounded-xl bg-[#fdf2f4] dark:bg-zinc-800/60">
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400">{x.label}</div>
                        <div className="text-base font-extrabold mt-1">{x.val}</div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {tab === 'features' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <h2 className="text-sm font-bold mb-3">Feature Visits, Dwell Time & Friction</h2>
                  <div className="space-y-2.5">
                    {(data?.features || []).map((f) => (
                      <div key={f.feature_name} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold capitalize">{f.feature_name}</span>
                          <span className="text-slate-500 ml-2">
                            avg {f.visits > 0 ? Math.round(f.total_duration_sec / f.visits) : 0}s
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-semibold">
                          <span>{f.visits} visits</span>
                          <span className="text-emerald-600">{f.completions} ok</span>
                          <span className="text-amber-600">{f.abandonments} drop</span>
                          <span className="text-red-500">{f.failed_interactions} err</span>
                        </div>
                      </div>
                    ))}
                    {(data?.features || []).length === 0 && (
                      <p className="text-xs text-slate-500 py-6 text-center">No decrypted feature rollups yet.</p>
                    )}
                  </div>
                </div>

                <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <h2 className="text-sm font-bold mb-3">Top Navigation Paths</h2>
                  <div className="space-y-2">
                    {(data?.transitions || []).map((t, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between text-xs">
                        <span className="font-semibold">
                          {t.from_screen} → {t.to_screen}
                        </span>
                        <span className="font-bold text-[#ff1493]">{t.count}</span>
                      </div>
                    ))}
                    {(data?.transitions || []).length === 0 && (
                      <p className="text-xs text-slate-500 py-6 text-center">No navigation transition paths yet.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'predictions' && (
              <div className="space-y-4">
                <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  {[
                    { label: 'Mean Confidence', val: `${Math.round(Number(data?.predictionAverages?.avg_confidence || 0) * 100)}%` },
                    { label: 'Pred. Notif Open', val: `${Math.round(Number(data?.predictionAverages?.avg_notif_open_prob || 0) * 100)}%` },
                    { label: 'Pred. Msg Reply', val: `${Math.round(Number(data?.predictionAverages?.avg_msg_reply_prob || 0) * 100)}%` },
                    { label: 'Pred. Post Open', val: `${Math.round(Number(data?.predictionAverages?.avg_post_open_prob || 0) * 100)}%` },
                    { label: 'Pred. Reel Finish', val: `${Math.round(Number(data?.predictionAverages?.avg_reel_complete_prob || 0) * 100)}%` },
                  ].map((c) => (
                    <div key={c.label} className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <p className="text-xs text-slate-500">{c.label}</p>
                      <p className="text-2xl font-black mt-2">{c.val}</p>
                    </div>
                  ))}
                </section>

                {canInspectIndividual && (
                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    <div className="flex items-center gap-2 mb-2">
                      <Eye className="w-4 h-4 text-[#ff1493]" />
                      <h2 className="text-sm font-bold">Audited Individual Intelligence Summary Lookup</h2>
                    </div>
                    <p className="text-xs text-slate-500 mb-3">
                      Restricted to authorised roles. Bulk user exports are disabled; every individual lookup requires a documented purpose and is written to the decryption audit log.
                    </p>
                    <form onSubmit={handleIndividualLookup} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="text"
                        placeholder="User Intelligence ID (UUID)"
                        value={lookupId}
                        onChange={(e) => setLookupId(e.target.value)}
                        className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs"
                      />
                      <input
                        type="text"
                        placeholder="Audit Purpose (e.g. Bug triage ticket #12)"
                        value={lookupPurpose}
                        onChange={(e) => setLookupPurpose(e.target.value)}
                        className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-xs"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-[#ff1493] text-white text-xs font-bold"
                      >
                        Query & Audit
                      </button>
                    </form>

                    {lookupResult && (
                      <pre className="mt-3 p-3 rounded-xl bg-slate-900 text-emerald-300 text-[11px] overflow-x-auto">
                        {JSON.stringify(lookupResult, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}

            {tab === 'devices' && (
              <div className="space-y-4">
                <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  {[
                    { label: 'Wi-Fi Events', val: totals.wifi.toLocaleString() },
                    { label: 'Mobile Data Events', val: totals.mobile.toLocaleString() },
                    { label: 'Offline Retained Events', val: totals.offline.toLocaleString() },
                    { label: 'Charging Events', val: totals.charging.toLocaleString() },
                    { label: 'Low-Battery Events', val: totals.lowBat.toLocaleString() },
                  ].map((d) => (
                    <div key={d.label} className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <p className="text-xs text-slate-500">{d.label}</p>
                      <p className="text-2xl font-black mt-2">{d.val}</p>
                    </div>
                  ))}
                </section>

                <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                  <h2 className="text-sm font-bold mb-3">Device Performance & Connectivity Buckets</h2>
                  <div className="space-y-2">
                    {(data?.deviceTelemetry || []).map((row, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between text-xs">
                        <span>
                          Class: <b>{row.perf_class}</b> · Network: <b>{row.network_type}</b> · Battery: <b>{row.battery_bucket}</b> ({row.is_charging ? 'Charging' : 'Battery'})
                        </span>
                        <span className="font-bold">{row.samples} samples</span>
                      </div>
                    ))}
                    {(data?.deviceTelemetry || []).length === 0 && (
                      <p className="text-xs text-slate-500 py-6 text-center">No device telemetry samples recorded yet.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(tab === 'product_health' || tab === 'experiments_models' || tab === 'insights') && (
              <SicAdminPanels
                sic={sicData}
                section={tab}
                canMutate={canAudit}
                onRefresh={loadData}
              />
            )}

            {tab === 'security' && (
              <div className="space-y-4">
                <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {[
                    { label: 'Registered Devices', val: data?.synchronisation?.registered_devices ?? 0 },
                    { label: 'Queued Encrypted Batches', val: data?.synchronisation?.queued_batches ?? 0 },
                    { label: 'Decrypted & Scrubbed', val: data?.synchronisation?.decrypted_batches ?? 0 },
                    { label: 'Integrity / Decrypt Failures', val: data?.synchronisation?.failed_batches ?? 0 },
                  ].map((s) => (
                    <div key={s.label} className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                      <p className="text-xs text-slate-500">{s.label}</p>
                      <p className="text-2xl font-black mt-2">{s.val}</p>
                    </div>
                  ))}
                </section>

                <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#ff1493]" /> Envelope Key Registry & Operations
                    </h2>
                    <p className="text-xs text-slate-500">
                      Active RSA-4096 keys (public registry only; private keys live inside isolated KMS/environment).
                    </p>
                  </div>
                  {canInspectIndividual && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setStepUpOp('decrypt')}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Database className="w-3.5 h-3.5" /> Decrypt Pending Batches
                      </button>
                      {data?.role === 'super_admin' && (
                        <button
                          onClick={() => setStepUpOp('rotate')}
                          className="px-3.5 py-2 rounded-xl bg-[#ff1493] text-white text-xs font-bold flex items-center gap-1.5"
                        >
                          <Shield className="w-3.5 h-3.5" /> Rotate RSA Keypair
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-2">
                  {(data?.keys || []).map((k) => (
                    <div key={k.key_id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-bold">{k.key_id}</span> (v{k.key_version}) · {k.algorithm}
                      </div>
                      <span className={`px-2 py-0.5 rounded-full font-bold ${k.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-200 text-slate-600'}`}>
                        {k.status}
                      </span>
                    </div>
                  ))}
                </div>

                {canAudit && (
                  <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
                    <h2 className="text-sm font-bold mb-3">Decryption & Access Audit Log</h2>
                    <div className="space-y-2 max-h-96 overflow-y-auto">
                      {auditLogs.map((l) => (
                        <div key={l.audit_id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-start justify-between gap-3 text-xs">
                          <div>
                            <div className="flex items-center gap-1.5 font-bold">
                              {l.status === 'allowed' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                              )}
                              <span>{l.operation}</span>
                              <span className="text-slate-400">({l.actor_role})</span>
                            </div>
                            <p className="text-slate-500 mt-0.5">
                              {l.purpose || l.reason || 'Routine decryption'} · target: {l.target_id || '—'}
                            </p>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {new Date(l.created_at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                      {auditLogs.length === 0 && (
                        <p className="text-xs text-slate-500 py-4 text-center">No decryption audit entries yet.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* Step-Up Modal */}
        {stepUpOp && (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
            <form
              onSubmit={handleExecuteStepUp}
              className="w-full max-w-md p-6 rounded-2xl bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 space-y-4"
            >
              <h3 className="text-base font-bold">
                {stepUpOp === 'decrypt' ? 'Confirm Authorised Batch Decryption' : 'Confirm RSA-4096 Key Rotation'}
              </h3>
              <p className="text-xs text-slate-500">
                Enter your secondary Admin Password to verify this step-up security transaction.
              </p>
              <input
                type="password"
                required
                placeholder="Admin password"
                value={adminSecret}
                onChange={(e) => setAdminSecret(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStepUpOp(null);
                    setAdminSecret('');
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={stepUpBusy}
                  className="px-4 py-2 rounded-xl bg-[#ff1493] text-white text-xs font-bold disabled:opacity-50"
                >
                  {stepUpBusy ? 'Verifying...' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
