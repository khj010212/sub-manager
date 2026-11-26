import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isAlreadyRegistered, subscriptionKey } from '../src/lib/dedupe';

const netflix = { serviceName: 'Netflix', currency: 'KRW', billingCycle: 'MONTHLY' };

describe('subscriptionKey', () => {
  test('대소문자/공백/특수문자 차이를 무시한다', () => {
    assert.equal(
      subscriptionKey({ serviceName: 'YouTube Premium', currency: 'KRW', billingCycle: 'MONTHLY' }),
      subscriptionKey({ serviceName: ' youtube-premium ', currency: 'KRW', billingCycle: 'MONTHLY' })
    );
    assert.equal(
      subscriptionKey({ serviceName: '쿠팡 와우', currency: 'KRW', billingCycle: 'MONTHLY' }),
      subscriptionKey({ serviceName: '쿠팡와우', currency: 'KRW', billingCycle: 'MONTHLY' })
    );
  });

  test('통화 미지정은 KRW 로 본다', () => {
    assert.equal(
      subscriptionKey({ serviceName: 'Netflix', billingCycle: 'MONTHLY' }),
      subscriptionKey(netflix)
    );
  });

  test('한글 서비스명은 서로 구별된다 (특수문자 제거로 전부 같은 키가 되지 않는다)', () => {
    assert.notEqual(
      subscriptionKey({ serviceName: '티빙', currency: 'KRW', billingCycle: 'MONTHLY' }),
      subscriptionKey({ serviceName: '웨이브', currency: 'KRW', billingCycle: 'MONTHLY' })
    );
  });
});

describe('isAlreadyRegistered', () => {
  test('같은 서비스+통화+주기가 이미 있으면 중복', () => {
    assert.equal(isAlreadyRegistered(netflix, [{ ...netflix, serviceName: 'netflix' }]), true);
  });

  test('주기가 다르면 다른 구독 (월 결제 vs 연 결제)', () => {
    assert.equal(isAlreadyRegistered(netflix, [{ ...netflix, billingCycle: 'YEARLY' }]), false);
  });

  test('통화가 다르면 다른 구독', () => {
    assert.equal(isAlreadyRegistered(netflix, [{ ...netflix, currency: 'USD' }]), false);
  });

  test('서비스명이 다르면 다른 구독', () => {
    assert.equal(isAlreadyRegistered(netflix, [{ ...netflix, serviceName: 'Spotify' }]), false);
  });

  test('기존 목록이 비어 있으면 중복 아님', () => {
    assert.equal(isAlreadyRegistered(netflix, []), false);
  });

  test('서비스명이 비어 있으면 비교하지 않는다 (빈 이름끼리 중복으로 묶이지 않게)', () => {
    const blank = { serviceName: '  ', currency: 'KRW', billingCycle: 'MONTHLY' };
    assert.equal(isAlreadyRegistered(blank, [blank]), false);
  });
});
