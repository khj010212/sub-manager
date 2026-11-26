export type WebhookKind = 'slack' | 'discord';

const DISCORD_HOSTS = new Set([
  'discord.com',
  'ptb.discord.com',
  'canary.discord.com',
  'discordapp.com',
]);

/**
 * 허용된 Slack / Discord 웹훅 주소만 통과시키고 종류를 반환합니다. 그 외에는 null.
 *
 * 서버(크론)가 사용자가 저장한 URL로 직접 요청을 보내므로, 임의 주소(사설망, 메타데이터 엔드포인트 등)로
 * 요청이 나가지 않도록 호스트와 경로를 엄격히 검사합니다. (SSRF 방어)
 * 클라이언트 검증은 우회될 수 있으므로 서버에서도 반드시 이 함수를 사용하세요.
 */
export function getWebhookKind(rawUrl: string): WebhookKind | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;

  if (url.hostname === 'hooks.slack.com' && url.pathname.startsWith('/services/')) {
    return 'slack';
  }

  if (DISCORD_HOSTS.has(url.hostname) && url.pathname.startsWith('/api/webhooks/')) {
    return 'discord';
  }

  return null;
}

export function isAllowedWebhookUrl(rawUrl: string): boolean {
  return getWebhookKind(rawUrl) !== null;
}
