import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { isAuthorizedCronRequest, safeEqual } from '../src/lib/cronAuth';

describe('isAuthorizedCronRequest', () => {
  const secret = 's3cr3t-value';

  test('올바른 Bearer 토큰만 통과한다', () => {
    assert.equal(isAuthorizedCronRequest(`Bearer ${secret}`, secret), true);
  });

  test('헤더가 없거나 비어 있으면 거부', () => {
    assert.equal(isAuthorizedCronRequest(null, secret), false);
    assert.equal(isAuthorizedCronRequest(undefined, secret), false);
    assert.equal(isAuthorizedCronRequest('', secret), false);
  });

  test('틀린 토큰 / 접두사 누락 / 대소문자 다름 / 공백 차이 거부', () => {
    assert.equal(isAuthorizedCronRequest('Bearer wrong', secret), false);
    assert.equal(isAuthorizedCronRequest(secret, secret), false);
    assert.equal(isAuthorizedCronRequest(`bearer ${secret}`, secret), false);
    assert.equal(isAuthorizedCronRequest(`Bearer ${secret} `, secret), false);
    assert.equal(isAuthorizedCronRequest(`Bearer  ${secret}`, secret), false);
  });

  test('회귀: CRON_SECRET 미설정 시 "Bearer undefined" 헤더로 통과하면 안 된다', () => {
    assert.equal(isAuthorizedCronRequest('Bearer undefined', undefined), false);
    assert.equal(isAuthorizedCronRequest('Bearer ', undefined), false);
    assert.equal(isAuthorizedCronRequest('', undefined), false);
  });

  test('CRON_SECRET이 빈 문자열이어도 거부', () => {
    assert.equal(isAuthorizedCronRequest('Bearer ', ''), false);
    assert.equal(isAuthorizedCronRequest('', ''), false);
  });
});

describe('safeEqual', () => {
  test('같은 문자열 / 다른 문자열 / 길이가 다른 문자열', () => {
    assert.equal(safeEqual('abc', 'abc'), true);
    assert.equal(safeEqual('abc', 'abd'), false);
    assert.equal(safeEqual('abc', 'abcd'), false);
    assert.equal(safeEqual('', ''), true);
  });

  test('멀티바이트 문자도 바이트 단위로 안전하게 비교한다', () => {
    assert.equal(safeEqual('비밀', '비밀'), true);
    assert.equal(safeEqual('비밀', '비멸'), false);
  });
});
