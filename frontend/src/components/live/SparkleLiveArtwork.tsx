import React from 'react';

export const SparkleCoinIcon: React.FC<{ size?: number; className?: string }> = ({
  size = 14,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    className={`inline-block shrink-0 ${className}`}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="10.5" fill="#F59E0B" stroke="#FDE68A" strokeWidth="1.5" />
    <circle cx="12" cy="12" r="7.5" fill="#D97706" />
    <path
      d="M12 6.5L13.4 10.6L17.5 12L13.4 13.4L12 17.5L10.6 13.4L6.5 12L10.6 10.6L12 6.5Z"
      fill="#FEF3C7"
    />
  </svg>
);

export const GiftArtwork: React.FC<{ giftId: string; size?: number }> = ({
  giftId,
  size = 38,
}) => {
  switch (giftId) {
    case 'rose':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M24 26V44" stroke="#22C55E" strokeWidth="3" strokeLinecap="round" />
          <path d="M24 35C29 33 32 30 33 27C28 27 25 30 24 35Z" fill="#16A34A" />
          <path d="M24 38C19 36 16 33 15 30C20 30 23 33 24 38Z" fill="#22C55E" />
          <circle cx="24" cy="17" r="10" fill="#E11D48" />
          <path d="M17 15C17 11 21 8 24 8C28 8 31 11 31 15C31 19 27 22 24 22C20 22 17 19 17 15Z" fill="#FB7185" />
          <path d="M20 14C20 12 22 10 24 10C26 10 28 12 28 14C28 16 26 18 24 18C22 18 20 16 20 14Z" fill="#FFE4E6" opacity="0.55" />
        </svg>
      );
    case 'heart':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M24 41C24 41 7 30.5 7 18.5C7 12.7 11.7 8 17.5 8C20.9 8 23.9 9.7 24 12.2C24.1 9.7 27.1 8 30.5 8C36.3 8 41 12.7 41 18.5C41 30.5 24 41 24 41Z"
            fill="#FF1493"
          />
          <path
            d="M15 14C13 15.5 12 17.8 12.5 20"
            stroke="#FFC1E3"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'sparkle':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M24 5L28 19L42 23L28 27L24 41L20 27L6 23L20 19L24 5Z" fill="#FBBF24" />
          <path d="M36 7L37.5 11.5L42 13L37.5 14.5L36 19L34.5 14.5L30 13L34.5 11.5L36 7Z" fill="#FF1493" />
          <circle cx="12" cy="35" r="2.5" fill="#FDE68A" />
        </svg>
      );
    case 'crown':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M7 34L10 15L19 23L24 11L29 23L38 15L41 34H7Z" fill="#F59E0B" stroke="#FDE68A" strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="7" y="34" width="34" height="5" rx="2.5" fill="#D97706" />
          <circle cx="24" cy="25" r="2.5" fill="#FF1493" />
          <circle cx="15" cy="27" r="2" fill="#38BDF8" />
          <circle cx="33" cy="27" r="2" fill="#38BDF8" />
        </svg>
      );
    case 'diamond':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <polygon points="14,10 34,10 42,20 24,40 6,20" fill="#38BDF8" />
          <polygon points="14,10 34,10 24,20" fill="#BAE6FD" />
          <polygon points="24,20 42,20 24,40" fill="#0284C7" />
          <polygon points="14,10 24,20 6,20" fill="#7DD3FC" />
        </svg>
      );
    case 'rocket':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M24 6C31 12 34 21 32 31H16C14 21 17 12 24 6Z" fill="#F8FAFC" />
          <path d="M16 25L9 33L16 33V25Z" fill="#FF1493" />
          <path d="M32 25L39 33L32 33V25Z" fill="#FF1493" />
          <circle cx="24" cy="19" r="4" fill="#38BDF8" stroke="#0F172A" strokeWidth="1.5" />
          <path d="M20 33L24 43L28 33H20Z" fill="#F59E0B" />
        </svg>
      );
    case 'galaxy':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <circle cx="24" cy="24" r="15" fill="#4C1D95" />
          <ellipse cx="24" cy="24" rx="20" ry="7" transform="rotate(-22 24 24)" stroke="#F472B6" strokeWidth="2.5" />
          <circle cx="24" cy="24" r="6" fill="#FDE68A" />
          <circle cx="37" cy="12" r="2" fill="#38BDF8" />
          <circle cx="11" cy="35" r="2" fill="#F472B6" />
        </svg>
      );
    case 'confetti':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <polygon points="10,38 18,16 32,30" fill="#F59E0B" />
          <circle cx="29" cy="12" r="3" fill="#FF1493" />
          <circle cx="37" cy="20" r="2.5" fill="#38BDF8" />
          <rect x="20" y="8" width="4" height="4" rx="1" fill="#22C55E" transform="rotate(20 22 10)" />
          <rect x="33" y="29" width="4" height="4" rx="1" fill="#A855F7" transform="rotate(-15 35 31)" />
        </svg>
      );
    case 'fireworks':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <circle cx="24" cy="24" r="4" fill="#FDE68A" />
          <path d="M24 7V15M24 33V41M7 24H15M33 24H41M12 12L17 17M31 31L36 36M36 12L31 17M17 31L12 36" stroke="#FF1493" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'spotlight':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <polygon points="16,12 32,12 40,40 8,40" fill="#FDE68A" opacity="0.35" />
          <rect x="17" y="7" width="14" height="8" rx="3" fill="#94A3B8" />
          <circle cx="24" cy="24" r="5" fill="#FBBF24" />
        </svg>
      );
    case 'fest':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path d="M8 22L24 9L40 22H8Z" fill="#FF1493" />
          <rect x="11" y="22" width="26" height="16" rx="2" fill="#F43F5E" />
          <rect x="19" y="26" width="10" height="12" rx="5" fill="#FEF3C7" />
        </svg>
      );
    case 'golden_mic':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <rect x="18" y="8" width="12" height="19" rx="6" fill="#FBBF24" stroke="#FEF3C7" strokeWidth="1.5" />
          <path d="M13 22C13 28.1 17.9 33 24 33C30.1 33 35 28.1 35 22" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M24 33V41M18 41H30" stroke="#F59E0B" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <rect x="10" y="18" width="28" height="21" rx="4" fill="#FF1493" />
          <rect x="8" y="13" width="32" height="7" rx="2" fill="#FF4DB8" />
          <rect x="22" y="13" width="4" height="26" fill="#FFE4F2" />
        </svg>
      );
  }
};

export interface EmoteStickerDef {
  id: string;
  label: string;
  text: string;
  locked?: boolean;
}

export const LIVE_EMOTE_STICKERS: EmoteStickerDef[] = [
  { id: 'cheer', label: 'Cheer', text: '[Cheer]' },
  { id: 'love', label: 'Love', text: '[Love]' },
  { id: 'tap', label: 'Tap', text: '[Tap]' },
  { id: 'heart_me', label: 'Heart Me', text: '[Heart Me]' },
  { id: 'crown', label: 'VIP', text: '[VIP]', locked: true },
  { id: 'party', label: 'Party', text: '[Party]', locked: true },
  { id: 'star', label: 'Star', text: '[Star]', locked: true },
  { id: 'fire', label: 'Hype', text: '[Hype]', locked: true },
];

export const EmoteStickerArt: React.FC<{ id: string; size?: number; locked?: boolean }> = ({
  id,
  size = 46,
  locked = false,
}) => (
  <div className={`relative inline-flex items-center justify-center ${locked ? 'opacity-50 grayscale-[35%]' : ''}`}>
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <circle cx="24" cy="24" r="20" fill={id === 'tap' ? '#FEF3C7' : '#FFE4F1'} />
      {id === 'tap' ? (
        <>
          <circle cx="24" cy="24" r="16" fill="#FF1493" />
          <text x="24" y="28" textAnchor="middle" fill="#FFFFFF" fontSize="11" fontWeight="900">
            TAP
          </text>
        </>
      ) : id === 'crown' ? (
        <path d="M12 31L14 18L20 23L24 14L28 23L34 18L36 31H12Z" fill="#F59E0B" />
      ) : id === 'star' ? (
        <path d="M24 10L28 19L38 20L30 27L32 37L24 32L16 37L18 27L10 20L20 19L24 10Z" fill="#F59E0B" />
      ) : (
        <path
          d="M24 36C24 36 11 28 11 19.5C11 15.3 14.3 12 18.5 12C21 12 23.2 13.3 24 15.2C24.8 13.3 27 12 29.5 12C33.7 12 37 15.3 37 19.5C37 28 24 36 24 36Z"
          fill="#FF1493"
        />
      )}
    </svg>
  </div>
);
