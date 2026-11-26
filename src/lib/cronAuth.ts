import { timingSafeEqual } from 'node:crypto';

// 상수 시간 비교 (타이밍 공격 방지). 길이가 다르면 바로 false
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * 크론 요청의 Authorization 헤더가 `Bearer <CRON_SECRET>`과 일치하는지 검사합니다.
 *
 * secret이 비어 있으면 항상 false입니다. (과거에는 `Bearer ${undefined}` 비교 때문에
 * "Bearer undefined" 헤더로 누구나 통과할 수 있었습니다.)
 */
export function isAuthorizedCronRequest(
  authHeader: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  return safeEqual(authHeader ?? '', `Bearer ${secret}`);
}
