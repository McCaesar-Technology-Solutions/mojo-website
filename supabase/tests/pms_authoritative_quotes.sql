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
  quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
  accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
) values (
  'e1000000-0000-0000-0000-000000000002',
  'e0000000-0000-0000-0000-000000000002',
  '2028-04-01', '2028-04-04', 2, 'Pms Guest', 'pms-quote@example.com', '1',
  1, 0, 0, 1,
  '2026-11-14T10:00:00Z'::timestamptz,
  800, 5000, 18000,
  2400, 'nightly', 'sql-3n', now() + interval '1 hour'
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
      quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
      accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
    ) values (
      'e1000000-0000-0000-0000-000000000003',
      'e0000000-0000-0000-0000-000000000001',
      '2028-05-01', '2028-05-03', 2, 'Missing Pms', 'missing-pms@example.com', '1',
      1, 0, 0, 1,
      '2026-11-14T10:00:00Z'::timestamptz,
      100, 0, 0,
      200, 'nightly', 'sql-missing', now() + interval '1 hour'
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
      quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
      accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
    ) values (
      'e1000000-0000-0000-0000-000000000004',
      'e0000000-0000-0000-0000-000000000002',
      '2028-05-10', '2028-05-12', 2, 'Stale Pms', 'stale-pms@example.com', '1',
      1, 0, 0, 1,
      '2026-11-14T10:00:00Z'::timestamptz,
      800, 5000, 18000,
      1600, 'nightly', 'sql-stale', now() - interval '1 minute'
    );
    raise exception 'expired displayed quote was accepted';
  exception
    when others then
      if sqlerrm <> 'PMS quote is stale' then
        raise exception 'stale PMS quote error %', sqlerrm;
      end if;
  end;
end $$;

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total,
  quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
  accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
) values (
  'e1000000-0000-0000-0000-000000000005',
  'e0000000-0000-0000-0000-000000000002',
  '2028-06-01', '2028-06-08', 2, 'Weekly Guest', 'weekly-quote@example.com', '1',
  1, 0, 0, 1,
  '2026-11-14T10:00:00Z'::timestamptz,
  800, 5000, 18000,
  5000, 'weekly', 'sql-7n', now() + interval '1 hour'
);

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total,
  quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
  accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
) values (
  'e1000000-0000-0000-0000-000000000006',
  'e0000000-0000-0000-0000-000000000002',
  '2028-06-01', '2028-07-01', 2, 'Monthly Guest', 'monthly-quote@example.com', '1',
  1, 0, 0, 1,
  '2026-11-14T10:00:00Z'::timestamptz,
  800, 5000, 18000,
  18000, 'monthly', 'sql-30n', now() + interval '1 hour'
);

do $$
declare
  weekly_total numeric;
  monthly_total numeric;
  hold_count int;
begin
  select total into weekly_total from public.enquiries where id = 'e1000000-0000-0000-0000-000000000005';
  select total into monthly_total from public.enquiries where id = 'e1000000-0000-0000-0000-000000000006';
  if weekly_total <> 5000 then
    raise exception '7-night PMS quote was not stored as 5000: %', weekly_total;
  end if;
  if monthly_total <> 18000 then
    raise exception '30-night PMS quote was not stored as 18000: %', monthly_total;
  end if;
  select count(*) into hold_count
  from public.availability_blocks
  where property_id = 'e0000000-0000-0000-0000-000000000002';
  if hold_count <> 0 then
    raise exception 'enquiry insert created occupancy holds: %', hold_count;
  end if;
end $$;

insert into public.enquiries (
  id, property_id, check_in, check_out, guests, full_name, email, phone,
  nightly_rate, cleaning_fee, service_fee, total,
  quote_source_updated_at, accepted_nightly_rate, accepted_weekly_rate, accepted_monthly_rate,
  accepted_stay_total, accepted_rate_basis, quote_fingerprint, quote_expires_at
) values (
  'e1000000-0000-0000-0000-000000000007',
  'e0000000-0000-0000-0000-000000000002',
  '2028-08-01', '2028-08-08', 2, 'Pms Ahead', 'pms-ahead@example.com', '1',
  1, 0, 0, 1,
  '2026-11-14T10:00:00Z'::timestamptz,
  800, 5600, 18000,
  5600, 'weekly', 'sql-pms-ahead', now() + interval '1 hour'
);

do $$
declare
  stored numeric;
begin
  select total into stored from public.enquiries where id = 'e1000000-0000-0000-0000-000000000007';
  if stored <> 5600 then
    raise exception 'PMS stay total was rejected because website list rates lagged: %', stored;
  end if;
end $$;

update public.enquiries
set total = 1, accepted_stay_total = 1, nightly_rate = 1
where id = 'e1000000-0000-0000-0000-000000000007';

do $$
declare
  q public.enquiries%rowtype;
begin
  select * into q from public.enquiries where id = 'e1000000-0000-0000-0000-000000000007';
  if q.total <> 5600 or q.accepted_stay_total <> 5600 or q.nightly_rate <> 800 then
    raise exception 'historical PMS quote was overwritten: % % %', q.total, q.accepted_stay_total, q.nightly_rate;
  end if;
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
