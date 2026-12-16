import React, { useState } from 'react';
import { X, HelpCircle, Smartphone, CreditCard, CheckCircle2, RefreshCw } from 'lucide-react';
import api from '../../api/api';
import { showError, showInfo, showSuccess } from '../../utils/toast';
import Spinner from '../ui/Spinner';
import { SparkleCoinIcon } from './SparkleLiveArtwork';

interface CoinPackage {
  id: string;
  coins: number;
  kes: number;
}

const COIN_PACKAGES: CoinPackage[] = [
  { id: 'pkg_50', coins: 50, kes: 50 },
  { id: 'pkg_150', coins: 150, kes: 150 },
  { id: 'pkg_350', coins: 350, kes: 350 },
  { id: 'pkg_700', coins: 700, kes: 700 },
  { id: 'pkg_1500', coins: 1500, kes: 1500 },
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
      className="fixed inset-0 z-[65] bg-black/55 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white text-gray-900 rounded-t-3xl w-full max-w-lg p-5 pb-[calc(var(--safe-area-inset-bottom,0px)+20px)] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header (Reference 1000500306) */}
        <div className="relative flex items-center justify-center">
          <h3 className="text-base font-extrabold text-gray-900">Recharge</h3>
          <div className="absolute right-0 flex items-center gap-2">
            <HelpCircle size={17} className="text-gray-400" />
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 hover:text-gray-900"
              aria-label="Close Recharge"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Balance Row */}
        <div className="flex items-center gap-1.5 text-xs text-gray-600 font-semibold">
          <span>Balance:</span>
          <SparkleCoinIcon size={14} />
          <span className="font-extrabold text-gray-900">{coinsBalance.toLocaleString()}</span>
        </div>

        {/* 3-Column Coin Packages Grid */}
        <div className="grid grid-cols-3 gap-2.5">
          {COIN_PACKAGES.map((pkg) => {
            const active = selectedPkg.id === pkg.id;
            return (
              <button
                key={pkg.id}
                type="button"
                onClick={() => setSelectedPkg(pkg)}
                className={`py-3 px-2 rounded-xl border text-center transition-all ${
                  active
                    ? 'bg-[#ff1493]/[0.06] border-[#ff1493]'
                    : 'bg-gray-50 border-gray-200 hover:border-gray-300'
                }`}
              >
                <p className="text-sm font-extrabold text-gray-900 flex items-center justify-center gap-1">
                  <SparkleCoinIcon size={14} />
                  <span>{pkg.coins.toLocaleString()}</span>
                </p>
                <p className="text-[11px] font-semibold text-gray-500 mt-0.5">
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
            className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
              method === 'mpesa'
                ? 'bg-[#ff1493]/10 border-[#ff1493] text-[#ff1493]'
                : 'bg-gray-50 border-gray-200 text-gray-600'
            }`}
          >
            <Smartphone size={14} />
            <span>M-Pesa</span>
          </button>
          <button
            type="button"
            onClick={() => setMethod('card')}
            className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
              method === 'card'
                ? 'bg-[#ff1493]/10 border-[#ff1493] text-[#ff1493]'
                : 'bg-gray-50 border-gray-200 text-gray-600'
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
            className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 px-3.5 text-sm text-gray-900 placeholder-gray-400 outline-none focus:border-[#ff1493]"
          />
        )}

        {/* Action Button */}
        {pendingRef ? (
          <div className="space-y-2">
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[11px] text-emerald-700 flex items-center gap-2">
              <CheckCircle2 size={14} className="shrink-0" />
              <span>Ref: {pendingRef}. Confirm once payment is approved.</span>
            </div>
            <button
              type="button"
              onClick={handleVerifyPayment}
              disabled={verifying}
              className="w-full py-3 rounded-full bg-[#ff1493] hover:bg-[#e6007e] disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all"
            >
              {verifying ? <Spinner size="small" /> : <><RefreshCw size={15} /> Verify Payment</>}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleRecharge}
            disabled={loading}
            className="w-full py-3 rounded-full bg-[#ff1493] hover:bg-[#e6007e] disabled:opacity-50 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md shadow-[#ff1493]/25 active:scale-95 transition-all"
          >
            {loading ? (
              <Spinner size="small" />
            ) : (
              <span>Recharge (KSh {selectedPkg.kes.toLocaleString()})</span>
            )}
          </button>
        )}
      </div>
    </div>
  );
};
