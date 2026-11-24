-- Local synthetic checks for annual rate compatibility.
-- Does not flip website_pricing_settings and does not rewrite historical rows.

begin;

select public.upsert_listing_category_map(
  '11111111-1111-4111-8111-111111111111'::uuid,
  true,
  '22222222-2222-4222-8222-222222222222'::uuid,
  '33333333-3333-4333-8333-333333333333'::uuid,
  'Deluxe',
  2,
  true
);

select public.upsert_listing_pms_price(
  '11111111-1111-4111-8111-111111111111'::uuid,
  '22222222-2222-4222-8222-222222222222'::uuid,
  '33333333-3333-4333-8333-333333333333'::uuid,
  'GHS',
  800,
  5000,
  18000,
  now(),
  null
);

do $$
declare
  annual numeric;
begin
  select annual_rate into annual
  from public.listing_pms_prices
  where property_id = '11111111-1111-4111-8111-111111111111';
  if annual is not null then
    raise exception 'null annual rate should remain null when category has no annual rate';
  end if;
end;
$$;

do $$
begin
  begin
    insert into public.enquiries (
      property_id, check_in, check_out, guests, full_name, email, phone,
      nightly_rate, cleaning_fee, service_fee, total, currency, status,
      accepted_nightly_rate, accepted_stay_total, accepted_rate_basis,
      accepted_annual_rate, quote_fingerprint, quote_expires_at
    ) values (
      '11111111-1111-4111-8111-111111111111',
      current_date + 30, current_date + 395,
      1, 'Annual Guest', 'annual@example.com', '+233000000000',
      800, 0, 0, 96000, 'GHS', 'new',
      800, 96000, 'annual',
      null, 'fp-annual-missing', now() + interval '15 minutes'
    );
    raise exception 'annual basis without accepted_annual_rate was accepted';
  exception
    when check_violation then
      null;
    when others then
      if sqlerrm like '%annual basis without%' then
        raise;
      end if;
  end;
end;
$$;

rollback;
