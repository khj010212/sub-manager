import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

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

// 한국 시간(KST, UTC+9) 기준 YYYY-MM-DD 반환
function getKSTDateString(offsetDays = 0): string {
  const now = new Date();
  const kstMs = now.getTime() + 9 * 60 * 60 * 1000 + offsetDays * 86400 * 1000;
  return new Date(kstMs).toISOString().split('T')[0];
}

// 결제일이 이미 지났다면 주기에 맞춰 다음 결제일로 이월
function rollOverPastDate(dateStr: string, cycle: 'MONTHLY' | 'YEARLY', todayKST: string): string {
  let current = dateStr;
  while (current < todayKST) {
    const [y, m, d] = current.split('-').map(Number);
    const next =
      cycle === 'YEARLY'
        ? new Date(Date.UTC(y + 1, m - 1, d))
        : new Date(Date.UTC(y, m, d));
    current = next.toISOString().split('T')[0];
  }
  return current;
}

// Slack / Discord 웹훅 자동 판별 발송
async function sendWebhookNotification(
  webhookUrl: string,
  targetDate: string,
  items: SubscriptionRecord[]
) {
  const totalAmount = items.reduce((sum, item) => sum + Number(item.amount), 0);
  const lines = items.map(
    (item) =>
      `• **${item.service_name}**: ${Number(item.amount).toLocaleString()}원 (${
        item.payment_method || '결제수단 미지정'
      })`
  );

  const message = [
    `🔔 **[구독 결제 D-3 알림]** (${targetDate} 결제 예정)`,
    ...lines,
    `총 예정 금액: **${totalAmount.toLocaleString()}원**`,
  ].join('\n');

  const isDiscord = webhookUrl.includes('discord.com') || webhookUrl.includes('discordapp.com');
  const body = isDiscord ? { content: message } : { text: message.replace(/\*\*/g, '*') };

  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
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

  const totalAmount = items.reduce((sum, item) => sum + Number(item.amount), 0);
  const listHtml = items
    .map(
      (item) =>
        `<li><strong>${item.service_name}</strong>: ${Number(item.amount).toLocaleString()}원 (${
          item.payment_method || '결제수단 미지정'
        })</li>`
    )
    .join('');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: '구독 매니저 <onboarding@resend.dev>',
      to: [toEmail],
      subject: `[결제 D-3] ${targetDate}에 ${items.length}건(${totalAmount.toLocaleString()}원)이 결제됩니다`,
      html: `
        <div style="font-family: sans-serif; line-height: 1.6;">
          <h2>3일 뒤 정기구독 결제 예정 안내</h2>
          <p><strong>${targetDate}</strong>에 아래 구독 항목이 자동 결제될 예정입니다.</p>
          <ul>${listHtml}</ul>
          <p><strong>총 예정 금액: ${totalAmount.toLocaleString()}원</strong></p>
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
  const authHeader = request.headers.get('authorization');
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // RLS를 우회하여 전체 사용자 스케줄링을 처리하는 Admin 클라이언트
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const todayKST = getKSTDateString(0);
  const targetDateKST = getKSTDateString(3); // 오늘로부터 3일 뒤

  // 2. 결제일이 지난 활성 구독의 다음 결제일 자동 갱신
  const { data: overdueSubs } = await supabaseAdmin
    .from('subscriptions')
    .select('id, billing_cycle, next_billing_date')
    .eq('is_active', true)
    .lt('next_billing_date', todayKST);

  let rolledOverCount = 0;
  if (overdueSubs && overdueSubs.length > 0) {
    for (const sub of overdueSubs) {
      const nextDate = rollOverPastDate(sub.next_billing_date, sub.billing_cycle, todayKST);
      await supabaseAdmin
        .from('subscriptions')
        .update({ next_billing_date: nextDate })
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

      // 슬랙/디스코드 웹훅 발송
      if (settings?.webhook_url) {
        await sendWebhookNotification(settings.webhook_url, targetDateKST, userItems);
      }

      // 이메일 발송 (기본값 true)
      const shouldSendEmail = settings?.email_enabled ?? true;
      if (shouldSendEmail && process.env.RESEND_API_KEY) {
        const { data: userData } = await supabaseAdmin.auth.admin.getUserById(userId);
        const email = userData?.user?.email;
        if (email) {
          await sendEmailNotification(email, targetDateKST, userItems);
        }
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