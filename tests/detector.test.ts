import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSubscriptions, type RawTransaction } from '../src/lib/detector';

function tx(date: string, merchant: string, amount: number): RawTransaction {
  return { date, merchant, amount, currency: 'KRW' };
}

describe('detectSubscriptions - 반복 결제 탐지', () => {
  test('알려지지 않은 가맹점도 약 한 달 간격으로 2회 이상이면 월 구독으로 탐지', () => {
    const [sub, ...rest] = detectSubscriptions([
      tx('2026-09-15', 'ACME CLOUD', 5000),
      tx('2026-10-15', 'ACME CLOUD', 5000),
    ]);

    assert.equal(rest.length, 0);
    assert.equal(sub.serviceName, 'ACME CLOUD');
    assert.equal(sub.category, '기타');
    assert.equal(sub.billingCycle, 'MONTHLY');
    assert.equal(sub.confidence, 'HIGH');
    assert.equal(sub.occurrenceCount, 2);
    assert.equal(sub.lastBillingDate, '2026-10-15');
    assert.equal(sub.nextBillingDate, '2026-11-15');
    assert.equal(sub.cancelUrl, undefined);
  });

  test('약 1년 간격이면 연 구독으로 탐지', () => {
    const [sub] = detectSubscriptions([
      tx('2025-03-10', 'ACME ANNUAL', 99000),
      tx('2026-03-10', 'ACME ANNUAL', 99000),
    ]);

    assert.equal(sub.billingCycle, 'YEARLY');
    assert.equal(sub.confidence, 'HIGH');
    assert.equal(sub.nextBillingDate, '2027-03-10');
  });

  test('알려지지 않은 가맹점이 1회만 결제됐으면 구독으로 보지 않는다', () => {
    assert.deepEqual(detectSubscriptions([tx('2026-11-12', '스타벅스 강남역점', 9500)]), []);
  });

  test('알려지지 않은 가맹점이 주기가 아닌 간격으로 반복되면 구독으로 보지 않는다', () => {
    const result = detectSubscriptions([
      tx('2026-11-01', 'ACME STORE', 5000),
      tx('2026-11-11', 'ACME STORE', 5000),
    ]);
    assert.deepEqual(result, []);
  });

  test('말일 결제는 다음 결제일을 말일로 보정한다 (1/31 -> 2/28)', () => {
    const [sub] = detectSubscriptions([
      tx('2026-12-31', 'NETFLIX', 13500),
      tx('2027-01-31', 'NETFLIX', 13500),
    ]);

    assert.equal(sub.billingCycle, 'MONTHLY');
    assert.equal(sub.nextBillingDate, '2027-02-28');
  });
});

describe('detectSubscriptions - 알려진 서비스 규칙', () => {
  test('알려진 서비스는 1회 결제만으로도 추정(MEDIUM) 탐지하고 카테고리/해지 URL을 채운다', () => {
    const [sub] = detectSubscriptions([tx('2026-11-05', 'NETFLIX.COM', 13500)]);

    assert.equal(sub.serviceName, 'Netflix');
    assert.equal(sub.category, 'OTT');
    assert.equal(sub.confidence, 'MEDIUM');
    assert.equal(sub.billingCycle, 'MONTHLY');
    assert.equal(sub.occurrenceCount, 1);
    assert.equal(sub.nextBillingDate, '2026-12-05');
    assert.ok(sub.cancelUrl);
  });

  test('알려진 서비스가 반복 결제되면 HIGH', () => {
    const [sub] = detectSubscriptions([
      tx('2026-09-15', 'GOOGLE *YouTubePre', 14900),
      tx('2026-10-15', 'GOOGLE *YouTubePre', 14900),
    ]);

    assert.equal(sub.serviceName, 'YouTube Premium');
    assert.equal(sub.confidence, 'HIGH');
  });

  test('회귀: 쿠팡 와우의 다양한 가맹점 표기를 모두 인식한다', () => {
    for (const merchant of ['쿠팡(주)-와우멤버십', '쿠팡와우', '쿠팡 와우 월회비', 'COUPANG WOW', '로켓와우']) {
      const [sub] = detectSubscriptions([tx('2026-11-03', merchant, 7890)]);
      assert.equal(sub?.serviceName, '쿠팡 와우', merchant);
      assert.equal(sub?.category, '쇼핑', merchant);
      assert.ok(sub?.cancelUrl, merchant);
    }
  });

  test('같은 날짜의 중복 거래는 한 번으로 센다', () => {
    const [sub] = detectSubscriptions([
      tx('2026-11-05', 'NETFLIX', 13500),
      tx('2026-11-05', 'NETFLIX', 13500),
    ]);
    assert.equal(sub.occurrenceCount, 1);
  });

  test('결과는 금액이 큰 순서로 정렬된다', () => {
    const result = detectSubscriptions([
      tx('2026-11-05', 'NETFLIX', 13500),
      tx('2026-11-06', 'OPENAI *CHATGPT SUBSCR', 30000),
      tx('2026-11-07', 'SPOTIFY', 10900),
    ]);

    assert.deepEqual(
      result.map((r) => r.serviceName),
      ['ChatGPT Plus', 'Netflix', 'Spotify']
    );
  });
});

describe('detectSubscriptions - 입력 정규화', () => {
  test('가맹점명에서 (주)/주식회사와 중복 공백을 제거한다', () => {
    const [sub] = detectSubscriptions([
      tx('2026-09-20', '(주) 에이스  클라우드', 7000),
      tx('2026-10-20', '(주) 에이스  클라우드', 7000),
    ]);
    assert.equal(sub.serviceName, '에이스 클라우드');
  });

  test('필드 별칭(merchantName / transactionDate)과 시간이 붙은 날짜를 처리한다', () => {
    const [sub] = detectSubscriptions([
      { transactionDate: '2026-11-05T10:20:30', merchantName: 'NETFLIX', amount: 13500 },
    ]);

    assert.equal(sub.serviceName, 'Netflix');
    assert.equal(sub.lastBillingDate, '2026-11-05');
  });

  test('통화 미지정 시 KRW, 지정하면 그대로 유지', () => {
    const [krw] = detectSubscriptions([{ date: '2026-11-05', merchant: 'NETFLIX', amount: 13500 }]);
    assert.equal(krw.currency, 'KRW');

    const [usd] = detectSubscriptions([
      { date: '2026-11-05', merchant: 'NETFLIX', amount: 9.99, currency: 'USD' },
    ]);
    assert.equal(usd.currency, 'USD');
  });

  test('가맹점/날짜가 비었거나 금액이 0인 행은 무시한다', () => {
    const result = detectSubscriptions([
      tx('2026-11-05', '', 13500),
      tx('', 'NETFLIX', 13500),
      tx('2026-11-05', 'NETFLIX', 0),
    ]);
    assert.deepEqual(result, []);
  });
});

// 아래는 "지금은 동작하지 않지만 다음 개선(탐지 정확도 PR)에서 만족시켜야 하는 목표"입니다.
// todo 로 표시된 테스트는 실패해도 전체 결과를 실패로 만들지 않고, 통과하면 todo 를 제거하면 됩니다.
describe('detectSubscriptions - 개선 목표 (todo)', () => {
  test(
    '환율/요금 인상으로 금액이 조금 바뀌어도 같은 구독으로 묶는다',
    { todo: '현재는 서비스명+금액으로 그룹핑해서 금액이 다르면 별개 항목으로 갈라진다' },
    () => {
      const result = detectSubscriptions([
        tx('2026-10-20', 'OPENAI *CHATGPT SUBSCR', 29800),
        tx('2026-11-20', 'OPENAI *CHATGPT SUBSCR', 30200),
      ]);

      assert.equal(result.length, 1);
      assert.equal(result[0].amount, 30200); // 최신 금액 기준
      assert.equal(result[0].confidence, 'HIGH');
    }
  );

  test(
    '알려지지 않은 가맹점도 금액이 조금 바뀌어도 월 구독으로 탐지한다',
    { todo: '금액이 다르면 각각 1회 결제로 취급되어 탐지되지 않는다' },
    () => {
      const result = detectSubscriptions([
        tx('2026-10-15', 'ACME CLOUD', 5000),
        tx('2026-11-15', 'ACME CLOUD', 5500),
      ]);

      assert.equal(result.length, 1);
      assert.equal(result[0].billingCycle, 'MONTHLY');
    }
  );

  test(
    '음수 금액(취소/환불) 거래는 결제로 집계하지 않는다',
    { todo: '현재 Math.abs 로 양수 처리되어 환불이 결제로 잡힌다 (파서가 먼저 걸러서 현재는 노출되지 않음)' },
    () => {
      assert.deepEqual(detectSubscriptions([tx('2026-11-05', 'NETFLIX', -13500)]), []);
    }
  );
});
