-- Security hardening for Cagla Bufe & Market.
-- This migration is intentionally data-preserving: it changes access controls,
-- adds audit/payment metadata, and introduces server-side rate limiting.

begin;

-- Remove the permissive policies shipped with the prototype.
drop policy if exists "Orders read all" on public.orders;
drop policy if exists "Orders insert all" on public.orders;
drop policy if exists "Orders update all" on public.orders;
drop policy if exists "Products read all" on public.products;
drop policy if exists "Products modify all" on public.products;
drop policy if exists "Settings read all" on public.system_settings;
drop policy if exists "Settings modify all" on public.system_settings;
drop policy if exists "Campaigns read all" on public.campaigns;
drop policy if exists "Campaigns modify all" on public.campaigns;
drop policy if exists "Zones read all" on public.delivery_zones;
drop policy if exists "Zones modify all" on public.delivery_zones;
drop policy if exists "Dorms read all" on public.dormitories;
drop policy if exists "Dorms modify all" on public.dormitories;
drop policy if exists "Banned users read all" on public.banned_users;
drop policy if exists "Banned users modify all" on public.banned_users;
drop policy if exists "Push read all" on public.push_subscriptions;
drop policy if exists "Push modify all" on public.push_subscriptions;
drop policy if exists "Profiles read all" on public.profiles;
drop policy if exists "Profiles modify all" on public.profiles;

-- Public catalogue data is read-only. All writes go through authenticated
-- server route handlers using the service role.
create policy "Public products are readable"
  on public.products for select to anon, authenticated using (true);
create policy "Public campaigns are readable"
  on public.campaigns for select to anon, authenticated using (true);
create policy "Public delivery zones are readable"
  on public.delivery_zones for select to anon, authenticated using (true);
create policy "Public dormitories are readable"
  on public.dormitories for select to anon, authenticated using (true);

-- Explicit grants keep PostgREST's exposed surface minimal. service_role is
-- not affected by these grants and continues to be used only on the server.
revoke all on table public.orders from anon, authenticated;
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.addresses from anon, authenticated;
revoke all on table public.system_settings from anon, authenticated;
revoke all on table public.banned_users from anon, authenticated;
revoke all on table public.push_subscriptions from anon, authenticated;

revoke insert, update, delete, truncate, references, trigger
  on table public.products, public.campaigns, public.delivery_zones, public.dormitories
  from anon, authenticated;
grant select on table public.products, public.campaigns, public.delivery_zones, public.dormitories
  to anon, authenticated;

-- Orders retain their existing business status while payment state is tracked
-- separately. This avoids breaking existing rows and admin screens.
alter table public.orders
  add column if not exists payment_status varchar(30) not null default 'unpaid',
  add column if not exists payment_provider varchar(30),
  add column if not exists provider_reference varchar(120),
  add column if not exists payment_amount_cents integer,
  add column if not exists customer_email varchar(200),
  add column if not exists auth_provider varchar(30),
  add column if not exists terms_version varchar(30),
  add column if not exists privacy_version varchar(30),
  add column if not exists distance_sales_version varchar(30),
  add column if not exists legal_accepted_at timestamptz,
  add column if not exists acceptance_ip_hash varchar(128);

alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check
  check (payment_method in ('cash_at_door', 'card_at_door', 'online_card'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_payment_status_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders add constraint orders_payment_status_check
      check (payment_status in ('unpaid', 'pending', 'paid', 'failed', 'refunded'));
  end if;
end $$;

alter table public.profiles
  add column if not exists auth_user_id varchar(128),
  add column if not exists email varchar(200),
  add column if not exists updated_at timestamptz not null default timezone('utc', now());
create unique index if not exists idx_profiles_auth_user_id
  on public.profiles(auth_user_id) where auth_user_id is not null;

-- Atomic server-side rate limiter used by login, order and SMS endpoints.
create table if not exists public.api_rate_limits (
  rate_key varchar(160) primary key,
  action varchar(50) not null,
  window_started_at timestamptz not null default timezone('utc', now()),
  request_count integer not null default 0,
  blocked_until timestamptz,
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from anon, authenticated;

create or replace function public.consume_rate_limit(
  p_key text,
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed boolean;
begin
  if p_limit < 1 or p_window_seconds < 1 then
    return false;
  end if;

  insert into public.api_rate_limits as rl
    (rate_key, action, window_started_at, request_count, blocked_until, updated_at)
  values
    (left(p_action || ':' || p_key, 160), left(p_action, 50), now(), 1, null, now())
  on conflict (rate_key) do update set
    action = excluded.action,
    window_started_at = case
      when rl.window_started_at + make_interval(secs => p_window_seconds) <= now()
        then now()
      else rl.window_started_at
    end,
    request_count = case
      when rl.window_started_at + make_interval(secs => p_window_seconds) <= now()
        then 1
      else rl.request_count + 1
    end,
    blocked_until = case
      when rl.window_started_at + make_interval(secs => p_window_seconds) <= now()
        then null
      when rl.request_count + 1 > p_limit
        then rl.window_started_at + make_interval(secs => p_window_seconds)
      else rl.blocked_until
    end,
    updated_at = now()
  returning request_count <= p_limit and (blocked_until is null or blocked_until <= now())
  into v_allowed;

  return coalesce(v_allowed, false);
end;
$$;
revoke all on function public.consume_rate_limit(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, text, integer, integer) to service_role;

-- Requests submitted from the public privacy/account-deletion page. Only the
-- server service role can insert or read them.
create table if not exists public.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  request_type varchar(30) not null check (request_type in ('access', 'correction', 'deletion', 'objection', 'information')),
  contact_email varchar(200),
  contact_phone varchar(20),
  details text,
  status varchar(30) not null default 'received' check (status in ('received', 'verified', 'processing', 'completed', 'rejected')),
  requester_ip_hash varchar(128),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.privacy_requests enable row level security;
revoke all on table public.privacy_requests from anon, authenticated;

-- Orders must never be broadcast to anonymous Realtime subscribers.
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime drop table public.orders;
  end if;
end $$;

commit;
