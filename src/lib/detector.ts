export interface RawTransaction {
  date?: string;
  transactionDate?: string;
  merchant?: string;
  merchantName?: string;
  description?: string;
  amount: number;
  currency?: string;
  paymentMethod?: string;
  cardName?: string;
}

export interface DetectedSubscription {
  id: string;
  serviceName: string;
  rawMerchant: string;
  category: string;
  amount: number;
  currency: string;
  billingCycle: 'MONTHLY' | 'YEARLY';
  nextBillingDate: string;
  lastBillingDate: string;
  paymentMethod?: string;
  cancelUrl?: string;
  confidence: 'HIGH' | 'MEDIUM';
  occurrenceCount: number;
}

interface KnownServiceRule {
  keywords: string[];
  serviceName: string;
  category: string;
  cancelUrl?: string;
}

const KNOWN_SERVICES: KnownServiceRule[] = [
  {
    keywords: ['YOUTUBE', '유튜브', 'GOOGLE*YOUTUBE'],
    serviceName: 'YouTube Premium',
    category: 'OTT',
    cancelUrl: 'https://www.youtube.com/paid_memberships',
  },
  {
    keywords: ['NETFLIX', '넷플릭스'],
    serviceName: 'Netflix',
    category: 'OTT',
    cancelUrl: 'https://www.netflix.com/cancelplan',
  },
  {
    keywords: ['DISNEY', '디즈니플러스', '디즈니+'],
    serviceName: 'Disney+',
    category: 'OTT',
  },
  {
    keywords: ['TVING', '티빙'],
    serviceName: 'TVING',
    category: 'OTT',
  },
  {
    keywords: ['WAVVE', '웨이브'],
    serviceName: 'Wavve',
    category: 'OTT',
  },
  {
    keywords: ['COUPANG WOW', '쿠팡와우', '쿠팡 와우', '로켓와우'],
    serviceName: '쿠팡 와우',
    category: '쇼핑',
    cancelUrl: 'https://mc.coupang.com/ssr/desktop/member/wow',
  },
  {
    keywords: ['네이버플러스', 'NAVER PLUS', '네이버페이 멤버십'],
    serviceName: '네이버플러스 멤버십',
    category: '쇼핑',
    cancelUrl: 'https://nid.naver.com/membership/my',
  },
  {
    keywords: ['OPENAI', 'CHATGPT'],
    serviceName: 'ChatGPT Plus',
    category: 'AI/툴',
    cancelUrl: 'https://chatgpt.com/#settings/Subscription',
  },
  {
    keywords: ['ANTHROPIC', 'CLAUDE'],
    serviceName: 'Claude Pro',
    category: 'AI/툴',
    cancelUrl: 'https://claude.ai/settings/billing',
  },
  {
    keywords: ['NOTION', '노션'],
    serviceName: 'Notion',
    category: 'AI/툴',
  },
  {
    keywords: ['ADOBE', '어도비'],
    serviceName: 'Adobe Creative Cloud',
    category: 'AI/툴',
  },
  {
    keywords: ['SPOTIFY', '스포티파이'],
    serviceName: 'Spotify',
    category: '음악',
    cancelUrl: 'https://www.spotify.com/account/overview/',
  },
  {
    keywords: ['MELON', '멜론'],
    serviceName: '멜론',
    category: '음악',
  },
  {
    keywords: ['APPLE.COM/BILL', 'ICLOUD'],
    serviceName: 'Apple / iCloud+',
    category: '기타',
  },
];

function normalizeMerchant(raw: string): {
  serviceName: string;
  category: string;
  cancelUrl?: string;
  isKnown: boolean;
} {
  const upper = raw.toUpperCase().replace(/\s+/g, ' ').trim();

  for (const rule of KNOWN_SERVICES) {
    if (rule.keywords.some((kw) => upper.includes(kw.toUpperCase()))) {
      return {
        serviceName: rule.serviceName,
        category: rule.category,
        cancelUrl: rule.cancelUrl,
        isKnown: true,
      };
    }
  }

  const cleaned = raw
    .replace(/\(주\)|주식회사/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    serviceName: cleaned || raw,
    category: '기타',
    isKnown: false,
  };
}

function addCycleToDate(dateStr: string, cycle: 'MONTHLY' | 'YEARLY'): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;

  const next =
    cycle === 'YEARLY'
      ? new Date(Date.UTC(y + 1, m - 1, d))
      : new Date(Date.UTC(y, m, d));

  return next.toISOString().split('T')[0];
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return Math.round(Math.abs(b - a) / (1000 * 60 * 60 * 24));
}

export function detectSubscriptions(transactions: RawTransaction[]): DetectedSubscription[] {
  const groups = new Map<
    string,
    {
      normalized: ReturnType<typeof normalizeMerchant>;
      rawMerchant: string;
      amount: number;
      currency: string;
      paymentMethod?: string;
      dates: string[];
    }
  >();

  for (const tx of transactions) {
    const rawName = (tx.merchant || tx.merchantName || tx.description || '').trim();
    const dateStr = (tx.date || tx.transactionDate || '').slice(0, 10);
    const amount = Math.abs(Number(tx.amount) || 0);

    if (!rawName || !dateStr || amount <= 0) continue;

    const normalized = normalizeMerchant(rawName);
    const key = `${normalized.serviceName}::${Math.round(amount)}`;

    const existing = groups.get(key);
    if (existing) {
      if (!existing.dates.includes(dateStr)) {
        existing.dates.push(dateStr);
      }
    } else {
      groups.set(key, {
        normalized,
        rawMerchant: rawName,
        amount,
        currency: tx.currency || 'KRW',
        paymentMethod: tx.paymentMethod || tx.cardName,
        dates: [dateStr],
      });
    }
  }

  const results: DetectedSubscription[] = [];
  let idx = 0;

  for (const [, group] of groups.entries()) {
    const sortedDates = [...group.dates].sort();
    const count = sortedDates.length;
    const latestDate = sortedDates[count - 1];

    let billingCycle: 'MONTHLY' | 'YEARLY' = 'MONTHLY';
    let isSubscription = false;
    let confidence: 'HIGH' | 'MEDIUM' = 'MEDIUM';

    if (count >= 2) {
      const gap = daysBetween(sortedDates[count - 2], latestDate);
      if (gap >= 25 && gap <= 35) {
        billingCycle = 'MONTHLY';
        isSubscription = true;
        confidence = 'HIGH';
      } else if (gap >= 350 && gap <= 380) {
        billingCycle = 'YEARLY';
        isSubscription = true;
        confidence = 'HIGH';
      }
    }

    // 1개월 치 명세서만 업로드했더라도 알려진 구독 서비스면 탐지
    if (!isSubscription && group.normalized.isKnown) {
      isSubscription = true;
      confidence = count >= 2 ? 'HIGH' : 'MEDIUM';
    }

    if (!isSubscription) continue;

    results.push({
      id: `detected-${idx++}`,
      serviceName: group.normalized.serviceName,
      rawMerchant: group.rawMerchant,
      category: group.normalized.category,
      amount: group.amount,
      currency: group.currency,
      billingCycle,
      lastBillingDate: latestDate,
      nextBillingDate: addCycleToDate(latestDate, billingCycle),
      paymentMethod: group.paymentMethod,
      cancelUrl: group.normalized.cancelUrl,
      confidence,
      occurrenceCount: count,
    });
  }

  return results.sort((a, b) => b.amount - a.amount);
}