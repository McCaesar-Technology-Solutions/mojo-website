-- Trusted listing-map upsert. Does not allocate occupancy.

insert into public.properties (id, slug, title, type, city)
values
  ('f0000000-0000-0000-0000-000000000001', 'sync-a', 'Sync A', 'Apartment', 'Accra'),
  ('f0000000-0000-0000-0000-000000000002', 'sync-b', 'Sync B', 'Hotel', 'Accra');

insert into public.property_pricing (property_id, nightly_rate, cleaning_fee, service_fee_rate)
values
  ('f0000000-0000-0000-0000-000000000001', 100, 0, 0),
  ('f0000000-0000-0000-0000-000000000002', 90, 0, 0);

select public.upsert_listing_category_map(
  'f0000000-0000-0000-0000-000000000001',
  true,
  'b1000000-0000-0000-0000-000000000001',
  'c1000000-0000-0000-0000-000000000001',
  'Deluxe',
  2,
  true
);

do $$
declare
  again jsonb;
begin
  if (
    select capacity_verified from public.listing_category_maps
    where property_id = 'f0000000-0000-0000-0000-000000000001'
  ) is not true then
    raise exception 'verified sync did not set capacity_verified';
  end if;
  if (
    select sellable_unit_count from public.listing_category_maps
    where property_id = 'f0000000-0000-0000-0000-000000000001'
  ) is distinct from 2 then
    raise exception 'verified sync did not store sellable capacity';
  end if;

  again := public.upsert_listing_category_map(
    'f0000000-0000-0000-0000-000000000001',
    true,
    'b1000000-0000-0000-0000-000000000001',
    'c1000000-0000-0000-0000-000000000001',
    'Deluxe',
    2,
    true
  );
  if again->>'outcome' is distinct from 'upserted' then
    raise exception 'duplicate sync was not idempotent: %', again;
  end if;
  if (
    select count(*) from public.listing_category_maps
    where pms_category_id = 'c1000000-0000-0000-0000-000000000001'
  ) <> 1 then
    raise exception 'duplicate sync created another map';
  end if;
end $$;

do $$
begin
  begin
    perform public.upsert_listing_category_map(
      'f0000000-0000-0000-0000-000000000002',
      true,
      'b1000000-0000-0000-0000-000000000001',
      'c1000000-0000-0000-0000-000000000001',
      'Deluxe',
      1,
      true
    );
    raise exception 'second listing was allowed to share a PMS category';
  exception
    when unique_violation then
      null;
  end;
end $$;

select public.upsert_listing_category_map(
  'f0000000-0000-0000-0000-000000000002',
  true,
  'b1000000-0000-0000-0000-000000000001',
  'c1000000-0000-0000-0000-000000000002',
  'Single',
  1,
  true
);

do $$
begin
  perform public.upsert_listing_category_map(
    'f0000000-0000-0000-0000-000000000002',
    true,
    'b1000000-0000-0000-0000-000000000001',
    'c1000000-0000-0000-0000-000000000002',
    'Single',
    3,
    true
  );
  if (
    select sellable_unit_count from public.listing_category_maps
    where property_id = 'f0000000-0000-0000-0000-000000000002'
  ) is distinct from 3 then
    raise exception 'capacity change was not stored';
  end if;

  begin
    perform public.upsert_listing_category_map(
      'f0000000-0000-0000-0000-000000000002',
      true,
      'b1000000-0000-0000-0000-000000000001',
      'c1000000-0000-0000-0000-000000000002',
      'Single',
      4,
      false
    );
    raise exception 'unverified payload with a unit count was accepted';
  exception
    when invalid_parameter_value then
      null;
  end;
end $$;

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total
) values (
  'f1000000-0000-0000-0000-000000000001',
  'f0000000-0000-0000-0000-000000000002',
  '2028-06-01', '2028-06-04', 1, 'Sync Guest', 'sync@example.com', '1',
  1, 0, 0, 1
);

do $$
begin
  if (
    select quantity from public.enquiries where id = 'f1000000-0000-0000-0000-000000000001'
  ) is distinct from 1 then
    raise exception 'mapped enquiry quantity was not 1';
  end if;
  if exists (
    select 1 from public.availability_blocks
    where property_id = 'f0000000-0000-0000-0000-000000000002'
  ) then
    raise exception 'listing-map sync or enquiry insert reserved inventory';
  end if;
  if (
    select pg_get_constraintdef(oid) from pg_constraint
    where conname = 'availability_blocks_no_overlap'
  ) is distinct from
     'EXCLUDE USING gist (property_id WITH =, daterange(start_date, end_date, ''[)''::text) WITH &&)'
  then
    raise exception 'availability exclusion changed';
  end if;
end $$;

select public.upsert_listing_category_map(
  'f0000000-0000-0000-0000-000000000001',
  false,
  null,
  null,
  null,
  null,
  false
);

do $$
begin
  if exists (
    select 1 from public.listing_category_maps
    where property_id = 'f0000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'inactive sync did not clear the listing map';
  end if;
end $$;
