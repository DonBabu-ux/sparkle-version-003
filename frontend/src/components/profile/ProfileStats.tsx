import React from 'react';

interface ProfileStatsProps {
  posts: number;
  followers: number;
  following: number;
  /** Opens the follower/following list modal. */
  onOpenList: (which: 'Followers' | 'Following') => void;
}

/**
 * Follower counts as their own row under the name.
 *
 * Previously these were squeezed beside the username behind a vertical divider,
 * which made them hard to scan and impossible on narrow screens. They now sit on
 * their own line with sentence-case labels and tabular figures, so the numbers
 * do not jitter as they change. Posts is not a list, so it is not a button.
 */
export const ProfileStats: React.FC<ProfileStatsProps> = ({ posts, followers, following, onOpenList }) => (
  <div className="flex items-center gap-7 md:gap-9 mb-4">
    <div className="flex flex-col items-center">
      <span className="text-base font-black text-[#18181b] dark:text-white leading-none tabular-nums">{posts}</span>
      <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mt-1">Posts</span>
    </div>
    <button
      type="button"
      className="flex flex-col items-center hover:opacity-70 transition-opacity"
      onClick={() => onOpenList('Followers')}
    >
      <span className="text-base font-black text-[#18181b] dark:text-white leading-none tabular-nums">{followers}</span>
      <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mt-1">Followers</span>
    </button>
    <button
      type="button"
      className="flex flex-col items-center hover:opacity-70 transition-opacity"
      onClick={() => onOpenList('Following')}
    >
      <span className="text-base font-black text-[#18181b] dark:text-white leading-none tabular-nums">{following}</span>
      <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 mt-1">Following</span>
    </button>
  </div>
);

export default ProfileStats;