import { useChatStore } from '../../store/chatStore';
import { useUserStore } from '../../store/userStore';
import { listDrafts } from '../storyDrafts';
import { predictiveBehaviourEngine } from '../intelligence/PredictiveBehaviourEngine';
import type {
  PresenceContentCategory,
  SmartReminderSettings,
} from '../../types/smartReminders';

export interface NotificationCandidate {
  idOffset: number;
  category: PresenceContentCategory;
  reason: string;
  title: string;
  body: string;
  subline: string;
  suggestedDelayMs: number;
  expiresInMs: number;
  deepLink: string;
  priority: number; // 1 (highest) - 10 (lowest)
  dedupKey: string;
  isDistinctHighValue: boolean;
}

const PERSONALISED_PRESENCE_POOL: Array<{
  key: string;
  title: string;
  body: string;
  subline: string;
  deepLink: string;
}> = [
  {
    key: 'circle_activity',
    title: 'New in your Sparkle circle',
    body: 'A few fresh moments and conversations are waiting when you have a minute.',
    subline: 'Your campus circle',
    deepLink: '/dashboard',
  },
  {
    key: 'moments_waiting',
    title: 'Fresh Moments on Sparkle',
    body: 'See what people around your campus have been sharing lately.',
    subline: 'Curated locally',
    deepLink: '/moments',
  },
  {
    key: 'stories_highlight',
    title: 'Stories worth a quick look',
    body: 'Catch up on recent Stories before they expire.',
    subline: 'Sparkle Stories',
    deepLink: '/dashboard',
  },
  {
    key: 'community_pulse',
    title: 'Campus pulse is moving',
    body: 'Jump back in to see what is sparking conversations today.',
    subline: 'Sparkle Community',
    deepLink: '/groups',
  },
];

const DISCOVERY_POOL: Array<{
  featureKey: 'stories' | 'marketplace' | 'groups' | 'discovery';
  title: string;
  body: string;
  deepLink: string;
}> = [
  {
    featureKey: 'groups',
    title: 'Campus communities near you',
    body: 'Find groups sharing events, notes, and local discussions.',
    deepLink: '/groups',
  },
  {
    featureKey: 'marketplace',
    title: 'Explore Sparkle Marketplace',
    body: 'Browse student listings and campus finds in your area.',
    deepLink: '/marketplace',
  },
  {
    featureKey: 'stories',
    title: 'Share a quick Story',
    body: 'Post a photo, clip, or thought with your Sparkle circle.',
    deepLink: '/afterglow/create',
  },
];

/**
 * SparkleNotificationIntelligence — selects meaningful, non-repetitive
 * local notification candidates across Sparkle's 6 content categories.
 * Returns no candidates when nothing useful is available.
 */
class SparkleNotificationIntelligenceService {
  public async gatherCandidates(params: {
    nowMs: number;
    settings: SmartReminderSettings;
    recentDedupKeys?: string[];
  }): Promise<NotificationCandidate[]> {
    const { settings, recentDedupKeys = [] } = params;
    if (!settings.enabled || settings.presenceEnabled === false) {
      return [];
    }

    const candidates: NotificationCandidate[] = [];
    const preds = predictiveBehaviourEngine.computePredictions();

    // 1. Social awareness — unread conversations
    if (settings.categories.unanswered_messages) {
      const conversations = useChatStore.getState().conversations || [];
      const unreadCount = conversations.filter((c) => (c.unread_count || 0) > 0).length;
      if (unreadCount > 0) {
        const dedupKey = `social_unread_${unreadCount}`;
        if (!recentDedupKeys.includes(dedupKey)) {
          candidates.push({
            idOffset: 11,
            category: 'social_awareness',
            reason: `${unreadCount} unread conversation(s) waiting`,
            title: unreadCount === 1 ? 'A conversation is waiting' : `${unreadCount} conversations waiting`,
            body: 'Someone reached out on Sparkle — tap to catch up when ready.',
            subline: 'Messages check-in',
            suggestedDelayMs: 40 * 60 * 1000,
            expiresInMs: 12 * 3600 * 1000,
            deepLink: '/messages',
            priority: 1,
            dedupKey,
            isDistinctHighValue: true,
          });
        }
      }
    }

    // 2. Unfinished activities — saved story drafts or incomplete profile
    if (settings.categories.unfinished_activity) {
      try {
        const drafts = await listDrafts().catch(() => []);
        if (drafts && drafts.length > 0) {
          const dedupKey = `unfinished_draft_${drafts.length}`;
          if (!recentDedupKeys.includes(dedupKey)) {
            candidates.push({
              idOffset: 12,
              category: 'unfinished_activities',
              reason: `${drafts.length} saved Story draft(s)`,
              title: 'Your Story draft is ready',
              body: 'Pick up where you left off and finish sharing your moment.',
              subline: 'Saved draft on this device',
              suggestedDelayMs: 55 * 60 * 1000,
              expiresInMs: 24 * 3600 * 1000,
              deepLink: '/afterglow/create',
              priority: 2,
              dedupKey,
              isDistinctHighValue: true,
            });
          }
        }
      } catch {
        // ignore draft lookup errors
      }
    }

    if (settings.categories.incomplete_profile) {
      const user = useUserStore.getState().user;
      if (user && (!user.avatar && !user.avatar_url || !user.bio?.trim())) {
        const dedupKey = 'unfinished_profile_polish';
        if (!recentDedupKeys.includes(dedupKey)) {
          candidates.push({
            idOffset: 13,
            category: 'unfinished_activities',
            reason: 'Profile avatar or bio incomplete',
            title: 'Finish your Sparkle profile',
            body: 'Add a quick bio or photo so people on campus recognize you.',
            subline: 'Profile setup',
            suggestedDelayMs: 75 * 60 * 1000,
            expiresInMs: 24 * 3600 * 1000,
            deepLink: user.username ? `/profile/${user.username}` : '/settings',
            priority: 4,
            dedupKey,
            isDistinctHighValue: false,
          });
        }
      }
    }

    // 3. Discovery — suggest an under-explored Sparkle experience
    if (settings.categories.discovery) {
      const featureProbs = preds.notifications ? preds.features : undefined;
      const picked = DISCOVERY_POOL.find((item) => {
        const prob = featureProbs ? featureProbs[item.featureKey] ?? 0.2 : 0.2;
        return prob < 0.25 && !recentDedupKeys.includes(`discovery_${item.featureKey}`);
      });
      if (picked) {
        candidates.push({
          idOffset: 14,
          category: 'discovery',
          reason: `Under-explored feature: ${picked.featureKey}`,
          title: picked.title,
          body: picked.body,
          subline: 'Discover on Sparkle',
          suggestedDelayMs: 85 * 60 * 1000,
          expiresInMs: 18 * 3600 * 1000,
          deepLink: picked.deepLink,
          priority: 5,
          dedupKey: `discovery_${picked.featureKey}`,
          isDistinctHighValue: false,
        });
      }
    }

    // 4. Personalised presence — varied, non-generic social presence (only if ignore rate isn't high)
    const presenceIgnore = preds.notifications.categoryIgnoreProbs['personalised_presence'] ?? 0.35;
    if (settings.categories.greetings && presenceIgnore < 0.72) {
      const available = PERSONALISED_PRESENCE_POOL.filter(
        (p) => !recentDedupKeys.includes(`presence_${p.key}`)
      );
      const chosen = available[0];
      if (chosen) {
        candidates.push({
          idOffset: 15,
          category: 'personalised_presence',
          reason: 'Relevant personalised presence highlight',
          title: chosen.title,
          body: chosen.body,
          subline: chosen.subline,
          suggestedDelayMs: 65 * 60 * 1000,
          expiresInMs: 14 * 3600 * 1000,
          deepLink: chosen.deepLink,
          priority: 6,
          dedupKey: `presence_${chosen.key}`,
          isDistinctHighValue: false,
        });
      }
    }

    // Sort by priority (1 = highest)
    return candidates.sort((a, b) => a.priority - b.priority);
  }
}

export const sparkleNotificationIntelligence = new SparkleNotificationIntelligenceService();
export default sparkleNotificationIntelligence;
