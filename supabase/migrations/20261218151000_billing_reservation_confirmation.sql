begin;

-- Supabase default privileges can grant table-wide UPDATE. A column grant
-- alone would leave both reservation identifiers writable.
revoke update on public.billing_operations from service_role;
grant update (expires_at) on public.billing_operations to service_role;

-- Fresh projects can start without service_role grants on the original
-- tables. BYPASSRLS does not grant access to a table. Give the export,
-- checkout, webhook and snapshot paths their required operations.
grant select, update (node_uid) on public.profiles to service_role;
grant select, insert, update (user_id, stripe_customer_id) on public.customers to service_role;
grant select, insert, update (status, price_id, current_period_end, paid_through,
  cancel_at_period_end, cancel_at, payment_pending) on public.subscriptions to service_role;
grant select, insert, update (expires_at), delete on public.entitlements to service_role;
grant select, insert, update (processed_at) on public.webhook_events to service_role;

-- A PostgREST expiry filter uses transaction time. A row-level BEFORE
-- UPDATE trigger runs after the row lock is acquired, including any wait.
create function public.reject_expired_billing_extension()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.expires_at <= clock_timestamp() then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.reject_expired_billing_extension() from public;
create trigger reject_expired_billing_extension
before update of expires_at on public.billing_operations
for each row execute function public.reject_expired_billing_extension();

commit;
