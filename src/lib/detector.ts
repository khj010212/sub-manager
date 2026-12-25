import { addCycleToDate, isLastDayOfMonth } from './date';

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
  billingDay: number; // 원래 결제 일자 (1~31)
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
  /**
   * true 이면 "한 달 간격 등 반복 주기가 확인된 경우"에만 구독으로 탐지한다.
   * 키워드만으로는 구독이 아닌 결제(API 종량제, 놀이공원, 과일 가게 등)와 구분이 안 되는 항목용.
   */
  requiresRecurrence?: boolean;
}

// 위에서부터 먼저 일치하는 규칙이 적용된다. (구체적인 규칙을 포괄적인 규칙보다 위에 둔다)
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
    // 'DISNEY' 단독은 디즈니랜드/디즈니스토어 결제까지 걸리므로 서비스명으로만 한정
    keywords: ['DISNEY PLUS', 'DISNEYPLUS', 'DISNEY+', '디즈니플러스', '디즈니+'],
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
    keywords: ['COUPANG WOW', '쿠팡와우', '쿠팡 와우', '로켓와우', '와우멤버십'],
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
    keywords: ['CHATGPT'],
    serviceName: 'ChatGPT Plus',
    category: 'AI/툴',
    cancelUrl: 'https://chatgpt.com/#settings/Subscription',
  },
  {
    // 'OPENAI' 는 API 종량제 결제로도 찍힌다. 월 구독처럼 반복될 때만 ChatGPT Plus 로 본다.
    keywords: ['OPENAI'],
    serviceName: 'ChatGPT Plus',
    category: 'AI/툴',
    cancelUrl: 'https://chatgpt.com/#settings/Subscription',
    requiresRecurrence: true,
  },
  {
    keywords: ['CLAUDE.AI', 'CLAUDE AI'],
    serviceName: 'Claude Pro',
    category: 'AI/툴',
    cancelUrl: 'https://claude.ai/settings/billing',
  },
  {
    // 'ANTHROPIC' 도 API 종량제 결제로 찍히므로 반복될 때만 구독으로 본다.
    keywords: ['ANTHROPIC'],
    serviceName: 'Claude Pro',
    category: 'AI/툴',
    cancelUrl: 'https://claude.ai/settings/billing',
    requiresRecurrence: true,
  },
  {
    keywords: ['NOTION', '노션'],
    serviceName: 'Notion',
    category: 'AI/툴',
    requiresRecurrence: true,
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
    // '멜론'/'MELON' 은 과일 가게 등과 겹친다.
    keywords: ['MELON', '멜론'],
    serviceName: '멜론',
    category: '음악',
    requiresRecurrence: true,
  },
  {
    keywords: ['APPLE.COM/BILL', 'ICLOUD'],
    serviceName: 'Apple / iCloud+',
    category: '기타',
  },
];

// 요금 인상, 환율 변동 등으로 금액이 조금 달라져도 같은 구독으로 묶는 허용 오차 (최근 금액 대비 비율)
const AMOUNT_TOLERANCE = 0.2;

interface NormalizedMerchant {
  serviceName: string;
  category: string;
  cancelUrl?: string;
  isKnown: boolean;
  requiresRecurrence: boolean;
}

function normalizeMerchant(raw: string): NormalizedMerchant {
  const upper = raw.toUpperCase().replace(/\s+/g, ' ').trim();

  for (const rule of KNOWN_SERVICES) {
    if (rule.keywords.some((kw) => upper.includes(kw.toUpperCase()))) {
      return {
        serviceName: rule.serviceName,
        category: rule.category,
        cancelUrl: rule.cancelUrl,
        isKnown: true,
        requiresRecurrence: rule.requiresRecurrence ?? false,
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
    requiresRecurrence: false,
  };
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return Math.round(Math.abs(b - a) / (1000 * 60 * 60 * 24));
}

function isWithinTolerance(a: number, b: number): boolean {
  return Math.abs(a - b) / Math.max(a, b) <= AMOUNT_TOLERANCE;
}

/**
 * 결제 이력에서 원래 결제 일자를 추정한다.
 * 최근 결제가 그 달의 말일이면 보정된 날짜일 수 있으므로(1/31 → 2/28) 이력 중 가장 큰 일자를 쓴다.
 * 말일이 아니면 보정이 일어나지 않은 것이므로 최근 결제의 일자를 그대로 쓴다.
 */
function inferBillingDay(dates: string[]): number {
  const dayOf = (date: string) => Number(date.slice(8, 10));
  const latest = dates[dates.length - 1];
  return isLastDayOfMonth(latest) ? Math.max(...dates.map(dayOf)) : dayOf(latest);
}

interface Cluster {
  normalized: NormalizedMerchant;
  rawMerchant: string;
  currency: string;
  paymentMethod?: string;
  latestAmount: number;
  dates: string[]; // 오름차순
}

interface PreparedTransaction {
  normalized: NormalizedMerchant;
  rawName: string;
  date: string;
  amount: number;
  currency: string;
  paymentMethod?: string;
  order: number;
}

export function detectSubscriptions(transactions: RawTransaction[]): DetectedSubscription[] {
  // 1. 유효한 거래만 정규화한다. 금액이 0 이하(취소/환불)인 거래는 결제로 보지 않는다.
  const prepared: PreparedTransaction[] = [];
  transactions.forEach((tx, order) => {
    const rawName = (tx.merchant || tx.merchantName || tx.description || '').trim();
    const date = (tx.date || tx.transactionDate || '').slice(0, 10);
    const amount = Number(tx.amount) || 0;

    if (!rawName || !date || amount <= 0) return;

    prepared.push({
      normalized: normalizeMerchant(rawName),
      rawName,
      date,
      amount,
      currency: (tx.currency || 'KRW').toUpperCase(),
      paymentMethod: tx.paymentMethod || tx.cardName,
      order,
    });
  });

  // 2. 날짜 순으로 처리해야 "가장 최근 금액" 기준으로 금액 변동을 따라갈 수 있다.
  prepared.sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));

  // 3. 서비스명+통화 단위로 묶고, 그 안에서 금액이 비슷한 거래끼리 클러스터로 묶는다.
  //    (금액이 크게 다르면 다른 요금제로 보고 별도 항목으로 둔다. 예: 개인 10,900원 / 패밀리 16,350원)
  const clustersByService = new Map<string, Cluster[]>();

  for (const tx of prepared) {
    // requiresRecurrence 여부도 키에 넣는다. 같은 서비스명이라도 구독 결제(CHATGPT)와
    // 종량제 결제(OPENAI API)는 금액이 우연히 비슷해도 한 묶음으로 합치지 않기 위해서다.
    const key = `${tx.normalized.serviceName}::${tx.currency}::${tx.normalized.requiresRecurrence ? 'r' : 'n'}`;
    const clusters = clustersByService.get(key) ?? [];

    let best: Cluster | undefined;
    let bestDiff = Infinity;
    for (const cluster of clusters) {
      if (!isWithinTolerance(tx.amount, cluster.latestAmount)) continue;
      const diff = Math.abs(tx.amount - cluster.latestAmount);
      if (diff < bestDiff) {
        best = cluster;
        bestDiff = diff;
      }
    }

    if (best) {
      if (!best.dates.includes(tx.date)) {
        best.dates.push(tx.date);
        best.latestAmount = tx.amount; // 항상 가장 최근 결제 금액을 사용
        best.rawMerchant = tx.rawName;
        best.paymentMethod = tx.paymentMethod ?? best.paymentMethod;
      }
    } else {
      clusters.push({
        normalized: tx.normalized,
        rawMerchant: tx.rawName,
        currency: tx.currency,
        paymentMethod: tx.paymentMethod,
        latestAmount: tx.amount,
        dates: [tx.date],
      });
      clustersByService.set(key, clusters);
    }
  }

  // 4. 클러스터별로 결제 주기를 판정한다.
  const results: DetectedSubscription[] = [];
  let idx = 0;

  for (const clusters of clustersByService.values()) {
    for (const cluster of clusters) {
      const dates = cluster.dates;
      const count = dates.length;
      const latestDate = dates[count - 1];

      let billingCycle: 'MONTHLY' | 'YEARLY' = 'MONTHLY';
      let isRecurring = false;

      if (count >= 2) {
        const gap = daysBetween(dates[count - 2], latestDate);
        if (gap >= 25 && gap <= 35) {
          // 모르는 가맹점은 우연히 31일 간격으로 2번 결제된 일상 지출과 구분이 안 되므로,
          // 최근 3회가 연속으로 한 달 간격일 때만 월 구독으로 본다.
          const confirmedMonthly =
            cluster.normalized.isKnown ||
            (count >= 3 && (() => { const g = daysBetween(dates[count - 3], dates[count - 2]); return g >= 25 && g <= 35; })());
          billingCycle = 'MONTHLY';
          isRecurring = confirmedMonthly;
        } else if (gap >= 350 && gap <= 380) {
          billingCycle = 'YEARLY';
          isRecurring = true;
        }
      }

      let isSubscription = isRecurring;
      let confidence: 'HIGH' | 'MEDIUM' = isRecurring ? 'HIGH' : 'MEDIUM';

      // 1개월 치 명세서만 업로드했더라도, 구독이 확실한 서비스면 "추정"으로 탐지
      if (!isSubscription && cluster.normalized.isKnown && !cluster.normalized.requiresRecurrence) {
        isSubscription = true;
        confidence = 'MEDIUM';
      }

      if (!isSubscription) continue;

      const billingDay = inferBillingDay(dates);

      results.push({
        id: `detected-${idx++}`,
        serviceName: cluster.normalized.serviceName,
        rawMerchant: cluster.rawMerchant,
        category: cluster.normalized.category,
        amount: cluster.latestAmount,
        currency: cluster.currency,
        billingCycle,
        lastBillingDate: latestDate,
        nextBillingDate: addCycleToDate(latestDate, billingCycle, billingDay),
        billingDay,
        paymentMethod: cluster.paymentMethod,
        cancelUrl: cluster.normalized.cancelUrl,
        confidence,
        occurrenceCount: count,
      });
    }
  }

  return results.sort((a, b) => b.amount - a.amount);
}
