import React, { useRef } from 'react';

interface OtpInputProps {
  value: string;
  onChange: (next: string) => void;
  length?: number;
  disabled?: boolean;
  onComplete?: (code: string) => void;
  onSubmit?: () => void;
  autoFocus?: boolean;
  className?: string;
}

/**
 * Accessible 6-digit OTP input supporting Android/iOS one-time-code autofill,
 * full-code paste into any box, keyboard arrow navigation, and auto-advance.
 */
export const OtpInput: React.FC<OtpInputProps> = ({
  value,
  onChange,
  length = 6,
  disabled = false,
  onComplete,
  onSubmit,
  autoFocus = false,
  className = '',
}) => {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const clean = value.replace(/\D/g, '').slice(0, length);
  const digits = Array.from({ length }, (_, idx) => clean[idx] || '');

  const commit = (nextDigits: string[], focusIdx?: number) => {
    const joined = nextDigits.join('').slice(0, length);
    onChange(joined);
    if (typeof focusIdx === 'number' && focusIdx >= 0 && focusIdx < length) {
      refs.current[focusIdx]?.focus();
    }
    if (joined.length === length && onComplete) {
      onComplete(joined);
    }
  };

  const handleChange = (index: number, raw: string) => {
    const onlyDigits = raw.replace(/\D/g, '');
    if (!onlyDigits) {
      const next = [...digits];
      next[index] = '';
      commit(next);
      return;
    }

    // Multi-character input (e.g. Android one-time-code autofill or paste via onChange)
    if (onlyDigits.length > 1) {
      const next = [...digits];
      const chars = onlyDigits.slice(0, length).split('');
      const start = onlyDigits.length >= length ? 0 : index;
      chars.forEach((ch, offset) => {
        if (start + offset < length) {
          next[start + offset] = ch;
        }
      });
      const targetFocus = Math.min(length - 1, start + chars.length - 1);
      commit(next, targetFocus);
      return;
    }

    const next = [...digits];
    next[index] = onlyDigits;
    commit(next, index < length - 1 ? index + 1 : index);
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[index]) {
        next[index] = '';
        commit(next, index);
      } else if (index > 0) {
        next[index - 1] = '';
        commit(next, index - 1);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < length - 1) {
      e.preventDefault();
      refs.current[index + 1]?.focus();
    } else if (e.key === 'Enter' && onSubmit) {
      e.preventDefault();
      onSubmit();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    const next = Array.from({ length }, (_, idx) => pasted[idx] || '');
    commit(next, Math.min(length - 1, pasted.length - 1));
  };

  return (
    <div
      className={`flex items-center justify-center gap-2 sm:gap-2.5 ${className}`}
      role="group"
      aria-label="Verification code"
    >
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${idx + 1} of ${length}`}
          maxLength={idx === 0 ? length : 2}
          disabled={disabled}
          autoFocus={autoFocus && idx === 0}
          value={digit}
          onChange={(e) => handleChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
          className="h-12 w-11 sm:h-14 sm:w-12 rounded-2xl border border-[#e6d8e1] bg-[#f6eef3] text-center text-xl font-extrabold text-[#18181b] outline-none transition-all focus:border-[#ff1493] focus:ring-2 focus:ring-[#ff1493]/20 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:focus:border-[#ff1493]"
        />
      ))}
    </div>
  );
};

export default OtpInput;
