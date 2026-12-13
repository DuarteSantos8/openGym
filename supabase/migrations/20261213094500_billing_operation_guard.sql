begin;

alter table public.subscriptions add column paid_through timestamptz;

create table public.billing_operations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  operation_id uuid not null,
  expires_at timestamptz not null
);
alter table public.billing_operations enable row level security;
revoke all on public.billing_operations from anon, authenticated;
grant select, insert, delete on public.billing_operations to service_role;

commit;
