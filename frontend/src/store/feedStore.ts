import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { Post } from '../types/post';

// The feed used to open with four fabricated posts (campus_explorer with 124
// sparks, sparkle_official with 1420, tech_guru with 85, athletics_star with
// 310). They carried seed_post_N ids, which are not UUIDs, so nothing in the
// database matched them: tapping one landed on "Post not found". They also
// interleaved with real posts on every cold start and never got cleared, so a
// user saw invented accounts and engagement counts sitting inside their real
// feed indefinitely.
//
// The feed starts empty and fills from the API like every other list in the app.
const initialPostsById: Record<string, Post> = {};
const initialOrderedPostIds: string[] = [];

/**
 * Production-grade Home Feed Store with Normalized State (Batch 4 Rebuild)
 */
export interface FeedState {
  orderedPostIds: string[];
  postsById: Record<string, Post>;
  optimisticPosts: Record<string, Post>;
  paginationState: {
    offset: number;
    hasMore: boolean;
    seed: number;
  };
  mediaCache: Record<string, { loaded: boolean; failed: boolean; retryCount: number }>;
  socketPatchQueue: any[];
  visiblePostIds: string[];
  pendingUploads: Record<string, any>;
  feedVersion: number;
  stories: any[];
  suggestions: any[];
  lastFetched: number | null;

  // Feed Population & Pagination
  setPosts: (posts: Post[]) => void;
  appendPosts: (posts: Post[]) => void;
  prependPosts: (posts: Post[]) => void;
  
  // Normalized & Socket Patching Actions
  patchPost: (postId: string, updates: Partial<Post>) => void;
  removePost: (postId: string) => void;
  
  // Optimistic Insertion Flow
  addOptimisticPost: (post: Post) => void;
  confirmOptimisticPost: (tempId: string, realPost: Post) => void;

  // Media preloading & caching
  setMediaCache: (url: string, status: { loaded: boolean; failed: boolean; retryCount: number }) => void;

  // Additional Feed Meta State
  setStories: (stories: any[]) => void;
  setSuggestions: (suggestions: any[]) => void;
  setPaginationState: (updates: Partial<FeedState['paginationState']>) => void;
  clearFeed: () => void;
}

export const useFeedStore = create<FeedState>()(
  persist(
    (set, _get) => ({
      orderedPostIds: initialOrderedPostIds,
      postsById: initialPostsById,
      optimisticPosts: {},
      paginationState: {
        offset: 0,
        hasMore: true,
        seed: Math.floor(Math.random() * 100000)
      },
      mediaCache: {},
      socketPatchQueue: [],
      visiblePostIds: [],
      pendingUploads: {},
      feedVersion: 0,
      stories: [],
      suggestions: [],
      lastFetched: null,

      setPosts: (posts) => set((state) => {
        // Initial-page semantics: this is the authoritative first page of the
        // feed and REPLACES whatever was hydrated from localStorage
        // ('sparkle-feed-storage'). The previous merge kept stale persisted
        // posts pinned to the top of orderedPostIds — their ids were already
        // present, so a fresh page (e.g. one now containing media posts) was
        // appended below them and the user kept seeing the old text-only
        // posts after every refetch.
        const postsById: Record<string, Post> = {};
        const orderedPostIds: string[] = [];

        posts.forEach((post) => {
          if (post.post_id) {
            postsById[post.post_id] = post;
            orderedPostIds.push(post.post_id);
          }
        });

        return {
          postsById,
          orderedPostIds,
          lastFetched: Date.now(),
          feedVersion: state.feedVersion + 1
        };
      }),

      appendPosts: (newPosts) => set((state) => {
        const postsById = { ...state.postsById };
        const orderedPostIds = [...state.orderedPostIds];

        newPosts.forEach((post) => {
          if (post.post_id) {
            postsById[post.post_id] = {
              ...(postsById[post.post_id] || {}),
              ...post
            };
            if (!orderedPostIds.includes(post.post_id)) {
              orderedPostIds.push(post.post_id);
            }
          }
        });

        return {
          postsById,
          orderedPostIds,
          feedVersion: state.feedVersion + 1
        };
      }),

      prependPosts: (newPosts) => set((state) => {
        const postsById = { ...state.postsById };
        const orderedPostIds = [...state.orderedPostIds];

        // Process in reverse to maintain order at the top
        [...newPosts].reverse().forEach((post) => {
          if (post.post_id) {
            postsById[post.post_id] = {
              ...(postsById[post.post_id] || {}),
              ...post
            };
            if (!orderedPostIds.includes(post.post_id)) {
              orderedPostIds.unshift(post.post_id);
            }
          }
        });

        return {
          postsById,
          orderedPostIds,
          lastFetched: Date.now(),
          feedVersion: state.feedVersion + 1
        };
      }),

      patchPost: (postId, updates) => set((state) => {
        if (!state.postsById[postId]) return {};
        return {
          postsById: {
            ...state.postsById,
            [postId]: {
              ...state.postsById[postId],
              ...updates
            }
          },
          // Socket patches (spark counts, edits, takedown flags) must bump
          // the version too, or components keyed on it miss the update.
          feedVersion: state.feedVersion + 1
        };
      }),

      removePost: (postId) => set((state) => {
        const postsById = { ...state.postsById };
        delete postsById[postId];
        return {
          postsById,
          orderedPostIds: state.orderedPostIds.filter(id => id !== postId),
          feedVersion: state.feedVersion + 1
        };
      }),

      addOptimisticPost: (post) => set((state) => {
        const tempId = post.post_id;
        const postsById = {
          ...state.postsById,
          [tempId]: post
        };
        const orderedPostIds = [tempId, ...state.orderedPostIds];
        const optimisticPosts = {
          ...state.optimisticPosts,
          [tempId]: post
        };
        return {
          postsById,
          orderedPostIds,
          optimisticPosts,
          feedVersion: state.feedVersion + 1
        };
      }),

confirmOptimisticPost: (tempId, realPost) => set((state) => {
        const postsById = { ...state.postsById };
        const optimisticPosts = { ...state.optimisticPosts };

        delete postsById[tempId];
        delete optimisticPosts[tempId];

        // Without a real id there is nothing to remap to: drop the optimistic
        // entries and leave the order alone rather than writing undefined ids.
        if (!realPost.post_id) {
          return {
            postsById,
            optimisticPosts,
            feedVersion: state.feedVersion + 1
          };
        }

        postsById[realPost.post_id] = realPost;

        // The real post can already be in the feed — a delta fetch or socket
        // echo lands while the optimistic insert is still pending. Remap the
        // temp slot to the real id, then keep only the first occurrence so a
        // confirm can never render the same post twice.
        const orderedPostIds = state.orderedPostIds
          .map(id => id === tempId ? realPost.post_id : id)
          .filter((id, i, arr) => arr.indexOf(id) === i);

        return {
          postsById,
          optimisticPosts,
          orderedPostIds,
          feedVersion: state.feedVersion + 1
        };
      }),

      setMediaCache: (url, status) => set((state) => ({
        mediaCache: {
          ...state.mediaCache,
          [url]: status
        }
      })),

      setStories: (stories) => set({ stories }),
      setSuggestions: (suggestions) => set({ suggestions }),
      setPaginationState: (updates) => set((state) => ({
        paginationState: {
          ...state.paginationState,
          ...updates
        }
      })),
      
      clearFeed: () => set({
        orderedPostIds: [],
        postsById: {},
        optimisticPosts: {},
        lastFetched: null,
        feedVersion: 0
      }),
    }),
    {
      name: 'sparkle-feed-storage',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ 
        // Persist limited normalized metadata for speed
        orderedPostIds: state.orderedPostIds.slice(0, 20),
        postsById: Object.fromEntries(
          Object.entries(state.postsById).filter(([id]) => state.orderedPostIds.slice(0, 20).includes(id))
        ),
        // stories intentionally NOT persisted: backend only serves a 24h window,
        // so a persisted copy renders expired rings on every cold start
        suggestions: state.suggestions,
        lastFetched: state.lastFetched 
      }),
    }
  )
);
