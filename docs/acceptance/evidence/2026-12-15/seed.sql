
create schema qa;
create table qa.anchor (at timestamptz not null);
insert into qa.anchor values (clock_timestamp());
create table qa.cases (
 n int primary key, user_id uuid not null unique, label text not null,
 expected_kind text not null, expected_expiry timestamptz
);
insert into qa.cases(n,user_id,label,expected_kind,expected_expiry)
select n, ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid, label, kind,
 case when days is null then null else at + (days::text||' days')::interval end
from (values
 (1,'unknown_unlimited','cap_now',null::int),
 (2,'unknown_future','cap_now',null),
 (3,'expired_grant','exact',-1),
 (4,'active_coverage','exact',10),
 (5,'trialing_coverage','exact',12),
 (6,'verified_past_due_coverage','exact',7),
 (7,'active_without_end','unlimited',null),
 (8,'other_sources_preserved','cap_now',null),
 (9,'unaffected_active','exact',40),
 (10,'canceled_is_not_coverage','cap_now',null),
 (11,'no_entitlement_created','absent',null),
 (12,'shorter_grant_preserved','exact',2),
 (13,'trialing_without_end','unlimited',null),
 (14,'non_stripe_past_due_unaffected','unlimited',null),
 (15,'verified_only_past_due','exact',6),
 (16,'verified_expired_coverage','exact',-3),
 (17,'multiple_verified_coverages','exact',11)
) v(n,label,kind,days) cross join qa.anchor;
insert into auth.users(id,email) select user_id, label||'@example.test' from qa.cases;
update public.profiles p set display_name=c.label, node_uid='synthetic-api-'||c.n
from qa.cases c where p.id=c.user_id;
insert into public.customers(user_id,stripe_customer_id)
select user_id,'cus_synthetic_'||n from qa.cases;
insert into public.subscriptions(id,user_id,status,current_period_end,source)
select 'sub_base_'||n, user_id, case when n=9 then 'active' else 'past_due' end,
 at + interval '30 days', case when n=14 then 'revenuecat' else 'stripe' end
from qa.cases cross join qa.anchor;
insert into public.subscriptions(id,user_id,status,current_period_end,source)
select 'sub_extra_'||v.n||'_'||v.slot,c.user_id,v.status,
 case when v.days is null then null else at+(v.days::text||' days')::interval end,v.source
from (values
 (4,1,'active',10,'stripe'),
 (5,1,'trialing',12,'stripe'),
 (6,1,'past_due',30,'stripe'),
 (7,1,'active',null,'stripe'),
 (8,1,'active',180,'revenuecat'),
 (10,1,'canceled',90,'stripe'),
 (12,1,'active',20,'stripe'),
 (13,1,'trialing',null,'stripe'),
 (16,1,'past_due',30,'stripe'),
 (17,1,'active',5,'stripe'),
 (17,2,'trialing',11,'stripe'),
 (17,3,'past_due',30,'stripe')
) v(n,slot,status,days,source) join qa.cases c using(n) cross join qa.anchor;
insert into public.entitlements(user_id,feature,source,expires_at)
select user_id,'pro','stripe',
 case when n in (2,4,16) then at+interval '60 days'
      when n=3 then at-interval '1 day'
      when n=9 then at+interval '40 days'
      when n=12 then at+interval '2 days'
      when n=15 then at+interval '6 days'
      else null end
from qa.cases cross join qa.anchor where n<>11;
insert into public.entitlements(user_id,feature,source,expires_at)
select user_id,'pro','promo',at+interval '90 days' from qa.cases cross join qa.anchor where n=8;
insert into public.entitlements(user_id,feature,source,expires_at)
select user_id,'pro','revenuecat',at+interval '45 days' from qa.cases cross join qa.anchor where n=8;
insert into public.entitlements(user_id,feature,source,expires_at)
select user_id,'analytics','stripe',null from qa.cases where n=8;
create table qa.original_profiles as select id,to_jsonb(p) as body from public.profiles p;
create table qa.original_customers as select user_id,to_jsonb(c) as body from public.customers c;
create table qa.original_subscriptions as select id,to_jsonb(s) as body from public.subscriptions s;
select 'SYNTHETIC_SEED: 17 independent account scenarios';
