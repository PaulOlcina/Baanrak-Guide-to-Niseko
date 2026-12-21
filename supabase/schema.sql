-- Baanrak guide to Niseko: database.
-- Guests read through guide_get(). Hosts write through host_* functions, and every one
-- of those checks the 6-digit PIN here on the server. The tables themselves are closed.
-- No PIN is stored in this file. The first PIN is set once by hand (see the end).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.places (
  id text primary key,
  pos bigint generated always as identity,
  data jsonb not null,
  removed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.host_settings (
  id int primary key default 1 check (id = 1),
  pin_hash text not null,
  house jsonb,
  tries int not null default 0,
  locked_until timestamptz
);

alter table public.places enable row level security;
alter table public.host_settings enable row level security;
revoke all on public.places, public.host_settings from anon, authenticated;

-- What every guest sees.
create or replace function public.guide_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'places', coalesce((select jsonb_agg(data || jsonb_build_object('id', id) order by pos) from places where not removed), '[]'::jsonb),
    'house', (select house from host_settings where id = 1));
$$;

-- PIN check with a lock: 5 wrong tries, then 15 minutes closed. Never raises, so the
-- wrong-try count is always saved.
create or replace function public._host_ok(p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s host_settings%rowtype;
begin
  select * into s from host_settings where id = 1 for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_set_up'); end if;
  if s.locked_until is not null and s.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'wait_min', ceil(extract(epoch from s.locked_until - now()) / 60));
  end if;
  if p_pin is not null and p_pin ~ '^[0-9]{6}$' and s.pin_hash = crypt(p_pin, s.pin_hash) then
    update host_settings set tries = 0, locked_until = null where id = 1;
    return jsonb_build_object('ok', true);
  end if;
  if s.tries + 1 >= 5 then
    update host_settings set tries = 0, locked_until = now() + interval '15 minutes' where id = 1;
    return jsonb_build_object('ok', false, 'error', 'locked', 'wait_min', 15);
  end if;
  update host_settings set tries = s.tries + 1 where id = 1;
  return jsonb_build_object('ok', false, 'error', 'wrong_pin', 'tries_left', 5 - (s.tries + 1));
end $$;

create or replace function public.host_check(p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin return _host_ok(p_pin); end $$;

-- Add a place, or save changes to one. A Google Maps link is required.
create or replace function public.host_save(p_pin text, p_place jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb; v_id text; v_name text; x jsonb;
begin
  r := _host_ok(p_pin);
  if not (r->>'ok')::boolean then return r; end if;
  if p_place is null or jsonb_typeof(p_place) <> 'object' then return jsonb_build_object('ok', false, 'error', 'bad_place'); end if;
  v_name := btrim(coalesce(p_place->>'name', ''));
  if v_name = '' or length(v_name) > 120 then return jsonb_build_object('ok', false, 'error', 'bad_name'); end if;
  if coalesce(p_place->>'cat', '') not in ('eat', 'onsen', 'ski', 'shops') then return jsonb_build_object('ok', false, 'error', 'bad_category'); end if;
  if coalesce(p_place->>'url', '') !~* '^https?://((www\.)?google\.[a-z.]+/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl/maps)' or p_place->>'url' ~ '[\s"<>]' then
    return jsonb_build_object('ok', false, 'error', 'bad_link');
  end if;
  if octet_length(p_place::text) > 400000 then return jsonb_build_object('ok', false, 'error', 'too_big'); end if;
  if jsonb_typeof(p_place->'extras') = 'array' then
    for x in select * from jsonb_array_elements(p_place->'extras') loop
      if x ? 'url' and x->>'url' !~* '^https?://[^\s"<>]+$' then return jsonb_build_object('ok', false, 'error', 'bad_extra_link'); end if;
    end loop;
  end if;
  v_id := btrim(coalesce(p_place->>'id', ''));
  if v_id = '' or v_id = 'draft' or v_id !~ '^[a-z0-9-]{1,80}$' then
    if (select count(*) from places) >= 500 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    v_id := left(coalesce(nullif(btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'place'), 48) || '-' || substr(md5(gen_random_uuid()::text), 1, 6);
  end if;
  insert into places (id, data) values (v_id, p_place - 'id')
  on conflict (id) do update set data = excluded.data, removed = false, updated_at = now();
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Remove hides the place. Undo brings it back.
create or replace function public.host_remove(p_pin text, p_id text, p_removed boolean default true) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := _host_ok(p_pin);
  if not (r->>'ok')::boolean then return r; end if;
  update places set removed = coalesce(p_removed, true), updated_at = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.host_set_house(p_pin text, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := _host_ok(p_pin);
  if not (r->>'ok')::boolean then return r; end if;
  if p_lat is null or p_lng is null or abs(p_lat) > 90 or abs(p_lng) > 180 then return jsonb_build_object('ok', false, 'error', 'bad_position'); end if;
  update host_settings set house = jsonb_build_object('lat', p_lat, 'lng', p_lng) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.host_set_pin(p_pin text, p_new text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := _host_ok(p_pin);
  if not (r->>'ok')::boolean then return r; end if;
  if p_new is null or p_new !~ '^[0-9]{6}$' then return jsonb_build_object('ok', false, 'error', 'bad_new_pin'); end if;
  update host_settings set pin_hash = crypt(p_new, gen_salt('bf', 10)) where id = 1;
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public._host_ok(text) from public, anon, authenticated;
grant execute on function public.guide_get() to anon, authenticated;
grant execute on function public.host_check(text) to anon, authenticated;
grant execute on function public.host_save(text, jsonb) to anon, authenticated;
grant execute on function public.host_remove(text, text, boolean) to anon, authenticated;
grant execute on function public.host_set_house(text, double precision, double precision) to anon, authenticated;
grant execute on function public.host_set_pin(text, text) to anon, authenticated;

-- First PIN, run once by hand in the SQL editor (replace 000000, never commit the real one):
-- insert into public.host_settings (id, pin_hash) values (1, extensions.crypt('000000', extensions.gen_salt('bf', 10)));
