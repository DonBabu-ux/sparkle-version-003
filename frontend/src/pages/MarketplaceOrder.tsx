import { showError } from '../utils/toast';
import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { ChevronLeft, ShieldCheck, MapPin, CreditCard, Clock, CheckCircle2 } from 'lucide-react';
import api from '../api/api';
import { useUserStore } from '../store/userStore';
import Spinner from '../components/ui/Spinner';
import Skeleton from '../components/ui/Skeleton';
import { logger } from '../utils/logger';

export default function MarketplaceOrder() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useUserStore();
  const listingId = searchParams.get('listingId');

  const [listing, setListing] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [success, setSuccess] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [agreedPrice, setAgreedPrice] = useState<string>('');
  const [campus, setCampus] = useState(user?.campus || '');
  const [location, setLocation] = useState('');
  // Suggested safe spots: the seeded, verified campus pick-up points. The
  // /marketplace/safe-locations endpoint and its table already existed; the order
  // form simply never asked for them, so buyers typed an ad-hoc place.
  const [safeSpots, setSafeSpots] = useState<any[]>([]);
  const [showSafeSpots, setShowSafeSpots] = useState(false);
  const [loadingSafeSpots, setLoadingSafeSpots] = useState(false);

  const openSafeSpots = async () => {
    setShowSafeSpots(true);
    if (safeSpots.length > 0) return;
    setLoadingSafeSpots(true);
    try {
      const res = await api.get('/marketplace/safe-locations', { params: { campus: campus || 'all' } });
      setSafeSpots(res.data.locations || []);
    } catch (err) {
      logger.error('Failed to load safe meetup spots:', err);
      showError('Could not load suggested spots');
    } finally {
      setLoadingSafeSpots(false);
    }
  };
  const message = '';
  const [scheduledTime, setScheduledTime] = useState('');
  const [timeError, setTimeError] = useState('');

  useEffect(() => {
    if (!listingId) {
      navigate('/marketplace');
      return;
    }

    const fetchListing = async () => {
      setLoadError('');
      try {
        const res = await api.get(`/marketplace/listings/${listingId}`);
        if (res.data.success && res.data.listing) {
          setListing(res.data.listing);
          setAgreedPrice(String(res.data.listing.price ?? ''));
        } else {
          setLoadError('This listing is no longer available.');
        }
      } catch (err) {
        logger.error('Failed to fetch listing:', err);
        setLoadError('This listing is no longer available.');
      } finally {
        setLoading(false);
      }
    };

    fetchListing();
  }, [listingId, navigate]);

  const handlePlaceOrder = async () => {
    if (!listing || !agreedPrice) return;

    let isoTime: string | null = null;
    if (scheduledTime) {
      const parsed = new Date(scheduledTime);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setTimeError('Choose a meetup time in the future.');
        return;
      }
      setTimeError('');
      isoTime = parsed.toISOString();
    }

    setPlacing(true);

    try {
      const res = await api.post('/marketplace/order', {
        listingId,
        agreedPrice: parseFloat(agreedPrice),
        message,
        campus,
        location,
        scheduledTime: isoTime
      });

      if (res.data.success) {
        setSuccess(true);
        setTimeout(() => navigate('/marketplace/orders'), 2000);
      } else {
        // The buyer is left staring at an enabled button with no feedback.
        showError(res.data.message || 'Could not send your request. Try again.');
      }
    } catch (err: any) {
      showError(err.response?.data?.message || 'Failed to send request');
    } finally {
      setPlacing(false);
    }
  };

  if (loading) return (
    <div className="min-h-dvh bg-slate-50 dark:bg-zinc-800 pb-10 animate-fade-in">
      <div className="bg-white dark:bg-zinc-800 sticky top-0 z-50 border-b border-slate-100 px-4 h-16 flex items-center gap-4">
        <Skeleton className="w-9 h-9 rounded-full shrink-0" />
        <Skeleton className="h-6 w-44" />
      </div>

      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-6">
        {/* Listing summary card */}
        <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 shadow-sm border border-slate-100">
          <div className="flex items-center gap-4">
            <Skeleton className="w-20 h-20 rounded-2xl shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-3 w-32" />
            </div>
          </div>
        </div>

        {/* Order form */}
        <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 shadow-sm border border-slate-100 space-y-5">
          <div className="space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-12 w-full rounded-2xl" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-12 w-full rounded-2xl" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-24 w-full rounded-2xl" />
          </div>
          <Skeleton className="h-14 w-full rounded-2xl" />
        </div>
      </div>
    </div>
  );

  if (!listing) return (
    <div className="min-h-dvh bg-slate-50 dark:bg-zinc-800 flex flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-black text-[#18181b] dark:text-white mb-2">Listing unavailable</h1>
      <p className="text-sm text-black/60 mb-6">{loadError || 'This listing is no longer available.'}</p>
      <button
        onClick={() => navigate('/marketplace')}
        className="px-6 py-3 bg-black text-white rounded-2xl font-bold text-sm"
      >
        Back to Marketplace
      </button>
    </div>
  );

  const isOwner = user?.user_id && listing.seller_id === user.user_id;

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-zinc-800 pb-10">
      <div className="bg-white dark:bg-zinc-800 sticky top-0 z-50 border-b border-slate-100 px-4 h-16 flex items-center gap-4">
        <button onClick={() => navigate(-1)} className="p-2 -ml-2 hover:bg-slate-50 rounded-full transition-colors">
          <ChevronLeft size={24} />
        </button>
        <h1 className="font-black text-xl text-[#18181b] dark:text-white tracking-tight">Request to Buy</h1>
      </div>

      <div className="max-w-2xl mx-auto px-4 pt-6">
        <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 shadow-sm border border-slate-100 mb-6">
          <div className="flex gap-4">
            <img 
              src={listing.media_url || listing.image_url || listing.thumbnail || '/uploads/defaults/no-image.png'}
              className="w-24 h-24 rounded-2xl object-cover" 
              alt={listing.title} 
            />
            <div className="flex-1">
              <h2 className="text-xl font-bold text-[#18181b] dark:text-white mb-1">{listing.title}</h2>
              <p className="text-[#18181b] dark:text-white text-sm mb-2">Seller: {listing.seller_name || listing.seller_username}</p>
              <div className="flex items-center gap-2">
                <span className="text-2xl font-black text-[#1877F2]">KES {parseFloat(listing.price).toLocaleString()}</span>
              </div>
            </div>
          </div>
        </div>

        {isOwner ? (
          <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 border border-slate-100 text-center">
            <p className="font-bold text-[#18181b] dark:text-white mb-1">This is your listing.</p>
            <p className="text-sm text-black/60 mb-4">You cannot send an order request to yourself.</p>
            <button onClick={() => navigate(`/marketplace/listings/${listingId}`)} className="px-6 py-3 bg-black text-white rounded-2xl font-bold text-sm">
              Back to listing
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 shadow-sm border border-slate-100">
              <div className="flex items-center gap-3 mb-4">
                <CreditCard className="text-blue-500" size={20} />
                <h3 className="font-black text-[#18181b] dark:text-white">Agreed Price</h3>
              </div>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-[#18181b] dark:text-white">KES</span>
                <input 
                  type="number"
                  value={agreedPrice}
                  onChange={(e) => setAgreedPrice(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-100 rounded-2xl py-4 pl-14 pr-4 text-xl font-black text-[#18181b] dark:text-white focus:ring-2 ring-blue-500/20 outline-none transition-all"
                />
              </div>
              <p className="text-xs text-black/50 mt-2">This is the price you propose to the seller. Nothing is charged in the app.</p>
            </div>

            <div className="bg-white dark:bg-zinc-800 rounded-3xl p-6 shadow-sm border border-slate-100">
              <div className="flex items-center gap-3 mb-4">
                <MapPin className="text-emerald-500" size={20} />
                <h3 className="font-black text-[#18181b] dark:text-white">Meetup Details</h3>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-black text-[#18181b] dark:text-white uppercase tracking-widest mb-1.5 block ml-1">Campus</label>
                  <input 
                    type="text"
                    value={campus}
                    onChange={(e) => setCampus(e.target.value)}
                    placeholder="e.g. Main Campus"
                    className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-100 rounded-2xl p-4 font-bold text-[#18181b] dark:text-white focus:ring-2 ring-blue-500/20 outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="text-xs font-black text-[#18181b] dark:text-white uppercase tracking-widest mb-1.5 block ml-1">Specific Location</label>
                  <input 
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Student Union, Library Gate"
                    className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-100 rounded-2xl p-4 font-bold text-[#18181b] dark:text-white focus:ring-2 ring-blue-500/20 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={openSafeSpots}
                    className="mt-2 ml-1 inline-flex items-center gap-1.5 text-xs font-black text-emerald-600"
                  >
                    <ShieldCheck size={14} /> Use a suggested safe spot
                  </button>
                </div>
                <div>
                  <label className="text-xs font-black text-[#18181b] dark:text-white uppercase tracking-widest mb-1.5 block ml-1">Preferred Time</label>
                  <div className="relative">
                    <Clock size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-[#18181b] dark:text-white" />
                    <input 
                      type="datetime-local"
                      value={scheduledTime}
                      onChange={(e) => { setScheduledTime(e.target.value); setTimeError(''); }}
                      className="w-full bg-slate-50 dark:bg-zinc-800 border border-slate-100 rounded-2xl py-4 pl-12 pr-4 font-bold text-[#18181b] dark:text-white focus:ring-2 ring-blue-500/20 outline-none transition-all"
                    />
                  </div>
                  {timeError && <p className="text-xs font-bold text-rose-600 mt-2">{timeError}</p>}
                </div>
              </div>
            </div>

            {showSafeSpots && (
              <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm p-4" onClick={() => setShowSafeSpots(false)}>
                <div className="w-full max-w-md max-h-[70vh] overflow-y-auto bg-white dark:bg-zinc-900 rounded-3xl p-6" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-2 mb-1">
                    <ShieldCheck className="text-emerald-500" size={20} />
                    <h3 className="text-lg font-black">Suggested safe spots</h3>
                  </div>
                  <p className="text-sm text-slate-500 mb-4">Public, monitored places to meet. Tap one to fill the location in.</p>
                  {loadingSafeSpots ? (
                    <Skeleton className="h-16 rounded-2xl mb-2" />
                  ) : safeSpots.length === 0 ? (
                    <p className="text-sm text-slate-500">No suggested spots for this campus yet. You can still type one above.</p>
                  ) : (
                    <div className="space-y-2">
                      {safeSpots.map((spot) => (
                        <button
                          key={spot.id}
                          type="button"
                          onClick={() => { setLocation(spot.name); setShowSafeSpots(false); }}
                          className="w-full text-left p-4 rounded-2xl border border-slate-100 bg-slate-50 dark:bg-zinc-800 active:scale-[0.98] transition-transform"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black text-sm">{spot.name}</span>
                            {spot.is_verified === 1 || spot.is_verified === true ? (
                              <span className="text-[10px] font-black uppercase text-emerald-600">Verified</span>
                            ) : null}
                          </div>
                          {spot.description && <p className="text-xs text-slate-500 mt-1">{spot.description}</p>}
                          <div className="flex items-center gap-3 mt-2 text-[11px] font-bold text-slate-500">
                            {spot.is_24_7 ? <span>Open 24/7</span> : null}
                            {spot.has_security ? <span>Security on site</span> : null}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                  <button onClick={() => setShowSafeSpots(false)} className="w-full mt-4 h-12 rounded-2xl bg-slate-100 dark:bg-zinc-800 font-black">Close</button>
                </div>
              </div>
            )}

            <div className="bg-blue-50/50 border border-blue-100 rounded-3xl p-6 flex gap-4">
              <ShieldCheck className="text-[#1877F2] flex-shrink-0" size={24} />
              <div>
                <h4 className="font-bold text-[#18181b] dark:text-white mb-1">Meet in person and pay directly</h4>
                <p className="text-[#18181b] dark:text-white text-sm leading-relaxed">
                  This sends a meetup request to the seller. Sparkle does not take payment, hold money, or guarantee the item. Pay the seller only after you inspect it in person.
                </p>
              </div>
            </div>

            <button 
              onClick={handlePlaceOrder}
              disabled={placing || success || !location || !agreedPrice}
              className={`w-full py-5 rounded-3xl font-black text-lg shadow-xl transition-all active:scale-[0.98] ${
                success 
                  ? 'bg-emerald-500 text-white shadow-emerald-200' 
                  : 'bg-black text-white shadow-slate-200 hover:bg-black/80 disabled:opacity-50'
              }`}
            >
              {success ? (
                <div className="flex items-center justify-center gap-2">
                  <CheckCircle2 size={24} /> Request Sent
                </div>
              ) : placing ? (
                <div className="flex items-center justify-center gap-2">
                  <Spinner size="small" color="text-white" />
                  Sending request...
                </div>
              ) : (
                'Send Request to Seller'
              )}
            </button>

            {!location && !success && (
              <p className="text-center text-xs font-bold text-[#18181b] dark:text-white uppercase tracking-widest">
                Please enter a specific meetup location
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}



