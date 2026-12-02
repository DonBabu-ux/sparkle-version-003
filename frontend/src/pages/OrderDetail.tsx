import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, CheckCircle2, Clock, MapPin, Package, ShieldAlert, XCircle, Star } from 'lucide-react';
import api from '../api/api';
import { useUserStore } from '../store/userStore';
import { useSocket } from '../hooks/useSocket';
import { showError, showSuccess } from '../utils/toast';
import { logger } from '../utils/logger';
import Spinner from '../components/ui/Spinner';
import ErrorRetry from '../components/ui/ErrorRetry';

interface OrderDetailData {
  order_id: string;
  listing_id: string;
  listing_title: string;
  listing_description?: string;
  price_at_time?: number;
  agreed_price?: number;
  currency?: string;
  status: string;
  buyer_id: string;
  seller_id: string;
  buyer_username?: string;
  seller_username?: string;
  campus?: string;
  location_description?: string;
  scheduled_time?: string;
  created_at: string;
  meetup_confirmed_by_buyer?: boolean | number;
  meetup_confirmed_by_seller?: boolean | number;
  cancellation_reason?: string;
}

const statusLabels: Record<string, string> = {
  pending: 'Waiting for seller',
  accepted: 'Accepted',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  completed: 'Completed',
  disputed: 'Disputed'
};

export default function OrderDetail() {
  const { orderId } = useParams();
  const navigate = useNavigate();
  const { user } = useUserStore();
  const [order, setOrder] = useState<OrderDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // Review the other side once the order is done (buyer rates seller, seller rates buyer).
  const [showRate, setShowRate] = useState(false);
  const [rateValue, setRateValue] = useState(0);
  const [rateComment, setRateComment] = useState('');
  const [submittingRate, setSubmittingRate] = useState(false);
  const [working, setWorking] = useState(false);
  const [showDispute, setShowDispute] = useState(false);
  // Dispute draft. The schema accepts five reasons; the screen used to send
  // reason: "other" for everything, so the real reason was lost.
  const [disputeReason, setDisputeReason] = useState('item_not_as_described');
  const [disputeDescription, setDisputeDescription] = useState('');

  const DISPUTE_REASONS = [
    { id: 'item_not_as_described', label: 'Not as described' },
    { id: 'no_show', label: 'The other person did not show up' },
    { id: 'payment_issue', label: 'Payment problem' },
    { id: 'safety_concern', label: 'Safety concern' },
    { id: 'other', label: 'Something else' },
  ];

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(false);
    try {
      const response = await api.get(`/marketplace/orders/${orderId}`);
      setOrder(response.data.order || null);
    } catch (err) {
      logger.error('Failed to load order:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => { loadOrder(); }, [loadOrder]);

  // The API already emits marketplace:order_update to both parties (socket/index.js
  // notifyOrderUpdate), but nothing listened: an accept, cancel or completion by the
  // other side only showed up after a manual refresh. Listen and reload in place.
  const socket = useSocket('');
  useEffect(() => {
    if (!socket || !orderId) return;
    const onOrderUpdate = (payload: { orderId?: string } | undefined) => {
      if (payload && payload.orderId && payload.orderId !== orderId) return;
      loadOrder();
    };
    socket.on('marketplace:order_update', onOrderUpdate);
    return () => { socket.off('marketplace:order_update', onOrderUpdate); };
  }, [socket, orderId, loadOrder]);

  const userId = user?.user_id;
  const isBuyer = Boolean(order && userId && order.buyer_id === userId);
  const isSeller = Boolean(order && userId && order.seller_id === userId);

  const changeStatus = async (status: string, reason?: string) => {
    if (!order) return;
    setWorking(true);
    try {
      await api.patch(`/marketplace/orders/${order.order_id}/status`, { status, reason });
      showSuccess(`Order ${statusLabels[status]?.toLowerCase() || status}`);
      await loadOrder();
    } catch (err: any) {
      showError(err.response?.data?.message || 'Could not update this order');
    } finally {
      setWorking(false);
    }
  };

  const confirmMeetup = async () => {
    if (!order) return;
    setWorking(true);
    try {
      const response = await api.post(`/marketplace/orders/${order.order_id}/confirm-meetup`);
      if (response.data.bothConfirmed) {
        showSuccess('Both sides confirmed the meetup. You can now complete the order.');
      } else {
        showSuccess('Meetup confirmed. Waiting for the other person.');
      }
      await loadOrder();
    } catch (err: any) {
      showError(err.response?.data?.message || 'Could not confirm the meetup');
    } finally {
      setWorking(false);
    }
  };

  const submitReview = async () => {
    if (!order || rateValue < 1) {
      showError('Pick a star rating first');
      return;
    }
    const revieweeId = isBuyer ? order.seller_id : order.buyer_id;
    if (!order.listing_id || !revieweeId) {
      showError('This order cannot be reviewed');
      return;
    }
    setSubmittingRate(true);
    try {
      await api.post('/marketplace/reviews', {
        listing_id: order.listing_id,
        reviewee_id: revieweeId,
        rating: rateValue,
        comment: rateComment.trim(),
        transaction_type: isBuyer ? 'buyer' : 'seller'
      });
      showSuccess('Thanks - your rating was posted');
      setShowRate(false);
      setRateValue(0);
      setRateComment('');
    } catch (err: any) {
      logger.error('Review submit failed', err);
      showError(err.response?.data?.message || 'Could not post your rating');
    } finally {
      setSubmittingRate(false);
    }
  };

  const submitDispute = async () => {
    if (!order) return;
    setWorking(true);
    try {
      await api.post(`/marketplace/orders/${order.order_id}/dispute`, {
        reason: disputeReason,
        description: disputeDescription.trim()
      });
      showSuccess('Dispute opened. Our team will review it.');
      setShowDispute(false);
      setDisputeDescription('');
      await loadOrder();
    } catch (err: any) {
      showError(err.response?.data?.message || 'Could not open a dispute');
    } finally {
      setWorking(false);
    }
  };

  // A disputed order is no longer a dead end: either side can cancel out of
  // one, and an admin resolves it into completed or cancelled.
  const cancelFromDispute = async () => {
    if (!order) return;
    setWorking(true);
    try {
      await api.patch(`/marketplace/orders/${order.order_id}/status`, { status: 'cancelled', reason: 'Cancelled from an open dispute' });
      showSuccess('Order cancelled.');
      await loadOrder();
    } catch (err: any) {
      showError(err.response?.data?.message || 'Could not cancel this order');
    } finally {
      setWorking(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#f8e7ed] dark:bg-zinc-900">
        <Spinner size="large" color="text-primary" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-white dark:bg-zinc-800 px-6">
        <p className="font-bold text-marketplace-muted mb-4">We could not load this order.</p>
        <ErrorRetry onRetry={loadOrder} />
      </div>
    );
  }

  const amount = order.agreed_price ?? order.price_at_time ?? 0;
  const myMeetupConfirmed = isBuyer
    ? Boolean(order.meetup_confirmed_by_buyer)
    : Boolean(order.meetup_confirmed_by_seller);
  const bothMeetupConfirmed = Boolean(order.meetup_confirmed_by_buyer) && Boolean(order.meetup_confirmed_by_seller);

  return (
    <div className="min-h-dvh bg-white dark:bg-zinc-800 text-marketplace-text font-sans pb-24">
      <header className="sticky top-0 z-[1100] bg-white/90 backdrop-blur-md border-b border-marketplace-border px-4 pb-3 pt-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center gap-4">
        <button onClick={() => navigate('/marketplace/orders')} className="w-10 h-10 flex items-center justify-center hover:bg-marketplace-bg rounded-full">
          <ChevronLeft size={24} strokeWidth={2.5} />
        </button>
        <h1 className="text-[19px] font-black tracking-tight">Order details</h1>
      </header>

      <main className="max-w-2xl mx-auto px-4 pt-6 space-y-4">
        <div className="bg-marketplace-bg rounded-[28px] p-6">
          <div className="flex items-center justify-between mb-4">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-marketplace-muted">
              #{order.order_id.slice(-6).toUpperCase()}
            </span>
            <span className="text-[11px] font-black uppercase px-3 py-1 rounded-full bg-white dark:bg-zinc-800 border border-marketplace-border">
              {statusLabels[order.status] || order.status}
            </span>
          </div>
          <div className="flex items-start gap-3">
            <Package size={28} className="mt-1 shrink-0" />
            <div>
              <h2 className="text-xl font-black leading-tight">{order.listing_title}</h2>
              <p className="text-sm font-bold text-marketplace-muted mt-1">
                {order.currency || 'KES'} {Number(amount).toLocaleString()}
              </p>
            </div>
          </div>
          {order.listing_description && (
            <p className="text-sm text-marketplace-muted mt-4 line-clamp-3">{order.listing_description}</p>
          )}
        </div>

        <div className="border border-marketplace-border rounded-[28px] p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Clock size={16} /> Order placed {new Date(order.created_at).toLocaleString()}
          </div>
          <div className="flex items-center gap-2 text-sm font-bold">
            <MapPin size={16} /> {order.location_description || 'Meetup location not set'}
            {order.campus ? `, ${order.campus}` : ''}
          </div>
          {order.scheduled_time && (
            <div className="flex items-center gap-2 text-sm font-bold">
              <Clock size={16} /> Meetup: {new Date(order.scheduled_time).toLocaleString()}
            </div>
          )}
          <p className="text-sm text-marketplace-muted">
            {isBuyer ? `Seller: ${order.seller_username || 'Unknown'}` : `Buyer: ${order.buyer_username || 'Unknown'}`}
          </p>
          {order.cancellation_reason && (
            <p className="text-sm text-rose-600 font-bold">Reason: {order.cancellation_reason}</p>
          )}
        </div>

        <div className="bg-blue-50 border border-blue-100 rounded-[28px] p-5 text-sm text-blue-900">
          Sparkle does not process payment or hold money for marketplace orders. Pay the other person in person after you have inspected the item.
        </div>

        {order.status === 'pending' && isSeller && (
          <div className="grid grid-cols-2 gap-3">
            <button disabled={working} onClick={() => changeStatus('accepted')} className="h-14 rounded-2xl bg-emerald-500 text-white font-black disabled:opacity-50">
              Accept order
            </button>
            <button disabled={working} onClick={() => changeStatus('rejected')} className="h-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-100 font-black disabled:opacity-50">
              Reject
            </button>
          </div>
        )}

        {order.status === 'pending' && isBuyer && (
          <button
            disabled={working}
            onClick={() => changeStatus('cancelled', 'Buyer cancelled the request')}
            className="w-full h-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-100 font-black disabled:opacity-50"
          >
            Cancel request
          </button>
        )}

        {order.status === 'accepted' && (
          <>
            <button
              disabled={working || myMeetupConfirmed}
              onClick={confirmMeetup}
              className="w-full h-14 rounded-2xl bg-marketplace-text text-white font-black disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <CheckCircle2 size={20} />
              {myMeetupConfirmed ? 'You confirmed the meetup' : 'I met the other person'}
            </button>
            <button
              disabled={working || !bothMeetupConfirmed}
              onClick={() => changeStatus('completed')}
              className="w-full h-14 rounded-2xl bg-emerald-500 text-white font-black disabled:opacity-50"
            >
              {bothMeetupConfirmed ? 'Complete order' : 'Both people must confirm the meetup first'}
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button
                disabled={working}
                onClick={() => changeStatus('cancelled', 'Order cancelled before completion')}
                className="h-14 rounded-2xl bg-marketplace-bg font-black disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <XCircle size={18} /> Cancel
              </button>
              <button
                disabled={working}
onClick={() => setShowDispute(true)}
                className="h-14 rounded-2xl bg-amber-50 text-amber-700 border border-amber-100 font-black disabled:opacity-50 flex items-center justify-center gap-2"
              >
                <ShieldAlert size={18} /> Report problem
              </button>
            </div>
          </>
        )}
        {order.status === 'disputed' && (
          <div className="space-y-3">
            <div className="bg-amber-50 border border-amber-100 rounded-[28px] p-5 text-sm text-amber-800">
              This order is under review. Our team is looking at it, and you can still cancel it here if you reach an agreement with the other person.
            </div>
            <button
              disabled={working}
              onClick={cancelFromDispute}
              className="w-full h-14 rounded-2xl bg-rose-50 text-rose-600 border border-rose-100 font-black disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <XCircle size={18} /> Cancel this order
            </button>
            <button
              onClick={() => navigate("/marketplace/disputes")}
              className="w-full h-12 rounded-2xl bg-marketplace-bg font-black disabled:opacity-50"
            >
              View my disputes
            </button>
          </div>
        )}
        {order.status === 'completed' && (
          <button
            disabled={submittingRate}
            onClick={() => setShowRate(true)}
            className="w-full h-14 rounded-2xl bg-amber-50 text-amber-700 border border-amber-100 font-black disabled:opacity-50 flex items-center justify-center gap-2"
          >
            <Star size={18} />
            {isBuyer ? 'Rate the seller' : 'Rate the buyer'}
          </button>
        )}

        {showRate && order && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowRate(false)}>
            <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-[28px] p-6" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-black mb-1">Rate {isBuyer ? order.seller_username || 'the seller' : order.buyer_username || 'the buyer'}</h3>
              <p className="text-sm text-marketplace-muted mb-5">How did the meetup go?</p>
              <div className="flex items-center justify-center gap-2 mb-6">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRateValue(n)} className="p-1 active:scale-90 transition-transform">
                    <Star size={36} className={n <= rateValue ? 'text-amber-500 fill-amber-500' : 'text-marketplace-muted'} />
                  </button>
                ))}
              </div>
              <textarea
                value={rateComment}
                onChange={(e) => setRateComment(e.target.value)}
                rows={3}
                maxLength={1000}
                placeholder="Optional: say something about the deal"
                className="w-full rounded-2xl border border-marketplace-bg bg-marketplace-bg/40 p-4 text-sm outline-none focus:border-primary/50"
              />
              <div className="grid grid-cols-2 gap-3 mt-5">
                <button disabled={submittingRate} onClick={() => setShowRate(false)} className="h-14 rounded-2xl bg-marketplace-bg font-black disabled:opacity-50">
                  Not now
                </button>
                <button disabled={submittingRate || rateValue < 1} onClick={submitReview} className="h-14 rounded-2xl bg-marketplace-text text-white font-black disabled:opacity-50">
                  {submittingRate ? 'Sending...' : 'Post rating'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
        {showDispute && order && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowDispute(false)}>
            <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-[28px] p-6" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-black mb-1">Report a problem</h3>
              <p className="text-sm text-marketplace-muted mb-5">Tell us what went wrong. Our team reviews every dispute.</p>
              <div className="space-y-2 mb-4">
                {DISPUTE_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setDisputeReason(r.id)}
                    className={`w-full text-left p-4 rounded-2xl border font-black text-sm ${disputeReason === r.id ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-slate-100 bg-slate-50'}`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <textarea
                value={disputeDescription}
                onChange={(e) => setDisputeDescription(e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder="Optional: what happened?"
                className="w-full rounded-2xl border border-slate-100 bg-slate-50 dark:bg-zinc-800 p-4 text-sm outline-none focus:border-primary/50"
              />
              <div className="grid grid-cols-2 gap-3 mt-5">
                <button disabled={working} onClick={() => setShowDispute(false)} className="h-14 rounded-2xl bg-marketplace-bg font-black disabled:opacity-50">
                  Not now
                </button>
                <button disabled={working} onClick={submitDispute} className="h-14 rounded-2xl bg-amber-500 text-white font-black disabled:opacity-50">
                  {working ? 'Sending...' : 'Submit dispute'}
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}



