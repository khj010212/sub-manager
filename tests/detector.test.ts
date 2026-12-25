import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSubscriptions, type RawTransaction } from '../src/lib/detector';

function tx(date: string, merchant: string, amount: number): RawTransaction {
  return { date, merchant, amount, currency: 'KRW' };
}

describe('detectSubscriptions - 반복 결제 탐지', () => {
  test('알려지지 않은 가맹점도 약 한 달 간격으로 3회 연속이면 월 구독으로 탐지', () => {
    const [sub, ...rest] = detectSubscriptions([
      tx('2026-08-15', 'ACME CLOUD', 5000),
      tx('2026-09-15', 'ACME CLOUD', 5000),
      tx('2026-10-15', 'ACME CLOUD', 5000),
    ]);

    assert.equal(rest.length, 0);
    assert.equal(sub.serviceName, 'ACME CLOUD');
    assert.equal(sub.category, '기타');
    assert.equal(sub.billingCycle, 'MONTHLY');
    assert.equal(sub.confidence, 'HIGH');
    assert.equal(sub.occurrenceCount, 3);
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
    assert.equal(sub.billingDay, 31);
  });

  test('회귀: 마지막 결제가 말일로 보정된 날짜여도 이전 결제에서 원래 결제일을 찾는다', () => {
    const [sub] = detectSubscriptions([
      tx('2027-01-31', 'NETFLIX', 13500),
      tx('2027-02-28', 'NETFLIX', 13500),
    ]);

    assert.equal(sub.billingDay, 31);
    assert.equal(sub.nextBillingDate, '2027-03-31');
  });

  test('말일이 아닌 결제는 이전 결제가 며칠 늦었더라도 최근 결제일을 따른다', () => {
    const [sub] = detectSubscriptions([
      tx('2026-09-17', 'NETFLIX', 13500),
      tx('2026-10-15', 'NETFLIX', 13500),
    ]);

    assert.equal(sub.billingDay, 15);
    assert.equal(sub.nextBillingDate, '2026-11-15');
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
      tx('2026-08-20', '(주) 에이스  클라우드', 7000),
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

describe('detectSubscriptions - 금액 변동', () => {
  test('환율/요금 인상으로 금액이 조금 바뀌어도 같은 구독으로 묶고 최신 금액을 쓴다', () => {
    const result = detectSubscriptions([
      tx('2026-10-20', 'OPENAI *CHATGPT SUBSCR', 29800),
      tx('2026-11-20', 'OPENAI *CHATGPT SUBSCR', 30200),
    ]);

    assert.equal(result.length, 1);
    assert.equal(result[0].amount, 30200);
    assert.equal(result[0].confidence, 'HIGH');
    assert.equal(result[0].occurrenceCount, 2);
    assert.equal(result[0].nextBillingDate, '2026-12-20');
  });

  test('알려지지 않은 가맹점도 금액이 조금 바뀌어도 월 구독으로 탐지한다', () => {
    const result = detectSubscriptions([
      tx('2026-09-15', 'ACME CLOUD', 5000),
      tx('2026-10-15', 'ACME CLOUD', 5000),
      tx('2026-11-15', 'ACME CLOUD', 5500),
    ]);

    assert.equal(result.length, 1);
    assert.equal(result[0].billingCycle, 'MONTHLY');
    assert.equal(result[0].amount, 5500);
  });

  test('입력 순서가 뒤섞여도 날짜순으로 처리해 최신 금액을 쓴다', () => {
    const [sub] = detectSubscriptions([
      tx('2026-11-15', 'ACME CLOUD', 5500),
      tx('2026-09-15', 'ACME CLOUD', 5000),
      tx('2026-10-15', 'ACME CLOUD', 5000),
    ]);
    assert.equal(sub.amount, 5500);
    assert.equal(sub.lastBillingDate, '2026-11-15');
  });

  test('금액 차이가 크면 다른 요금제로 보고 별도 항목으로 둔다', () => {
    const result = detectSubscriptions([
      tx('2026-10-05', 'SPOTIFY', 10900),
      tx('2026-11-05', 'SPOTIFY', 10900),
      tx('2026-10-12', 'SPOTIFY', 16350), // 패밀리 요금제
      tx('2026-11-12', 'SPOTIFY', 16350),
    ]);

    assert.deepEqual(result.map((r) => r.amount), [16350, 10900]);
    assert.ok(result.every((r) => r.confidence === 'HIGH'));
  });

  test('통화가 다르면 같은 서비스여도 합치지 않는다', () => {
    const result = detectSubscriptions([
      { date: '2026-10-05', merchant: 'NETFLIX', amount: 13500, currency: 'KRW' },
      { date: '2026-11-05', merchant: 'NETFLIX', amount: 9.99, currency: 'USD' },
    ]);
    assert.equal(result.length, 2);
    assert.deepEqual(result.map((r) => r.currency).sort(), ['KRW', 'USD']);
  });
});

describe('detectSubscriptions - 오탐 방지', () => {
  test('OpenAI API 종량제(금액이 매번 다름)는 구독으로 보지 않는다', () => {
    const result = detectSubscriptions([
      { date: '2026-09-02', merchant: 'OPENAI', amount: 4200, currency: 'KRW' },
      { date: '2026-10-02', merchant: 'OPENAI', amount: 31800, currency: 'KRW' },
      { date: '2026-11-02', merchant: 'OPENAI', amount: 9100, currency: 'KRW' },
    ]);
    assert.deepEqual(result, []);
  });

  test('OpenAI/Anthropic 결제가 1회뿐이면 구독으로 단정하지 않는다', () => {
    assert.deepEqual(detectSubscriptions([tx('2026-11-02', 'OPENAI', 30000)]), []);
    assert.deepEqual(detectSubscriptions([tx('2026-11-02', 'ANTHROPIC', 28000)]), []);
  });

  test('OpenAI 결제가 같은 금액으로 매달 반복되면 구독으로 본다', () => {
    const [sub] = detectSubscriptions([
      tx('2026-10-02', 'OPENAI', 30000),
      tx('2026-11-02', 'OPENAI', 30000),
    ]);
    assert.equal(sub.serviceName, 'ChatGPT Plus');
    assert.equal(sub.confidence, 'HIGH');
  });

  test('CHATGPT / CLAUDE.AI 처럼 구독 서비스가 명확한 표기는 1회 결제도 추정 탐지한다', () => {
    assert.equal(detectSubscriptions([tx('2026-11-02', 'OPENAI *CHATGPT SUBSCR', 30000)])[0].serviceName, 'ChatGPT Plus');
    assert.equal(detectSubscriptions([tx('2026-11-02', 'CLAUDE.AI SUBSCRIPTION', 28000)])[0].serviceName, 'Claude Pro');
  });

  test('디즈니랜드/디즈니스토어는 Disney+ 로 분류하지 않는다', () => {
    assert.deepEqual(detectSubscriptions([tx('2026-11-02', 'DISNEYLAND PARIS', 250000)]), []);
    assert.equal(detectSubscriptions([tx('2026-11-02', 'DISNEY PLUS', 9900)])[0].serviceName, 'Disney+');
    assert.equal(detectSubscriptions([tx('2026-11-02', '디즈니플러스', 9900)])[0].serviceName, 'Disney+');
  });

  test('멜론(과일) 같은 단발 결제는 음악 구독으로 보지 않지만, 매달 같은 금액이면 구독으로 본다', () => {
    assert.deepEqual(detectSubscriptions([tx('2026-11-02', '과일나라 멜론', 18000)]), []);

    const [sub] = detectSubscriptions([
      tx('2026-10-02', '멜론', 10900),
      tx('2026-11-02', '멜론', 10900),
    ]);
    assert.equal(sub.category, '음악');
    assert.equal(sub.confidence, 'HIGH');
  });

  test('알려진 서비스라도 주기가 아닌 간격의 2회 결제는 HIGH 가 아니라 추정(MEDIUM)', () => {
    const [sub] = detectSubscriptions([
      tx('2026-11-01', 'NETFLIX', 13500),
      tx('2026-11-11', 'NETFLIX', 13500),
    ]);
    assert.equal(sub.confidence, 'MEDIUM');
  });

  test('음수 금액(취소/환불) 거래는 결제로 집계하지 않는다', () => {
    assert.deepEqual(detectSubscriptions([tx('2026-11-05', 'NETFLIX', -13500)]), []);

    // 결제와 환불이 섞여 있어도 환불은 결제 이력에 들어가지 않는다
    const [sub] = detectSubscriptions([
      tx('2026-10-05', 'NETFLIX', 13500),
      tx('2026-10-20', 'NETFLIX', -13500),
    ]);
    assert.equal(sub.occurrenceCount, 1);
  });
});

describe('detectSubscriptions - 외화(USD)', () => {
  test('소수점 금액을 반올림하지 않고 그대로 보존한다', () => {
    const [sub] = detectSubscriptions([
      { date: '2026-10-09', merchant: 'GITHUB', amount: 4.0, currency: 'USD' },
      { date: '2026-11-09', merchant: 'GITHUB', amount: 4.0, currency: 'USD' },
      { date: '2026-09-12', merchant: 'ACME APP', amount: 9.99, currency: 'USD' },
      { date: '2026-10-12', merchant: 'ACME APP', amount: 9.99, currency: 'USD' },
      { date: '2026-11-12', merchant: 'ACME APP', amount: 9.99, currency: 'USD' },
    ]);

    assert.equal(sub.serviceName, 'ACME APP');
    assert.equal(sub.amount, 9.99);
    assert.equal(sub.currency, 'USD');
  });
});

describe('detectSubscriptions - 오탐 방지 (샘플 명세서에서 발견)', () => {
  test('회귀: 모르는 가맹점이 우연히 31일 간격으로 2번만 결제된 건 구독이 아니다', () => {
    assert.equal(
      detectSubscriptions([tx('2026-07-12', 'CU 논현점', 3200), tx('2026-08-12', 'CU 논현점', 3200)]).length,
      0
    );
  });

  test('모르는 가맹점도 3회 중 최근 간격이 한 달이 아니면 구독이 아니다', () => {
    assert.equal(
      detectSubscriptions([
        tx('2026-06-01', 'CU 논현점', 3200),
        tx('2026-08-12', 'CU 논현점', 3200),
        tx('2026-09-12', 'CU 논현점', 3200),
      ]).length,
      0
    );
  });

  test('알려진 서비스는 2회만 결제돼도 HIGH 로 탐지한다', () => {
    const [sub] = detectSubscriptions([tx('2026-09-05', 'NETFLIX.COM', 13500), tx('2026-10-05', 'NETFLIX.COM', 13500)]);
    assert.equal(sub.confidence, 'HIGH');
  });

  test('회귀: ChatGPT 구독과 OpenAI API 결제는 금액이 비슷해도 합쳐지지 않는다', () => {
    const result = detectSubscriptions([
      tx('2026-08-02', 'OPENAI', 31800), // API 종량제, 구독 금액(30,300)과 20% 이내
      tx('2026-08-20', 'OPENAI *CHATGPT SUBSCR', 30000),
      tx('2026-09-20', 'OPENAI *CHATGPT SUBSCR', 30100),
      tx('2026-10-20', 'OPENAI *CHATGPT SUBSCR', 30300),
    ]);
    const chatgpt = result.find((r) => r.serviceName === 'ChatGPT Plus');
    assert.equal(chatgpt?.occurrenceCount, 3);
    assert.equal(chatgpt?.amount, 30300);
  });
});
