import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectCurrency, findHeaderRow, normalizeAmount, normalizeDate } from '../src/lib/statementUtils';

describe('normalizeAmount', () => {
  test('KRW: 콤마/원/공백 제거 후 정수로 반올림', () => {
    assert.equal(normalizeAmount('14,900원'), 14900);
    assert.equal(normalizeAmount(' 7,890 '), 7890);
    assert.equal(normalizeAmount(14900.4), 14900);
    assert.equal(normalizeAmount('1,234.6', 'KRW'), 1235);
  });

  test('회귀: USD 는 센트를 보존한다 ($9.99 가 10 이 되던 버그)', () => {
    assert.equal(normalizeAmount('$9.99', 'USD'), 9.99);
    assert.equal(normalizeAmount('USD 4.00', 'USD'), 4);
    assert.equal(normalizeAmount(9.99, 'USD'), 9.99);
    assert.equal(normalizeAmount('1,234.567', 'USD'), 1234.57);
  });

  test('마이너스 부호는 유지한다 (취소건 필터링용)', () => {
    assert.equal(normalizeAmount('-13,500'), -13500);
    assert.equal(normalizeAmount('-$4.00', 'USD'), -4);
  });

  test('빈 값/숫자가 아닌 값은 0', () => {
    assert.equal(normalizeAmount(''), 0);
    assert.equal(normalizeAmount(null), 0);
    assert.equal(normalizeAmount(undefined), 0);
    assert.equal(normalizeAmount('abc'), 0);
    assert.equal(normalizeAmount('-'), 0);
  });
});

describe('detectCurrency', () => {
  test('$ 또는 USD 표기가 있으면 USD', () => {
    assert.equal(detectCurrency('GITHUB', '$4.00'), 'USD');
    assert.equal(detectCurrency('GITHUB USD', '4.00'), 'USD');
    assert.equal(detectCurrency('GITHUB (usd)', '4.00'), 'USD');
    assert.equal(detectCurrency('GITHUB', 'USD 4.00'), 'USD');
  });

  test('그 외는 KRW', () => {
    assert.equal(detectCurrency('넷플릭스', '13500'), 'KRW');
    assert.equal(detectCurrency('NETFLIX', '13,500원'), 'KRW');
  });

  test('다른 영단어 안에 usd 가 우연히 들어 있어도 USD 로 보지 않는다', () => {
    assert.equal(detectCurrency('MUSDAN CAFE', '5000'), 'KRW');
    assert.equal(detectCurrency('AUSDA', '5000'), 'KRW');
  });
});

describe('normalizeDate', () => {
  test('YYYY-MM-DD / YYYY.MM.DD / YYYY/M/D 형식을 정규화한다', () => {
    assert.equal(normalizeDate('2026-11-05'), '2026-11-05');
    assert.equal(normalizeDate('2026.11.05'), '2026-11-05');
    assert.equal(normalizeDate('2026/1/5'), '2026-01-05');
  });

  test('뒤에 시간이 붙어도 날짜만 추출한다', () => {
    assert.equal(normalizeDate('2026-11-05 10:20:30'), '2026-11-05');
    assert.equal(normalizeDate('2026.11.05 오후 3:20'), '2026-11-05');
  });

  test('엑셀 날짜 시리얼 넘버를 변환한다 (46347 -> 2026-11-21)', () => {
    assert.equal(normalizeDate(46347), '2026-11-21');
  });

  test('날짜가 아닌 값은 null', () => {
    assert.equal(normalizeDate(''), null);
    assert.equal(normalizeDate(null), null);
    assert.equal(normalizeDate('합계'), null);
    assert.equal(normalizeDate(5), null);
  });
});

describe('findHeaderRow', () => {
  test('상단 요약 행을 건너뛰고 헤더 행과 컬럼 위치를 찾는다', () => {
    const rows = [
      ['OO카드 이용내역'],
      ['조회기간', '2026-10-01 ~ 2026-11-30'],
      [],
      ['이용일', '이용카드', '가맹점명', '이용금액'],
      ['2026-11-05', '개인', 'NETFLIX', 13500],
    ];
    assert.deepEqual(findHeaderRow(rows), { headerRowIndex: 3, dateCol: 0, merchantCol: 2, amountCol: 3 });
  });

  test('헤더 셀의 공백/대소문자 차이를 무시한다', () => {
    const rows = [[' 승 인 일 ', '이 용 처', 'Amount']];
    assert.deepEqual(findHeaderRow(rows), { headerRowIndex: 0, dateCol: 0, merchantCol: 1, amountCol: 2 });
  });

  test('필수 컬럼이 없으면 null', () => {
    assert.equal(findHeaderRow([['이름', '나이'], ['a', 1]]), null);
    assert.equal(findHeaderRow([]), null);
  });

  test('비어 있거나 undefined 인 행이 섞여 있어도 죽지 않는다', () => {
    const rows = [undefined as unknown as unknown[], [], ['이용일', '가맹점', '금액']];
    assert.equal(findHeaderRow(rows)?.headerRowIndex, 2);
  });
});
