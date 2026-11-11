-- CP-A03.4: atomic property amenity replacement, and amenity delete
-- that refuses while assignments exist.
--
-- property_amenities already has primary key (property_id, amenity_id).
-- This migration does not update or delete existing rows.
--
-- Before applying, confirm there are no duplicate assignments. The primary
-- key makes this return zero rows on a database that applied the init migration:
--
-- select property_id, amenity_id, count(*)
-- from public.property_amenities
-- group by property_id, amenity_id
-- having count(*) > 1;

-- Product rule: an amenity can be deleted only after it is unassigned.
-- The previous ON DELETE CASCADE could remove assignments during a race
-- between the application count check and the delete.
alter table public.property_amenities
  drop constraint property_amenities_amenity_id_fkey;

alter table public.property_amenities
  add constraint property_amenities_amenity_id_fkey
  foreign key (amenity_id) references public.amenities (id) on delete restrict;

comment on constraint property_amenities_amenity_id_fkey on public.property_amenities is
  'Assignments must be removed before an amenity can be deleted.';

create or replace function public.replace_property_amenities(
  p_property_id uuid,
  p_amenity_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  previous_ids uuid[];
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'AMENITY_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  if p_amenity_ids is null then
    raise exception 'AMENITY_INVALID: amenity ids are required'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_amenity_ids) as amenity_id
    group by amenity_id
    having count(*) > 1
  ) then
    raise exception 'AMENITY_INVALID: duplicate amenity ids'
      using errcode = '22023';
  end if;

  perform 1
  from public.properties
  where id = p_property_id
  for update;

  if not found then
    raise exception 'AMENITY_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from unnest(p_amenity_ids) as requested(amenity_id)
    where not exists (
      select 1
      from public.amenities a
      where a.id = requested.amenity_id
    )
  ) then
    raise exception 'AMENITY_INVALID: unknown amenity id'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(amenity_id order by amenity_id), '{}')
  into previous_ids
  from public.property_amenities
  where property_id = p_property_id;

  delete from public.property_amenities
  where property_id = p_property_id;

  insert into public.property_amenities (property_id, amenity_id)
  select p_property_id, requested.amenity_id
  from unnest(p_amenity_ids) as requested(amenity_id);

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'property.amenities_replaced',
    'property',
    p_property_id,
    jsonb_build_object(
      'property_id', p_property_id,
      'previous_amenity_ids', to_jsonb(previous_ids),
      'new_amenity_ids', to_jsonb(p_amenity_ids)
    )
  );
end;
$$;

revoke all on function public.replace_property_amenities(uuid, uuid[]) from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.replace_property_amenities(uuid, uuid[]) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.replace_property_amenities(uuid, uuid[]) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.replace_property_amenities(uuid, uuid[]) to service_role;
  end if;
end
$$;
