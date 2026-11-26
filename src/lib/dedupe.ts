export interface SubscriptionIdentity {
  serviceName: string;
  currency?: string | null;
  billingCycle: string;
}

// 대소문자, 공백, 특수문자 차이를 무시하고 비교하기 위한 정규화. 한글/영문/숫자만 남긴다.
// 예: "YouTube Premium" == "youtube-premium", "쿠팡 와우" == "쿠팡와우"
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** 같은 구독으로 볼 수 있는지 판별하기 위한 키: 서비스명 + 통화 + 결제 주기 */
export function subscriptionKey(sub: SubscriptionIdentity): string {
  return [normalizeName(sub.serviceName), (sub.currency || 'KRW').toUpperCase(), sub.billingCycle].join('::');
}

/** 이미 등록된 구독 목록에 같은 구독이 있는지 확인합니다. (가져오기 중복 저장 방지용) */
export function isAlreadyRegistered(
  candidate: SubscriptionIdentity,
  existing: SubscriptionIdentity[]
): boolean {
  const key = subscriptionKey(candidate);
  if (key.startsWith('::')) return false; // 이름이 비어 있으면 비교하지 않는다
  return existing.some((item) => subscriptionKey(item) === key);
}
