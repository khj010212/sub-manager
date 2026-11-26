// 카드 명세서 파싱에 쓰이는 순수 헬퍼. (xlsx 의존성이 없어 단위 테스트가 가능합니다.)

// 카드사별 다양한 헤더 키워드 매핑
const DATE_KEYWORDS = ['이용일', '승인일', '거래일', '결제일', 'date'];
const MERCHANT_KEYWORDS = ['가맹점', '이용처', '사용처', '상호', 'merchant'];
const AMOUNT_KEYWORDS = ['이용금액', '승인금액', '결제금액', '원금', '금액', 'amount'];

export interface HeaderInfo {
  headerRowIndex: number;
  dateCol: number;
  merchantCol: number;
  amountCol: number;
}

/** 상단 요약/안내 행을 건너뛰고 실제 테이블 헤더 행 위치를 찾는다. */
export function findHeaderRow(rows: unknown[][]): HeaderInfo | null {
  const maxScan = Math.min(rows.length, 25);

  for (let r = 0; r < maxScan; r++) {
    const row = (rows[r] ?? []).map((cell) => String(cell ?? '').replace(/\s+/g, '').toLowerCase());

    const dateCol = row.findIndex((cell) => DATE_KEYWORDS.some((k) => cell.includes(k)));
    const merchantCol = row.findIndex((cell) => MERCHANT_KEYWORDS.some((k) => cell.includes(k)));
    const amountCol = row.findIndex((cell) => AMOUNT_KEYWORDS.some((k) => cell.includes(k)));

    if (dateCol !== -1 && merchantCol !== -1 && amountCol !== -1) {
      return { headerRowIndex: r, dateCol, merchantCol, amountCol };
    }
  }
  return null;
}

export function normalizeDate(value: unknown): string | null {
  if (!value) return null;

  // 엑셀 날짜 시리얼 넘버 처리 (예: 46347 -> 2026-11-21)
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const utcDays = Math.floor(value - 25569);
    const date = new Date(utcDays * 86400 * 1000);
    return date.toISOString().split('T')[0];
  }

  const str = String(value).trim();
  // YYYY.MM.DD, YYYY/MM/DD, YYYY-MM-DD 추출 (뒤에 시간 문자열이 붙어도 날짜만 추출)
  const match = str.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (match) {
    const [, y, m, d] = match;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  return null;
}

/**
 * 금액 문자열/숫자를 숫자로 변환합니다. 마이너스 부호는 유지해 취소건을 걸러낼 수 있게 합니다.
 * KRW는 원 단위로 반올림하고, 외화는 센트(소수 둘째 자리)까지 보존합니다.
 * (과거에는 모든 통화를 정수로 반올림해 $9.99 가 10 이 되었습니다.)
 */
export function normalizeAmount(value: unknown, currency: string = 'KRW'): number {
  const round = (n: number) => (currency === 'KRW' ? Math.round(n) : Math.round(n * 100) / 100);

  if (typeof value === 'number') return round(value);
  if (!value) return 0;

  // 콤마, '원', '$', 공백 등 숫자/부호/소수점 이외 문자 제거
  const cleaned = String(value).replace(/[^0-9.-]/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isNaN(parsed) ? 0 : round(parsed);
}

/** 가맹점명이나 금액 문자열에 USD / $ 표기가 있으면 USD, 아니면 KRW */
export function detectCurrency(merchant: string, rawAmount: string): 'KRW' | 'USD' {
  // 'usd'는 단어 경계에서만 인식한다. (다른 영단어 안에 우연히 포함된 경우 오탐 방지)
  const usdWord = /(^|[^a-z])usd([^a-z]|$)/i;
  if (usdWord.test(merchant) || usdWord.test(rawAmount) || merchant.includes('$') || rawAmount.includes('$')) {
    return 'USD';
  }
  return 'KRW';
}
