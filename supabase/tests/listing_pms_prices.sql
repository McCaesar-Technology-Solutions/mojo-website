-- Local synthetic checks for trusted PMS list prices.
-- Does not modify property_pricing public catalog rows except fixture setup.
-- Does not capture payments.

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
  '2026-11-14T10:00:00Z'::timestamptz,
  96000
);

do $$
declare
  again jsonb;
  nightly numeric;
  annual numeric;
begin
  again := public.upsert_listing_pms_price(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    '33333333-3333-4333-8333-333333333333'::uuid,
    'GHS',
    800,
    5000,
    18000,
    '2026-11-14T11:00:00Z'::timestamptz,
    96000
  );
  if again ->> 'outcome' <> 'unchanged' then
    raise exception 'repeated price sync was not idempotent: %', again;
  end if;

  update public.listing_pms_prices
  set nightly_rate = 900
  where property_id = '11111111-1111-4111-8111-111111111111';

  -- Direct table writes are service-role only in app; this proof uses the same session.
  -- Restore through the RPC to confirm an update path.
  perform public.upsert_listing_pms_price(
    '11111111-1111-4111-8111-111111111111'::uuid,
    '22222222-2222-4222-8222-222222222222'::uuid,
    '33333333-3333-4333-8333-333333333333'::uuid,
    'GHS',
    850,
    5000,
    18000,
    '2026-11-14T12:00:00Z'::timestamptz,
    96000
  );
  select nightly_rate, annual_rate into nightly, annual
  from public.listing_pms_prices
  where property_id = '11111111-1111-4111-8111-111111111111';
  if nightly <> 850 then
    raise exception 'updated PMS list price was not stored';
  end if;
  if annual <> 96000 then
    raise exception 'annual PMS list price was not stored';
  end if;
end;
$$;

do $$
begin
  begin
    perform public.upsert_listing_pms_price(
      '11111111-1111-4111-8111-111111111111'::uuid,
      '22222222-2222-4222-8222-222222222222'::uuid,
      '44444444-4444-4444-8444-444444444444'::uuid,
      'GHS',
      800,
      null,
      null,
      now()
    );
    raise exception 'wrong category was accepted';
  exception
    when others then
      if sqlerrm not like '%LISTING_PRICE_CATEGORY%' then
        raise;
      end if;
  end;

  begin
    perform public.upsert_listing_pms_price(
      '99999999-9999-4999-8999-999999999999'::uuid,
      '22222222-2222-4222-8222-222222222222'::uuid,
      '33333333-3333-4333-8333-333333333333'::uuid,
      'GHS',
      800,
      null,
      null,
      now()
    );
    raise exception 'unmapped listing was accepted';
  exception
    when others then
      if sqlerrm not like '%LISTING_PRICE_UNMAPPED%' and sqlerrm not like '%LISTING_PRICE_INVALID%' then
        raise;
      end if;
  end;
end;
$$;

rollback;
