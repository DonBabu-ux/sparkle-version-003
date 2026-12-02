import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShoppingCart, Package, ChevronLeft, CreditCard, Clock, ChevronRight } from 'lucide-react';
import api from '../api/api';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import { logger } from '../utils/logger';
import ErrorRetry from '../components/ui/ErrorRetry';
import { useUserStore } from '../store/userStore';
import { useSocket } from '../hooks/useSocket';
import Skeleton from '../components/ui/Skeleton';

interface Order {
  order_id: string;
  listing_id: string;
  listing_title?: string;
  amount?: number;
  price?: number;
  price_at_time?: number;
  agreed_price?: number;
  currency?: string;
  other_username?: string;
  buyer_id?: string;
  seller_id?: string;
  buyer_username?: string;
  seller_username?: string;
  status?: string;
  created_at: string;
}

export default function Orders() {
  const navigate = useNavigate();
  const user = useUserStore((state) => state.user);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const response = await api.get('/marketplace/orders');
      setOrders(response.data.orders || []);
    } catch (err) {
      logger.error('Failed to fetch orders:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // order_update is emitted to both parties; reload the list so a status the
  // other side changed (accepted, cancelled, completed) shows up without a refresh.
  const socket = useSocket('');
  useEffect(() => {
    if (!socket) return;
    const onOrderUpdate = () => { fetchOrders(); };
    socket.on('marketplace:order_update', onOrderUpdate);
    return () => { socket.off('marketplace:order_update', onOrderUpdate); };
  }, [socket, fetchOrders]);

  return (
    <div className="min-h-dvh bg-[#f8e7ed] dark:bg-zinc-900 text-marketplace-text font-sans pb-[env(safe-area-inset-bottom)]">
      {/* Sticky Header */}
      <header className="sticky top-0 z-[1100] bg-white dark:bg-zinc-800 border-b border-marketplace-border px-4 pb-3 pt-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button onClick={() => navigate('/marketplace')} className="w-11 h-11 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <h1 className="text-[19px] font-black tracking-tight">Order History</h1>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-6 pb-[env(safe-area-inset-bottom)]">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4].map(i => (
              <Skeleton key={i} className="h-24 w-full" />
            ))}
          </div>
        ) : error ? (
          <ErrorRetry onRetry={fetchOrders} />
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 px-6 bg-marketplace-bg rounded-3xl border-2 border-dashed border-marketplace-border text-center">
            <ShoppingCart size={64} className="text-marketplace-muted/30 mb-6" />
            <h3 className="text-2xl font-black mb-2">No orders found</h3>
            <p className="text-marketplace-muted font-medium mb-8">Your transaction history is empty.</p>
            <button 
              onClick={() => navigate('/marketplace')} 
              className="px-10 py-4 bg-marketplace-text text-white rounded-2xl font-black hover:scale-105 transition-transform active:scale-95 shadow-xl shadow-slate-200"
            >
              Start Shopping
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order, i) => (
              <motion.div 
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                key={order.order_id} 
                onClick={() => navigate(`/marketplace/orders/${order.order_id}`)}
                className="bg-white dark:bg-zinc-800 p-5 rounded-[32px] border border-marketplace-border shadow-sm flex items-center gap-5 cursor-pointer hover:bg-marketplace-bg transition-colors group"
              >
                <div className="w-16 h-16 rounded-2xl bg-marketplace-bg flex items-center justify-center text-marketplace-muted group-hover:bg-white transition-colors">
                  <Package size={28} />
                </div>
                
                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-center mb-1">
                    <span className="text-xs font-medium text-marketplace-muted tracking-tight">#{order.order_id.slice(-6).toUpperCase()}</span>
                    <span className={clsx(
                      "text-[11px] font-semibold px-2.5 py-0.5 rounded-full",
                      order.status?.toLowerCase() === 'completed' ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400"
                        : ['cancelled', 'rejected', 'disputed'].includes(order.status?.toLowerCase() || '') ? "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400"
                        : "bg-blue-50 text-blue-600 dark:bg-blue-500/10 dark:text-blue-400"
                    )}>
                      {order.status || 'Pending'}
                    </span>
                  </div>
                  <h3 className="font-black text-lg text-marketplace-text truncate mb-2 leading-tight">{order.listing_title || 'Marketplace Item'}</h3>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-marketplace-muted">
                    <span className="flex items-center gap-1.5"><CreditCard size={14} className="text-marketplace-text" /> {order.currency || 'KES'} {parseFloat((order.agreed_price ?? order.price_at_time ?? order.amount ?? order.price ?? 0).toString()).toLocaleString()}</span>
                    <span className="flex items-center gap-1.5"><Clock size={14} /> {new Date(order.created_at).toLocaleDateString()}</span>
                    {/* The API never returns other_username (only the dead legacy model computed it). Derive the counterparty from buyer/seller and pick the one that is not me. */}
                    {(() => {
                      const myId = user?.user_id || user?.id;
                      const other = order.buyer_id === myId ? order.seller_username : order.buyer_username;
                      return other ? <span>With @{other}</span> : null;
                    })()}
                  </div>
                </div>

                <div className="w-10 h-10 flex items-center justify-center text-marketplace-muted group-hover:text-marketplace-text transition-colors">
                  <ChevronRight size={24} />
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}



