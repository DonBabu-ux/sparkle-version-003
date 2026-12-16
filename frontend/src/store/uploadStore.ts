import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { UploadFileDB } from '../services/uploadFileDB';
import { logger } from '../utils/logger';

/**
 * Blob URLs keep the underlying file in memory until they are revoked, so a
 * failed revoke is a silent memory leak across a long session of story
 * uploads — worth one log line, not silence.
 */
function revokeBlobUrl(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch (e) {
    logger.warn('Failed to revoke blob URL (the asset stays in memory):', e);
  }
}

export type JobPriority = 'HIGH' | 'NORMAL' | 'LOW';

export type JobState = 
  | 'LOCAL'
  | 'QUEUED'
  | 'GENERATING_THUMBNAIL'
  | 'COMPRESSING'
  | 'UPLOADING'
  | 'VERIFYING'
  | 'PROCESSING'
  | 'PUBLISHED'
  | 'FAILED'
  | 'CANCELLED';

export interface StoryMetadata {
  textContent?: string;
  textConfig?: string;
  stickers?: string;
  parentStoryId?: string;
  musicInfo?: string;
  storyLayers?: string; // Serialized JSON of StoryLayer[]
  storyDuration?: number; // Duration in seconds
  storyTheme?: string;
  /** Audience/privacy: 'public' | 'followers' | 'close_friends' | 'only_me'. */
  audience?: string;
  /** Caption typed in the editor, sent as the story's `caption`. */
  caption?: string;
  /** Composer "Save to device" toggle, sent as `save_to_gallery`. */
  save_to_gallery?: boolean;
  /** Video trim window start (seconds) → `video_start` multipart field. */
  videoStart?: number;
  /** Video trim window length (seconds) → `video_duration` multipart field. */
  videoDuration?: number;
}

export interface MomentMetadata {
  /** Multipart fields for POST /moments (caption, audience, idempotency_key, ...). */
  fields: Record<string, string>;
  title: string;
  durationSec?: number;
  shareToStory?: boolean;
  saveToDevice?: boolean;
  /** Original file extension for save-to-device naming. */
  fileExt?: string;
}

export interface UploadJob {
  uploadId: string;
  serverStoryId?: string;
  /** Published moment id (MOMENT jobs). */
  serverMomentId?: string;
  type: 'STORY' | 'MOMENT' | 'CHAT' | 'PROFILE';
  priority: JobPriority;
  localUri: string; // Preview URL (blob: URL)
  thumbnailUri: string | null;
  status: JobState;
  progress: number;
  retryCount: number;
  error: string | null;
  metadata: StoryMetadata | MomentMetadata;
}

interface UploadState {
  jobs: UploadJob[];
  addJob: (job: UploadJob, file: File) => Promise<void>;
  updateJob: (uploadId: string, updates: Partial<UploadJob>) => void;
  retryJob: (uploadId: string) => void;
  cancelJob: (uploadId: string) => void;
  discardJob: (uploadId: string) => void;
  clearFinishedJobs: () => void;
}

export const useUploadStore = create<UploadState>()(
  persist(
    (set) => ({
      jobs: [],

      addJob: async (job, file) => {
        // Register raw file in IndexedDB
        await UploadFileDB.saveFile(job.uploadId, file);
        set((state) => ({
          jobs: [...state.jobs, job]
        }));
      },

      updateJob: (uploadId, updates) => set((state) => ({
        jobs: state.jobs.map((job) => 
          job.uploadId === uploadId ? { ...job, ...updates } : job
        )
      })),

      retryJob: (uploadId) => set((state) => ({
        jobs: state.jobs.map((job) => 
          job.uploadId === uploadId 
            ? { ...job, status: 'QUEUED', progress: 0, error: null } 
            : job
        )
      })),

      cancelJob: (uploadId) => set((state) => {
        // Cleanup cache when canceled
        const job = state.jobs.find(j => j.uploadId === uploadId);
        if (job && job.localUri && job.localUri.startsWith('blob:')) {
          revokeBlobUrl(job.localUri);
        }
        if (job && job.thumbnailUri && job.thumbnailUri.startsWith('blob:')) {
          revokeBlobUrl(job.thumbnailUri);
        }
        UploadFileDB.deleteFile(uploadId).catch(logger.error);

        return {
          jobs: state.jobs.map((j) => 
            j.uploadId === uploadId ? { ...j, status: 'CANCELLED', progress: 0 } : j
          )
        };
      }),

      discardJob: (uploadId) => set((state) => {
        // Cleanup cache when discarded
        const job = state.jobs.find(j => j.uploadId === uploadId);
        if (job && job.localUri && job.localUri.startsWith('blob:')) {
          revokeBlobUrl(job.localUri);
        }
        if (job && job.thumbnailUri && job.thumbnailUri.startsWith('blob:')) {
          revokeBlobUrl(job.thumbnailUri);
        }
        UploadFileDB.deleteFile(uploadId).catch(logger.error);

        return {
          jobs: state.jobs.filter((j) => j.uploadId !== uploadId)
        };
      }),

      clearFinishedJobs: () => set((state) => {
        // Remove jobs that are published or discarded, cleaning up references
        const activeJobs = state.jobs.filter(j => j.status !== 'PUBLISHED' && j.status !== 'CANCELLED');
        const finishedJobs = state.jobs.filter(j => j.status === 'PUBLISHED' || j.status === 'CANCELLED');
        
        finishedJobs.forEach(job => {
if (job.localUri && job.localUri.startsWith('blob:')) {
            revokeBlobUrl(job.localUri);
          }
          if (job.thumbnailUri && job.thumbnailUri.startsWith('blob:')) {
            revokeBlobUrl(job.thumbnailUri);
          }
          UploadFileDB.deleteFile(job.uploadId).catch(logger.error);
        });

        return { jobs: activeJobs };
      })
    }),
    {
      name: 'sparkle-upload-storage',
      storage: createJSONStorage(() => localStorage),
      // Only serialize the state fields, we do not serialize the File object which lives in the DB anyway
      partialize: (state) => ({
        // Reset dynamic states to QUEUED or preserve FAILED/CANCELLED/PUBLISHED states
        jobs: state.jobs.map((job) => ({
          ...job,
          status: (job.status === 'UPLOADING' || job.status === 'LOCAL' || job.status === 'GENERATING_THUMBNAIL' || job.status === 'COMPRESSING') 
            ? 'QUEUED' 
            : job.status,
          progress: (job.status === 'UPLOADING' || job.status === 'LOCAL' || job.status === 'GENERATING_THUMBNAIL' || job.status === 'COMPRESSING') 
            ? 0 
            : job.progress
        }))
      }),
      // Finished jobs (PUBLISHED / CANCELLED) used to pile up here forever —
      // clearFinishedJobs() existed but nothing ever called it. localStorage
      // rehydrates synchronously, so this listener runs while the store const
      // below is still initialising: call the action from the state handed to
      // us here instead of reaching for the module binding (TDZ ReferenceError).
      onRehydrateStorage: (initialState: UploadState) => (rehydratedState) => {
        if (!rehydratedState || !initialState) return;
        try {
          initialState.clearFinishedJobs();
        } catch (err) {
          logger.error('Failed to clear finished upload jobs on init', err);
        }
      }
    }
  )
);
