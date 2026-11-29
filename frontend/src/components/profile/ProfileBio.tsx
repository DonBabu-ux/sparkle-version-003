import React from 'react';

interface ProfileBioProps {
  bio?: string | null;
  /** Only the account owner can fix their own empty bio. */
  isOwner: boolean;
  /** Opens the profile editor. */
  onEdit: () => void;
}

/**
 * The account's bio, and the one thing worth nagging about when it is missing.
 *
 * The old empty state read "Initialize your node biography..." — internal jargon
 * that told the user nothing and offered no way out. On your own profile the
 * empty state is now an action that opens the editor; on someone else's it is a
 * plain statement. Either way the CJT never dead-ends.
 */
export const ProfileBio: React.FC<ProfileBioProps> = ({ bio, isOwner, onEdit }) => {
  // Trim before deciding: a bio of spaces is not a bio. useSetupStatus already
  // treats it as incomplete, so rendering it as content here would contradict the
  // setup nudge on the same account ("Write a short bio" above a blank bio).
  if (bio && bio.trim().length > 0) {
    return (
      <p className="text-[14px] text-slate-600 dark:text-zinc-300 leading-relaxed mb-4 max-w-xl whitespace-pre-line">
        {bio}
      </p>
    );
  }

  if (isOwner) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="mb-4 text-left text-[14px] text-slate-400 dark:text-zinc-500 hover:text-primary transition-colors group"
      >
        <span className="underline decoration-dotted underline-offset-4 group-hover:decoration-solid">
          Add a short bio
        </span>
        <span className="ml-1">so classmates know who they're talking to</span>
      </button>
    );
  }

  return <p className="text-[14px] text-slate-400 dark:text-zinc-500 mb-4">No bio yet.</p>;
};

export default ProfileBio;