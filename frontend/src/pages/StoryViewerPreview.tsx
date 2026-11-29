import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import StoryViewer, { type StoryViewerPreviewData } from './StoryViewer';

const MOCK_VIEWERS = [
  {
    user_id: 'u1',
    username: 'mia.aurora',
    name: 'Mia Aurora',
    avatar_url: 'https://i.pravatar.cc/150?img=5',
    type: 'like',
    created_at: new Date(Date.now() - 60_000).toISOString(),
  },
  {
    user_id: 'u2',
    username: 'keon.dev',
    name: 'Keon',
    avatar_url: 'https://i.pravatar.cc/150?img=12',
    type: 'view',
    created_at: new Date(Date.now() - 240_000).toISOString(),
  },
  {
    user_id: 'u3',
    username: 'sofia.visuals',
    name: 'Sofia',
    avatar_url: 'https://i.pravatar.cc/150?img=9',
    type: 'share',
    created_at: new Date(Date.now() - 480_000).toISOString(),
  },
  {
    user_id: 'u4',
    username: 'ari.creates',
    name: 'Ari',
    avatar_url: 'https://i.pravatar.cc/150?img=18',
    type: 'view',
    created_at: new Date(Date.now() - 720_000).toISOString(),
  },
];

const MOCK_COMMENTS = [
  {
    id: 'c1',
    username: 'mia.aurora',
    text: 'This lighting is unreal!! ✨',
    created_at: new Date(Date.now() - 90_000).toISOString(),
  },
  {
    id: 'c2',
    username: 'keon.dev',
    text: 'Need the location drop asap',
    created_at: new Date(Date.now() - 180_000).toISOString(),
  },
];

export default function StoryViewerPreview() {
  const navigate = useNavigate();
  const [isOwner, setIsOwner] = useState(true);

  const previewData: StoryViewerPreviewData = useMemo(
    () => ({
      isOwner,
      viewers: MOCK_VIEWERS,
      comments: MOCK_COMMENTS,
      group: {
        user_id: 'preview-user',
        user_name: isOwner ? 'Your Story (Preview)' : 'zara.writes',
        avatar_url: 'https://i.pravatar.cc/150?img=47',
        stories: [
          {
            story_id: 'mock-1',
            media_url: 'https://picsum.photos/seed/sparkle1/720/1280',
            media_type: 'image',
            audience: 'close_friends',
            caption: 'Golden hour ✨',
            created_at: new Date(Date.now() - 120_000).toISOString(),
            is_liked: false,
            like_count: 14,
            comments_enabled: true,
            reply_privacy: 'everyone',
            allow_sharing: true,
            allow_message_sharing: true,
          },
          {
            story_id: 'mock-2',
            media_url: 'https://picsum.photos/seed/sparkle2/720/1280',
            media_type: 'image',
            audience: 'public',
            caption: 'New chapter 📖',
            created_at: new Date(Date.now() - 3_600_000).toISOString(),
            is_liked: true,
            like_count: 32,
            comments_enabled: true,
            reply_privacy: 'everyone',
            allow_sharing: true,
            allow_message_sharing: true,
          },
        ],
      },
    }),
    [isOwner]
  );

  return (
    <div className="relative w-full h-screen bg-[#09090D]">
      <StoryViewer key={isOwner ? 'owner' : 'viewer'} previewData={previewData} />

      {/* Floating Preview Mode Switcher */}
      <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[1200] flex items-center gap-1.5 px-2 py-1.5 rounded-full bg-black/75 backdrop-blur-xl border border-white/15 shadow-2xl">
        <span className="text-[10px] font-bold uppercase tracking-wider text-pink-400 px-2">
          Preview
        </span>
        <button
          onClick={() => setIsOwner(true)}
          className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
            isOwner
              ? 'bg-[#FF1493] text-white shadow-sm'
              : 'text-white/70 hover:text-white'
          }`}
        >
          Owner
        </button>
        <button
          onClick={() => setIsOwner(false)}
          className={`px-3 py-1 rounded-full text-xs font-semibold transition-all ${
            !isOwner
              ? 'bg-[#FF1493] text-white shadow-sm'
              : 'text-white/70 hover:text-white'
          }`}
        >
          Viewer
        </button>
        <button
          onClick={() => navigate('/dashboard')}
          className="px-2.5 py-1 rounded-full text-xs font-medium text-white/70 hover:text-white hover:bg-white/10 transition-colors"
        >
          Exit
        </button>
      </div>
    </div>
  );
}
