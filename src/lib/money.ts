import type { BillingCycle } from './date';

export interface Money {
  amount: number;
  currency: string;
}

const SYMBOLS: Record<string, string> = { USD: '$', EUR: '€', JPY: '¥', GBP: '£' };
const ZERO_DECIMAL = new Set(['KRW', 'JPY']);

function normalizeCurrency(currency: string | null | undefined): string {
  return (currency || 'KRW').toUpperCase();
}

function roundFor(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency) ? Math.round(amount) : Math.round(amount * 100) / 100;
}

/**
 * 금액을 통화에 맞게 표시합니다. 서버/브라우저 로케일에 따라 달라지지 않도록 직접 포맷합니다.
 *  KRW -> "14,900원", USD -> "$9.99", 그 외 -> "12.50 CHF"
 */
export function formatMoney(amount: number, currency?: string | null): string {
  const cur = normalizeCurrency(currency);
  const value = roundFor(amount, cur);

  if (cur === 'KRW') return `${value.toLocaleString('en-US')}원`;

  const fractionDigits = ZERO_DECIMAL.has(cur) ? 0 : 2;
  const text = value.toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
  const symbol = SYMBOLS[cur];
  return symbol ? `${symbol}${text}` : `${text} ${cur}`;
}

/** 월 환산 금액. 연간 결제는 12로 나누고 통화에 맞는 단위로 반올림합니다. */
export function monthlyEquivalent(amount: number, cycle: BillingCycle, currency?: string | null): number {
  const cur = normalizeCurrency(currency);
  return roundFor(cycle === 'YEARLY' ? amount / 12 : amount, cur);
}

/** 통화별 합계. 서로 다른 통화는 환율 없이 합칠 수 없으므로 통화 단위로 따로 집계합니다. */
export function sumByCurrency(items: Money[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const item of items) {
    const cur = normalizeCurrency(item.currency);
    totals[cur] = roundFor((totals[cur] ?? 0) + item.amount, cur);
  }
  return totals;
}

/** 통화별 합계를 한 줄로 표시합니다. KRW를 먼저, 나머지는 통화 코드 순. 비어 있으면 0원. */
export function formatTotals(totals: Record<string, number>): string {
  const currencies = Object.keys(totals).sort((a, b) => {
    if (a === 'KRW') return -1;
    if (b === 'KRW') return 1;
    return a.localeCompare(b);
  });
  if (currencies.length === 0) return formatMoney(0, 'KRW');
  return currencies.map((cur) => formatMoney(totals[cur], cur)).join(' + ');
}

export function isKRW(currency?: string | null): boolean {
  return normalizeCurrency(currency) === 'KRW';
}
