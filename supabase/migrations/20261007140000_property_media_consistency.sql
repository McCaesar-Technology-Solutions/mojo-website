-- CP-A03.3: one cover per property, and atomic cover/order changes.
--
-- Do not apply until these read-only checks return zero rows.
-- This migration does not update or delete existing media.
--
-- select property_id, count(*)
-- from public.property_media
-- where is_cover
-- group by property_id
-- having count(*) > 1;
--
-- select storage_path, count(*)
-- from public.property_media
-- where storage_path is not null
-- group by storage_path
-- having count(*) > 1;

create unique index property_media_one_cover_idx
  on public.property_media (property_id)
  where is_cover;

create unique index property_media_storage_path_idx
  on public.property_media (storage_path)
  where storage_path is not null;

comment on index public.property_media_one_cover_idx is
  'At most one cover image per property. Zero covers is allowed.';

-- Authenticated clients cannot flip cover or order except through the RPCs.
-- The RPCs run as the function owner. Seed and service-role writes are unchanged.
create or replace function public.property_media_guard_cover_order()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_setting('mojo.media_mutation', true) = 'rpc' then
    return new;
  end if;

  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and new.is_cover then
      raise exception 'MEDIA_INVALID: set the cover with set_property_cover'
        using errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (
      new.is_cover is distinct from old.is_cover
      or new.sort_order is distinct from old.sort_order
    ) then
      raise exception 'MEDIA_INVALID: cover and order changes must use the media functions'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists property_media_guard_cover_order on public.property_media;

create trigger property_media_guard_cover_order
before insert or update on public.property_media
for each row execute function public.property_media_guard_cover_order();

create or replace function public.set_property_cover(
  p_property_id uuid,
  p_media_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'MEDIA_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  perform set_config('mojo.media_mutation', 'rpc', true);

  perform 1
  from public.properties
  where id = p_property_id
  for update;

  if not found then
    raise exception 'MEDIA_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if not exists (
    select 1
    from public.property_media
    where id = p_media_id
      and property_id = p_property_id
  ) then
    raise exception 'MEDIA_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  update public.property_media
  set is_cover = false
  where property_id = p_property_id
    and is_cover
    and id <> p_media_id;

  update public.property_media
  set is_cover = true
  where id = p_media_id
    and property_id = p_property_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'media.cover_set',
    'property',
    p_property_id,
    jsonb_build_object('media_id', p_media_id)
  );
end;
$$;

create or replace function public.reorder_property_media(
  p_property_id uuid,
  p_ordered_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  existing_count int;
  ordered_count int;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'MEDIA_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  if p_ordered_ids is null then
    raise exception 'MEDIA_INVALID: media order is required'
      using errcode = '22023';
  end if;

  perform set_config('mojo.media_mutation', 'rpc', true);

  perform 1
  from public.properties
  where id = p_property_id
  for update;

  if not found then
    raise exception 'MEDIA_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  select count(*) into existing_count
  from public.property_media
  where property_id = p_property_id;

  ordered_count := coalesce(array_length(p_ordered_ids, 1), 0);

  if ordered_count <> existing_count then
    raise exception 'MEDIA_INVALID: the order must include every photo for this property'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_ordered_ids) as ordered_id
    group by ordered_id
    having count(*) > 1
  ) then
    raise exception 'MEDIA_INVALID: duplicate photo ids'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_ordered_ids) as ordered_id
    where not exists (
      select 1
      from public.property_media m
      where m.id = ordered_id
        and m.property_id = p_property_id
    )
  ) then
    raise exception 'MEDIA_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  update public.property_media as m
  set sort_order = ord.ordinality::int - 1
  from unnest(p_ordered_ids) with ordinality as ord(id, ordinality)
  where m.id = ord.id
    and m.property_id = p_property_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'media.reordered',
    'property',
    p_property_id,
    jsonb_build_object('ordered_ids', to_jsonb(p_ordered_ids))
  );
end;
$$;

revoke all on function public.set_property_cover(uuid, uuid) from public;
revoke all on function public.reorder_property_media(uuid, uuid[]) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.set_property_cover(uuid, uuid) from anon;
    revoke all on function public.reorder_property_media(uuid, uuid[]) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.set_property_cover(uuid, uuid) to authenticated;
    grant execute on function public.reorder_property_media(uuid, uuid[]) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.set_property_cover(uuid, uuid) to service_role;
    grant execute on function public.reorder_property_media(uuid, uuid[]) to service_role;
  end if;
end
$$;
