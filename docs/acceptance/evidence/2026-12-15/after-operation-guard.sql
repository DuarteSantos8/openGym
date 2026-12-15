
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin
 if ok is not true then raise exception 'Rehearsal expectation failed: %', what; end if;
 raise notice 'PASS: %', what;
end $$;

select pg_temp.expect(
 (select count(*)=1 from information_schema.columns
  where table_schema='public' and table_name='subscriptions' and column_name='paid_through'
   and is_nullable='YES' and data_type='timestamp with time zone'),
 'operation_guard adds nullable paid_through');
select pg_temp.expect((select bool_and(paid_through is null) from public.subscriptions),
 'existing subscription paid boundaries remain unknown');
select pg_temp.expect(
 not exists(select 1 from public.subscriptions s full join qa.original_subscriptions o using(id)
   where o.body is distinct from (to_jsonb(s)-'paid_through')),
 'operation_guard preserves every existing subscription field');
select pg_temp.expect((select relrowsecurity from pg_class where oid='public.billing_operations'::regclass),
 'billing_operations enables RLS');
select pg_temp.expect((select count(*)=0 from public.billing_operations),
 'operation_guard creates an empty operation table');
select pg_temp.expect(
 not exists(select 1 from information_schema.columns where table_schema='public'
 and table_name='subscriptions' and column_name='cancel_at'),
 'billing_review has not yet been applied');
update public.subscriptions set paid_through=(select at+interval '7 days' from qa.anchor)
 where id in ('sub_extra_6_1','sub_base_15');
update public.subscriptions set paid_through=(select at-interval '3 days' from qa.anchor)
 where id='sub_extra_16_1';
update public.subscriptions set paid_through=(select at+interval '9 days' from qa.anchor)
 where id='sub_extra_17_3';
create table qa.before_review_subscriptions as select id,to_jsonb(s) as body from public.subscriptions s;
create table qa.before_review_entitlements as select user_id,feature,source,to_jsonb(e) as body from public.entitlements e;
create table qa.migration_window(started_at timestamptz not null, completed_at timestamptz);
insert into qa.migration_window values(clock_timestamp(),null);
select 'OPERATION_GUARD: schema and preservation assertions passed';
