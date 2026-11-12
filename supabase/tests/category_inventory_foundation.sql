-- Additive category mapping and quantity. Does not create rooms or holds.

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0000000000aa', 'admin@example.com')
on conflict (id) do nothing;

update public.profiles
set role = 'admin', full_name = coalesce(nullif(full_name, ''), 'Admin')
where id = '00000000-0000-0000-0000-0000000000aa';

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', false);

insert into public.properties (id, slug, title, type, city)
values
  ('a0000000-0000-0000-0000-000000000001', 'cat-unmapped', 'Unmapped Stay', 'Apartment', 'Accra'),
  ('a0000000-0000-0000-0000-000000000002', 'cat-deluxe', 'Deluxe Stay', 'Hotel', 'Accra'),
  ('a0000000-0000-0000-0000-000000000003', 'cat-single', 'Single Stay', 'Suite', 'Accra');

insert into public.property_pricing (property_id, nightly_rate, cleaning_fee, service_fee_rate)
values
  ('a0000000-0000-0000-0000-000000000001', 80, 0, 0),
  ('a0000000-0000-0000-0000-000000000002', 120, 0, 0),
  ('a0000000-0000-0000-0000-000000000003', 90, 0, 0);

insert into public.listing_category_maps (
  property_id, pms_hotel_id, pms_category_id, category_name, unit_count
) values
  (
    'a0000000-0000-0000-0000-000000000002',
    'b0000000-0000-0000-0000-000000000001',
    'c0000000-0000-0000-0000-000000000002',
    'Deluxe',
    3
  ),
  (
    'a0000000-0000-0000-0000-000000000003',
    'b0000000-0000-0000-0000-000000000001',
    'c0000000-0000-0000-0000-000000000003',
    'Single',
    1
  );

do $$
begin
  begin
    insert into public.listing_category_maps (
      property_id, pms_hotel_id, pms_category_id, unit_count
    ) values (
      'a0000000-0000-0000-0000-000000000001',
      'b0000000-0000-0000-0000-000000000001',
      'c0000000-0000-0000-0000-000000000002',
      1
    );
    raise exception 'duplicate PMS category identity was accepted';
  exception
    when unique_violation then
      null;
  end;
end $$;

-- Existing enquiry insert without quantity remains valid and defaults to 1.
insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total
) values (
  'd0000000-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000001',
  '2028-01-01', '2028-01-04', 2, 'Unmapped', 'unmap@example.com', '1',
  1, 0, 0, 1
);

do $$
begin
  if (
    select quantity from public.enquiries where id = 'd0000000-0000-0000-0000-000000000001'
  ) is distinct from 1 then
    raise exception 'unmapped enquiry did not default quantity to 1';
  end if;
  if (
    select pms_category_id from public.enquiries where id = 'd0000000-0000-0000-0000-000000000001'
  ) is not null then
    raise exception 'unmapped enquiry stored a category';
  end if;
  if exists (
    select 1 from public.availability_blocks
    where property_id = 'a0000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'enquiry insert reserved inventory';
  end if;
end $$;

-- Mapped listing stamps trusted category. Forged ids are rejected.
insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total
) values (
  'd0000000-0000-0000-0000-000000000002',
  'a0000000-0000-0000-0000-000000000002',
  '2028-02-01', '2028-02-04', 2, 'Mapped', 'map@example.com', '1',
  1, 0, 0, 1
);

do $$
begin
  if (
    select pms_category_id from public.enquiries
    where id = 'd0000000-0000-0000-0000-000000000002'
  ) is distinct from 'c0000000-0000-0000-0000-000000000002' then
    raise exception 'mapped enquiry did not stamp the trusted category';
  end if;
  if (
    select quantity from public.enquiries where id = 'd0000000-0000-0000-0000-000000000002'
  ) is distinct from 1 then
    raise exception 'mapped enquiry quantity was not 1';
  end if;

  begin
    insert into public.enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total, pms_category_id
    ) values (
      'd0000000-0000-0000-0000-0000000000f1',
      'a0000000-0000-0000-0000-000000000002',
      '2028-03-01', '2028-03-04', 2, 'Forged', 'forged@example.com', '1',
      1, 0, 0, 1, 'c0000000-0000-0000-0000-000000000099'
    );
    raise exception 'forged category id was accepted';
  exception
    when check_violation then
      null;
  end;

  begin
    insert into public.enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total, pms_category_id
    ) values (
      'd0000000-0000-0000-0000-0000000000f2',
      'a0000000-0000-0000-0000-000000000001',
      '2028-03-01', '2028-03-04', 2, 'Unmapped claim', 'claim@example.com', '1',
      1, 0, 0, 1, 'c0000000-0000-0000-0000-000000000002'
    );
    raise exception 'unmapped listing accepted a claimed category';
  exception
    when check_violation then
      null;
  end;

  begin
    insert into public.enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total, quantity
    ) values (
      'd0000000-0000-0000-0000-0000000000f3',
      'a0000000-0000-0000-0000-000000000002',
      '2028-03-10', '2028-03-12', 2, 'Zero', 'zero@example.com', '1',
      1, 0, 0, 1, 0
    );
    raise exception 'quantity 0 was accepted';
  exception
    when check_violation then
      null;
  end;
end $$;

-- Single-unit category stays quantity 1. Approval still writes one property block.
insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total
) values (
  'd0000000-0000-0000-0000-000000000003',
  'a0000000-0000-0000-0000-000000000003',
  '2028-04-01', '2028-04-04', 1, 'Single', 'single@example.com', '1',
  1, 0, 0, 1
);

do $$
declare
  bid uuid;
  blocks integer;
  gist text;
begin
  if (
    select unit_count from public.listing_category_maps
    where property_id = 'a0000000-0000-0000-0000-000000000003'
  ) is distinct from 1 then
    raise exception 'single-unit map unit_count was not 1';
  end if;

  bid := public.approve_enquiry('d0000000-0000-0000-0000-000000000003', null);

  if (
    select quantity from public.bookings where id = bid
  ) is distinct from 1 then
    raise exception 'approved booking quantity was not 1';
  end if;
  if (
    select pms_category_id from public.bookings where id = bid
  ) is distinct from 'c0000000-0000-0000-0000-000000000003' then
    raise exception 'approved booking did not copy category identity';
  end if;

  select count(*) into blocks
  from public.availability_blocks
  where booking_id = bid and reason = 'booked';
  if blocks <> 1 then
    raise exception 'quantity-1 approval did not write exactly one booked block';
  end if;

  select pg_get_constraintdef(oid) into gist
  from pg_constraint
  where conname = 'availability_blocks_no_overlap';
  if gist is distinct from
     'EXCLUDE USING gist (property_id WITH =, daterange(start_date, end_date, ''[)''::text) WITH &&)'
  then
    raise exception 'availability exclusion changed: %', gist;
  end if;
end $$;

-- Existing booking rows remain valid with default quantity 1.
insert into public.bookings (
  id, property_id, check_in, check_out, guests, guest_name, guest_email, guest_phone,
  status, nightly_rate, nights, cleaning_fee, service_fee, total
) values (
  'e0000000-0000-0000-0000-000000000001',
  'a0000000-0000-0000-0000-000000000001',
  '2028-05-01', '2028-05-03', 2, 'Legacy', 'legacy@example.com', '1',
  'confirmed', 80, 2, 0, 0, 160
);

do $$
begin
  if (
    select quantity from public.bookings where id = 'e0000000-0000-0000-0000-000000000001'
  ) is distinct from 1 then
    raise exception 'legacy booking did not default quantity to 1';
  end if;
end $$;
