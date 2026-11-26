import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { getWebhookKind, isAllowedWebhookUrl } from '../src/lib/webhook';

describe('getWebhookKind - 허용', () => {
  const allowed: Array<[string, 'slack' | 'discord']> = [
    ['https://hooks.slack.com/services/T000/B000/XXXX', 'slack'],
    ['https://discord.com/api/webhooks/123/abc', 'discord'],
    ['https://ptb.discord.com/api/webhooks/123/abc', 'discord'],
    ['https://canary.discord.com/api/webhooks/123/abc', 'discord'],
    ['https://discordapp.com/api/webhooks/123/abc', 'discord'],
    ['https://hooks.slack.com:443/services/T000/B000/XXXX', 'slack'],
  ];

  for (const [url, kind] of allowed) {
    test(`${url} -> ${kind}`, () => {
      assert.equal(getWebhookKind(url), kind);
      assert.equal(isAllowedWebhookUrl(url), true);
    });
  }
});

describe('getWebhookKind - 차단 (SSRF / 우회 시도)', () => {
  const blocked: Array<[string, string]> = [
    ['https://evil.com/?discord.com', '쿼리스트링에 허용 호스트 이름을 넣은 우회'],
    ['https://evil.com/hooks.slack.com/services/x', '경로에 허용 호스트 이름을 넣은 우회'],
    // 아래 둘은 웹훅 경로(/services/, /api/webhooks/)는 정상이고 호스트만 위장한 경우.
    // 호스트 검사가 깨져도 경로 검사가 우연히 막아주는 일이 없도록 호스트 검사만 따로 검증한다.
    ['https://evil.com/services/T000/B000/XXXX?hooks.slack.com', 'Slack 경로 + 쿼리로 호스트 위장'],
    ['https://evil.com/api/webhooks/123/abc?discord.com', 'Discord 경로 + 쿼리로 호스트 위장'],
    ['https://evil.com/api/webhooks/123/abc#discord.com', 'Discord 경로 + 프래그먼트로 호스트 위장'],
    ['http://hooks.slack.com/services/x', 'http (비 TLS)'],
    ['https://hooks.slack.com@evil.com/services/x', 'userinfo 로 호스트 위장'],
    ['https://user:pw@hooks.slack.com/services/x', '자격 증명 포함'],
    ['https://hooks.slack.com:8443/services/x', '비표준 포트'],
    ['https://discord.com.evil.com/api/webhooks/1', '허용 호스트를 접두사로 가진 다른 도메인'],
    ['https://evildiscord.com/api/webhooks/1', '허용 호스트를 접미사로 가진 다른 도메인'],
    ['https://169.254.169.254/latest/meta-data', '클라우드 메타데이터 엔드포인트'],
    ['https://localhost/api/webhooks/1', 'localhost'],
    ['https://127.0.0.1/services/x', '루프백 IP'],
    ['https://hooks.slack.com/other', '허용 호스트지만 웹훅 경로가 아님'],
    ['https://discord.com/channels/1/2', '허용 호스트지만 웹훅 경로가 아님'],
    ['ftp://hooks.slack.com/services/x', '다른 프로토콜'],
    ['not a url', 'URL 형식 아님'],
    ['', '빈 문자열'],
  ];

  for (const [url, reason] of blocked) {
    test(`차단: ${reason} (${url || '<empty>'})`, () => {
      assert.equal(getWebhookKind(url), null);
      assert.equal(isAllowedWebhookUrl(url), false);
    });
  }
});
