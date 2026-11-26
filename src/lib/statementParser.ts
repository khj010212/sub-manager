import * as XLSX from 'xlsx';
import { RawTransaction, detectSubscriptions, DetectedSubscription } from './detector';
import { detectCurrency, findHeaderRow, normalizeAmount, normalizeDate } from './statementUtils';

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
  // SheetJS 는 CSV 의 "$4.00" 을 숫자 4 로 바꿔 버려 통화 기호가 사라진다.
  // 셀에 표시되는 문자열(raw:false)을 따로 읽어 통화 판별에만 사용한다.
  const displayRows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '', raw: false });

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

    const displayAmount = displayRows[i]?.[amountCol];
    const currency = detectCurrency(rawMerchant, `${String(rawAmount)} ${String(displayAmount ?? '')}`);
    const date = normalizeDate(rawDate);
    const amount = normalizeAmount(rawAmount, currency);

    // 유효한 날짜, 가맹점명, 0원 초과 결제 내역만 수집 (취소 내역 제외)
    if (date && rawMerchant && amount > 0) {
      transactions.push({ date, merchant: rawMerchant, amount, currency });
    }
  }

  // 3. 정기결제 탐지 엔진 실행
  const detected = detectSubscriptions(transactions);

  return { transactions, detected };
}
