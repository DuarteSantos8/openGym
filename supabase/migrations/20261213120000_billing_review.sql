begin;

alter table public.subscriptions add column cancel_at timestamptz;

create table public.billing_deletion_intents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  intent_id uuid not null
);
alter table public.billing_deletion_intents enable row level security;
revoke all on public.billing_deletion_intents from anon, authenticated;
grant select, insert, update, delete on public.billing_deletion_intents to service_role;

-- Legacy past-due rows lack proof of the paid boundary. Cap any existing Stripe Pro
-- grant using other verified coverage while the affected subscriptions are reconciled.
-- Preserve grants from other providers and do not guess a paid period from the invoice due date.
with affected as (
  select distinct user_id from public.subscriptions
  where source = 'stripe' and status = 'past_due' and paid_through is null
), coverage as (
  select s.user_id,
    case when bool_or(s.status in ('active', 'trialing') and s.current_period_end is null)
      then 'infinity'::timestamptz
      else max(case when s.status = 'past_due' then s.paid_through else s.current_period_end end)
    end as expires_at
  from public.subscriptions s join affected a using (user_id)
  where s.source = 'stripe' and s.status in ('active', 'trialing', 'past_due')
  group by s.user_id
)
update public.entitlements e
set expires_at = least(e.expires_at, coalesce(c.expires_at, now()))
from affected a left join coverage c using (user_id)
where e.user_id = a.user_id and e.source = 'stripe' and e.feature = 'pro'
  and coalesce(c.expires_at, now()) < coalesce(e.expires_at, 'infinity'::timestamptz);

commit;
