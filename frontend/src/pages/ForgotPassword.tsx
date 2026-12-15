import { showError } from '../utils/toast';
import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ArrowLeft, ArrowRight, Sparkles, KeyRound, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import api from '../api/api';
import { showSuccess } from '../utils/toast';

const HERO_IMAGE = 'https://images.unsplash.com/photo-1516321497487-e288fb19713f?w=640&q=80&auto=format';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<'email' | 'backup'>('email');
  const [backupIdentifier, setBackupIdentifier] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [backupNewPassword, setBackupNewPassword] = useState('');
  const [showBackupPw, setShowBackupPw] = useState(false);
  const [backupDone, setBackupDone] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setEmail(cleanEmail);
    if (!cleanEmail) {
      showError('Please enter your email address.');
      return;
    }
    setLoading(true);
    
    try {
      await api.post('/auth/forgot-password', { email: cleanEmail });
      setSent(true);
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } } };
      showError(e.response?.data?.message || 'Failed to send. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleBackupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = backupIdentifier.trim();
    const cleanCode = backupCode.trim().toUpperCase();
    if (!cleanId || !cleanCode || !backupNewPassword) {
      showError('Please enter your email or username, backup code, and new password.');
      return;
    }
    if (backupNewPassword.length < 8) {
      showError('New password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.post('/auth/reset-password-backup-code', {
        identifier: cleanId,
        backupCode: cleanCode,
        newPassword: backupNewPassword,
      });
      showSuccess(res.data?.message || 'Password reset successfully!');
      setBackupDone(true);
    } catch (err) {
      const e = err as { response?: { data?: { message?: string } } };
      showError(e.response?.data?.message || 'Invalid account identifier or backup code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center overflow-x-hidden bg-[#f8e7ed] p-6 font-sans dark:bg-zinc-900">

      <div className={`relative z-10 grid w-full max-w-[1000px] grid-cols-1 items-center gap-8 transition-all duration-700 ease-out lg:grid-cols-[1fr_400px] lg:gap-16 ${mounted ? 'translate-y-0 opacity-100' : 'translate-y-5 opacity-0'}`}>

        {/* LEFT */}
        <div className="hidden flex-col gap-7 lg:flex">
          <div className="relative overflow-hidden rounded-3xl border border-[#e6d8e1] shadow-sm dark:border-zinc-700">
            <img src={HERO_IMAGE} alt="Secure account recovery" className="h-64 w-full object-cover" />
            <div className="absolute inset-0 bg-[#18181b]/60 dark:bg-zinc-900/70" />
            <div className="absolute bottom-0 left-0 flex flex-col gap-2 p-6">
              <div className="flex w-fit items-center gap-2 rounded-full bg-[#18181b] px-3 py-1 text-xs font-semibold text-white">
                <Sparkles size={14} strokeWidth={2.5} className="text-[#ff1493]" />
                Account Recovery
              </div>
              <h2 className="text-2xl font-bold leading-tight text-white">We'll get you<br />back in.</h2>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <h1 className="text-4xl font-bold tracking-tight text-[#18181b] dark:text-zinc-100">Sparkle</h1>
            <p className="max-w-[420px] text-base leading-relaxed text-slate-600 dark:text-zinc-300">
              Lost your password? No worries. We'll send a secure one-time code to your email.
            </p>
          </div>
        </div>

        {/* RIGHT */}
        <div className="flex justify-center lg:justify-end">
          <div className="w-full max-w-[400px] rounded-3xl border border-[#e6d8e1] bg-[#fdf8fa] p-8 shadow-sm dark:border-zinc-700 dark:bg-zinc-800">

            {backupDone ? (
              <div className="flex flex-col items-center gap-4 text-center">
                <CheckCircle2 size={40} className="text-emerald-500" />
                <h3 className="text-2xl font-bold text-[#18181b] dark:text-zinc-100">Password updated</h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
                  Your password has been reset using your backup code. You can now sign in with your new password.
                </p>
                <Link
                  to="/login"
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff1493] text-sm font-bold text-white transition-colors hover:bg-[#ff2d87]"
                >
                  Back to login <ArrowRight size={18} strokeWidth={2.5} />
                </Link>
              </div>
            ) : !sent ? (
              <>
                <div className="mb-5">
                  <h3 className="mb-1 text-2xl font-bold text-[#18181b] dark:text-zinc-100">Reset password</h3>
                  <p className="text-sm text-slate-600 dark:text-zinc-300">
                    {mode === 'email' ? 'Enter the email linked to your account' : 'Use one of your saved single-use backup codes'}
                  </p>
                </div>

                <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-[#f6eef3] p-1 dark:bg-zinc-900">
                  <button
                    type="button"
                    onClick={() => setMode('email')}
                    className={`rounded-lg py-2 text-xs font-bold transition-colors ${mode === 'email' ? 'bg-white text-[#ff1493] shadow-sm dark:bg-zinc-800' : 'text-slate-600 dark:text-zinc-300'}`}
                  >
                    Email Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('backup')}
                    className={`rounded-lg py-2 text-xs font-bold transition-colors ${mode === 'backup' ? 'bg-white text-[#ff1493] shadow-sm dark:bg-zinc-800' : 'text-slate-600 dark:text-zinc-300'}`}
                  >
                    Backup Code
                  </button>
                </div>

                {mode === 'email' ? (
                  <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="fp-email" className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-300">
                        <Mail size={14} strokeWidth={2.5} className="text-[#ff1493]" />
                        Email address
                      </label>
                      <input
                        id="fp-email"
                        type="email"
                        name="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value);  }}
                        className="h-11 w-full rounded-xl border border-[#e6d8e1] bg-[#f6eef3] px-4 text-sm text-[#18181b] outline-none transition-colors placeholder:text-slate-600 focus:border-[#ff1493] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-300"
                        placeholder="you@university.edu"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        autoFocus
                      />
                    </div>

                    <button type="submit" disabled={loading} className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff1493] text-sm font-bold text-white transition-colors hover:bg-[#ff2d87] disabled:cursor-not-allowed disabled:opacity-60">
                      {loading ? <span className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <><span>Send recovery code</span><ArrowRight size={18} strokeWidth={2.5} /></>}
                    </button>

                    <Link to="/login" className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 transition-colors hover:text-[#18181b] dark:text-zinc-300 dark:hover:text-zinc-100">
                      <ArrowLeft size={15} strokeWidth={2.5} />
                      Back to login
                    </Link>
                  </form>
                ) : (
                  <form onSubmit={handleBackupSubmit} className="flex flex-col gap-3.5">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="fp-backup-id" className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                        Email or username
                      </label>
                      <input
                        id="fp-backup-id"
                        type="text"
                        value={backupIdentifier}
                        onChange={(e) => setBackupIdentifier(e.target.value)}
                        className="h-11 w-full rounded-xl border border-[#e6d8e1] bg-[#f6eef3] px-4 text-sm text-[#18181b] outline-none focus:border-[#ff1493] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        placeholder="you@university.edu or @username"
                        autoCapitalize="none"
                        spellCheck={false}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="fp-backup-code" className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-300">
                        <KeyRound size={14} strokeWidth={2.5} className="text-[#ff1493]" />
                        Backup code
                      </label>
                      <input
                        id="fp-backup-code"
                        type="text"
                        value={backupCode}
                        onChange={(e) => setBackupCode(e.target.value.toUpperCase())}
                        className="h-11 w-full rounded-xl border border-[#e6d8e1] bg-[#f6eef3] px-4 font-mono text-sm tracking-wider text-[#18181b] outline-none focus:border-[#ff1493] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                        placeholder="XXXXX-XXXXX"
                        autoCapitalize="characters"
                        spellCheck={false}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="fp-backup-pw" className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                        New password
                      </label>
                      <div className="relative">
                        <input
                          id="fp-backup-pw"
                          type={showBackupPw ? 'text' : 'password'}
                          value={backupNewPassword}
                          onChange={(e) => setBackupNewPassword(e.target.value)}
                          className="h-11 w-full rounded-xl border border-[#e6d8e1] bg-[#f6eef3] pl-4 pr-11 text-sm text-[#18181b] outline-none focus:border-[#ff1493] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                          placeholder="At least 8 characters"
                          autoComplete="new-password"
                        />
                        <button
                          type="button"
                          onClick={() => setShowBackupPw((v) => !v)}
                          className="absolute inset-y-0 right-3 flex items-center text-slate-500"
                          aria-label={showBackupPw ? 'Hide password' : 'Show password'}
                        >
                          {showBackupPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    <button type="submit" disabled={loading} className="mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff1493] text-sm font-bold text-white transition-colors hover:bg-[#ff2d87] disabled:cursor-not-allowed disabled:opacity-60">
                      {loading ? <span className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <><span>Reset with backup code</span><ArrowRight size={18} strokeWidth={2.5} /></>}
                    </button>

                    <Link to="/login" className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 transition-colors hover:text-[#18181b] dark:text-zinc-300 dark:hover:text-zinc-100">
                      <ArrowLeft size={15} strokeWidth={2.5} />
                      Back to login
                    </Link>
                  </form>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center gap-4 text-center">
                <Mail size={36} strokeWidth={1.5} className="text-[#ff1493]" />
                <h3 className="text-2xl font-bold text-[#18181b] dark:text-zinc-100">Check your inbox</h3>
                <p className="text-sm leading-relaxed text-slate-600 dark:text-zinc-300">
                  If an account exists for this email, we've sent password reset instructions.
                </p>

                <Link
                  to={`/reset-password?email=${encodeURIComponent(email)}&mode=otp`}
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#ff1493] text-sm font-bold text-white transition-colors hover:bg-[#ff2d87]"
                >
                  Enter code
                  <ArrowRight size={18} strokeWidth={2.5} />
                </Link>

                <button onClick={() => setSent(false)} className="text-xs font-semibold text-slate-600 transition-colors hover:text-[#18181b] dark:text-zinc-300 dark:hover:text-zinc-100" type="button">
                  Try a different email
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

    </div>
  );
}



