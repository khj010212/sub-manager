import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, formatTotals, isKRW, monthlyEquivalent, sumByCurrency } from '../src/lib/money';

describe('formatMoney', () => {
  test('KRW 는 천 단위 콤마 + 원', () => {
    assert.equal(formatMoney(14900, 'KRW'), '14,900원');
    assert.equal(formatMoney(0, 'KRW'), '0원');
    assert.equal(formatMoney(1234567, 'KRW'), '1,234,567원');
  });

  test('통화 미지정/빈 값은 KRW', () => {
    assert.equal(formatMoney(14900), '14,900원');
    assert.equal(formatMoney(14900, null), '14,900원');
    assert.equal(formatMoney(14900, ''), '14,900원');
  });

  test('KRW 는 소수점을 반올림한다', () => {
    assert.equal(formatMoney(7890.4, 'KRW'), '7,890원');
  });

  test('USD 는 $ 와 소수 둘째 자리까지 항상 표시한다', () => {
    assert.equal(formatMoney(9.99, 'USD'), '$9.99');
    assert.equal(formatMoney(4, 'USD'), '$4.00');
    assert.equal(formatMoney(1234.5, 'USD'), '$1,234.50');
  });

  test('통화 코드는 대소문자를 구분하지 않는다', () => {
    assert.equal(formatMoney(9.99, 'usd'), '$9.99');
  });

  test('JPY 는 소수점 없이, 알 수 없는 통화는 코드를 뒤에 붙인다', () => {
    assert.equal(formatMoney(1200, 'JPY'), '¥1,200');
    assert.equal(formatMoney(12.5, 'CHF'), '12.50 CHF');
  });
});

describe('monthlyEquivalent', () => {
  test('월 결제는 그대로', () => {
    assert.equal(monthlyEquivalent(14900, 'MONTHLY', 'KRW'), 14900);
  });

  test('연 결제는 12로 나누고 통화에 맞게 반올림한다', () => {
    assert.equal(monthlyEquivalent(120000, 'YEARLY', 'KRW'), 10000);
    assert.equal(monthlyEquivalent(100000, 'YEARLY', 'KRW'), 8333); // 8333.33 -> 원 단위
    assert.equal(monthlyEquivalent(100, 'YEARLY', 'USD'), 8.33); // 센트 단위 보존
  });
});

describe('sumByCurrency / formatTotals', () => {
  test('통화별로 따로 합산한다 (환율 없이 섞지 않는다)', () => {
    const totals = sumByCurrency([
      { amount: 14900, currency: 'KRW' },
      { amount: 7890, currency: 'KRW' },
      { amount: 9.99, currency: 'USD' },
      { amount: 4, currency: 'USD' },
    ]);
    assert.deepEqual(totals, { KRW: 22790, USD: 13.99 });
  });

  test('부동소수점 오차가 누적되지 않는다 (0.1 + 0.2)', () => {
    assert.deepEqual(
      sumByCurrency([
        { amount: 0.1, currency: 'USD' },
        { amount: 0.2, currency: 'USD' },
      ]),
      { USD: 0.3 }
    );
  });

  test('통화 미지정은 KRW 로 합산', () => {
    assert.deepEqual(sumByCurrency([{ amount: 1000, currency: '' }]), { KRW: 1000 });
  });

  test('formatTotals: KRW 먼저, 나머지는 통화 코드 순', () => {
    assert.equal(formatTotals({ USD: 13.99, KRW: 22790 }), '22,790원 + $13.99');
    assert.equal(formatTotals({ USD: 4, EUR: 5 }), '€5.00 + $4.00');
  });

  test('formatTotals: 비어 있으면 0원', () => {
    assert.equal(formatTotals({}), '0원');
  });
});

describe('isKRW', () => {
  test('KRW 및 미지정', () => {
    assert.equal(isKRW('KRW'), true);
    assert.equal(isKRW('krw'), true);
    assert.equal(isKRW(undefined), true);
    assert.equal(isKRW('USD'), false);
  });
});
