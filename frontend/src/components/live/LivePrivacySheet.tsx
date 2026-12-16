import React, { useState, useEffect } from 'react';
import { ChevronLeft } from 'lucide-react';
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
}[] = [
  {
    id: 'everyone',
    label: 'Everyone',
    description: 'Anyone on Sparkle can discover and watch your LIVE activity.',
  },
  {
    id: 'followers',
    label: 'Followers',
    description: 'Only people who follow you can see and join your LIVE stream.',
  },
  {
    id: 'nobody',
    label: 'Nobody',
    description: 'Hide your LIVE activity from discovery and prevent others from joining.',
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
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white text-gray-900 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with Back Arrow (Reference 1000500304) */}
        <div className="relative flex items-center justify-center pb-1">
          <button
            type="button"
            onClick={onClose}
            className="absolute left-0 w-8 h-8 rounded-full flex items-center justify-center text-gray-700 hover:bg-gray-100"
            aria-label="Back"
          >
            <ChevronLeft size={20} />
          </button>
          <h3 className="text-base font-extrabold text-gray-900">LIVE activity visibility</h3>
        </div>

        <p className="text-xs font-semibold text-gray-500">Select who can see you are LIVE</p>

        {/* Visibility Radio Rows */}
        <div className="divide-y divide-gray-100">
          {OPTIONS.map((opt) => {
            const isSelected = selected === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelected(opt.id)}
                className="w-full py-3.5 text-left flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-gray-900">{opt.label}</p>
                  <p className="text-xs text-gray-500 mt-0.5 leading-snug">{opt.description}</p>
                </div>
                <div
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    isSelected ? 'border-[#ff1493]' : 'border-gray-300'
                  }`}
                >
                  {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-[#ff1493]" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Apply to future LIVE sessions toggle */}
        <label className="border-t border-gray-100 pt-3.5 flex items-center justify-between cursor-pointer">
          <div className="pr-3">
            <p className="text-sm font-bold text-gray-900">Apply to future LIVE sessions</p>
            <p className="text-xs text-gray-500">This and future LIVE sessions</p>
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
          className="w-full py-3 rounded-full bg-[#ff1493] hover:bg-[#e6007e] disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-[#ff1493]/25 active:scale-95 transition-all"
        >
          {saving ? 'Saving...' : 'Save visibility'}
        </button>
      </div>
    </div>
  );
};
