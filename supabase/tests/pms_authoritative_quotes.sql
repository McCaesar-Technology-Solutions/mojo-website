-- Option A quote path. Default remains legacy. Does not enable public listing prices.

begin;

insert into auth.users (id, email)
values ('00000000-0000-0000-0000-0000000000aa', 'admin@example.com')
on conflict (id) do nothing;

update public.profiles
set role = 'admin', full_name = coalesce(nullif(full_name, ''), 'Admin')
where id = '00000000-0000-0000-0000-0000000000aa';

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', false);

insert into public.properties (id, slug, title, type, city)
values
  ('e0000000-0000-0000-0000-000000000001', 'quote-legacy', 'Legacy Quote Stay', 'Apartment', 'Accra'),
  ('e0000000-0000-0000-0000-000000000002', 'quote-pms', 'PMS Quote Stay', 'Hotel', 'Accra');

insert into public.property_pricing (property_id, nightly_rate, cleaning_fee, service_fee_rate)
values
  ('e0000000-0000-0000-0000-000000000001', 100, 40, 0.1),
  ('e0000000-0000-0000-0000-000000000002', 200, 75, 0.05);

insert into public.listing_category_maps (
  property_id, pms_hotel_id, pms_category_id, category_name, unit_count
) values (
  'e0000000-0000-0000-0000-000000000002',
  'f0000000-0000-0000-0000-000000000001',
  'f0000000-0000-0000-0000-000000000002',
  'Deluxe',
  2
);

select public.upsert_listing_pms_price(
  'e0000000-0000-0000-0000-000000000002'::uuid,
  'f0000000-0000-0000-0000-000000000001'::uuid,
  'f0000000-0000-0000-0000-000000000002'::uuid,
  'GHS',
  800,
  5000,
  18000,
  '2026-11-14T10:00:00Z'::timestamptz
);

do $$
begin
  if (
    select new_enquiry_quote_source from public.website_pricing_settings where id = 1
  ) is distinct from 'legacy'
  or (
    select public_listing_price_source from public.website_pricing_settings where id = 1
  ) is distinct from 'legacy'
  then
    raise exception 'pricing gates must default to legacy';
  end if;
end $$;

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total
) values (
  'e1000000-0000-0000-0000-000000000001',
  'e0000000-0000-0000-0000-000000000001',
  '2028-03-01', '2028-03-04', 2, 'Legacy Guest', 'legacy-quote@example.com', '1',
  1, 0, 0, 1
);

do $$
declare
  q public.enquiries%rowtype;
begin
  select * into q from public.enquiries where id = 'e1000000-0000-0000-0000-000000000001';
  if q.nightly_rate <> 100 or q.cleaning_fee <> 40 or q.service_fee <> 30 or q.total <> 370 then
    raise exception 'legacy public quote path changed: % % % %', q.nightly_rate, q.cleaning_fee, q.service_fee, q.total;
  end if;
  if q.price_source is distinct from 'property_pricing' then
    raise exception 'legacy insert price_source %', q.price_source;
  end if;
end $$;

update public.enquiries
set check_out = '2028-03-06'
where id = 'e1000000-0000-0000-0000-000000000001';

do $$
declare
  q public.enquiries%rowtype;
begin
  select * into q from public.enquiries where id = 'e1000000-0000-0000-0000-000000000001';
  if q.check_out <> '2028-03-06' then
    raise exception 'date update was not stored';
  end if;
  if q.nightly_rate <> 100 or q.cleaning_fee <> 40 or q.service_fee <> 30 or q.total <> 370 then
    raise exception 'historical enquiry quote was silently repriced: %', q.total;
  end if;
end $$;

update public.website_pricing_settings
set new_enquiry_quote_source = 'pms'
where id = 1;

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total,
  quote_source_updated_at, accepted_nightly_rate
) values (
  'e1000000-0000-0000-0000-000000000002',
  'e0000000-0000-0000-0000-000000000002',
  '2028-04-01', '2028-04-04', 2, 'Pms Guest', 'pms-quote@example.com', '1',
  1, 0, 0, 1,
  '2026-11-14T10:00:00Z'::timestamptz,
  800
);

do $$
declare
  q public.enquiries%rowtype;
  catalog_cleaning numeric;
begin
  select * into q from public.enquiries where id = 'e1000000-0000-0000-0000-000000000002';
  if q.cleaning_fee <> 0 or q.service_fee <> 0 then
    raise exception 'PMS quote included website fees: cleaning % service %', q.cleaning_fee, q.service_fee;
  end if;
  if q.nightly_rate <> 800 or q.total <> 2400 or q.price_source is distinct from 'pms_list' then
    raise exception 'PMS quote was not the verified list stay subtotal: % % %', q.nightly_rate, q.total, q.price_source;
  end if;
  select cleaning_fee into catalog_cleaning
  from public.property_pricing
  where property_id = 'e0000000-0000-0000-0000-000000000002';
  if catalog_cleaning <> 75 then
    raise exception 'property_pricing was rewritten by the PMS quote path';
  end if;
end $$;

do $$
begin
  begin
    insert into public.enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total,
      quote_source_updated_at, accepted_nightly_rate
    ) values (
      'e1000000-0000-0000-0000-000000000003',
      'e0000000-0000-0000-0000-000000000001',
      '2028-05-01', '2028-05-03', 2, 'Missing Pms', 'missing-pms@example.com', '1',
      1, 0, 0, 1,
      '2026-11-14T10:00:00Z'::timestamptz,
      100
    );
    raise exception 'unverified website price was used when PMS pricing was missing';
  exception
    when others then
      if sqlerrm <> 'PMS pricing unavailable' then
        raise exception 'missing PMS price error %', sqlerrm;
      end if;
  end;

  begin
    insert into public.enquiries (
      id, property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total,
      quote_source_updated_at, accepted_nightly_rate
    ) values (
      'e1000000-0000-0000-0000-000000000004',
      'e0000000-0000-0000-0000-000000000002',
      '2028-05-10', '2028-05-12', 2, 'Stale Pms', 'stale-pms@example.com', '1',
      1, 0, 0, 1,
      '2020-01-01T00:00:00Z'::timestamptz,
      800
    );
    raise exception 'stale displayed quote was accepted';
  exception
    when others then
      if sqlerrm <> 'PMS quote is stale' then
        raise exception 'stale PMS quote error %', sqlerrm;
      end if;
  end;
end $$;

update public.property_pricing
set nightly_rate = 999, cleaning_fee = 200, service_fee_rate = 0.5
where property_id = 'e0000000-0000-0000-0000-000000000002';

do $$
declare
  bid uuid;
begin
  bid := public.approve_enquiry('e1000000-0000-0000-0000-000000000002', null);
  if not exists (
    select 1 from public.bookings
    where id = bid
      and nightly_rate = 800
      and cleaning_fee = 0
      and service_fee = 0
      and total = 2400
  ) then
    raise exception 'approval silently repriced the stored PMS quote';
  end if;
  if exists (
    select 1 from public.enquiries
    where id = 'e1000000-0000-0000-0000-000000000002'
      and (cleaning_fee <> 0 or total <> 2400)
  ) then
    raise exception 'approval rewrote the historical enquiry quote';
  end if;
end $$;

update public.website_pricing_settings
set new_enquiry_quote_source = 'legacy'
where id = 1;

do $$
begin
  if (
    select public_listing_price_source from public.website_pricing_settings where id = 1
  ) is distinct from 'legacy' then
    raise exception 'public listing price source was activated during CP-A05.16';
  end if;
end $$;

commit;
