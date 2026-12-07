import { useState, type FormEvent } from 'react';
import {
  Sparkles,
  FlaskConical,
  HeartPulse,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Plus,
  RefreshCw,
} from 'lucide-react';
import api from '../../api/api';
import { showError, showSuccess } from '../../utils/toast';
import { SicSeasonalCampaignsPanel } from './SicSeasonalCampaignsPanel';

export interface SicSummaryPayload {
  rangeDays: number;
  role: string;
  retention: {
    cohorts?: {
      totalRealUsers?: number;
      newUsers7d?: number;
      active1d?: number;
      active7d?: number;
      active30d?: number;
      retention7dRate?: number;
      retention30dRate?: number;
      onboardingCompletionRate?: number;
    };
    dormancyRisk?: { dormant_7_14d?: number; dormant_14_30d?: number; churned_30d_plus?: number };
    onboardingFunnel?: Array<{ event_type: string; unique_users: number; events: number }>;
  };
  ux: {
    flaggedFriction?: Array<{
      featureName: string;
      visits: number;
      abandonments: number;
      failedInteractions: number;
      failRate: number;
      abandonRate: number;
      severity: string;
    }>;
    deviceCorrelatedIssues?: Array<{
      feature_name: string;
      issue_type: string;
      device_class: string;
      network_type: string;
      occurrences: number;
    }>;
  };
  monetisation: {
    policyGuardrail?: string;
    boosts?: { total_boosts?: number; unique_boost_users?: number; total_budget_kes?: number; active_boosts?: number };
    liveGifts?: { total_gifts?: number; unique_senders?: number; unique_recipients?: number; total_coins?: number };
    walletBreakdown?: Array<{ type: string; tx_count: number; total_amount: number }>;
  };
  evaluation: {
    totalLogged: number;
    overall: {
      evaluatedCount: number;
      accuracy: number | null;
      precision: number | null;
      recall: number | null;
      brierScore: number | null;
      expectedCalibrationError: number | null;
      calibrationBins: Array<{ bin: string; count: number; avgPredicted: number | null; empiricalRate: number | null }>;
    };
    byDomain: Record<string, { totalLogged: number; evaluatedCount: number; accuracy: number | null; brierScore: number | null }>;
    drift: { status: string; recentBrier: number | null; priorBrier: number | null; brierDelta: number | null };
    models: Array<{ model_id: string; domain: string; version: string; status: string; baseline_brier: number | null; notes: string | null }>;
  };
  experiments: Array<{
    experiment_key: string;
    name: string;
    hypothesis: string;
    target_feature: string;
    primary_metric: string;
    status: string;
    total_exposures: number;
    total_conversions: number;
    total_guardrail_breaches: number;
    variantBreakdown: Array<{ variantKey: string; exposures: number; conversions: number; conversionRate: number; guardrailBreaches: number }>;
  }>;
  insights: Array<{
    insight_id: string;
    category: string;
    affected_feature: string;
    observation: string;
    confidence_score: number;
    recommended_action: string;
    expected_benefit: string | null;
    guardrail_risks: string | null;
    status: string;
    created_at: string;
  }>;
}

interface Props {
  sic: SicSummaryPayload | null;
  section: 'product_health' | 'experiments_models' | 'insights';
  canMutate: boolean;
  onRefresh: () => Promise<void>;
}

async function obtainStepUpToken(adminPassword: string): Promise<string> {
  const init = await api.post('/security/transaction/initiate', {
    purpose: 'admin_step_up',
    factor_type: 'password',
  });
  const txId = init.data.data.transaction_id;
  const verified = await api.post('/security/transaction/verify', {
    transaction_id: txId,
    code: adminPassword,
    factor_type: 'password',
  });
  return verified.data.data.verification_token;
}

export function SicAdminPanels({ sic, section, canMutate, onRefresh }: Props) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  // Create experiment form
  const [expKey, setExpKey] = useState('');
  const [expName, setExpName] = useState('');
  const [expHypothesis, setExpHypothesis] = useState('');
  const [expFeature, setExpFeature] = useState('feed');
  const [expMetric, setExpMetric] = useState('open_rate');

  // Lightweight inline step-up prompt for sensitive mutations
  const [pendingAction, setPendingAction] = useState<null | ((token: string) => Promise<void>)>(null);
  const [pendingTitle, setPendingTitle] = useState('');
  const [stepUpPassword, setStepUpPassword] = useState('');

  if (!sic) {
    return (
      <div className="p-6 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs text-slate-500">
        Sparkle Intelligence Core metrics are still loading or unavailable.
      </div>
    );
  }

  const requestStepUp = (title: string, fn: (token: string) => Promise<void>) => {
    setPendingTitle(title);
    setPendingAction(() => fn);
  };

  const submitStepUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingAction || !stepUpPassword) return;
    setBusyId('step-up');
    try {
      const token = await obtainStepUpToken(stepUpPassword);
      await pendingAction(token);
      setPendingAction(null);
      setStepUpPassword('');
      await onRefresh();
    } catch (err: any) {
      showError(err?.response?.data?.error || err?.response?.data?.message || 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerateInsights = async () => {
    setGenerating(true);
    try {
      const res = await api.post('/admin/intelligence/sic/insights/generate', { days: sic.rangeDays });
      showSuccess(`Generated ${res.data.generated || 0} new pending insight(s)`);
      await onRefresh();
    } catch (err: any) {
      showError(err?.response?.data?.error || 'Could not generate insights');
    } finally {
      setGenerating(false);
    }
  };

  const pct = (v?: number | null) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);

  return (
    <div className="space-y-5">
      {section === 'product_health' && (
        <>
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Real Users (Non-Seed)</p>
              <p className="text-xl font-black mt-1">{(sic.retention.cohorts?.totalRealUsers ?? 0).toLocaleString()}</p>
            </div>
            <div className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">7d / 30d Retention</p>
              <p className="text-xl font-black mt-1">
                {pct(sic.retention.cohorts?.retention7dRate)} / {pct(sic.retention.cohorts?.retention30dRate)}
              </p>
            </div>
            <div className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Onboarding Completion</p>
              <p className="text-xl font-black mt-1">{pct(sic.retention.cohorts?.onboardingCompletionRate)}</p>
            </div>
            <div className="p-4 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Dormant (7–30d)</p>
              <p className="text-xl font-black mt-1">
                {((sic.retention.dormancyRisk?.dormant_7_14d ?? 0) + (sic.retention.dormancyRisk?.dormant_14_30d ?? 0)).toLocaleString()}
              </p>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <div className="flex items-center gap-2 mb-3">
                <HeartPulse className="w-4 h-4 text-[#ff1493]" />
                <h2 className="text-sm font-bold">UX Friction vs Technical Failures</h2>
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {(sic.ux.flaggedFriction || []).map((f) => (
                  <div key={f.featureName} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold">{f.featureName}</p>
                      <p className="text-slate-500">
                        {f.visits} visits · {f.failedInteractions} fails ({pct(f.failRate)}) · {f.abandonments} abandoned ({pct(f.abandonRate)})
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                        f.severity === 'high'
                          ? 'bg-rose-500/15 text-rose-600'
                          : f.severity === 'medium'
                            ? 'bg-amber-500/15 text-amber-600'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {f.severity}
                    </span>
                  </div>
                ))}
                {(sic.ux.flaggedFriction || []).length === 0 && (
                  <p className="text-xs text-slate-500 py-4 text-center">No feature friction alerts recorded in this window.</p>
                )}
              </div>
            </div>

            <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900">
              <h2 className="text-sm font-bold mb-1">Ethical Monetisation Adoption</h2>
              <p className="text-[11px] text-slate-500 mb-3">{sic.monetisation.policyGuardrail}</p>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                  <p className="text-slate-500">Creator Boosts</p>
                  <p className="text-base font-black mt-0.5">{sic.monetisation.boosts?.total_boosts ?? 0}</p>
                  <p className="text-[11px] text-slate-500">
                    {sic.monetisation.boosts?.unique_boost_users ?? 0} users · KES {Number(sic.monetisation.boosts?.total_budget_kes ?? 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                  <p className="text-slate-500">Live Stream Gifts</p>
                  <p className="text-base font-black mt-0.5">{sic.monetisation.liveGifts?.total_gifts ?? 0}</p>
                  <p className="text-[11px] text-slate-500">
                    {sic.monetisation.liveGifts?.unique_senders ?? 0} senders · {Number(sic.monetisation.liveGifts?.total_coins ?? 0).toLocaleString()} coins
                  </p>
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {section === 'experiments_models' && (
        <>
          {/* Model Evaluation & Drift */}
          <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">Prediction Evaluation, Calibration & Drift</h2>
                <p className="text-xs text-slate-500">
                  {sic.evaluation.totalLogged} predictions logged · {sic.evaluation.overall.evaluatedCount} verified outcomes
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold ${
                  sic.evaluation.drift.status === 'drift_warning'
                    ? 'bg-rose-500/15 text-rose-600'
                    : 'bg-emerald-500/15 text-emerald-600'
                }`}
              >
                Drift: {sic.evaluation.drift.status}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                <p className="text-slate-500">Accuracy</p>
                <p className="text-lg font-black">{pct(sic.evaluation.overall.accuracy)}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                <p className="text-slate-500">Precision / Recall</p>
                <p className="text-lg font-black">
                  {pct(sic.evaluation.overall.precision)} / {pct(sic.evaluation.overall.recall)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                <p className="text-slate-500">Brier Score</p>
                <p className="text-lg font-black">{sic.evaluation.overall.brierScore ?? '—'}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                <p className="text-slate-500">Calibration ECE</p>
                <p className="text-lg font-black">{sic.evaluation.overall.expectedCalibrationError ?? '—'}</p>
              </div>
            </div>

            {/* Model registry & rollback */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Model Versions & Safe Rollback</h3>
              {sic.evaluation.models.map((m) => (
                <div key={m.model_id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold">
                      {m.model_id} <span className="text-slate-500">({m.domain} · {m.version})</span>
                    </p>
                    <p className="text-slate-500">{m.notes || 'Registered SIC model'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 rounded-full font-bold ${m.status === 'active' ? 'bg-emerald-500/15 text-emerald-600' : 'bg-slate-200 text-slate-700'}`}>
                      {m.status}
                    </span>
                    {canMutate && m.status !== 'active' && (
                      <button
                        onClick={() =>
                          requestStepUp(`Rollback to model ${m.model_id}`, async (token) => {
                            await api.post(`/admin/intelligence/sic/models/${encodeURIComponent(m.model_id)}/rollback`, {
                              verification_token: token,
                              reason: 'Admin UI manual rollback',
                            });
                            showSuccess(`Activated ${m.model_id}`);
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 font-bold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" /> Rollback
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Experiments */}
          <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#ff1493]" />
              <h2 className="text-sm font-bold">Controlled Experiments & Rollback</h2>
            </div>

            {canMutate && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  requestStepUp(`Create Experiment "${expName}"`, async (token) => {
                    await api.post('/admin/intelligence/sic/experiments', {
                      verification_token: token,
                      experimentKey: expKey,
                      name: expName,
                      hypothesis: expHypothesis,
                      targetFeature: expFeature,
                      primaryMetric: expMetric,
                      activateNow: true,
                    });
                    setExpKey('');
                    setExpName('');
                    setExpHypothesis('');
                    showSuccess('Experiment created & activated');
                  });
                }}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/50 text-xs"
              >
                <input
                  required
                  placeholder="key (e.g. feed_div_v2)"
                  value={expKey}
                  onChange={(e) => setExpKey(e.target.value)}
                  className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700"
                />
                <input
                  required
                  placeholder="Experiment name"
                  value={expName}
                  onChange={(e) => setExpName(e.target.value)}
                  className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700"
                />
                <input
                  required
                  placeholder="Hypothesis"
                  value={expHypothesis}
                  onChange={(e) => setExpHypothesis(e.target.value)}
                  className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700"
                />
                <input
                  required
                  placeholder="Feature / metric"
                  value={`${expFeature}:${expMetric}`}
                  onChange={(e) => {
                    const [f, m] = e.target.value.split(':');
                    setExpFeature(f || 'feed');
                    if (m !== undefined) setExpMetric(m);
                  }}
                  className="px-2.5 py-2 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700"
                />
                <button type="submit" className="px-3 py-2 rounded-lg bg-[#ff1493] text-white font-bold flex items-center justify-center gap-1">
                  <Plus className="w-3.5 h-3.5" /> Launch A/B
                </button>
              </form>
            )}

            <div className="space-y-2">
              {sic.experiments.map((exp) => (
                <div key={exp.experiment_key} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-800/60 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-bold">
                        {exp.name} <span className="font-mono text-slate-500">({exp.experiment_key})</span>
                      </p>
                      <p className="text-slate-500">{exp.hypothesis} · {exp.target_feature} ({exp.primary_metric})</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-zinc-700 font-bold">{exp.status}</span>
                      {canMutate && exp.status === 'active' && (
                        <button
                          onClick={() =>
                            requestStepUp(`Rollback experiment ${exp.experiment_key}`, async (token) => {
                              await api.patch(`/admin/intelligence/sic/experiments/${encodeURIComponent(exp.experiment_key)}/status`, {
                                verification_token: token,
                                status: 'rolled_back',
                                rollbackReason: 'Manual admin guardrail rollback',
                              });
                              showSuccess(`Rolled back ${exp.experiment_key}`);
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-600 font-bold"
                        >
                          Instant Rollback
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {sic.experiments.length === 0 && (
                <p className="text-xs text-slate-500 py-4 text-center">No experiments registered yet.</p>
              )}
            </div>
          </div>
        </>
      )}

      {section === 'insights' && (
        <div className="space-y-5">
        <SicSeasonalCampaignsPanel canMutate={canMutate} />
        <div className="p-5 rounded-2xl border border-[#e6d8e1] dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#ff1493]" />
              <div>
                <h2 className="text-sm font-bold">Automated Actionable Insights</h2>
                <p className="text-xs text-slate-500">
                  Generated from verified Sparkle data. Insights never auto-mutate production — admin approval is required.
                </p>
              </div>
            </div>
            {canMutate && (
              <button
                onClick={() => void handleGenerateInsights()}
                disabled={generating}
                className="px-3 py-2 rounded-xl bg-[#ff1493] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
                {generating ? 'Scanning...' : 'Scan & Generate Insights'}
              </button>
            )}
          </div>

          <div className="space-y-3">
            {sic.insights.map((ins) => (
              <div key={ins.insight_id} className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-800/60 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-pink-500/10 text-[#ff1493] font-bold">{ins.category}</span>
                    <span className="font-bold">{ins.affected_feature}</span>
                    <span className="text-slate-500">Confidence: {(Number(ins.confidence_score) * 100).toFixed(0)}%</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      ins.status === 'approved'
                        ? 'bg-emerald-500/15 text-emerald-600'
                        : ins.status === 'dismissed'
                          ? 'bg-slate-200 text-slate-600'
                          : 'bg-amber-500/15 text-amber-600'
                    }`}
                  >
                    {ins.status}
                  </span>
                </div>
                <p className="font-semibold text-slate-800 dark:text-zinc-200">{ins.observation}</p>
                <p className="text-slate-600 dark:text-zinc-400">
                  <strong>Recommended Action:</strong> {ins.recommended_action}
                </p>
                {ins.guardrail_risks && (
                  <p className="text-slate-500">
                    <strong>Guardrail:</strong> {ins.guardrail_risks}
                  </p>
                )}
                {canMutate && ins.status === 'pending' && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() =>
                        requestStepUp('Approve Actionable Insight', async (token) => {
                          await api.patch(`/admin/intelligence/sic/insights/${encodeURIComponent(ins.insight_id)}`, {
                            verification_token: token,
                            status: 'approved',
                          });
                          showSuccess('Insight approved');
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      onClick={() =>
                        requestStepUp('Dismiss Actionable Insight', async (token) => {
                          await api.patch(`/admin/intelligence/sic/insights/${encodeURIComponent(ins.insight_id)}`, {
                            verification_token: token,
                            status: 'dismissed',
                          });
                          showSuccess('Insight dismissed');
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-zinc-700 text-slate-700 dark:text-zinc-200 font-bold flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))}
            {sic.insights.length === 0 && (
              <p className="text-xs text-slate-500 py-6 text-center">No actionable insights generated yet. Click Scan & Generate Insights above.</p>
            )}
          </div>
        </div>
        </div>
      )}

      {pendingAction && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form
            onSubmit={submitStepUp}
            className="w-full max-w-md p-6 rounded-2xl bg-white dark:bg-zinc-900 border border-[#e6d8e1] dark:border-zinc-800 space-y-4"
          >
            <h3 className="text-base font-bold">{pendingTitle}</h3>
            <p className="text-xs text-slate-500">Enter your secondary Admin Password to verify this SIC action.</p>
            <input
              type="password"
              required
              placeholder="Admin password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingAction(null);
                  setStepUpPassword('');
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === 'step-up'}
                className="px-4 py-2 rounded-xl bg-[#ff1493] text-white text-xs font-bold disabled:opacity-50"
              >
                {busyId === 'step-up' ? 'Verifying...' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
