-- Distinguish verified PMS sellable capacity from the quantity-1 default.
-- listing_category_maps.unit_count stays NOT NULL default 1 and is not live stock.
-- Physical rooms are not stored on the website.

alter table public.listing_category_maps
  add column sellable_unit_count integer,
  add column capacity_verified boolean not null default false,
  add column capacity_verified_at timestamptz;

alter table public.listing_category_maps
  add constraint listing_category_maps_sellable_unit_count_chk
  check (sellable_unit_count is null or sellable_unit_count >= 0);

alter table public.listing_category_maps
  add constraint listing_category_maps_capacity_verified_chk
  check (
    (capacity_verified = false and sellable_unit_count is null and capacity_verified_at is null)
    or (
      capacity_verified = true
      and sellable_unit_count is not null
      and capacity_verified_at is not null
    )
  );

comment on column public.listing_category_maps.unit_count is
  'Compatibility default of 1. Not verified PMS capacity. Use sellable_unit_count when capacity_verified is true.';
comment on column public.listing_category_maps.sellable_unit_count is
  'Sellable rooms in the PMS category at last trusted sync. Null means unverified. Not used to reserve inventory.';
comment on column public.listing_category_maps.capacity_verified is
  'True only after PMS counted rooms for this category. False (default) means unit_count is not stock.';

create or replace function public.upsert_listing_category_map(
  p_property_id uuid,
  p_active boolean,
  p_hotel_id uuid default null,
  p_category_id uuid default null,
  p_category_name text default null,
  p_sellable_unit_count integer default null,
  p_capacity_verified boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other uuid;
  v_unit integer;
  v_verified_at timestamptz;
begin
  if not exists (select 1 from public.properties where id = p_property_id) then
    raise exception 'LISTING_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if not p_active then
    delete from public.listing_category_maps where property_id = p_property_id;
    return jsonb_build_object('ok', true, 'outcome', 'cleared', 'propertyId', p_property_id);
  end if;

  if p_hotel_id is null or p_category_id is null then
    raise exception 'LISTING_MAP_INVALID'
      using errcode = '22023';
  end if;

  if p_capacity_verified then
    if p_sellable_unit_count is null or p_sellable_unit_count < 0 then
      raise exception 'LISTING_MAP_INVALID'
        using errcode = '22023';
    end if;
    v_verified_at := clock_timestamp();
  else
    if p_sellable_unit_count is not null then
      raise exception 'LISTING_MAP_INVALID'
        using errcode = '22023';
    end if;
    v_verified_at := null;
  end if;

  select m.property_id into v_other
  from public.listing_category_maps m
  where m.pms_hotel_id = p_hotel_id
    and m.pms_category_id = p_category_id
    and m.property_id <> p_property_id;
  if found then
    raise exception 'LISTING_MAP_DUPLICATE'
      using errcode = '23505';
  end if;

  select unit_count into v_unit
  from public.listing_category_maps
  where property_id = p_property_id;
  v_unit := coalesce(v_unit, 1);
  if p_capacity_verified and p_sellable_unit_count >= 1 then
    v_unit := p_sellable_unit_count;
  end if;

  insert into public.listing_category_maps (
    property_id, pms_hotel_id, pms_category_id, category_name,
    unit_count, sellable_unit_count, capacity_verified, capacity_verified_at
  ) values (
    p_property_id, p_hotel_id, p_category_id, p_category_name,
    v_unit, p_sellable_unit_count, p_capacity_verified, v_verified_at
  )
  on conflict (property_id) do update
  set
    pms_hotel_id = excluded.pms_hotel_id,
    pms_category_id = excluded.pms_category_id,
    category_name = excluded.category_name,
    unit_count = excluded.unit_count,
    sellable_unit_count = excluded.sellable_unit_count,
    capacity_verified = excluded.capacity_verified,
    capacity_verified_at = excluded.capacity_verified_at;

  return jsonb_build_object(
    'ok', true,
    'outcome', 'upserted',
    'propertyId', p_property_id,
    'capacityVerified', p_capacity_verified,
    'sellableUnitCount', p_sellable_unit_count
  );
end;
$$;

comment on function public.upsert_listing_category_map(uuid, boolean, uuid, uuid, text, integer, boolean) is
  'Service-role PMS sync. Writes listing→category identity. Does not allocate inventory or change availability_blocks.';

revoke all on function public.upsert_listing_category_map(uuid, boolean, uuid, uuid, text, integer, boolean) from public;
revoke all on function public.upsert_listing_category_map(uuid, boolean, uuid, uuid, text, integer, boolean) from anon;
revoke all on function public.upsert_listing_category_map(uuid, boolean, uuid, uuid, text, integer, boolean) from authenticated;
grant execute on function public.upsert_listing_category_map(uuid, boolean, uuid, uuid, text, integer, boolean) to service_role;
