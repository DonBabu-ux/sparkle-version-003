import ErrorRetry from '../components/ui/ErrorRetry';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, Link, useParams, useLocation } from 'react-router-dom';
import { Search, ShoppingBag, MapPin, Grid, SlidersHorizontal, ChevronDown, ListFilter, Sparkles, ChevronLeft, X, Bell } from 'lucide-react';
import api from '../api/api';
import MarketplaceInbox from '../components/marketplace/MarketplaceInbox';
import SparklyMiniChat from '../components/marketplace/SparklyMiniChat';
import { useModalStore } from '../store/modalStore';
import { useUserStore } from '../store/userStore';
import { useMarketplaceStore } from '../store/marketplaceStore';
import { useLocationDetection } from '../hooks/useLocationDetection';
import { motion, AnimatePresence } from 'framer-motion';
import { getAvatarUrl } from '../utils/imageUtils';
import clsx from 'clsx';
import { ListingCardSkeleton } from '../components/ui/skeletons';
import { useDebounce } from '../hooks/useDebounce'; // Assuming this exists or I will create it

import ListingCard from '../components/marketplace/ListingCard';
import { logger } from '../utils/logger';
import '../components/marketplace/MarketplaceImageSlider';

interface Listing {
  listing_id: string;
  title: string;
  description: string;
  price: number | string;
  image_url?: string;
  condition?: string;
  seller_name?: string;
  seller_avatar?: string;
  campus?: string;
  location_name?: string;
  distance_km?: number;
  created_at?: string;
  media?: any[];
  image_urls?: string[];
}

export default function Marketplace() {
  const navigate = useNavigate();
  const location = useLocation();
  const { categoryId } = useParams();
  const { user } = useUserStore();
  const { refreshCounter } = useModalStore();
  const { detectLocation } = useLocationDetection();
  
  // Detect location once on mount
  useEffect(() => {
    detectLocation();
  }, [detectLocation]);

  // Zustand Store for Marketplace State
  const searchQuery = useMarketplaceStore(state => state.searchQuery);
  useMarketplaceStore(state => state.category);
  const filterLocation = useMarketplaceStore(state => state.location);
  const radiusKm = useMarketplaceStore(state => state.radiusKm);
  const minPrice = useMarketplaceStore(state => state.minPrice);
  const maxPrice = useMarketplaceStore(state => state.maxPrice);
  const sortBy = useMarketplaceStore(state => state.sortBy);
  const setFilters = useMarketplaceStore(state => state.setFilters);
  const setActiveModal = useMarketplaceStore(state => state.setActiveModal);
  const reportedListings = useMarketplaceStore(state => state.reportedListings);
  
  

  const [listings, setListings] = useState<Listing[]>([]);
  const filteredListings = listings.filter(item => !reportedListings.includes(item.listing_id));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadMoreLoading, setLoadMoreLoading] = useState(false);

  // Reset the page whenever the active filters/search/location/sort change so
  // paging starts from the first stable, ordered result set.
  useEffect(() => {
    setPage(1);
    setHasMore(true);
    setListings([]);
  }, [searchQuery, categoryId, filterLocation, radiusKm, minPrice, maxPrice, sortBy]);

  // Sync route param with store category
  useEffect(() => {
    if (categoryId) {
      setFilters({ category: categoryId });
    } else if (location.pathname === '/marketplace') {
      setFilters({ category: 'all' });
    }
  }, [categoryId, location.pathname, setFilters]);

  const [isSearching, setIsSearching] = useState(false);
  const [localSearch, setLocalSearch] = useState(searchQuery);
  const debouncedSearch = useDebounce(localSearch, 500);
  const [sparklyOpen, setSparklyOpen] = useState(false);
  const [sparklyInitialMsg, setSparklyInitialMsg] = useState<string | undefined>();

  useEffect(() => {
    setFilters({ searchQuery: debouncedSearch });
  }, [debouncedSearch, setFilters]);

// Recent searches. marketplace_search_history keeps the words AND the filters,
// so restoring one brings the whole search back. Recorded after the typing
// settles so it does not save every keystroke.
const [recentSearches, setRecentSearches] = useState<any[]>([]);

const loadRecentSearches = useCallback(() => {
  api.get('/marketplace/search-history')
    .then((res) => setRecentSearches(res.data.history || []))
    .catch(() => { /* recent searches are a nicety; never block the feed */ });
}, []);

useEffect(() => { loadRecentSearches(); }, [loadRecentSearches]);

const recordTimer = useRef<number | undefined>(undefined);
useEffect(() => {
  if (!debouncedSearch.trim()) return;
  window.clearTimeout(recordTimer.current);
  recordTimer.current = window.setTimeout(() => {
    api.post('/marketplace/search-history', {
      query: debouncedSearch.trim(),
      campus: filterLocation?.name,
      minPrice: minPrice ?? undefined,
      maxPrice: maxPrice ?? undefined,
    })
      .then(loadRecentSearches)
      .catch(() => {});
  }, 1200);
  return () => window.clearTimeout(recordTimer.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [debouncedSearch, minPrice, maxPrice, filterLocation, loadRecentSearches]);

const restoreSearch = (entry: any) => {
  setFilters({
    searchQuery: entry.search_query || '',
    category: entry.category || 'all',
    minPrice: entry.min_price == null ? null : Number(entry.min_price),
    maxPrice: entry.max_price == null ? null : Number(entry.max_price),
  });
  setLocalSearch(entry.search_query || '');
};

// Price-drop alerts for listings this buyer saved. Counted for the badge and
// listed in a sheet; the backend clears the unread flag on read.
const [marketAlerts, setMarketAlerts] = useState<any[]>([]);
const [alertsOpen, setAlertsOpen] = useState(false);

const loadMarketAlerts = useCallback(() => {
  api.get('/marketplace/notifications')
    .then((res) => setMarketAlerts(res.data.notifications || []))
    .catch(() => { /* alerts are a nicety; never block the feed */ });
}, []);

useEffect(() => { loadMarketAlerts(); }, [loadMarketAlerts]);

const unreadAlerts = marketAlerts.filter((x) => !x.is_read).length;

  const [isFallback, setIsFallback] = useState(false);
  // Stale-closure guard: fetchListings' useCallback deps intentionally exclude
  // isFallback (a change must NOT retrigger a fetch), so reads go through a ref.
  const isFallbackRef = useRef(false);
  const setIsFallbackTracked = useCallback((v: boolean) => {
    isFallbackRef.current = v;
    setIsFallback(v);
  }, []);

  const fetchListings = useCallback(async (isRetry = false, append = false) => {
    if (!append && !isRetry) setLoading(true);
    if (!append) setError(false);
    // Track whether THIS invocation hands off to the radius-expanded retry;
    // the retry's own finally() clears the spinner �?" see the end of this fn.
    let recursed = false;
    try {
      const currentCategory = categoryId || 'all';
      const params = new URLSearchParams({
        category: currentCategory !== 'all' ? currentCategory : '',
        search: searchQuery,
        sort: sortBy,
        limit: '20',
        offset: ((append ? page : 1) - 1).toString()
      });

      // Apply location filters only if not in "Global Fallback" mode
      if (!isFallbackRef.current) {
        params.append('lat', filterLocation.lat.toString());
        params.append('lng', filterLocation.lng.toString());
        params.append('radius', (isRetry ? '1000' : radiusKm.toString()));
      }
      
      if (minPrice) params.append('minPrice', minPrice.toString());
      if (maxPrice) params.append('maxPrice', maxPrice.toString());
      
      const response = await api.get(`/marketplace/listings?${params.toString()}`);
      const resData = response.data;
      const list = resData.listings || resData.data || (Array.isArray(resData) ? resData : []);
      
      // Genius Fallback Logic:
      // 1. If local (short radius) is empty, try expanding to 1000km
      if (list.length === 0 && !isRetry && !isFallbackRef.current && !searchQuery) {
        logger.info('No local results, expanding radius...');
        recursed = true;
        fetchListings(true); 
        return;
      }

      // 2. If still empty after expansion, go Global (keeps user's price filters)
      if (list.length === 0 && (isRetry || isFallbackRef.current) && !searchQuery) {
        logger.info('No results in expanded radius, showing global feed...');
        setIsFallbackTracked(true);
        const globalParams = new URLSearchParams({
          category: currentCategory !== 'all' ? currentCategory : '',
          sort: sortBy
        });
        if (minPrice) globalParams.append('minPrice', minPrice.toString());
        if (maxPrice) globalParams.append('maxPrice', maxPrice.toString());
        const globalRes = await api.get(`/marketplace/listings?${globalParams.toString()}`);
        setListings(globalRes.data.listings || []);
        setHasMore(false);
        return;
      }

      if (append) {
        setListings(prev => [...prev, ...list]);
      } else {
        setListings(list);
      }
      setHasMore(!!resData.pagination?.hasMore);
      // Only reset fallback if we actually found items with the original filters
      if (!isRetry && list.length > 0) setIsFallbackTracked(false);
    } catch (err) {
      logger.error('Failed to fetch marketplace:', err);
      setError(true);
    } finally {
      // Clear unless THIS call handed off to the radius-expanded retry, which
      // owns the spinner from that point.
      //
      // The old guard was `if (!isRetry && !recursed)`, which meant the retry
      // itself never cleared it. Every path the retry can take — the global
      // fallback at the top of the fn, or the normal setListings below — ends
      // in this finally with isRetry === true, so the spinner was never
      // cleared for any user whose local radius came back empty. That is the
      // default state for someone with no listings near the Nairobi origin,
      // and it rendered six pulsing tiles permanently instead of the global
      // feed it had just fetched.
      if (!recursed) setLoading(false);
    }
  }, [searchQuery, categoryId, filterLocation, radiusKm, sortBy, minPrice, maxPrice, setIsFallbackTracked, page]);

  const loadMore = async () => {
    if (loadMoreLoading || !hasMore) return;
    setLoadMoreLoading(true);
    try {
      await fetchListings(false, true);
      setPage(p => p + 1);
    } finally {
      setLoadMoreLoading(false);
    }
  };

  useEffect(() => {
    fetchListings();
  }, [fetchListings, refreshCounter]);

  const isCategoryView = !!categoryId;
  const isInboxView = location.pathname === '/marketplace/inbox';

  return (
    <div className={clsx(
        "flex bg-white min-h-dvh text-marketplace-text font-sans",
        !isInboxView && "pb-[calc(6rem+env(safe-area-inset-bottom))]"
    )}>

      <div className="flex-1 w-full max-w-screen-md mx-auto shadow-sm min-h-dvh bg-[#f8e7ed] dark:bg-zinc-900">
        
        {/* 1. FB Style Header */}
        <header className="sticky top-0 z-40 bg-[#fdf8fa] dark:bg-zinc-800 flex flex-col transition-all">
          {/* Top Row */}
          <div className="flex items-center justify-between px-3 pt-[calc(0.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] pb-2.5 min-h-[60px]">
            <AnimatePresence mode="wait">
              {!isSearching ? (
                <motion.div 
                  key="title"
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -10 }}
                  className="flex items-center gap-3 flex-1"
                >
                  <button onClick={() => navigate(-1)} className="w-10 h-10 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
                    <ChevronLeft size={26} strokeWidth={2.5} />
                  </button>
                  <h1 className="text-[20px] font-bold text-marketplace-text tracking-tight">
                    {isInboxView ? 'Inbox' : isCategoryView ? categoryId : 'Marketplace'}
                  </h1>
                </motion.div>
              ) : (
                <motion.div 
                  key="search"
                  initial={{ opacity: 0, width: 0 }}
                  animate={{ opacity: 1, width: '100%' }}
                  exit={{ opacity: 0, width: 0 }}
                  className="flex items-center gap-2 flex-1"
                >
                  <button onClick={() => { setIsSearching(false); setLocalSearch(''); }} className="w-10 h-10 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
                    <ChevronLeft size={26} strokeWidth={2.5} />
                  </button>
                  <div className="flex-1 relative">
                    <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none text-marketplace-muted">
                      <Search size={18} />
                    </div>
                    <input 
                      autoFocus
                      type="text" 
                      placeholder="Search marketplace..." 
                      value={localSearch}
                      onChange={(e) => setLocalSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && localSearch.trim()) {
                          setSparklyInitialMsg(`Find me "${localSearch.trim()}" on Sparkle Marketplace`);
                          setSparklyOpen(true);
                          setIsSearching(false);
                        }
                      }}
                      className="w-full bg-marketplace-bg rounded-full py-2 px-10 text-[15px] font-medium outline-none focus:bg-slate-200 transition-colors text-center"
                    />
                    {localSearch ? (
                      <div className="absolute inset-y-0 right-2 flex items-center gap-1">
                        <button
                          onClick={() => {
                            setSparklyInitialMsg(`Find me "${localSearch.trim()}" on Sparkle Marketplace`);
                            setSparklyOpen(true);
                            setIsSearching(false);
                          }}
                          className="flex items-center gap-1 text-[11px] font-bold text-white bg-primary hover:bg-[#ff2d87] transition-colors px-2.5 py-1 rounded-full"
                        >
                          <Sparkles size={11} /> AI
                        </button>
                        <button 
                          onClick={() => setLocalSearch('')}
                          className="flex items-center text-marketplace-muted hover:text-marketplace-text"
                        >
                          <X size={18} />
                        </button>
                      </div>
                    ) : null}
                  </div>
                </motion.div>

              )}
            </AnimatePresence>
            
            {!isSearching && (
              <button 
                onClick={() => setIsSearching(true)}
                className="w-10 h-10 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors"
              >
                <Search size={24} strokeWidth={2.5} />
              </button>
            )}
            {!isInboxView && (
              <button
                onClick={() => { loadMarketAlerts(); setAlertsOpen(true); }}
                className="relative w-10 h-10 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors"
                aria-label={unreadAlerts > 0 ? `Alerts, ${unreadAlerts} unread` : "Alerts"}
              >
                <Bell size={24} strokeWidth={2.5} />
                {unreadAlerts > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-4 h-4 px-1 rounded-full bg-primary text-white text-[10px] font-black flex items-center justify-center">
                    {unreadAlerts}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Recent searches (main home only) */}
          {!isSearching && !isCategoryView && !isInboxView && recentSearches.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 pb-3">
              <span className="text-[11px] font-bold text-marketplace-muted uppercase tracking-wider flex-shrink-0">Recent</span>
              {recentSearches.map((r) => (
                <button
                  key={r.search_id}
                  onClick={() => restoreSearch(r)}
                  className="flex items-center gap-1.5 bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-3.5 rounded-full font-bold text-[13px] text-marketplace-text whitespace-nowrap flex-shrink-0"
                >
                  <Search size={13} className="text-marketplace-muted" />
                  {r.search_query}
                  {(r.category || r.min_price || r.max_price) && (
                    <span className="text-[10px] font-bold text-primary">filters</span>
                  )}
                </button>
              ))}
              <button
                onClick={() => { api.delete('/marketplace/search-history/all').then(loadRecentSearches).catch(() => {}); }}
                aria-label="Clear recent searches"
                className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 w-9 rounded-full flex-shrink-0"
              >
                <X size={14} className="text-marketplace-muted" />
              </button>
            </div>
          )}


          {alertsOpen && (
            <div className="fixed inset-0 z-(--z-modal) flex items-end justify-center bg-black/50 backdrop-blur-sm p-4 pb-[calc(1rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))]" onClick={() => setAlertsOpen(false)}>
              <div className="w-full max-w-md max-h-[75vh] overflow-y-auto bg-white dark:bg-zinc-900 rounded-3xl p-6" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <Bell size={18} className="text-[#ff1493]" />
                    <h3 className="font-bold text-base">Marketplace Notifications</h3>
                  </div>
                  <Link
                    to="/notifications"
                    onClick={() => setAlertsOpen(false)}
                    className="text-xs font-bold text-[#ff1493] hover:underline"
                  >
                    All Notifications
                  </Link>
                </div>
                <p className="text-sm text-marketplace-muted mb-4">Price drops on listings you saved.</p>
                {marketAlerts.length === 0 ? (
                  <p className="text-sm text-marketplace-muted">No alerts yet.</p>
                ) : (
                  <div className="space-y-2">
                    {marketAlerts.map((x) => (
                      <button
                        key={x.notification_id}
                        onClick={() => { setAlertsOpen(false); if (x.listing_id) navigate(`/marketplace/listings/${x.listing_id}`); }}
                        className="w-full text-left p-4 rounded-2xl border border-marketplace-border bg-marketplace-bg active:scale-[0.99] transition-transform"
                      >
                        <div className="font-black text-sm">{x.title}</div>
                        {x.content && <p className="text-xs text-marketplace-muted mt-1">{x.content}</p>}
                        <div className="text-[11px] font-bold text-marketplace-muted mt-2">
                          {new Date(x.created_at).toLocaleDateString()}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
                <button onClick={() => setAlertsOpen(false)} className="w-full mt-4 h-12 rounded-2xl bg-marketplace-bg font-bold">Close</button>
              </div>
            </div>
          )}
          {/* Action Pills Row (only on main home) */}
          {!isCategoryView && !isInboxView && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar px-3 pb-3">
              <Link to="/marketplace/my-shop" className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-4 rounded-full font-bold text-sm text-marketplace-text flex-shrink-0">
                <img src={getAvatarUrl(user?.avatar_url, user?.username)} alt="Profile" className="w-5 h-5 rounded-full mr-2" />
                Profile
              </Link>
              <Link to="/marketplace/inbox" className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-4 rounded-full font-bold text-[15px] text-marketplace-text whitespace-nowrap flex-shrink-0">
                Inbox
              </Link>
              <Link to="/marketplace/sell" className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-4 rounded-full font-bold text-[15px] text-marketplace-text whitespace-nowrap flex-shrink-0">
                Sell
              </Link>
              <button 
                onClick={() => setActiveModal('categories')}
                className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-4 rounded-full font-bold text-[15px] text-marketplace-text whitespace-nowrap flex-shrink-0"
              >
                Categories
              </button>
              <button 
                onClick={() => setIsSearching(true)}
                className="flex items-center justify-center bg-marketplace-bg hover:bg-slate-200 transition-colors h-9 px-4 rounded-full font-bold text-[15px] text-marketplace-text whitespace-nowrap flex-shrink-0"
              >
                Search
              </button>
            </div>
          )}

          {/* Category Sub-header (Image 4 Style) */}
          {isCategoryView && (
            <div className="flex flex-col gap-3 px-3 pb-3">
              <div className="relative">
                <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none text-marketplace-muted">
                  <Search size={18} />
                </div>
                <input 
                  type="text" 
                  placeholder={`Search in ${categoryId}...`}
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  className="w-full bg-marketplace-bg rounded-full py-2 px-10 text-[15px] font-medium capitalize outline-none focus:bg-slate-200 transition-colors text-center"
                />
                {localSearch && (
                  <button 
                    onClick={() => setLocalSearch('')}
                    className="absolute inset-y-0 right-3 flex items-center text-marketplace-muted hover:text-marketplace-text"
                  >
                    <X size={18} />
                  </button>
                )}
              </div>
              
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                <button 
                  onClick={() => setActiveModal('categories')}
                  className="flex items-center justify-center w-8 h-8 rounded border border-marketplace-border text-[#1877F2] flex-shrink-0 bg-white dark:bg-zinc-800"
                >
                  <Grid size={14} />
                </button>
                <button 
                  onClick={() => setActiveModal('location')}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-zinc-800 border border-marketplace-border rounded text-[13px] font-bold text-[#1877F2] whitespace-nowrap flex-shrink-0"
                >
                  <span className="flex flex-col items-start leading-none">
                    <span className="text-[10px] text-marketplace-muted font-normal">
                      {filterLocation.source === 'gps' ? 'Using current location' : 
                       filterLocation.source === 'ip' ? 'Using estimated location' : 
                       filterLocation.source === 'manual' ? 'Using selected location' : 'Location'}
                    </span>
                    <span>{filterLocation.name.split(',')[0]} <ChevronDown size={14} className="inline ml-1" /></span>
                  </span>
                </button>
                <button 
                  onClick={() => setActiveModal('distance')}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-zinc-800 border border-marketplace-border rounded text-[13px] font-bold text-[#1877F2] whitespace-nowrap flex-shrink-0"
                >
                  {radiusKm} km <ChevronDown size={14} />
                </button>
                <button 
                  onClick={() => setActiveModal('filters')}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-zinc-800 border border-marketplace-border rounded text-[13px] font-bold text-marketplace-text whitespace-nowrap flex-shrink-0"
                >
                  <SlidersHorizontal size={14} /> Filters
                </button>
                <button 
                  onClick={() => {
                    setSparklyInitialMsg(undefined);
                    setSparklyOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-1.5 bg-primary text-white rounded-full text-[13px] font-bold whitespace-nowrap flex-shrink-0 shadow-sm active:scale-95 transition-all"
                >
                  <Sparkles size={14} /> Sparkly AI
                </button>
                <button 
                  onClick={() => setActiveModal('sort')}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-zinc-800 border border-marketplace-border rounded text-[13px] font-bold text-marketplace-text whitespace-nowrap flex-shrink-0"
                >
                  <ListFilter size={14} /> Sort
                </button>
              </div>
            </div>
          )}
        </header>

        <main className="flex flex-col">
          {/* View Controller */}
          {isInboxView ? (
             <MarketplaceInbox />
          ) : (
            <>
              {/* Fallback Notice */}
              {isFallback && filteredListings.length > 0 && (
                <div className="px-4 py-3 bg-[#fdf8fa] dark:bg-zinc-800 border-b border-marketplace-border flex items-center justify-center gap-2">
                  <MapPin size={14} className="text-slate-600 dark:text-zinc-300" />
                  <p className="text-[11px] font-medium text-slate-600 dark:text-zinc-300">Showing items from all locations</p>
                </div>
              )}
              {/* Home Sub-header (Today's Picks) */}
              {!isCategoryView && (
                <div className="flex items-center justify-between px-3 py-4">
                  <h2 className="text-[17px] font-bold text-marketplace-text">Today's picks</h2>
                  <button 
                    onClick={() => setActiveModal('location')}
                    className="flex items-center gap-1.5 text-[#1877F2] font-semibold text-[15px]"
                  >
                    <MapPin size={16} className="fill-[#1877F2] text-white" />
                    <div className="flex flex-col items-start leading-none">
                      <span className="text-[10px] text-marketplace-muted font-normal">
                         {filterLocation.source === 'gps' ? 'Using current location' : 
                          filterLocation.source === 'ip' ? 'Using estimated location' : 
                          filterLocation.source === 'manual' ? 'Using selected location' : 'Location'}
                      </span>
                      <span>{filterLocation.name.split(',')[0]} · {radiusKm} km</span>
                    </div>
                  </button>
                </div>
              )}

              {/* Listings Grid */}
              {loading ? (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-[2px]">
                  <ListingCardSkeleton count={6} />
                </div>
              ) : error ? (
                <ErrorRetry onRetry={() => fetchListings()} />
              ) : (<>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-[2px]">
                  {filteredListings.length > 0 ? (
                    filteredListings.map((item) => (
                      <ListingCard
                        key={item.listing_id}
                        variant="grid"
                        listing={item}
                        isVehicle={categoryId === 'vehicles'}
                        onClick={() => navigate(`/marketplace/listings/${item.listing_id}`)}
                      />
                    ))
                  ) : (
                    <div className="col-span-full py-20 flex flex-col items-center text-center">
                      <div className="bg-marketplace-bg p-5 rounded-full mb-4">
                        <ShoppingBag size={32} className="text-marketplace-muted" />
                      </div>
                      <h3 className="text-lg font-bold">No results found</h3>
                      <p className="text-marketplace-muted text-sm mt-1">Try expanding your radius or changing filters.</p>
                    </div>
                  )}
                </div>
                {filteredListings.length > 0 && hasMore && (
                  <div className="px-4 py-4 text-center">
                    <button
                      onClick={loadMore}
                      disabled={loadMoreLoading}
                      className="w-full py-3 rounded-2xl border border-marketplace-border font-black text-sm hover:bg-marketplace-bg transition-colors disabled:opacity-50"
                    >
                      {loadMoreLoading ? 'Loading more…' : 'Load more'}
                    </button>
                  </div>
                )}
                {filteredListings.length > 0 && !hasMore && (
                  <div className="px-4 py-6 text-center text-slate-600 dark:text-zinc-300 text-sm font-medium">
                    No more results
                  </div>
                )}
              </>)})
            </>
          )} 
        </main>
      </div>

      {/* Anchored Sparkly AI Shopping Assistant Launcher */}
      <motion.button
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        whileHover={{ scale: 1.06, translateY: -3 }}
        whileTap={{ scale: 0.92 }}
        onClick={() => {
          setSparklyInitialMsg(undefined);
          setSparklyOpen(true);
        }}
        className="fixed bottom-20 mb-safe right-4 sm:right-6 z-40 cursor-pointer"
        title="Ask Sparkly AI Shopping Assistant"
      >
        {/* Pulsing ring */}
        <span className="absolute inset-0 rounded-full hidden" />
        <div className="relative flex items-center gap-2.5 bg-primary text-white px-4 py-2.5 rounded-full shadow-lg shadow-primary/20 hover:bg-[#ff2d87] transition-all group">
          <div className="relative flex items-center justify-center w-7 h-7 rounded-full bg-transparent shrink-0">
            <Sparkles size={15} className="text-white" />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-400 rounded-full hidden" />
          </div>
          <div className="flex flex-col text-left">
            <span className="text-xs font-bold tracking-tight text-white leading-tight">Sparkly AI</span>
            <span className="text-[10px] font-medium text-white leading-none">Ask me anything</span>
          </div>
        </div>
      </motion.button>

      {/* Sparkly Mini Chat Panel */}
      <SparklyMiniChat
        isOpen={sparklyOpen}
        onClose={() => setSparklyOpen(false)}
        initialMessage={sparklyInitialMsg}
      />

    </div>
  );
}



