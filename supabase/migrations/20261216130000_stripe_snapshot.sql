begin;

-- Existing records keep their current interpretation until verified with Stripe.
alter table public.subscriptions add column payment_pending boolean not null default false;

-- One Edge request may have observed several changes. Apply them and recompute
-- Stripe Pro in one transaction, fenced by the lease held across provider reads.
create function public.apply_stripe_snapshot(
  p_user uuid, p_operation uuid, p_customer text, p_rows jsonb
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  item record;
  coverage timestamptz;
begin
  perform 1 from public.billing_operations
    where user_id = p_user and operation_id = p_operation and expires_at > clock_timestamp()
    for share;
  if not found or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then
    raise check_violation using message = 'billing operation unavailable';
  end if;

  insert into public.customers(user_id, stripe_customer_id) values (p_user, p_customer)
    on conflict (user_id) do nothing;
  if not exists (select from public.customers where user_id = p_user and stripe_customer_id = p_customer) then
    raise check_violation using message = 'billing customer mismatch';
  end if;

  for item in select * from jsonb_to_recordset(p_rows) as s(
    id text, status text, price_id text, current_period_end timestamptz, paid_through timestamptz,
    cancel_at_period_end boolean, cancel_at timestamptz, payment_pending boolean
  ) loop
    insert into public.subscriptions as stored
      (id, user_id, status, price_id, current_period_end, paid_through, cancel_at_period_end, cancel_at, payment_pending, source)
    values
      (item.id, p_user, item.status, item.price_id, item.current_period_end, item.paid_through,
       coalesce(item.cancel_at_period_end, false), item.cancel_at, item.payment_pending, 'stripe')
    on conflict (id) do update set
      status = excluded.status, price_id = excluded.price_id, current_period_end = excluded.current_period_end,
      paid_through = excluded.paid_through, cancel_at_period_end = excluded.cancel_at_period_end,
      cancel_at = excluded.cancel_at, payment_pending = excluded.payment_pending
    where stored.user_id = p_user and stored.source = 'stripe';
    if not found then
      raise check_violation using message = 'billing subscription mismatch';
    end if;
  end loop;

  select max(case
    when payment_pending or status = 'past_due' then
      case when paid_through is not null then least(paid_through, current_period_end, cancel_at) end
    when current_period_end is not null then least(current_period_end, cancel_at)
  end) into coverage from public.subscriptions
    where user_id = p_user and source = 'stripe' and status in ('trialing', 'active', 'past_due');

  if coverage > now() then
    insert into public.entitlements(user_id, feature, source, expires_at)
      values (p_user, 'pro', 'stripe', coverage)
    on conflict (user_id, feature, source) do update set expires_at = excluded.expires_at;
  else
    delete from public.entitlements where user_id = p_user and feature = 'pro' and source = 'stripe';
  end if;
end $$;

revoke execute on function public.apply_stripe_snapshot(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_stripe_snapshot(uuid, uuid, text, jsonb) to service_role;

commit;
