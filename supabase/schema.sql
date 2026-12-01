-- Apply to the dedicated Supabase project for Red Frog.
create extension if not exists pgcrypto;
create table if not exists public.redfrog_leads (
 id uuid primary key default gen_random_uuid(),created_at timestamptz not null default now(),
 name text not null,contact text not null,details text not null,consent boolean not null check(consent),
 idempotency_key text unique
);
create table if not exists public.redfrog_lead_outbox (
 id bigint generated always as identity primary key,lead_id uuid not null unique references public.redfrog_leads(id) on delete cascade,
 created_at timestamptz not null default now(),status text not null default 'pending'
 check(status in ('pending','processing','sent','failed')),attempts integer not null default 0,locked_at timestamptz,sent_at timestamptz
);
create table if not exists public.redfrog_rate_limits (
 client_fingerprint text not null,bucket_start timestamptz not null,hits integer not null default 0,
 primary key(client_fingerprint,bucket_start)
);
create table if not exists public.redfrog_plan_rate_limits (
 client_fingerprint text not null,bucket_start timestamptz not null,hits integer not null default 0,
 primary key(client_fingerprint,bucket_start)
);
alter table public.redfrog_leads enable row level security;
alter table public.redfrog_lead_outbox enable row level security;
alter table public.redfrog_rate_limits enable row level security;
alter table public.redfrog_plan_rate_limits enable row level security;
revoke all on public.redfrog_leads,public.redfrog_lead_outbox,public.redfrog_rate_limits,public.redfrog_plan_rate_limits from anon,authenticated;
grant select,insert,update on public.redfrog_leads,public.redfrog_lead_outbox,public.redfrog_rate_limits,public.redfrog_plan_rate_limits to service_role;

create or replace function public.submit_redfrog_lead(
 p_name text,p_contact text,p_details text,p_consent boolean,p_idempotency_key text,p_client_fingerprint text
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_id uuid;v_hits integer;v_bucket timestamptz:=date_trunc('minute',now());
begin
 if p_consent is distinct from true then raise exception 'consent_required'; end if;
 if p_idempotency_key is not null then
  select id into v_id from redfrog_leads where idempotency_key=p_idempotency_key;
  if v_id is not null then return jsonb_build_object('lead_id',v_id,'duplicate',true); end if;
 end if;
 insert into redfrog_rate_limits(client_fingerprint,bucket_start,hits) values(p_client_fingerprint,v_bucket,1)
 on conflict(client_fingerprint,bucket_start) do update set hits=redfrog_rate_limits.hits+1 returning hits into v_hits;
 if v_hits>5 then return jsonb_build_object('rate_limited',true); end if;
 insert into redfrog_leads(name,contact,details,consent,idempotency_key)
 values(left(p_name,120),left(p_contact,180),left(p_details,3000),true,p_idempotency_key) returning id into v_id;
 insert into redfrog_lead_outbox(lead_id) values(v_id);
 return jsonb_build_object('lead_id',v_id,'duplicate',false);
end; $$;
revoke all on function public.submit_redfrog_lead(text,text,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.submit_redfrog_lead(text,text,text,boolean,text,text) to service_role;

create or replace function public.check_redfrog_plan_rate_limit(p_client_fingerprint text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_hits integer;v_bucket timestamptz:=date_trunc('minute',now());
begin
 insert into redfrog_plan_rate_limits(client_fingerprint,bucket_start,hits) values(p_client_fingerprint,v_bucket,1)
 on conflict(client_fingerprint,bucket_start) do update set hits=redfrog_plan_rate_limits.hits+1 returning hits into v_hits;
 return jsonb_build_object('rate_limited',v_hits>10);
end; $$;
revoke all on function public.check_redfrog_plan_rate_limit(text) from public,anon,authenticated;
grant execute on function public.check_redfrog_plan_rate_limit(text) to service_role;

create or replace function public.claim_redfrog_outbox(p_limit integer default 20)
returns setof public.redfrog_lead_outbox language plpgsql security definer set search_path=public as $$
begin
 return query with picked as (
  select id from redfrog_lead_outbox where status='pending' or (status='processing' and locked_at<now()-interval '5 minutes')
  order by id for update skip locked limit greatest(1,least(p_limit,100))
 ) update redfrog_lead_outbox o set status='processing',locked_at=now(),attempts=attempts+1
 from picked where o.id=picked.id returning o.*;
end; $$;
revoke all on function public.claim_redfrog_outbox(integer) from public,anon,authenticated;
grant execute on function public.claim_redfrog_outbox(integer) to service_role;
