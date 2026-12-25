import { createClient } from '@/lib/supabase/client';
import { resolveBillingDay } from '@/lib/date';
import type { Subscription } from '@/app/dashboard/page';

interface SubscriptionRow {
  id: string;
  user_id: string;
  service_name: string;
  category: string;
  amount: number;
  currency: string;
  billing_cycle: 'MONTHLY' | 'YEARLY';
  next_billing_date: string;
  billing_day: number | null;
  payment_method: string | null;
  cancel_url: string | null;
  is_active: boolean;
}

function mapRowToSubscription(row: SubscriptionRow): Subscription {
  return {
    id: row.id,
    serviceName: row.service_name,
    category: row.category,
    amount: Number(row.amount),
    currency: row.currency,
    billingCycle: row.billing_cycle,
    nextBillingDate: row.next_billing_date,
    billingDay: row.billing_day ?? undefined,
    paymentMethod: row.payment_method ?? undefined,
    cancelUrl: row.cancel_url ?? undefined,
    isActive: row.is_active,
  };
}

export async function fetchSubscriptions(): Promise<Subscription[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from('subscriptions')
    .select('*')
    .order('next_billing_date', { ascending: true });

  if (error) throw error;
  return (data as SubscriptionRow[]).map(mapRowToSubscription);
}

export async function insertSubscriptions(
  items: Omit<Subscription, 'id' | 'isActive'>[]
): Promise<Subscription[]> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) throw new Error('로그인이 필요합니다.');

  const payload = items.map((item) => ({
    user_id: user.id,
    service_name: item.serviceName,
    category: item.category,
    amount: item.amount,
    currency: item.currency || 'KRW',
    billing_cycle: item.billingCycle,
    next_billing_date: item.nextBillingDate,
    billing_day: resolveBillingDay(item.nextBillingDate, item.billingDay),
    payment_method: item.paymentMethod || null,
    cancel_url: item.cancelUrl || null,
    is_active: true,
  }));

  const { data, error } = await supabase.from('subscriptions').insert(payload).select();
  if (error) throw error;

  return (data as SubscriptionRow[]).map(mapRowToSubscription);
}

export async function toggleSubscriptionActive(id: string, nextActive: boolean): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from('subscriptions')
    .update({ is_active: nextActive })
    .eq('id', id);

  if (error) throw error;
}

export async function deleteSubscription(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from('subscriptions').delete().eq('id', id);

  if (error) throw error;
}