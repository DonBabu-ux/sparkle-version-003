import { showInfo, showSuccess, showError } from '../utils/toast';
import { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useUserStore } from '../store/userStore';
import { useMarketplaceStore } from '../store/marketplaceStore';
import api from '../api/api';
import { ChevronLeft, Share2, MessageCircle, Search, MoreHorizontal, Bell, UserPlus, Bookmark, CornerUpRight, ShieldCheck, MapPin } from 'lucide-react';
import '../utils/imageUtils';
import { timeAgo } from '../utils/format';
import type { Listing } from '../types/listing';
import Skeleton from '../components/ui/Skeleton';
import MarketplaceImageSlider from '../components/marketplace/MarketplaceImageSlider';
import { logger } from '../utils/logger';

export default function ListingDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useUserStore();

  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [ , setIsAlerted ] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [sellerJoinedAt, setSellerJoinedAt] = useState<string | null>(null);
  const [message, setMessage] = useState("Is this still available?");
  const [suggestedGroups, setSuggestedGroups] = useState<any[]>([]);
  const [suggestedListings, setSuggestedListings] = useState<Listing[]>([]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        // 1. Fetch main listing
        const listingRes = await api.get(`/marketplace/listings/${id}`);
        if (listingRes.data.success) {
          setListing(listingRes.data.listing);
          setIsWishlisted(listingRes.data.listing.is_wishlisted);

          const sellerId = listingRes.data.listing.seller_id;
          if (sellerId) {
            api.get(`/marketplace/sellers/${sellerId}/alert`)
              .then(alertRes => {
                if (alertRes.data.success) setIsAlerted(alertRes.data.isAlerted);
              })
              .catch(() => {});
            api.get(`/marketplace/sellers/${sellerId}/favorite`)
              .then(favRes => {
                if (favRes.data.success) setIsFollowing(!!favRes.data.favorited);
              })
              .catch(() => {});
            api.get(`/marketplace/sellers/${sellerId}`)
              .then(profRes => {
                if (profRes.data.success && profRes.data.seller?.created_at) {
                  setSellerJoinedAt(profRes.data.seller.created_at);
                }
              })
              .catch(() => {});
          }
        }

        // 2. Fetch suggested groups (limit to 3)
        const groupsRes = await api.get('/groups');
        const groups = Array.isArray(groupsRes.data) ? groupsRes.data : (groupsRes.data.initialGroups || []);
        setSuggestedGroups(groups.filter((g: any) => g.category !== 'general').slice(0, 3));

        // 3. Fetch suggested for you (random listings)
        const suggestedRes = await api.get('/marketplace/listings?limit=4');
        const sugList = suggestedRes.data.listings || suggestedRes.data.data || (Array.isArray(suggestedRes.data) ? suggestedRes.data : []);
        setSuggestedListings(sugList.filter((l: Listing) => l.listing_id !== id).slice(0, 4));

      } catch (err) {
        logger.error('Failed to fetch data:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [id]);

  const setActiveModal = useMarketplaceStore(state => state.setActiveModal);
  const setSelectedListing = useMarketplaceStore(state => state.setSelectedListing);

  const handleOffer = () => {
    if (!listing) return;
    setSelectedListing(listing);
    setActiveModal('offer');
  };

  const handleAlert = async () => {
    if (!listing?.seller_id) return;
    try {
      const res = await api.post(`/marketplace/sellers/${listing.seller_id}/alert`);
      if (res.data.success) {
        setIsAlerted(res.data.isAlerted);
        showInfo(res.data.isAlerted ? "🔔 Alert enabled! You will be notified when this seller posts new listings." : "🔕 Alert disabled for this seller.");
      }
    } catch (err) {
      logger.error("Alert toggle failed:", err);
      showError("Could not update seller alert. Please try again.");
    }
  };

  const handleFollow = async () => {
    if (!listing?.seller_id) return;
    try {
      const res = await api.post('/marketplace/seller/favorite', { sellerId: listing.seller_id });
      if (res.data.success) {
        setIsFollowing(!!res.data.favorited);
        showInfo(res.data.favorited ? "✅ Now following this seller" : "Unfollowed this seller");
      }
    } catch (err) {
      logger.error("Follow toggle failed:", err);
      showError("Could not update follow. Please try again.");
    }
  };

  const handleShare = async () => {
    if (!listing) return;
    const shareUrl = `${window.location.origin}/marketplace/listings/${listing.listing_id || id}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: listing.title,
          text: `Check out ${listing.title} for KES ${parseFloat(listing.price as string).toLocaleString()} on Sparkle Marketplace!`,
          url: shareUrl
        });
      } catch (err: any) {
        // User dismissing the native share sheet is not an error —
        // don't claim "copied to clipboard" when nothing happened.
        if (err?.name === 'AbortError') return;
        navigator.clipboard.writeText(shareUrl);
        showSuccess('Listing link copied to clipboard!');
      }
    } else {
      navigator.clipboard.writeText(shareUrl);
      showSuccess('Listing link copied to clipboard!');
    }
  };

  const handleMore = () => {
    if (!listing) return;
    setSelectedListing(listing);
    setActiveModal('more');
  };

  const handleWishlist = async () => {
    try {
      const res = await api.post(`/marketplace/listings/${id}/wishlist`);
      if (res.data.success) {
        setIsWishlisted(!isWishlisted);
      }
    } catch (err) {
      logger.error('Wishlist toggle failed:', err);
      showError("Could not update your wishlist. Please try again.");
    }
  };

  const handleContact = async () => {
    if (!listing || !listing.seller_id) return;
    try {
      const res = await api.post(`/marketplace/listings/${listing.listing_id || id}/contact`, {
        sellerId: listing.seller_id,
        message: message || "Is this still available?"
      });
      const convId = res.data.chatId || res.data.conversationId || res.data.id;
      if (convId) {
        navigate(`/marketplace/messages/${convId}`);
      } else {
        showError("Could not start a chat with this seller. Please try again.");
      }
    } catch (err) {
      logger.error('Contact failed:', err);
      showError("Could not message the seller. Please try again.");
    }
  };

  if (loading) return (
    <div className="flex flex-col bg-white dark:bg-zinc-800 min-h-dvh text-marketplace-text font-sans pb-[env(safe-area-inset-bottom)] max-w-screen-md mx-auto shadow-sm animate-fade-in">
      {/* Header */}
      <header className="sticky top-0 z-[1100] bg-white dark:bg-zinc-800 border-b border-marketplace-border px-3 pb-2.5 pt-[calc(0.625rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center gap-3">
        <Skeleton className="w-11 h-11 rounded-full shrink-0" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="w-11 h-11 rounded-full ml-auto shrink-0" />
      </header>

      {/* Media gallery */}
      <Skeleton className="w-full aspect-[4/3] rounded-none" />

      <div className="p-4 space-y-5">
        {/* Title + price */}
        <div className="space-y-3">
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-7 w-32" />
        </div>

        {/* Meta chips */}
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 w-24 rounded-full" />
          <Skeleton className="h-7 w-20 rounded-full" />
        </div>

        {/* Seller card */}
        <div className="flex items-center gap-3 rounded-2xl border border-marketplace-border p-3">
          <Skeleton className="w-12 h-12 rounded-full shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-20" />
          </div>
          <Skeleton className="h-10 w-24 rounded-full" />
        </div>

        {/* Description */}
        <div className="space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>

        {/* CTA */}
        <Skeleton className="h-14 w-full rounded-2xl" />
      </div>
    </div>
  );

  if (!listing) return null;

  const media = listing.media || [];
  const isOwner = user?.id === listing.seller_id;
  

  return (
    <div className="flex flex-col bg-white dark:bg-zinc-800 min-h-dvh text-marketplace-text font-sans pb-[env(safe-area-inset-bottom)] max-w-screen-md mx-auto shadow-sm">
      
      {/* 1. Header */}
      <header className="sticky top-0 z-[1100] bg-white dark:bg-zinc-800 border-b border-marketplace-border px-3 pb-2.5 pt-[calc(0.625rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="w-11 h-11 flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg rounded-full transition-colors">
            <ChevronLeft size={24} strokeWidth={2.5} />
          </button>
          <h1 className="text-[20px] font-bold text-marketplace-text tracking-tight capitalize">{listing.title}</h1>
        </div>
        <button onClick={() => navigate('/marketplace')} className="w-11 h-11 rounded-full flex items-center justify-center text-marketplace-text hover:bg-marketplace-bg transition-colors">
          <Search size={22} strokeWidth={2.5} />
        </button>
      </header>

      {/* 2. Media Gallery */}
      <MarketplaceImageSlider
        media={media}
        imageUrls={listing.image_urls}
        fallbackUrl={listing.image_url}
        alt={listing.title}
        aspectRatio="aspect-square"
        className="w-full shadow-inner"
      />

      {/* 3. Basic Info */}
      <div className="px-4 py-4 space-y-1">
        <h2 className="text-[22px] font-bold text-marketplace-text leading-tight capitalize">{listing.title}</h2>
        <p className="text-[17px] font-semibold text-marketplace-text">KES{parseFloat(listing.price as string).toLocaleString()}</p>
        <p className="text-[13px] text-marketplace-muted pt-1">Listed {timeAgo(listing.created_at)} in {listing.location_name || listing.campus || 'Sparkle Global'}</p>
      </div>

      <div className="px-4 pb-4">
        <h3 className="text-[17px] font-bold mb-2">Description</h3>
        <p className="text-[15px] text-slate-700 dark:text-zinc-200 whitespace-pre-wrap leading-relaxed">
          {listing.description || "No description provided."}
        </p>
      </div>

      <div className="mx-4 mb-4 p-4 bg-blue-50/50 rounded-2xl border border-blue-100/50">
        <div className="flex items-center gap-3 mb-2">
            <ShieldCheck size={20} className="text-[#1877F2]" />
            <h3 className="text-[15px] font-bold text-[#1877F2]">Sparkle Safety Checklist</h3>
        </div>
        <ul className="text-[13px] text-slate-600 dark:text-zinc-300 space-y-1.5 list-disc list-inside">
            <li>Always meet in a safe, public campus location.</li>
            <li>Inspect the item thoroughly before paying.</li>
            <li>Don't send money via phone before seeing the item.</li>
            <li>Report suspicious behavior via <Link to="/support" className="text-[#1877F2] font-semibold hover:underline">Support Portal</Link>.</li>
        </ul>
      </div>

      <hr className="border-marketplace-border mx-4" />

      {/* 4. Message Box */}
      {!isOwner && (
        <div className="px-4 py-4">
          <div className="flex items-center gap-2 mb-3">
            <MessageCircle size={20} className="fill-[#1877F2] text-[#1877F2]" />
            <h3 className="font-bold text-[17px]">Send seller a message</h3>
          </div>
          <div className="bg-marketplace-bg rounded-lg p-3 mb-3 flex items-center">
            <input 
              type="text" 
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full bg-transparent outline-none text-[15px] font-medium text-slate-800"
            />
          </div>
        <button 
          onClick={handleContact}
          className="w-full bg-[#1877F2] text-white py-3 rounded-lg font-bold text-[15px] hover:bg-blue-600 transition-colors"
        >
            Send
          </button>
        </div>
      )}

      {/* 5. Action Icons Row */}
      <div className="px-4 py-3 flex items-center justify-between text-slate-700 dark:text-zinc-200">
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleOffer}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <CornerUpRight size={22} className="text-marketplace-text -scale-x-100" />
          </div>
          <span className="text-[11px] font-medium">Send offer</span>
        </div>
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleAlert}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <Bell size={22} className="text-marketplace-text" />
          </div>
          <span className="text-[11px] font-medium">Alert</span>
        </div>
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleContact}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <MessageCircle size={22} className="text-marketplace-text" />
          </div>
          <span className="text-[11px] font-medium">Message</span>
        </div>
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleWishlist}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <Bookmark size={22} className="text-marketplace-text" fill={isWishlisted ? "currentColor" : "none"} />
          </div>
          <span className="text-[11px] font-medium">Save</span>
        </div>
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleShare}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <Share2 size={22} className="text-marketplace-text" />
          </div>
          <span className="text-[11px] font-medium">Share</span>
        </div>
        <div className="flex flex-col items-center gap-1 cursor-pointer" onClick={handleMore}>
          <div className="w-12 h-12 rounded-full bg-marketplace-bg flex items-center justify-center">
            <MoreHorizontal size={22} className="text-marketplace-text" />
          </div>
          <span className="text-[11px] font-medium">More</span>
        </div>
      </div>

      <hr className="border-marketplace-border mt-2 mb-4" />

      {/* 6. Seller Information */}
      <div className="px-4">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[17px] font-bold">Seller information</h3>
          <span
            className="text-[#1877F2] text-[15px] cursor-pointer hover:underline"
            onClick={() => navigate(`/marketplace/seller/${listing.seller_id}`)}
          >Seller details</span>
        </div>

        <div className="flex items-center justify-between mb-4 cursor-pointer" onClick={() => navigate(`/marketplace/seller/${listing.seller_id}`)}>
          <div className="flex items-center gap-3">
            <img src={listing.seller_avatar || '/uploads/avatars/no-profile.png'} className="w-12 h-12 rounded-full object-cover border border-marketplace-border" alt={listing.seller_name} />
            <div>
              <h4 className="font-bold text-[15px] text-marketplace-text flex items-center gap-1">
                {listing.seller_name || listing.seller_username}
                {listing.seller_verified ? <ShieldCheck size={14} className="text-[#1877F2]" aria-label="Verified seller" /> : null}
              </h4>
              {sellerJoinedAt && (
                <p className="text-[13px] text-marketplace-muted">
                  Joined Sparkle in {new Date(sellerJoinedAt).toLocaleString('en', { month: 'short', year: 'numeric' })}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); handleFollow(); }}
            className={`flex items-center gap-1 px-4 py-1.5 transition-colors rounded-lg font-bold text-[14px] ${
              isFollowing
                ? 'bg-[#1877F2] text-white hover:bg-blue-600'
                : 'bg-marketplace-bg hover:bg-slate-200 text-marketplace-text'
            }`}
          >
            <UserPlus size={16} />
            {isFollowing ? 'Following' : 'Follow'}
          </button>
        </div>
      </div>

      {/* 7. Location */}
      <div className="px-4 pb-4">
        {(() => {
          const lat = parseFloat(String(listing.latitude ?? ''));
          const lng = parseFloat(String(listing.longitude ?? ''));
          const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
          if (hasCoords) {
            const bbox = `${lng - 0.006}%2C${lat - 0.004}%2C${lng + 0.006}%2C${lat + 0.004}`;
            return (
              <div className="w-full h-48 rounded-lg overflow-hidden border border-marketplace-border">
                <iframe
                  title={`Map of ${listing.location || listing.campus || 'listing location'}`}
                  className="w-full h-full border-0"
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lng}`}
                />
              </div>
            );
          }
          return (
            <div className="w-full p-4 bg-green-50 rounded-lg border border-marketplace-border flex items-start gap-3">
              <MapPin size={20} className="text-green-600 mt-0.5 flex-shrink-0" />
              <div>
                <h4 className="font-bold text-[15px] text-marketplace-text">
                  {listing.location || listing.campus || 'Meet on campus'}
                </h4>
                <p className="text-[13px] text-marketplace-muted mt-0.5">
                  Exact location shared in chat. Always meet in a safe, public campus spot.
                </p>
              </div>
            </div>
          );
        })()}
      </div>

      <hr className="border-marketplace-border mt-2 mb-4" />

      {/* 8. Suggested Groups */}
      {suggestedGroups.length > 0 && (
        <div className="px-4 pb-2">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[17px] font-bold text-marketplace-text">Suggested buy and sell groups</h3>
            <Link to="/groups" className="text-[#1877F2] text-[15px] font-semibold">See all</Link>
          </div>
          
          <div className="space-y-4">
            {suggestedGroups.map((group) => (
              <div key={group.group_id} className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded bg-marketplace-bg overflow-hidden">
                    <img src={group.icon_url || '/uploads/avatars/no-profile.png'} className="w-full h-full object-cover" alt={group.name} />
                  </div>
                  <div>
                    <h4 className="font-semibold text-[15px] text-marketplace-text line-clamp-1 leading-tight">{group.name}</h4>
                    <p className="text-[13px] text-marketplace-muted mt-0.5">{group.member_count || '0'} members</p>
                  </div>
                </div>
                <button 
                  onClick={() => navigate(`/groups/${group.group_id}`)}
                  className="px-4 py-1.5 border border-marketplace-border text-[#1877F2] rounded font-bold text-[14px] ml-2"
                >
                  JOIN
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <hr className="border-marketplace-border my-4" />

      {/* 9. Suggested for you */}
      {suggestedListings.length > 0 && (
        <div className="px-4">
          <h3 className="text-[17px] font-bold text-marketplace-text">Suggested for you</h3>
          <p className="text-[13px] text-marketplace-muted mb-4">Sponsored</p>
          
          <div className="grid grid-cols-2 gap-4">
            {suggestedListings.map((item) => (
              <div 
                key={item.listing_id} 
                className="flex flex-col cursor-pointer"
                onClick={() => navigate(`/marketplace/listings/${item.listing_id}`)}
              >
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-6 h-6 rounded-full bg-marketplace-bg overflow-hidden">
                    <img src={item.seller_avatar || '/uploads/avatars/no-profile.png'} className="w-full h-full object-cover" alt="" />
                  </div>
                  <span className="text-[13px] font-bold text-marketplace-text truncate">{item.seller_name || item.seller_username}</span>
                  <MoreHorizontal size={14} className="text-marketplace-muted ml-auto" />
                </div>
                <div className="aspect-square bg-marketplace-bg rounded-lg overflow-hidden relative">
                  <img src={item.media_url || item.image_url || '/uploads/defaults/no-image.png'} className="w-full h-full object-cover" alt={item.title} />
                </div>
                <p className="text-[14px] font-bold text-marketplace-text mt-2 leading-tight">KES{parseFloat(item.price as string).toLocaleString()}</p>
                <p className="text-[14px] font-medium text-marketplace-text mt-1 truncate">{item.title}</p>
              </div>
            ))}
          </div>
        </div>
      )}

    </div>
  );
}



