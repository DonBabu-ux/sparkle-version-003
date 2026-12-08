import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Clock,
  Forward,
  Download,
  Share2,
  FileLock2,
  Shield,
  CameraOff,
  VideoOff,
  Info,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  SECURITY_LEARN_MORE_TOPICS,
  type SecurityLearnMoreTopicId,
} from '../data/securityLearnMoreTopics';

const TOPIC_ICONS: Record<SecurityLearnMoreTopicId, React.ComponentType<{ size?: number; className?: string }>> = {
  'disappearing-messages': Clock,
  'allow-forwarding': Forward,
  'message-export-protection': FileLock2,
  'media-saving': Download,
  'media-sharing': Share2,
  'screenshot-protection': CameraOff,
  'screen-recording-protection': VideoOff,
  'content-protection': Shield,
};

export default function SecurityFeatureInfoPage() {
  const { topic } = useParams<{ topic: string }>();
  const navigate = useNavigate();

  const resolvedId = (topic && topic in SECURITY_LEARN_MORE_TOPICS
    ? topic
    : 'content-protection') as SecurityLearnMoreTopicId;
  const info = SECURITY_LEARN_MORE_TOPICS[resolvedId];
  const Icon = TOPIC_ICONS[resolvedId] || Shield;

  const sections: { label: string; body: string; tone?: 'neutral' | 'warn' }[] = [
    { label: 'What this feature does', body: info.whatItDoes },
    { label: 'Why it exists', body: info.whyItExists },
    { label: 'When enabled', body: info.whenEnabled },
    { label: 'When disabled', body: info.whenDisabled },
    { label: 'Which messages & attachments are affected', body: info.affectedContent },
    { label: 'How both participants are informed', body: info.bothParticipants },
    { label: 'What happens when the setting changes', body: info.onSettingChange },
    { label: 'Android & operating-system limitations', body: info.osLimitations, tone: 'warn' },
    { label: 'What this feature cannot guarantee', body: info.cannotGuarantee, tone: 'warn' },
  ];

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white flex flex-col">
      {/* Sticky header with back navigation */}
      <header className="sticky top-0 z-20 bg-[#0a0a0f]/95 backdrop-blur-md border-b border-white/10 px-4 py-3.5 pt-[calc(env(safe-area-inset-top,0px)+14px)] flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Back to conversation settings"
          className="p-2 -ml-1 rounded-full hover:bg-white/10 text-white/85 hover:text-white transition-colors"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] uppercase tracking-wider text-[#ff1493] font-semibold">
            Security &amp; Message Control
          </p>
          <h1 className="text-base font-bold text-white truncate">{info.title}</h1>
        </div>
      </header>

      {/* Vertically scrollable full explanation */}
      <main className="flex-1 overflow-y-auto px-4 py-6 pb-[calc(env(safe-area-inset-bottom,0px)+32px)]">
        <div className="max-w-2xl mx-auto space-y-5">
          {/* Hero card */}
          <div className="rounded-2xl bg-[#13131c] border border-white/10 p-5 flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-[#ff1493]/15 border border-[#ff1493]/30 flex items-center justify-center shrink-0">
              <Icon size={24} className="text-[#ff1493]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xl font-bold text-white leading-snug">{info.title}</h2>
              <p className="text-xs text-white/60 mt-0.5">{info.subtitle}</p>
              <p className="text-sm text-white/85 leading-relaxed mt-3">{info.summary}</p>
            </div>
          </div>

          {/* Detailed structured sections */}
          <div className="space-y-3">
            {sections.map((sec) => {
              const isWarn = sec.tone === 'warn';
              return (
                <section
                  key={sec.label}
                  className={
                    isWarn
                      ? 'rounded-2xl bg-amber-500/[0.06] border border-amber-400/20 p-4'
                      : 'rounded-2xl bg-[#13131c] border border-white/10 p-4'
                  }
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    {isWarn ? (
                      <AlertTriangle size={15} className="text-amber-400 shrink-0" />
                    ) : (
                      <CheckCircle2 size={15} className="text-[#ff1493] shrink-0" />
                    )}
                    <h3 className="text-sm font-semibold text-white">{sec.label}</h3>
                  </div>
                  <p className="text-sm text-white/75 leading-relaxed">{sec.body}</p>
                </section>
              );
            })}
          </div>

          <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 flex items-start gap-3">
            <Info size={16} className="text-white/50 shrink-0 mt-0.5" />
            <p className="text-xs text-white/60 leading-relaxed">
              Every change to shared Security &amp; Message Control settings is recorded once by Sparkle’s servers and displayed to both participants inside the conversation timeline.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
