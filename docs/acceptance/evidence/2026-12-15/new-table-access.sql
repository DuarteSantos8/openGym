
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as $$
begin
 if ok is not true then raise exception 'Rehearsal expectation failed: %', what; end if;
 raise notice 'PASS: %', what;
end $$;

create function pg_temp.denied(stmt text, what text) returns void language plpgsql as $$
begin
 begin execute stmt;
 exception when insufficient_privilege then raise notice 'PASS: %', what; return;
 end;
 raise exception 'Unexpected permission: %', what;
end $$;
create function pg_temp.unique_denied(stmt text, what text) returns void language plpgsql as $$
begin
 begin execute stmt;
 exception when unique_violation then raise notice 'PASS: %', what; return;
 end;
 raise exception 'Unexpected duplicate acceptance: %', what;
end $$;
grant execute on all functions in schema pg_temp to anon,authenticated,service_role;
set role service_role;
insert into public.billing_operations(user_id,operation_id,expires_at) values
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',now()+interval '1 minute'),
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',now()+interval '1 minute');
insert into public.billing_deletion_intents(user_id,intent_id) values
 ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002');
select pg_temp.expect((select count(*)=2 from public.billing_operations),'service reads and inserts operation locks');
select pg_temp.expect((select count(*)=2 from public.billing_deletion_intents),'service reads and inserts deletion intents');
select pg_temp.unique_denied(
 $$insert into public.billing_operations(user_id,operation_id,expires_at) values
 ('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003',now())$$,
 'one operation lock per user');
select pg_temp.unique_denied(
 $$insert into public.billing_deletion_intents(user_id,intent_id) values
 ('00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003')$$,
 'one deletion intent per user');
update public.billing_deletion_intents
set intent_id='20000000-0000-4000-8000-000000000004'
where user_id='00000000-0000-4000-8000-000000000001';
select pg_temp.expect(
 (select intent_id='20000000-0000-4000-8000-000000000004' from public.billing_deletion_intents
 where user_id='00000000-0000-4000-8000-000000000001'),
 'service may update deletion intents');
reset role;
set role authenticated;
set request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';
select pg_temp.denied('select * from public.billing_operations','member cannot read operation locks');
select pg_temp.denied($$insert into public.billing_operations values
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003',now())$$,
 'member cannot insert operation locks');
select pg_temp.denied('update public.billing_operations set expires_at=now()','member cannot edit operation locks');
select pg_temp.denied('delete from public.billing_operations','member cannot delete operation locks');
select pg_temp.denied('select * from public.billing_deletion_intents','member cannot read deletion intents');
select pg_temp.denied($$insert into public.billing_deletion_intents values
 ('00000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003')$$,
 'member cannot insert deletion intents');
select pg_temp.denied($$update public.billing_deletion_intents
 set intent_id='20000000-0000-4000-8000-000000000003'$$,'member cannot edit deletion intents');
select pg_temp.denied('delete from public.billing_deletion_intents','member cannot delete deletion intents');
select pg_temp.expect((select count(*)=1 from public.subscriptions),'new subscription columns preserve own-row visibility');
select pg_temp.expect((select count(*)=0 from public.subscriptions
 where user_id='00000000-0000-4000-8000-000000000002'),'new subscription columns remain isolated across users');
reset role;
set role anon;
set request.jwt.claims='{"role":"anon"}';
select pg_temp.denied('select * from public.billing_operations','visitor cannot read operation locks');
select pg_temp.denied($$insert into public.billing_operations values
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003',now())$$,
 'visitor cannot insert operation locks');
select pg_temp.denied('update public.billing_operations set expires_at=now()','visitor cannot edit operation locks');
select pg_temp.denied('delete from public.billing_operations','visitor cannot delete operation locks');
select pg_temp.denied('select * from public.billing_deletion_intents','visitor cannot read deletion intents');
select pg_temp.denied($$insert into public.billing_deletion_intents values
 ('00000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000003')$$,
 'visitor cannot insert deletion intents');
select pg_temp.denied($$update public.billing_deletion_intents
 set intent_id='20000000-0000-4000-8000-000000000003'$$,'visitor cannot edit deletion intents');
select pg_temp.denied('delete from public.billing_deletion_intents','visitor cannot delete deletion intents');
reset role;
set role service_role;
delete from public.billing_operations where user_id='00000000-0000-4000-8000-000000000001';
delete from public.billing_deletion_intents where user_id='00000000-0000-4000-8000-000000000001';
select pg_temp.expect((select count(*)=1 from public.billing_operations),'service deletes operation locks');
select pg_temp.expect((select count(*)=1 from public.billing_deletion_intents),'service deletes deletion intents');
reset role;
delete from auth.users where id='00000000-0000-4000-8000-000000000002';
select pg_temp.expect((select count(*)=0 from public.billing_operations),'auth-user deletion cascades operation lock removal');
select pg_temp.expect((select count(*)=0 from public.billing_deletion_intents),'auth-user deletion cascades deletion-intent removal');
select 'NEW_TABLE_ACCESS: isolation, service operations, uniqueness and cascades passed';
