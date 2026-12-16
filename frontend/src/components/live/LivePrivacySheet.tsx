import React, { useState, useEffect } from 'react';
import { ArrowLeft, Globe, Users, Lock, Check } from 'lucide-react';
import type { LiveVisibility } from './types';

interface LivePrivacySheetProps {
  open: boolean;
  visibility: LiveVisibility;
  applyToFuture: boolean;
  saving?: boolean;
  onSave: (visibility: LiveVisibility, applyToFuture: boolean) => void;
  onClose: () => void;
}

const OPTIONS: {
  id: LiveVisibility;
  label: string;
  description: string;
  icon: React.FC<{ size?: number; className?: string }>;
}[] = [
  {
    id: 'everyone',
    label: 'Everyone',
    description: 'Anyone on Sparkle can discover and watch your LIVE activity.',
    icon: Globe,
  },
  {
    id: 'followers',
    label: 'Followers',
    description: 'Only people who follow you can see and join your LIVE stream.',
    icon: Users,
  },
  {
    id: 'nobody',
    label: 'Nobody',
    description: 'Hide your LIVE activity from discovery and prevent others from joining.',
    icon: Lock,
  },
];

export const LivePrivacySheet: React.FC<LivePrivacySheetProps> = ({
  open,
  visibility,
  applyToFuture,
  saving = false,
  onSave,
  onClose,
}) => {
  const [selected, setSelected] = useState<LiveVisibility>(visibility);
  const [applyFuture, setApplyFuture] = useState<boolean>(applyToFuture);

  useEffect(() => {
    if (open) {
      setSelected(visibility);
      setApplyFuture(applyToFuture);
    }
  }, [open, visibility, applyToFuture]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Back Navigation */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-white/70 hover:text-white"
            aria-label="Back"
          >
            <ArrowLeft size={16} />
          </button>
          <div>
            <h3 className="text-base font-black text-white">LIVE activity visibility</h3>
            <p className="text-[11px] text-white/50">Control who can see and join your LIVE</p>
          </div>
        </div>

        {/* Visibility Options */}
        <div className="space-y-2">
          {OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isSelected = selected === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelected(opt.id)}
                className={`w-full p-3.5 rounded-2xl border text-left flex items-start gap-3 transition-all ${
                  isSelected
                    ? 'bg-[#ff1493]/12 border-[#ff1493]'
                    : 'bg-white/5 border-white/5 hover:border-white/15'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                    isSelected ? 'bg-[#ff1493] text-white' : 'bg-white/10 text-white/70'
                  }`}
                >
                  <Icon size={16} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white">{opt.label}</p>
                  <p className="text-[11px] text-white/55 leading-snug mt-0.5">{opt.description}</p>
                </div>
                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 mt-2 ${
                    isSelected
                      ? 'bg-[#ff1493] border-[#ff1493] text-white'
                      : 'border-white/25'
                  }`}
                >
                  {isSelected && <Check size={12} strokeWidth={3} />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Apply to future LIVE sessions toggle */}
        <label className="flex items-center justify-between p-3.5 rounded-2xl bg-white/5 border border-white/10 cursor-pointer">
          <div className="pr-3">
            <p className="text-sm font-bold text-white">Apply to future LIVE sessions</p>
            <p className="text-[11px] text-white/50">
              Use this visibility setting automatically next time you go LIVE
            </p>
          </div>
          <input
            type="checkbox"
            checked={applyFuture}
            onChange={(e) => setApplyFuture(e.target.checked)}
            className="w-5 h-5 accent-[#ff1493] shrink-0"
          />
        </label>

        {/* Save Button */}
        <button
          type="button"
          disabled={saving}
          onClick={() => onSave(selected, applyFuture)}
          className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-50 text-white font-bold text-sm shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
        >
          {saving ? 'Saving...' : 'Save visibility'}
        </button>
      </div>
    </div>
  );
};
