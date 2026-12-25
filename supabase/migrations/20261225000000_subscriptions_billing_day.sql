-- 원래 결제 일자(1~31)를 저장하는 컬럼 추가
--
-- next_billing_date만 있으면 31일 결제가 2월에 2/28로 보정된 뒤, 다음 이월부터 28일을 기준으로
-- 계산되어 3/28, 4/28 ... 로 굳어 버린다. 원래 일자를 따로 보관해 매번 그 값을 기준으로 계산한다.
--
-- 주의: 새 코드의 크론이 이 컬럼을 조회하므로, 코드를 배포하기 "전에" 적용해야 한다.
-- null을 허용하므로 이전 코드가 이 컬럼 없이 insert 해도 실패하지 않는다. (null이면 next_billing_date의 일자 사용)

alter table public.subscriptions
  add column if not exists billing_day smallint
  check (billing_day between 1 and 31);

update public.subscriptions
set billing_day = extract(day from next_billing_date)
where billing_day is null;

-- 이미 보정된 채 저장된 행은 원래 일자를 알 수 없다. 아래로 의심되는 행을 찾아 직접 확인할 것.
--   select id, service_name, next_billing_date, billing_day
--   from public.subscriptions
--   where billing_day between 28 and 30;
