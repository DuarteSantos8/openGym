
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin
 if ok is not true then raise exception 'Rehearsal expectation failed: %', what; end if;
 raise notice 'PASS: %', what;
end $$;

update qa.migration_window set completed_at=clock_timestamp();
select pg_temp.expect(
 (select count(*)=1 from information_schema.columns where table_schema='public'
 and table_name='subscriptions' and column_name='cancel_at'
 and is_nullable='YES' and data_type='timestamp with time zone'),
 'billing_review adds nullable cancel_at');
select pg_temp.expect((select bool_and(cancel_at is null) from public.subscriptions),
 'migration does not invent cancellation dates');
select pg_temp.expect(
 not exists(select 1 from public.subscriptions s full join qa.before_review_subscriptions o using(id)
   where o.body is distinct from (to_jsonb(s)-'cancel_at')),
 'billing_review preserves every existing subscription field');
select pg_temp.expect(
 not exists(select 1 from public.profiles p full join qa.original_profiles o using(id)
   where o.body is distinct from to_jsonb(p)),
 'both migrations preserve profile identity and metadata');
select pg_temp.expect(
 not exists(select 1 from public.customers c full join qa.original_customers o using(user_id)
   where o.body is distinct from to_jsonb(c)),
 'both migrations preserve customer associations');
select pg_temp.expect(
 (select count(*) from public.entitlements)=(select count(*) from qa.before_review_entitlements),
 'migration neither creates nor removes entitlement rows');
do $$
declare c record; actual timestamptz; n int; lo timestamptz; hi timestamptz;
begin
 select started_at,completed_at into lo,hi from qa.migration_window;
 for c in select * from qa.cases order by n loop
  select count(*),max(expires_at) into n,actual from public.entitlements
   where user_id=c.user_id and source='stripe' and feature='pro';
  if c.expected_kind='absent' then
   perform pg_temp.expect(n=0,c.label);
  elsif c.expected_kind='unlimited' then
   perform pg_temp.expect(n=1 and actual is null,c.label);
  elsif c.expected_kind='cap_now' then
   perform pg_temp.expect(n=1 and actual between lo and hi,c.label);
  else
   perform pg_temp.expect(n=1 and actual=c.expected_expiry,c.label);
  end if;
 end loop;
end $$;
select pg_temp.expect(
 not exists(select 1 from public.entitlements e
 join qa.before_review_entitlements b using(user_id,feature,source)
 where (e.source<>'stripe' or e.feature<>'pro') and to_jsonb(e) is distinct from b.body),
 'non-Stripe and non-Pro entitlements are byte-equivalent as JSON');
select pg_temp.expect((select relrowsecurity from pg_class where oid='public.billing_deletion_intents'::regclass),
 'billing_deletion_intents enables RLS');
select pg_temp.expect((select count(*)=0 from public.billing_deletion_intents),
 'billing_review creates an empty deletion-intent table');
select 'BILLING_REVIEW: 17 synthetic upgrade scenarios passed';
