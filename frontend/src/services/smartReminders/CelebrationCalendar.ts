export type CelebrationCategory =
  | 'national'
  | 'cultural'
  | 'christmas'
  | 'new_year'
  | 'religious'
  | 'international'
  | 'personal_milestone';

export type DeliveryWindow = 'morning' | 'afternoon' | 'evening' | 'midnight';

export interface CelebrationOccasion {
  occasionKey: string;
  name: string;
  category: CelebrationCategory;
  region: string;
  dateType: 'fixed' | 'computed_easter' | 'configurable_lunar' | 'personal';
  dateStr: string; // YYYY-MM-DD in local/region timezone
  deliveryWindow: DeliveryWindow;
  titleEn: string;
  bodyEn: string;
  titleSw?: string;
  bodySw?: string;
  deepLink: string;
  attribution: string;
  license: string;
  priority: number;
}

/**
 * Anonymous Gregorian Easter algorithm (accurate for any Gregorian year).
 */
export function computeEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Formats YYYY-MM-DD in Africa/Nairobi (or user's region timezone).
 */
export function getRegionalDateParts(now = new Date(), timeZone = 'Africa/Nairobi'): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hour = get('hour') % 24;
    const minute = get('minute');
    return {
      year,
      month,
      day,
      hour,
      minute,
      dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    };
  } catch {
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      hour: now.getHours(),
      minute: now.getMinutes(),
      dateStr: formatIsoDate(now),
    };
  }
}

/**
 * Builds extensible Kenyan + international celebration calendar for a given year.
 * Configurable lunar/official overrides are accepted without hardcoding guesses.
 */
export function getCalendarForYear(
  year: number,
  region = 'KE',
  officialOverrides: Record<string, string> = {}
): CelebrationOccasion[] {
  const easter = computeEasterSunday(year);
  const goodFriday = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() - 2);
  const easterMonday = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + 1);

  const list: CelebrationOccasion[] = [
    // New Year
    {
      occasionKey: 'new_years_day',
      name: "New Year's Day",
      category: 'new_year',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-01-01`,
      deliveryWindow: 'morning',
      titleEn: 'Welcome to a new chapter ✨',
      bodyEn: 'A fresh beginning, another opportunity to grow and countless moments waiting to happen. Happy New Year!',
      titleSw: 'Karibu mwaka mpya ✨',
      bodySw: 'Mwanzo mpya, nafasi nyingine ya kukua na kumbukumbu nzuri zinazokusubiri. Heri ya Mwaka Mpya!',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 10,
    },
    {
      occasionKey: 'new_years_eve',
      name: "New Year's Eve",
      category: 'new_year',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-12-31`,
      deliveryWindow: 'evening',
      titleEn: 'The countdown begins! 🎆',
      bodyEn: "Another chapter is almost here. Take a moment to celebrate how far you've come.",
      titleSw: 'Mwaka mpya unakaribia! 🎆',
      bodySw: 'Sura nyingine inakaribia kuanza. Chukua muda kusherehekea hatua ulizopiga.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 12,
    },
    // Christmas
    {
      occasionKey: 'christmas_eve',
      name: 'Christmas Eve',
      category: 'christmas',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-12-24`,
      deliveryWindow: 'evening',
      titleEn: 'Christmas is almost here 🎄',
      bodyEn: 'The lights are glowing, the season is here, and a little joy is waiting for you. Wishing you a beautiful Christmas Eve.',
      titleSw: 'Krismasi inakaribia 🎄',
      bodySw: 'Taa zinawaka na furaha ya msimu imewadia. Tunakutakia Mkesha mwema wa Krismasi.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 15,
    },
    {
      occasionKey: 'christmas_day',
      name: 'Christmas Day',
      category: 'christmas',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-12-25`,
      deliveryWindow: 'morning',
      titleEn: 'Merry Christmas from Sparkle 🎄❤️',
      bodyEn: 'May your day be filled with laughter, love and moments worth remembering. Merry Christmas!',
      titleSw: 'Heri ya Krismasi kutoka Sparkle 🎄❤️',
      bodySw: 'Siku yako ijae furaha, upendo na kumbukumbu za kudumu. Krismasi Njema!',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 10,
    },
    {
      occasionKey: 'boxing_day',
      name: 'Boxing Day',
      category: 'christmas',
      region: 'KE',
      dateType: 'fixed',
      dateStr: `${year}-12-26`,
      deliveryWindow: 'morning',
      titleEn: 'The celebrations continue ✨',
      bodyEn: 'Hope your Christmas was beautiful. Enjoy the rest of the season and make another memory today.',
      deepLink: '/afterglow/create',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 25,
    },
    // Kenyan National Celebrations
    {
      occasionKey: 'labour_day',
      name: 'Labour Day',
      category: 'national',
      region: 'KE',
      dateType: 'fixed',
      dateStr: `${year}-05-01`,
      deliveryWindow: 'morning',
      titleEn: 'Happy Labour Day!',
      bodyEn: 'Today we celebrate the hard work, ambition and dedication of people building a better tomorrow.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 20,
    },
    {
      occasionKey: 'madaraka_day',
      name: 'Madaraka Day',
      category: 'national',
      region: 'KE',
      dateType: 'fixed',
      dateStr: `${year}-06-01`,
      deliveryWindow: 'morning',
      titleEn: 'Happy Madaraka Day! 🇰🇪',
      bodyEn: 'Celebrating our journey, our freedom and the spirit that keeps Kenya moving forward.',
      titleSw: 'Heri ya Siku ya Madaraka! 🇰🇪',
      bodySw: 'Tunasherehekea safari yetu, uhuru wetu na moyo unaoisogeza Kenya mbele.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 12,
    },
    {
      occasionKey: 'mashujaa_day',
      name: 'Mashujaa Day',
      category: 'national',
      region: 'KE',
      dateType: 'fixed',
      dateStr: `${year}-10-20`,
      deliveryWindow: 'morning',
      titleEn: 'Today we celebrate our heroes. 🇰🇪',
      bodyEn: 'Honouring the courage, sacrifice and contribution of those who have shaped our nation. Happy Mashujaa Day!',
      titleSw: 'Leo tunasherehekea mashujaa wetu. 🇰🇪',
      bodySw: 'Tunaenzi ujasiri, kujitolea na mchango wa walioujenga taifa letu. Heri ya Siku ya Mashujaa!',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 12,
    },
    {
      occasionKey: 'jamhuri_day',
      name: 'Jamhuri Day',
      category: 'national',
      region: 'KE',
      dateType: 'fixed',
      dateStr: `${year}-12-12`,
      deliveryWindow: 'morning',
      titleEn: 'Happy Jamhuri Day, Kenya! 🇰🇪',
      bodyEn: 'Today we celebrate our independence, our heritage and the people who make Kenya home. Happy Jamhuri Day!',
      titleSw: 'Heri ya Siku ya Jamhuri, Kenya! 🇰🇪',
      bodySw: 'Leo tunasherehekea uhuru wetu, urithi wetu na watu wanaoifanya Kenya kuwa nyumbani.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 10,
    },
    // Movable Religious Holidays (computed Easter)
    {
      occasionKey: 'good_friday',
      name: 'Good Friday',
      category: 'religious',
      region: 'GLOBAL',
      dateType: 'computed_easter',
      dateStr: formatIsoDate(goodFriday),
      deliveryWindow: 'morning',
      titleEn: 'Wishing you a peaceful Good Friday 🌿',
      bodyEn: 'A quiet moment for reflection, grace and hope with those you care about.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 22,
    },
    {
      occasionKey: 'easter_sunday',
      name: 'Easter Sunday',
      category: 'religious',
      region: 'GLOBAL',
      dateType: 'computed_easter',
      dateStr: formatIsoDate(easter),
      deliveryWindow: 'morning',
      titleEn: 'Wishing you a beautiful Easter 🌿',
      bodyEn: 'May this season bring renewed hope, peace and moments worth sharing.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 18,
    },
    {
      occasionKey: 'easter_monday',
      name: 'Easter Monday',
      category: 'religious',
      region: 'KE',
      dateType: 'computed_easter',
      dateStr: formatIsoDate(easterMonday),
      deliveryWindow: 'morning',
      titleEn: 'Happy Easter Monday ✨',
      bodyEn: 'Wishing you a restful holiday and warm moments with family and friends.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 30,
    },
    // International Occasions
    {
      occasionKey: 'valentines_day',
      name: "Valentine's Day",
      category: 'international',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-02-14`,
      deliveryWindow: 'morning',
      titleEn: "Happy Valentine's Day ❤️",
      bodyEn: 'Celebrate the friendships, love and meaningful connections that brighten your days.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 28,
    },
    {
      occasionKey: 'womens_day',
      name: "International Women's Day",
      category: 'international',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-03-08`,
      deliveryWindow: 'morning',
      titleEn: "Happy International Women's Day ✨",
      bodyEn: 'Celebrating the brilliance, leadership and everyday impact of women across our community.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 25,
    },
    {
      occasionKey: 'world_environment_day',
      name: 'World Environment Day',
      category: 'international',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-06-05`,
      deliveryWindow: 'morning',
      titleEn: 'Care for our world today 🌿',
      bodyEn: 'Small sustainable choices build a greener future for our campuses and communities.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 35,
    },
    {
      occasionKey: 'youth_day',
      name: 'International Youth Day',
      category: 'international',
      region: 'GLOBAL',
      dateType: 'fixed',
      dateStr: `${year}-08-12`,
      deliveryWindow: 'morning',
      titleEn: 'Happy International Youth Day ✨',
      bodyEn: 'Here is to bold ideas, creativity and the next generation shaping the future.',
      deepLink: '/moments',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 28,
    },
  ];

  // Configurable lunar religious dates (injected from official/admin calendar overrides — never hardcoded guesses)
  if (officialOverrides.eid_al_fitr) {
    list.push({
      occasionKey: 'eid_al_fitr',
      name: 'Eid al-Fitr',
      category: 'religious',
      region,
      dateType: 'configurable_lunar',
      dateStr: officialOverrides.eid_al_fitr,
      deliveryWindow: 'morning',
      titleEn: 'Eid Mubarak! 🌙',
      bodyEn: 'Wishing you and your loved ones a beautiful celebration filled with peace, generosity and happiness.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 12,
    });
  }
  if (officialOverrides.eid_al_adha) {
    list.push({
      occasionKey: 'eid_al_adha',
      name: 'Eid al-Adha',
      category: 'religious',
      region,
      dateType: 'configurable_lunar',
      dateStr: officialOverrides.eid_al_adha,
      deliveryWindow: 'morning',
      titleEn: 'Eid al-Adha Mubarak! 🌙',
      bodyEn: 'May this blessed occasion bring warmth, gratitude and peace to you and your loved ones.',
      deepLink: '/dashboard',
      attribution: 'Sparkle Design Studio',
      license: 'Sparkle First-Party Asset',
      priority: 12,
    });
  }

  return list.filter((o) => o.region === 'GLOBAL' || o.region === region);
}
