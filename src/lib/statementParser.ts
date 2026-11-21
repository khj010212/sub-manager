import * as XLSX from 'xlsx';
import { RawTransaction, detectSubscriptions, DetectedSubscription } from './detector';

// 카드사별 다양한 헤더 키워드 매핑
const DATE_KEYWORDS = ['이용일', '승인일', '거래일', '결제일', 'date'];
const MERCHANT_KEYWORDS = ['가맹점', '이용처', '사용처', '상호', 'merchant'];
const AMOUNT_KEYWORDS = ['이용금액', '승인금액', '결제금액', '원금', '금액', 'amount'];

/**
 * 업로드된 카드 명세서 파일을 파싱해 구독 후보 목록을 반환합니다.
 */
export async function parseStatementFile(file: File): Promise<{
  transactions: RawTransaction[];
  detected: DetectedSubscription[];
}> {
  const buffer = await file.arrayBuffer();
  let workbook: XLSX.WorkBook;

  // CSV 파일의 경우 UTF-8 시도 후 실패 시 국내 카드사 기본 인코딩인 EUC-KR로 디코딩
  if (file.name.toLowerCase().endsWith('.csv')) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      text = new TextDecoder('euc-kr').decode(buffer);
    }
    workbook = XLSX.read(text, { type: 'string' });
  } else {
    workbook = XLSX.read(buffer, { type: 'array' });
  }

  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });

  // 1. 상단 요약/안내 행을 건너뛰고 실제 테이블 헤더 행 위치 탐색
  const headerInfo = findHeaderRow(rows);
  if (!headerInfo) {
    throw new Error('명세서에서 [이용일, 가맹점명, 이용금액] 컬럼을 찾을 수 없습니다.');
  }

  const { headerRowIndex, dateCol, merchantCol, amountCol } = headerInfo;
  const transactions: RawTransaction[] = [];

  // 2. 데이터 행 순회 및 정규화
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    const rawDate = row[dateCol];
    const rawMerchant = String(row[merchantCol] ?? '').trim();
    const rawAmount = row[amountCol];

    const date = normalizeDate(rawDate);
    const amount = normalizeAmount(rawAmount);

    // 유효한 날짜, 가맹점명, 0원 초과 결제 내역만 수집 (취소 내역 제외)
    if (date && rawMerchant && amount > 0) {
      transactions.push({
        date,
        merchant: rawMerchant,
        amount,
        currency: detectCurrency(rawMerchant, String(rawAmount)),
      });
    }
  }

  // 3. 정기결제 탐지 엔진 실행
  const detected = detectSubscriptions(transactions);

  return { transactions, detected };
}

function findHeaderRow(rows: unknown[][]) {
  const maxScan = Math.min(rows.length, 25);

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r].map((cell) => String(cell ?? '').replace(/\s+/g, '').toLowerCase());

    const dateCol = row.findIndex((cell) => DATE_KEYWORDS.some((k) => cell.includes(k)));
    const merchantCol = row.findIndex((cell) => MERCHANT_KEYWORDS.some((k) => cell.includes(k)));
    const amountCol = row.findIndex((cell) => AMOUNT_KEYWORDS.some((k) => cell.includes(k)));

    if (dateCol !== -1 && merchantCol !== -1 && amountCol !== -1) {
      return { headerRowIndex: r, dateCol, merchantCol, amountCol };
    }
  }
  return null;
}

function normalizeDate(value: unknown): string | null {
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

function normalizeAmount(value: unknown): number {
  if (typeof value === 'number') return Math.round(value);
  if (!value) return 0;

  // 콤마, '원', 공백 제거 후 숫자 변환 (마이너스 부호는 유지해 취소건 필터링)
  const cleaned = String(value).replace(/[^0-9.-]/g, '');
  const parsed = parseFloat(cleaned);
  return Number.isNaN(parsed) ? 0 : Math.round(parsed);
}

function detectCurrency(merchant: string, rawAmount: string): 'KRW' | 'USD' {
  if (/usd|\$/i.test(merchant) || /usd|\$/i.test(rawAmount)) {
    return 'USD';
  }
  return 'KRW';
}