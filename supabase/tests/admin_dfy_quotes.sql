-- Managed quote snapshots are private to verified Rapid Rise admins.
\set ON_ERROR_STOP on
set client_min_messages to warning;
begin;

create function public._41_login(p_user uuid, p_aal text default 'aal1') returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated','aal',p_aal)::text,false);
$$;
grant execute on function public._41_login(uuid, text) to authenticated;

insert into public.farms(id,name,plan,status) values
 ('41000000-0000-4000-8000-000000000001','Cost farm A','professional','active'),
 ('41000000-0000-4000-8000-000000000002','Cost farm B','professional','active');
insert into auth.users(id,email) values
 ('41100000-0000-4000-8000-000000000001','41.owner.a@example.test'),
 ('41100000-0000-4000-8000-000000000002','41.owner.b@example.test'),
 ('41100000-0000-4000-8000-000000000005','41.admin@example.test');
insert into public.users(id,farm_id,role,name) values
 ('41100000-0000-4000-8000-000000000001','41000000-0000-4000-8000-000000000001','owner','Owner A'),
 ('41100000-0000-4000-8000-000000000002','41000000-0000-4000-8000-000000000002','owner','Owner B'),
 ('41100000-0000-4000-8000-000000000005',null,'rr_admin','Admin');


set local role authenticated;
select public._41_login('41100000-0000-4000-8000-000000000005','aal2');
insert into public.admin_dfy_quotes(id,customer_name,document,monthly_cents,setup_cents,locale,created_by)
values ('41200000-0000-4000-8000-000000000001','Test','{"version":1}',44167,0,'en',auth.uid());
insert into public.admin_dfy_quotes(customer_name,document,monthly_cents,setup_cents,locale,created_by,previous_id)
values ('Revision','{"version":1}',45000,0,'af',auth.uid(),'41200000-0000-4000-8000-000000000001');
do $$
begin
 if (select count(*) from public.admin_dfy_quotes where created_by=auth.uid()) <> 2 then raise exception 'missing versions'; end if;
 begin
   update public.admin_dfy_quotes set monthly_cents=0 where created_by=auth.uid();
   raise exception 'mutable quote';
 exception when insufficient_privilege then null; end;
 begin
   insert into public.admin_dfy_quotes(customer_name,document,monthly_cents,setup_cents,locale,created_by)
   values ('Fake','{"version":1}',1,0,'en','41100000-0000-4000-8000-000000000001');
   raise exception 'spoofed author';
 exception when insufficient_privilege then null; end;
end $$;
do $$
declare u uuid;
begin
 foreach u in array array['41100000-0000-4000-8000-000000000001'::uuid,'41100000-0000-4000-8000-000000000005'::uuid] loop
   perform public._41_login(u,case when u::text like '%005' then 'aal1' else 'aal2' end);
   if exists(select from public.admin_dfy_quotes where id='41200000-0000-4000-8000-000000000001') then raise exception 'quote leak'; end if;
   begin
    insert into public.admin_dfy_quotes(customer_name,document,monthly_cents,setup_cents,locale,created_by)
    values ('Blocked','{"version":1}',1,0,'en',auth.uid());
    raise exception 'unauthorised insert';
   exception when insufficient_privilege then null; end;
 end loop;
 if has_table_privilege('anon','public.admin_dfy_quotes','SELECT,INSERT') then raise exception 'anon access'; end if;
end $$;
rollback;
