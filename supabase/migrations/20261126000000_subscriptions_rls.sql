-- sub-manager: 테이블 정의(코드에서 추론) + Row Level Security 정책
--
-- 주의: 이 파일은 src/ 코드가 사용하는 컬럼을 기준으로 "추론"해서 작성했습니다.
--  - 이미 운영 중인 DB에는 `create table if not exists` 가 아무 일도 하지 않으므로 안전합니다.
--  - 적용 전에 실제 DB 스키마와 컬럼 타입이 일치하는지 한 번 대조해 주세요.
--  - 정책(policy)은 `drop policy if exists` 후 다시 만들기 때문에 여러 번 실행해도 됩니다.
--
-- 크론(/api/cron)은 service role 키를 사용하므로 RLS를 우회합니다. (서버 전용, NEXT_PUBLIC 금지)

-- ---------------------------------------------------------------------------
-- subscriptions
-- ---------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  service_name       text not null,
  category           text not null default '기타',
  amount             numeric(14, 2) not null check (amount > 0),
  currency           text not null default 'KRW',
  billing_cycle      text not null check (billing_cycle in ('MONTHLY', 'YEARLY')),
  next_billing_date  date not null,
  payment_method     text,
  cancel_url         text,
  is_active          boolean not null default true,
  last_notified_for  date,
  created_at         timestamptz not null default now()
);

create index if not exists subscriptions_user_id_idx
  on public.subscriptions (user_id);

-- 크론: 결제일 기준 조회용
create index if not exists subscriptions_active_billing_idx
  on public.subscriptions (next_billing_date)
  where is_active;

alter table public.subscriptions enable row level security;

drop policy if exists "subscriptions_select_own" on public.subscriptions;
create policy "subscriptions_select_own"
  on public.subscriptions for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "subscriptions_insert_own" on public.subscriptions;
create policy "subscriptions_insert_own"
  on public.subscriptions for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "subscriptions_update_own" on public.subscriptions;
create policy "subscriptions_update_own"
  on public.subscriptions for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "subscriptions_delete_own" on public.subscriptions;
create policy "subscriptions_delete_own"
  on public.subscriptions for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- user_settings (webhook_url 등 민감 정보 포함 -> 반드시 본인만 접근)
-- ---------------------------------------------------------------------------
create table if not exists public.user_settings (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  webhook_url    text,
  email_enabled  boolean not null default true,
  updated_at     timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings for select
  to authenticated
  using (user_id = (select auth.uid()));

-- 클라이언트의 upsert()는 insert + update 권한이 둘 다 필요합니다.
drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings for delete
  to authenticated
  using (user_id = (select auth.uid()));
