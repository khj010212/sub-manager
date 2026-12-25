export type BillingCycle = 'MONTHLY' | 'YEARLY';

const MS_PER_DAY = 86400 * 1000;
const MAX_ROLLOVER_STEPS = 1200; // 100년치: 비정상 입력으로 인한 무한 루프 방지

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// 연도를 4자리로 패딩해야 'YYYY-MM-DD' 문자열 비교(사전식)가 날짜 순서와 일치한다.
function formatYmd(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

function parseYmd(dateStr: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return [y, m, d];
}

// m은 1~12. 해당 월의 마지막 날짜를 반환
// (Date.UTC는 0~99년을 1900년대로 해석하므로 직접 계산한다)
function daysInMonth(y: number, m: number): number {
  if (m === 2) {
    const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return isLeap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

/**
 * 한국 시간(KST, UTC+9) 기준 YYYY-MM-DD 반환.
 * 서버(크론)와 브라우저가 같은 "오늘"을 보도록 항상 이 함수를 사용합니다.
 * (new Date().toISOString()은 UTC 기준이라 KST 00~09시에 하루 전 날짜가 나옵니다.)
 */
export function getKSTDateString(offsetDays = 0): string {
  const kstMs = Date.now() + 9 * 60 * 60 * 1000 + offsetDays * MS_PER_DAY;
  return new Date(kstMs).toISOString().split('T')[0];
}

/**
 * dateStr에 months개월을 더합니다.
 * 대상 월에 해당 일자가 없으면 말일로 보정합니다. (예: 1/31 + 1개월 = 2/28)
 * anchorDay를 주면 원래 결제 일자를 기준으로 계산해 보정 후에도 일자가 밀리지 않게 합니다.
 */
export function addMonths(dateStr: string, months: number, anchorDay?: number): string {
  const parsed = parseYmd(dateStr);
  if (!parsed) return dateStr;

  const [y, m, d] = parsed;
  const totalMonths = y * 12 + (m - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const day = Math.min(anchorDay ?? d, daysInMonth(targetYear, targetMonth));

  return formatYmd(targetYear, targetMonth, day);
}

export function addCycleToDate(dateStr: string, cycle: BillingCycle, billingDay?: number): string {
  return addMonths(dateStr, cycle === 'YEARLY' ? 12 : 1, billingDay);
}

/** dateStr이 그 달의 마지막 날인지 여부 */
export function isLastDayOfMonth(dateStr: string): boolean {
  const parsed = parseYmd(dateStr);
  return parsed !== null && parsed[2] === daysInMonth(parsed[0], parsed[1]);
}

/**
 * 원래 결제 일자(1~31)를 결정합니다.
 * 저장된 billingDay가 유효하면 그 값을, 없으면(컬럼 추가 전 데이터) dateStr의 일자를 씁니다.
 */
export function resolveBillingDay(dateStr: string, billingDay?: number | null): number | undefined {
  if (billingDay != null && Number.isInteger(billingDay) && billingDay >= 1 && billingDay <= 31) {
    return billingDay;
  }
  return parseYmd(dateStr)?.[2];
}

/**
 * 결제일이 이미 지났다면 주기에 맞춰 오늘 이후의 가장 가까운 결제일로 이월합니다.
 * dateStr은 이미 말일로 보정된 날짜(2/28)일 수 있으므로, 원래 결제 일자를 billingDay로 받아
 * 보정된 일자가 굳지 않게 합니다. (예: 31일 결제 → 2/28 → 3/31)
 */
export function rollOverPastDate(
  dateStr: string,
  cycle: BillingCycle,
  todayStr: string,
  billingDay?: number | null
): string {
  const anchorDay = resolveBillingDay(dateStr, billingDay);
  if (!parseYmd(dateStr)) return dateStr;

  const step = cycle === 'YEARLY' ? 12 : 1;

  let current = dateStr;
  for (let n = 1; current < todayStr && n <= MAX_ROLLOVER_STEPS; n++) {
    current = addMonths(dateStr, n * step, anchorDay);
  }
  return current;
}

/**
 * 오늘(KST)부터 dateStr까지 남은 일수. 오늘이면 0, 지났으면 음수.
 * 브라우저 타임존과 무관하게 계산합니다.
 */
export function daysUntil(dateStr: string, todayStr: string = getKSTDateString()): number {
  const target = parseYmd(dateStr);
  const today = parseYmd(todayStr);
  if (!target || !today) return NaN;

  const targetMs = Date.UTC(target[0], target[1] - 1, target[2]);
  const todayMs = Date.UTC(today[0], today[1] - 1, today[2]);
  return Math.round((targetMs - todayMs) / MS_PER_DAY);
}
