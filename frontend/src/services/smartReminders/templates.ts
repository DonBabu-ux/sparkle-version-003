/**
 * Template catalogue for Sparkle Smart Local Engagement Reminders.
 *
 * Designed to feel warm, considerate, personal and alive — never robotic or spammy.
 * Titles and bodies are varied to ensure no repetitive notices.
 */

import type { ReminderTemplate } from '../../types/smartReminders';

export const REMINDER_TITLES = {
  friendly: [
    'A little reminder ✨',
    'Sparkle says hello!',
    'Something to come back to',
    'Just checking in',
    'One little thing...',
    'A moment for yourself',
    'Thinking of you 💗',
  ],
  messages: [
    'Your conversations await 💬',
    'Someone reached out',
    'A little reply needed?',
    'Waiting in your inbox',
    'Conversation check-in',
  ],
  profile: [
    'Your Sparkle identity ✨',
    'A touch of personality',
    'Complete your story',
    'Your profile is waiting',
    'Make Sparkle yours',
  ],
  welcomeBack: [
    'Welcome back! 💗',
    'It’s good to see you',
    'We’ve saved your place',
    'A little time away?',
    'Your Sparkle corner awaits',
  ],
  greetings: [
    'Good morning! ☀️',
    'Afternoon pause ✨',
    'Good evening 🌙',
    'Happy new week! 💫',
    'Happy weekend! 🎉',
    'A new month begins 🌸',
  ],
  discovery: [
    'Discover something new ✨',
    'A fresh corner of Sparkle',
    'Explore your community',
    'Beyond the surface 🌟',
    'Something caught our eye',
  ],
  drafts: [
    'Your draft is waiting 📝',
    'Unfinished thought?',
    'Pick up where you stopped',
    'Still working on that idea?',
    'Ready to share? ✨',
  ],
  milestones: [
    'A little milestone 🎉',
    'Glad you are here 💗',
    'Part of our community',
    'Cheers to you! 🥂',
  ],
};

export const REMINDER_TEMPLATES: ReminderTemplate[] = [
  // ──────────────────────────────────────────────────────────────────────────
  // A. UNANSWERED MESSAGES
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'msg_unanswered_1',
    category: 'unanswered_messages',
    titles: REMINDER_TITLES.messages,
    messages: [
      "Someone took a moment to message you. Perhaps it's time to return the favour. 💬",
      "That conversation is still waiting for you.",
      "A little reply could make someone's day.",
      "You left someone hanging. Go see what they had to say. 👀",
      "Your inbox has a conversation that deserves a second look.",
      "Someone reached out. Don't let the conversation grow cold.",
      "A reply is only a few taps away.",
      "Your keyboard misses you. Someone might be waiting for your response. 😅",
      "Unread conversations are waiting. Pop in and say hello!",
      "A friend sent you a note. Check your inbox whenever you're free.",
    ],
    defaultUrl: '/messages',
    priority: 1, // High priority
  },

  // ──────────────────────────────────────────────────────────────────────────
  // B. INCOMPLETE PROFILE REMINDERS
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'prof_missing_avatar',
    category: 'incomplete_profile',
    subType: 'avatar_missing',
    titles: REMINDER_TITLES.profile,
    messages: [
      "A profile picture would make your account feel more like you. 📸",
      "Put a friendly face or avatar to your username so friends can spot you!",
      "Your profile is missing a picture. Add one in seconds! ✨",
      "First impressions matter! Choose an avatar that represents your vibe.",
    ],
    defaultUrl: '/profile',
    priority: 3,
  },
  {
    id: 'prof_missing_bio',
    category: 'incomplete_profile',
    subType: 'bio_missing',
    titles: REMINDER_TITLES.profile,
    messages: [
      "Your Sparkle profile is still a work in progress. Give it a little personality. ✨",
      "People are curious about who's behind that username. Add a quick bio!",
      "A short bio helps others on campus connect with your interests.",
      "Tell your story in a line or two. What makes you tick?",
    ],
    defaultUrl: '/profile',
    priority: 4,
  },
  {
    id: 'prof_missing_campus',
    category: 'incomplete_profile',
    subType: 'campus_missing',
    titles: REMINDER_TITLES.profile,
    messages: [
      "Add your campus or major to discover fellow students and study groups! 🎓",
      "Connect with your campus community — add your school to your profile.",
      "Your student journey starts with your campus. Let others find you!",
    ],
    defaultUrl: '/profile',
    priority: 4,
  },
  {
    id: 'prof_general',
    category: 'incomplete_profile',
    subType: 'general',
    titles: REMINDER_TITLES.profile,
    messages: [
      "Your Sparkle profile is almost there. Don't leave it unfinished!",
      "Your Sparkle identity is waiting for its finishing touches.",
      "A little profile makeover, perhaps? Give your account a fresh touch.",
      "Complete your profile and let people get to know you properly.",
    ],
    defaultUrl: '/profile',
    priority: 5,
  },

  // ──────────────────────────────────────────────────────────────────────────
  // C. WELCOME BACK AND INACTIVITY NOTIFICATIONS
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'inactivity_24h',
    category: 'inactivity',
    subType: '24h',
    titles: REMINDER_TITLES.welcomeBack,
    messages: [
      "It's been a little quiet around here. We hope you're doing well. 💗",
      "Your corner of Sparkle is waiting whenever you need a quick break.",
      "A lot can happen while you're away. Come see what's new on your feed!",
      "The campus hasn't stopped buzzing. Drop by when you have a moment.",
    ],
    defaultUrl: '/dashboard',
    priority: 6,
  },
  {
    id: 'inactivity_3d',
    category: 'inactivity',
    subType: '3d',
    titles: REMINDER_TITLES.welcomeBack,
    messages: [
      "Hey, stranger! Sparkle has missed your presence. ✨",
      "A little time away? Your Sparkle world is still here for you.",
      "The conversations haven't stopped. Come catch up with friends!",
      "We've saved you a place. Welcome back whenever you're ready.",
    ],
    defaultUrl: '/dashboard',
    priority: 6,
  },
  {
    id: 'inactivity_7d',
    category: 'inactivity',
    subType: '7d',
    titles: REMINDER_TITLES.welcomeBack,
    messages: [
      "It's been a while. Come see what's happening across campus! 💫",
      "New stories, moments and conversations are waiting for your return.",
      "Sparkle is always brighter when you're around. Hope everything's great!",
      "Take a minute for yourself today. See what friends have been sharing.",
    ],
    defaultUrl: '/dashboard',
    priority: 7,
  },

  // ──────────────────────────────────────────────────────────────────────────
  // D. PERSONAL GREETINGS AND WELL-WISHES (Device local time)
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'greeting_morning',
    category: 'greetings',
    subType: 'morning',
    titles: ['Good morning! ☀️', 'Rise and shine ✨', 'A fresh start 🌸'],
    messages: [
      "Good morning! May today bring you something worth smiling about. ☀️",
      "Wishing you a focused, peaceful and fruitful day ahead.",
      "Start today with good energy. Sparkle hopes you have a wonderful morning!",
      "Whatever today holds, we hope you find a reason to smile. ✨",
    ],
    defaultUrl: '/dashboard',
    priority: 5,
  },
  {
    id: 'greeting_afternoon',
    category: 'greetings',
    subType: 'afternoon',
    titles: ['Afternoon break ☕', 'Midday breather ✨', 'Good afternoon! 🌤️'],
    messages: [
      "Have a wonderful afternoon. Remember to take a little break. ☕",
      "Halfway through the day! Stretch your legs and take a breather.",
      "Sending a little Sparkle your way. Have a beautiful afternoon!",
    ],
    defaultUrl: '/dashboard',
    priority: 6,
  },
  {
    id: 'greeting_evening',
    category: 'greetings',
    subType: 'evening',
    titles: ['Good evening 🌙', 'Wind down ✨', 'Evening check-in 💫'],
    messages: [
      "Good evening! We hope your day treated you kindly. 🌙",
      "Time to unwind and let the day's stress go. Rest well tonight.",
      "Relax, catch up on conversations, and take it easy this evening.",
    ],
    defaultUrl: '/dashboard',
    priority: 6,
  },
  {
    id: 'greeting_monday',
    category: 'greetings',
    subType: 'monday',
    titles: ['Happy new week! 💫', 'Monday motivation 🚀', 'New week energy ✨'],
    messages: [
      "Happy new week! New opportunities, fresh beginnings and better conversations.",
      "A new week means fresh chances to make progress. You've got this! 🌟",
      "Start this week on your terms. Wishing you an inspiring week ahead.",
    ],
    defaultUrl: '/dashboard',
    priority: 5,
  },
  {
    id: 'greeting_weekend',
    category: 'greetings',
    subType: 'weekend',
    titles: ['Happy weekend! 🎉', 'Weekend vibes 🌴', 'Time to recharge 🎈'],
    messages: [
      "Happy weekend! Make room for something enjoyable and relaxing.",
      "The weekend is finally here. Take time to do what makes you happy! ☀️",
      "Rest, laugh, and catch up with good friends. Have a lovely weekend!",
    ],
    defaultUrl: '/dashboard',
    priority: 5,
  },
  {
    id: 'greeting_month_start',
    category: 'greetings',
    subType: 'month_start',
    titles: ['A new month begins 🌸', 'Welcome to a new month! 🌟'],
    messages: [
      "It's a new month. May it bring you progress, peace and exciting possibilities.",
      "New chapter, fresh energy! Make this month one to remember. ✨",
    ],
    defaultUrl: '/dashboard',
    priority: 4,
  },

  // ──────────────────────────────────────────────────────────────────────────
  // E. ENGAGEMENT AND DISCOVERY REMINDERS
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'disc_marketplace',
    category: 'discovery',
    subType: 'marketplace',
    titles: REMINDER_TITLES.discovery,
    messages: [
      "Looking for textbooks, room decor or gadgets? Check what fellow students are selling! 🛍️",
      "Clear out your closet or find campus deals on Sparkle Marketplace.",
      "Great student deals are posted every day in your campus marketplace.",
    ],
    defaultUrl: '/marketplace',
    priority: 6,
  },
  {
    id: 'disc_groups',
    category: 'discovery',
    subType: 'groups',
    titles: REMINDER_TITLES.discovery,
    messages: [
      "Have you checked what's happening in your campus community lately? 👥",
      "Join clubs, study circles and student groups aligned with your passions.",
      "There are new campus corners waiting to be explored. Find your people!",
    ],
    defaultUrl: '/groups',
    priority: 6,
  },
  {
    id: 'disc_general',
    category: 'discovery',
    subType: 'explore',
    titles: REMINDER_TITLES.discovery,
    messages: [
      "There might be someone interesting waiting to cross your path. Explore Sparkle. ✨",
      "Your next favourite creator could be one discovery away.",
      "There's more to Sparkle than meets the eye. Check out trending moments!",
      "A little exploration never hurt anyone. See what's inspiring others today.",
    ],
    defaultUrl: '/dashboard',
    priority: 7,
  },

  // ──────────────────────────────────────────────────────────────────────────
  // F. UNFINISHED ACTIVITY AND DRAFTS
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'draft_saved',
    category: 'unfinished_activity',
    subType: 'draft_story',
    titles: REMINDER_TITLES.drafts,
    messages: [
      "You started a draft on Sparkle. Ready to finish and share it? 🎨",
      "Your story draft is still saved on your device. Pick up where you left off!",
      "That creative idea deserves to see the light of day. Your draft is ready.",
      "You were halfway through creating something. Finish whenever you're ready! ✨",
    ],
    defaultUrl: '/afterglow/create',
    priority: 2, // High priority
  },

  // ──────────────────────────────────────────────────────────────────────────
  // G. MILESTONES AND APPRECIATION
  // ──────────────────────────────────────────────────────────────────────────
  {
    id: 'milestone_appreciation',
    category: 'milestones',
    subType: 'community',
    titles: REMINDER_TITLES.milestones,
    messages: [
      "Another day with Sparkle. We're truly glad you're part of this community. 💗",
      "Your Sparkle journey keeps growing. Thanks for being here with us!",
      "Every connection begins somewhere. Thanks for making Sparkle part of yours.",
      "Here's to more conversations, discoveries and memorable moments. ✨",
      "You're part of what makes our student community feel alive and special.",
    ],
    defaultUrl: '/dashboard',
    priority: 8,
  },
];
