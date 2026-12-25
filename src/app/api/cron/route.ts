import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isAuthorizedCronRequest } from '@/lib/cronAuth';
import { getKSTDateString, resolveBillingDay, rollOverPastDate } from '@/lib/date';
import { formatMoney, formatTotals, sumByCurrency } from '@/lib/money';
import { getWebhookKind } from '@/lib/webhook';

interface SubscriptionRecord {
  id: string;
  user_id: string;
  service_name: string;
  amount: number;
  currency: string;
  billing_cycle: 'MONTHLY' | 'YEARLY';
  next_billing_date: string;
  payment_method: string | null;
  last_notified_for: string | null;
}

// DB에서 온 amount 는 numeric 이 문자열로 올 수 있어 Number 로 변환하고, 통화 미지정은 KRW 로 본다.
function toMoney(items: SubscriptionRecord[]) {
  return items.map((item) => ({ amount: Number(item.amount), currency: item.currency || 'KRW' }));
}

// 이메일 HTML에 사용자 입력(서비스명 등)을 넣을 때 태그가 해석되지 않도록 이스케이프
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Slack / Discord 웹훅 발송 (허용된 호스트만, 종류는 URL로 판별)
async function sendWebhookNotification(
  webhookUrl: string,
  targetDate: string,
  items: SubscriptionRecord[]
) {
  // 사용자가 저장한 URL을 서버가 호출하므로 SSRF 방지를 위해 호스트/경로를 서버에서 다시 검증
  const kind = getWebhookKind(webhookUrl);
  if (!kind) {
    throw new Error('허용되지 않은 웹훅 주소입니다. (Slack 또는 Discord 웹훅만 지원)');
  }

  const totalText = formatTotals(sumByCurrency(toMoney(items)));
  const lines = items.map(
    (item) =>
      `• **${item.service_name}**: ${formatMoney(Number(item.amount), item.currency)} (${
        item.payment_method || '결제수단 미지정'
      })`
  );

  const message = [
    `🔔 **[구독 결제 D-3 알림]** (${targetDate} 결제 예정)`,
    ...lines,
    `총 예정 금액: **${totalText}**`,
  ].join('\n');

  const body = kind === 'discord' ? { content: message } : { text: message.replace(/\*\*/g, '*') };

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error', // 허용 호스트에서 다른 주소로 리다이렉트되는 우회 차단
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`웹훅 발송 실패 (${res.status})`);
  }
}

// Resend API를 이용한 이메일 발송 (추가 SDK 설치 불필요)
async function sendEmailNotification(
  toEmail: string,
  targetDate: string,
  items: SubscriptionRecord[]
) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return;

  const totalText = formatTotals(sumByCurrency(toMoney(items)));
  const listHtml = items
    .map(
      (item) =>
        `<li><strong>${escapeHtml(item.service_name)}</strong>: ${escapeHtml(
          formatMoney(Number(item.amount), item.currency)
        )} (${escapeHtml(
          item.payment_method || '결제수단 미지정'
        )})</li>`
    )
    .join('');

  // onboarding@resend.dev(기본값)는 Resend 계정 소유자 본인에게만 발송됩니다.
  // 다른 사용자에게 보내려면 Resend에서 도메인을 인증하고 RESEND_FROM_EMAIL을 설정하세요.
  // 예: RESEND_FROM_EMAIL="구독 매니저 <noti@your-domain.com>"
  const from = process.env.RESEND_FROM_EMAIL || '구독 매니저 <onboarding@resend.dev>';

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [toEmail],
      subject: `[결제 D-3] ${targetDate}에 ${items.length}건(${totalText})이 결제됩니다`,
      html: `
        <div style="font-family: sans-serif; line-height: 1.6;">
          <h2>3일 뒤 정기구독 결제 예정 안내</h2>
          <p><strong>${targetDate}</strong>에 아래 구독 항목이 자동 결제될 예정입니다.</p>
          <ul>${listHtml}</ul>
          <p><strong>총 예정 금액: ${escapeHtml(totalText)}</strong></p>
        </div>
      `,
    }),
  });

  if (!res.ok) {
    throw new Error(`이메일 발송 실패 (${res.status})`);
  }
}

export async function GET(request: Request) {
  // 1. 외부 무단 호출 차단 (Bearer 토큰 검증)
  // CRON_SECRET이 비어 있으면 "Bearer undefined"가 유효한 토큰이 되므로, 설정 누락 시 fail-closed
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error('[cron] CRON_SECRET 환경변수가 설정되지 않아 요청을 거부했습니다.');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  if (!isAuthorizedCronRequest(request.headers.get('authorization'), cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('[cron] Supabase 환경변수(URL / SERVICE_ROLE_KEY)가 설정되지 않았습니다.');
    return NextResponse.json({ error: 'Server misconfigured' }, { status: 500 });
  }

  // RLS를 우회하여 전체 사용자 스케줄링을 처리하는 Admin 클라이언트
  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  const todayKST = getKSTDateString(0);
  const targetDateKST = getKSTDateString(3); // 오늘로부터 3일 뒤

  // 2. 결제일이 지난 활성 구독의 다음 결제일 자동 갱신
  const { data: overdueSubs, error: overdueError } = await supabaseAdmin
    .from('subscriptions')
    .select('id, billing_cycle, next_billing_date, billing_day')
    .eq('is_active', true)
    .lt('next_billing_date', todayKST);

  // 이월 조회가 실패해도(예: billing_day 마이그레이션 누락) 알림은 계속 보내되, 원인은 로그로 남긴다.
  if (overdueError) {
    console.error('[cron] 지난 결제일 조회 실패:', overdueError.message);
  }

  let rolledOverCount = 0;
  if (overdueSubs && overdueSubs.length > 0) {
    for (const sub of overdueSubs) {
      // next_billing_date는 말일로 보정된 값일 수 있으므로 원래 결제 일자(billing_day) 기준으로 이월한다.
      const billingDay = resolveBillingDay(sub.next_billing_date, sub.billing_day);
      const nextDate = rollOverPastDate(
        sub.next_billing_date,
        sub.billing_cycle,
        todayKST,
        billingDay
      );
      await supabaseAdmin
        .from('subscriptions')
        .update({ next_billing_date: nextDate, billing_day: billingDay })
        .eq('id', sub.id);
      rolledOverCount++;
    }
  }

  // 3. 3일 뒤(targetDateKST) 결제 예정이며 아직 알림을 보내지 않은 활성 구독 조회
  const { data: dueSubs, error: fetchError } = await supabaseAdmin
    .from('subscriptions')
    .select('*')
    .eq('is_active', true)
    .eq('next_billing_date', targetDateKST)
    .or(`last_notified_for.is.null,last_notified_for.neq.${targetDateKST}`);

  if (fetchError) {
    return NextResponse.json({ error: fetchError.message }, { status: 500 });
  }

  if (!dueSubs || dueSubs.length === 0) {
    return NextResponse.json({
      ok: true,
      todayKST,
      targetDateKST,
      rolledOverCount,
      notifiedUsers: 0,
    });
  }

  // 4. 사용자(user_id)별로 구독 항목 그룹화 후 알림 발송
  const groupedByUser = new Map<string, SubscriptionRecord[]>();
  for (const sub of dueSubs as SubscriptionRecord[]) {
    const list = groupedByUser.get(sub.user_id) || [];
    list.push(sub);
    groupedByUser.set(sub.user_id, list);
  }

  let notifiedUsers = 0;
  const errors: string[] = [];

  for (const [userId, userItems] of groupedByUser.entries()) {
    try {
      const { data: settings } = await supabaseAdmin
        .from('user_settings')
        .select('webhook_url, email_enabled')
        .eq('user_id', userId)
        .maybeSingle();

      // 채널(웹훅/이메일)별로 실패를 분리해서, 한 채널이 잘못 설정돼도 다른 채널은 발송되도록 함
      const channelErrors: string[] = [];
      let attemptedChannels = 0;
      let deliveredChannels = 0;

      // 슬랙/디스코드 웹훅 발송
      if (settings?.webhook_url) {
        attemptedChannels++;
        try {
          await sendWebhookNotification(settings.webhook_url, targetDateKST, userItems);
          deliveredChannels++;
        } catch (err) {
          channelErrors.push(`webhook: ${err instanceof Error ? err.message : '발송 실패'}`);
        }
      }

      // 이메일 발송 (기본값 true)
      const shouldSendEmail = settings?.email_enabled ?? true;
      if (shouldSendEmail && process.env.RESEND_API_KEY) {
        attemptedChannels++;
        try {
          const { data: userData } = await supabaseAdmin.auth.admin.getUserById(userId);
          const email = userData?.user?.email;
          if (!email) throw new Error('사용자 이메일 주소를 찾을 수 없습니다.');
          await sendEmailNotification(email, targetDateKST, userItems);
          deliveredChannels++;
        } catch (err) {
          channelErrors.push(`email: ${err instanceof Error ? err.message : '발송 실패'}`);
        }
      }

      if (channelErrors.length > 0) {
        errors.push(`${userId}: ${channelErrors.join(' / ')}`);
      }

      // 시도한 채널이 전부 실패했다면 알림 완료로 기록하지 않음
      if (attemptedChannels > 0 && deliveredChannels === 0) {
        continue;
      }

      // 중복 발송 방지를 위해 알림 완료 날짜 기록
      const itemIds = userItems.map((i) => i.id);
      await supabaseAdmin
        .from('subscriptions')
        .update({ last_notified_for: targetDateKST })
        .in('id', itemIds);

      notifiedUsers++;
    } catch (err) {
      errors.push(`${userId}: ${err instanceof Error ? err.message : '알림 실패'}`);
    }
  }

  return NextResponse.json({
    ok: true,
    todayKST,
    targetDateKST,
    rolledOverCount,
    notifiedUsers,
    errors,
  });
}