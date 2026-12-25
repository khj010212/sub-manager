import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCycleToDate,
  addMonths,
  daysUntil,
  getKSTDateString,
  resolveBillingDay,
  rollOverPastDate,
} from '../src/lib/date';

describe('addMonths', () => {
  test('일반적인 월 더하기', () => {
    assert.equal(addMonths('2026-03-15', 1), '2026-04-15');
    assert.equal(addMonths('2026-03-15', 12), '2027-03-15');
  });

  test('연도를 넘어가는 경우 (12월 -> 1월)', () => {
    assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  });

  test('말일 결제는 대상 월의 말일로 보정한다 (과거 버그: 1/31 -> 3/3)', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2026-03-31', 1), '2026-04-30');
  });

  test('윤년 2월은 29일까지', () => {
    assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  });

  test('anchorDay를 주면 보정된 날짜에서도 원래 일자를 유지한다', () => {
    assert.equal(addMonths('2026-02-28', 1, 31), '2026-03-31');
  });

  test('잘못된 날짜 문자열은 그대로 돌려준다', () => {
    assert.equal(addMonths('garbage', 1), 'garbage');
    assert.equal(addMonths('2026-13-01', 1), '2026-13-01');
  });
});

describe('addCycleToDate', () => {
  test('MONTHLY / YEARLY', () => {
    assert.equal(addCycleToDate('2026-11-03', 'MONTHLY'), '2026-12-03');
    assert.equal(addCycleToDate('2026-11-03', 'YEARLY'), '2027-11-03');
  });

  test('윤일(2/29) 연간 결제는 다음 해 2/28로 보정', () => {
    assert.equal(addCycleToDate('2024-02-29', 'YEARLY'), '2025-02-28');
  });
});

describe('rollOverPastDate', () => {
  test('아직 지나지 않았거나 오늘이면 그대로 둔다', () => {
    assert.equal(rollOverPastDate('2026-11-30', 'MONTHLY', '2026-11-30'), '2026-11-30');
    assert.equal(rollOverPastDate('2026-12-05', 'MONTHLY', '2026-11-30'), '2026-12-05');
  });

  test('지난 결제일은 오늘 이후의 가장 가까운 결제일로 이월한다', () => {
    assert.equal(rollOverPastDate('2026-10-03', 'MONTHLY', '2026-11-26'), '2026-12-03');
    assert.equal(rollOverPastDate('2026-11-25', 'MONTHLY', '2026-11-26'), '2026-12-25');
  });

  test('말일 결제는 이월 중에도 일자가 3일 등으로 밀리지 않는다', () => {
    assert.equal(rollOverPastDate('2026-01-31', 'MONTHLY', '2026-02-01'), '2026-02-28');
    assert.equal(rollOverPastDate('2026-01-31', 'MONTHLY', '2026-03-15'), '2026-03-31');
    assert.equal(rollOverPastDate('2026-01-31', 'MONTHLY', '2026-06-01'), '2026-06-30');
  });

  test('회귀: 매일 크론이 돌며 결과를 다시 저장해도 31일 결제가 28일로 굳지 않는다', () => {
    // 크론처럼 매번 "직전에 저장된 날짜"를 입력으로 넣는다.
    const billingDay = 31;
    let stored = '2027-01-31';
    const seen: string[] = [];
    for (const today of ['2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01']) {
      stored = rollOverPastDate(stored, 'MONTHLY', today, billingDay);
      seen.push(stored);
    }
    assert.deepEqual(seen, ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  });

  test('회귀: 윤일(2/29) 연간 결제는 다음 윤년에 2/29로 돌아온다', () => {
    assert.equal(rollOverPastDate('2027-02-28', 'YEARLY', '2027-03-01', 29), '2028-02-29');
  });

  test('billingDay가 없으면(기존 데이터) 저장된 날짜의 일자를 기준으로 한다', () => {
    assert.equal(rollOverPastDate('2027-02-28', 'MONTHLY', '2027-03-01', null), '2027-03-28');
  });

  test('연간 결제 이월 (윤일 포함)', () => {
    assert.equal(rollOverPastDate('2024-02-29', 'YEARLY', '2026-01-01'), '2026-02-28');
    assert.equal(rollOverPastDate('2025-11-01', 'YEARLY', '2026-11-26'), '2027-11-01');
  });

  test('잘못된 날짜는 그대로 돌려준다', () => {
    assert.equal(rollOverPastDate('garbage', 'MONTHLY', '2026-11-26'), 'garbage');
  });

  test('비정상적으로 오래된 날짜여도 무한 루프에 빠지지 않는다', () => {
    const result = rollOverPastDate('0001-01-01', 'MONTHLY', '2026-11-26');
    assert.ok(result < '2026-11-26');
    assert.match(result, /^\d{4}-\d{2}-\d{2}$/); // 연도 4자리 패딩 유지 (문자열 비교 전제)
  });

  test('회귀: 4자리 미만 연도도 YYYY-MM-DD 형식과 올바른 말일 계산을 유지한다', () => {
    assert.equal(addMonths('0099-01-31', 1), '0099-02-28');
    assert.equal(addMonths('0100-01-31', 1), '0100-02-28'); // 100년은 평년
    assert.equal(addMonths('0400-01-31', 1), '0400-02-29'); // 400년은 윤년
  });
});

describe('resolveBillingDay', () => {
  test('유효한 billingDay는 그대로, 없거나 범위를 벗어나면 날짜의 일자를 쓴다', () => {
    assert.equal(resolveBillingDay('2027-02-28', 31), 31);
    assert.equal(resolveBillingDay('2027-02-28'), 28);
    assert.equal(resolveBillingDay('2027-02-28', null), 28);
    assert.equal(resolveBillingDay('2027-02-28', 0), 28);
    assert.equal(resolveBillingDay('2027-02-28', 32), 28);
  });

  test('날짜도 잘못됐으면 undefined', () => {
    assert.equal(resolveBillingDay('garbage'), undefined);
  });
});

describe('getKSTDateString', () => {
  test('KST 새벽 2시에도 KST 기준 날짜를 반환한다 (UTC 기준으로는 전날)', (t) => {
    // 2026-11-26 02:00 KST == 2026-11-25 17:00 UTC
    t.mock.method(Date, 'now', () => Date.parse('2026-11-25T17:00:00Z'));
    assert.equal(getKSTDateString(), '2026-11-26');
  });

  test('KST 자정 직전/직후 경계', (t) => {
    t.mock.method(Date, 'now', () => Date.parse('2026-11-26T14:59:59Z')); // 23:59:59 KST
    assert.equal(getKSTDateString(), '2026-11-26');

    t.mock.method(Date, 'now', () => Date.parse('2026-11-26T15:00:00Z')); // 00:00:00 KST 다음 날
    assert.equal(getKSTDateString(), '2026-11-27');
  });

  test('offsetDays', (t) => {
    t.mock.method(Date, 'now', () => Date.parse('2026-11-25T17:00:00Z'));
    assert.equal(getKSTDateString(3), '2026-11-29');
    assert.equal(getKSTDateString(-1), '2026-11-25');
  });
});

describe('daysUntil', () => {
  test('오늘 / 미래 / 과거', () => {
    assert.equal(daysUntil('2026-11-26', '2026-11-26'), 0);
    assert.equal(daysUntil('2026-11-29', '2026-11-26'), 3);
    assert.equal(daysUntil('2026-11-25', '2026-11-26'), -1);
  });

  test('월/연도 경계를 넘어도 정확하다', () => {
    assert.equal(daysUntil('2026-12-01', '2026-11-26'), 5);
    assert.equal(daysUntil('2027-01-01', '2026-12-31'), 1);
  });

  test('기준일을 생략하면 KST 오늘을 사용한다', (t) => {
    t.mock.method(Date, 'now', () => Date.parse('2026-11-25T17:00:00Z')); // KST 11/26
    assert.equal(daysUntil('2026-11-29'), 3);
  });

  test('잘못된 입력은 NaN', () => {
    assert.ok(Number.isNaN(daysUntil('garbage', '2026-11-26')));
  });
});
