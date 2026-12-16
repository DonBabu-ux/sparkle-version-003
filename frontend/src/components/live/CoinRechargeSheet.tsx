import React, { useState } from 'react';
import { X, Coins, Smartphone, CreditCard, CheckCircle2, RefreshCw } from 'lucide-react';
import api from '../../api/api';
import { showError, showInfo, showSuccess } from '../../utils/toast';
import Spinner from '../ui/Spinner';

interface CoinPackage {
  id: string;
  coins: number;
  kes: number;
  badge?: string;
}

const COIN_PACKAGES: CoinPackage[] = [
  { id: 'pkg_50', coins: 50, kes: 50 },
  { id: 'pkg_150', coins: 150, kes: 150 },
  { id: 'pkg_350', coins: 350, kes: 350, badge: 'Popular' },
  { id: 'pkg_700', coins: 700, kes: 700 },
  { id: 'pkg_1500', coins: 1500, kes: 1500, badge: 'Best Value' },
  { id: 'pkg_3500', coins: 3500, kes: 3500 },
];

interface CoinRechargeSheetProps {
  open: boolean;
  coinsBalance: number;
  onBalanceUpdated: (newCoins: number) => void;
  onClose: () => void;
}

export const CoinRechargeSheet: React.FC<CoinRechargeSheetProps> = ({
  open,
  coinsBalance,
  onBalanceUpdated,
  onClose,
}) => {
  const [selectedPkg, setSelectedPkg] = useState<CoinPackage>(COIN_PACKAGES[2]);
  const [method, setMethod] = useState<'mpesa' | 'card'>('mpesa');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  if (!open) return null;

  const handleRecharge = async () => {
    if (method === 'mpesa' && !phone.trim()) {
      showError('Please enter your M-Pesa phone number (e.g. 0712345678).');
      return;
    }

    setLoading(true);
    try {
      const { data } = await api.post('/wallet/deposit', {
        amountCents: selectedPkg.kes * 100,
        method,
        phone: method === 'mpesa' ? phone.trim() : undefined,
      });

      if (data.reference) {
        setPendingRef(data.reference);
      }

      if (method === 'card' && data.authorizationUrl) {
        window.open(data.authorizationUrl, '_blank', 'noopener,noreferrer');
        showInfo('Complete payment in the opened window, then tap Verify Payment.');
      } else {
        showInfo('M-Pesa prompt sent! Approve on your phone, then tap Verify Payment.');
      }
    } catch (err: any) {
      showError(err?.response?.data?.message || err?.response?.data?.error || 'Could not initiate recharge.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyPayment = async () => {
    if (!pendingRef || verifying) return;
    setVerifying(true);
    try {
      const { data } = await api.post('/wallet/verify', { reference: pendingRef });
      if (data.status === 'Success' || data.status === 'success' || data.walletSummary) {
        const cents = Number(data.walletSummary?.available_balance);
        if (Number.isFinite(cents)) {
          onBalanceUpdated(Math.floor(cents / 100));
        } else {
          const wRes = await api.get('/wallet');
          const wCents = Number(wRes.data?.wallet?.available_balance) || 0;
          onBalanceUpdated(Math.floor(wCents / 100));
        }
        setPendingRef(null);
        showSuccess('Coins added to your Sparkle Wallet!');
        onClose();
      } else {
        showInfo(`Payment status: ${data.status || 'Pending'}. Try again in a moment.`);
      }
    } catch (err: any) {
      showError(err?.response?.data?.message || 'Payment not confirmed yet.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] bg-black/75 backdrop-blur-sm flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-[#141420] border-t border-white/10 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#ff1493]/20 flex items-center justify-center text-[#ff1493]">
              <Coins size={16} />
            </div>
            <div>
              <h3 className="text-base font-black text-white">Recharge Coins</h3>
              <p className="text-[11px] text-white/50">
                Current balance: <strong className="text-white">{coinsBalance.toLocaleString()} Coins</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-white/60 hover:text-white"
            aria-label="Close Recharge"
          >
            <X size={16} />
          </button>
        </div>

        {/* Coin Packages Grid */}
        <div className="grid grid-cols-3 gap-2">
          {COIN_PACKAGES.map((pkg) => {
            const active = selectedPkg.id === pkg.id;
            return (
              <button
                key={pkg.id}
                type="button"
                onClick={() => setSelectedPkg(pkg)}
                className={`relative p-3 rounded-2xl border text-center transition-all ${
                  active
                    ? 'bg-[#ff1493]/15 border-[#ff1493]'
                    : 'bg-white/5 border-white/5 hover:border-white/15'
                }`}
              >
                {pkg.badge && (
                  <span className="absolute -top-2 left-1/2 -translate-x-1/2 bg-[#ff1493] text-white text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full whitespace-nowrap">
                    {pkg.badge}
                  </span>
                )}
                <p className="text-sm font-black text-white">🪙 {pkg.coins.toLocaleString()}</p>
                <p className="text-[11px] font-bold text-[#ff70b8] mt-0.5">
                  KSh {pkg.kes.toLocaleString()}
                </p>
              </button>
            );
          })}
        </div>

        {/* Payment Method Selector */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMethod('mpesa')}
            className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 ${
              method === 'mpesa'
                ? 'bg-[#ff1493]/15 border-[#ff1493] text-white'
                : 'bg-white/5 border-white/10 text-white/60'
            }`}
          >
            <Smartphone size={14} />
            <span>M-Pesa</span>
          </button>
          <button
            type="button"
            onClick={() => setMethod('card')}
            className={`py-2.5 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 ${
              method === 'card'
                ? 'bg-[#ff1493]/15 border-[#ff1493] text-white'
                : 'bg-white/5 border-white/10 text-white/60'
            }`}
          >
            <CreditCard size={14} />
            <span>Card / Bank</span>
          </button>
        </div>

        {method === 'mpesa' && (
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="M-Pesa Phone (e.g. 0712345678)"
            className="w-full bg-white/5 border border-white/10 rounded-xl py-2.5 px-3.5 text-sm text-white placeholder-white/40 outline-none focus:border-[#ff1493]"
          />
        )}

        {/* Action Buttons */}
        {pendingRef ? (
          <div className="space-y-2">
            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-2.5 text-[11px] text-emerald-300 flex items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>Ref: {pendingRef}. Confirm once payment is approved.</span>
            </div>
            <button
              type="button"
              onClick={handleVerifyPayment}
              disabled={verifying}
              className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
            >
              {verifying ? <Spinner size="small" /> : <><RefreshCw size={15} /> Verify Payment</>}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleRecharge}
            disabled={loading}
            className="w-full py-3.5 rounded-2xl bg-[#ff1493] hover:bg-[#ff2d87] disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-[#ff1493]/25 active:scale-95 transition-all"
          >
            {loading ? (
              <Spinner size="small" />
            ) : (
              <span>Recharge KSh {selectedPkg.kes.toLocaleString()}</span>
            )}
          </button>
        )}
      </div>
    </div>
  );
};
