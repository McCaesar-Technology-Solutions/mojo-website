-- CP-A05.27: annual rate compatibility for PMS stay quotes and list prices.
-- Additive and backward compatible. Does not rewrite historical enquiries or bookings.
-- Does not flip website_pricing_settings away from legacy.

alter table public.listing_pms_prices
  add column if not exists annual_rate numeric(12,2);

alter table public.listing_pms_prices
  drop constraint if exists listing_pms_prices_annual_rate_chk;

alter table public.listing_pms_prices
  add constraint listing_pms_prices_annual_rate_chk
  check (annual_rate is null or annual_rate >= 0);

comment on column public.listing_pms_prices.annual_rate is
  'Optional verified PMS category annual list rate. Null means the category has no annual rate.';

alter table public.enquiries
  add column if not exists accepted_annual_rate numeric(12,2);

comment on column public.enquiries.accepted_annual_rate is
  'PMS annual rate snapshot from the accepted stay quote. Not prorated by the website.';

alter table public.enquiries
  drop constraint if exists enquiries_accepted_rate_basis_chk;

alter table public.enquiries
  add constraint enquiries_accepted_rate_basis_chk
  check (
    accepted_rate_basis is null
    or accepted_rate_basis in ('nightly', 'weekly', 'monthly', 'annual')
  );

alter table public.enquiries
  drop constraint if exists enquiries_accepted_annual_when_selected_chk;

alter table public.enquiries
  add constraint enquiries_accepted_annual_when_selected_chk
  check (
    accepted_rate_basis is distinct from 'annual'
    or (accepted_annual_rate is not null and accepted_annual_rate > 0)
  );

revoke insert (accepted_annual_rate) on public.enquiries from anon, authenticated;
revoke update (accepted_annual_rate) on public.enquiries from anon, authenticated;

create or replace function public.reprice_enquiry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  pr public.property_pricing%rowtype;
  lp public.listing_pms_prices%rowtype;
  n int;
  subtotal numeric(12,2);
  v_source text;
begin
  if new.check_out <= new.check_in then
    raise exception 'check_out must be after check_in';
  end if;

  if tg_op = 'UPDATE' then
    new.nightly_rate := old.nightly_rate;
    new.cleaning_fee := old.cleaning_fee;
    new.service_fee := old.service_fee;
    new.total := old.total;
    new.currency := old.currency;
    new.price_source := old.price_source;
    new.quote_source_updated_at := old.quote_source_updated_at;
    new.accepted_nightly_rate := old.accepted_nightly_rate;
    new.accepted_stay_total := old.accepted_stay_total;
    new.accepted_rate_basis := old.accepted_rate_basis;
    new.accepted_weekly_rate := old.accepted_weekly_rate;
    new.accepted_monthly_rate := old.accepted_monthly_rate;
    new.accepted_annual_rate := old.accepted_annual_rate;
    new.quote_fingerprint := old.quote_fingerprint;
    new.quote_expires_at := old.quote_expires_at;
    return new;
  end if;

  select coalesce(
    (
      select s.new_enquiry_quote_source
      from public.website_pricing_settings s
      where s.id = 1
    ),
    'legacy'
  )
  into v_source;

  n := (new.check_out - new.check_in);

  if v_source = 'pms' then
    select * into lp
    from public.listing_pms_prices
    where property_id = new.property_id
      and pricing_verified = true
      and nightly_rate > 0;

    if not found then
      raise exception 'PMS pricing unavailable';
    end if;

    if new.accepted_nightly_rate is null
       or new.accepted_stay_total is null
       or new.accepted_rate_basis is null
       or new.quote_fingerprint is null
       or new.quote_expires_at is null then
      raise exception 'PMS quote is stale';
    end if;
    if new.quote_expires_at <= now() then
      raise exception 'PMS quote is stale';
    end if;

    -- Accepted PMS stay total is authoritative. Never recompute as nightly * nights.
    new.nightly_rate := lp.nightly_rate;
    new.cleaning_fee := 0;
    new.service_fee := 0;
    new.total := new.accepted_stay_total;
    new.currency := 'GHS';
    new.price_source := 'pms_list';
    return new;
  end if;

  select * into pr from public.property_pricing where property_id = new.property_id;
  if not found then
    raise exception 'property has no pricing';
  end if;

  subtotal := pr.nightly_rate * n;
  new.nightly_rate := pr.nightly_rate;
  new.cleaning_fee := pr.cleaning_fee;
  new.service_fee := round(subtotal * pr.service_fee_rate);
  new.total := subtotal + pr.cleaning_fee + new.service_fee;
  new.currency := 'GHS';
  new.price_source := 'property_pricing';
  return new;
end;
$$;

comment on function public.reprice_enquiry() is
  'INSERT: legacy catalog unless new_enquiry_quote_source=pms, which stores the accepted PMS stay total including annual. UPDATE preserves stored quotes.';

drop function if exists public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz);

create or replace function public.upsert_listing_pms_price(
  p_property_id uuid,
  p_hotel_id uuid,
  p_category_id uuid,
  p_currency text,
  p_nightly_rate numeric,
  p_weekly_rate numeric default null,
  p_monthly_rate numeric default null,
  p_source_updated_at timestamptz default now(),
  p_annual_rate numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_map public.listing_category_maps%rowtype;
  v_existing public.listing_pms_prices%rowtype;
begin
  if p_property_id is null or p_hotel_id is null or p_category_id is null then
    raise exception 'LISTING_PRICE_INVALID' using errcode = '22023';
  end if;
  if p_currency is distinct from 'GHS' then
    raise exception 'LISTING_PRICE_CURRENCY' using errcode = '22023';
  end if;
  if p_nightly_rate is null or p_nightly_rate <= 0 then
    raise exception 'LISTING_PRICE_INVALID' using errcode = '22023';
  end if;
  if coalesce(p_weekly_rate, 0) < 0
     or coalesce(p_monthly_rate, 0) < 0
     or coalesce(p_annual_rate, 0) < 0 then
    raise exception 'LISTING_PRICE_INVALID' using errcode = '22023';
  end if;

  select * into v_map
  from public.listing_category_maps
  where property_id = p_property_id;

  if not found then
    raise exception 'LISTING_PRICE_UNMAPPED' using errcode = 'P0002';
  end if;

  if v_map.pms_hotel_id is distinct from p_hotel_id
     or v_map.pms_category_id is distinct from p_category_id then
    raise exception 'LISTING_PRICE_CATEGORY' using errcode = '22023';
  end if;

  select * into v_existing
  from public.listing_pms_prices
  where property_id = p_property_id;

  if found
     and v_existing.pricing_verified
     and v_existing.pms_hotel_id = p_hotel_id
     and v_existing.pms_category_id = p_category_id
     and v_existing.currency = p_currency
     and v_existing.nightly_rate = p_nightly_rate
     and v_existing.weekly_rate is not distinct from p_weekly_rate
     and v_existing.monthly_rate is not distinct from p_monthly_rate
     and v_existing.annual_rate is not distinct from p_annual_rate then
    return jsonb_build_object('ok', true, 'outcome', 'unchanged', 'propertyId', p_property_id);
  end if;

  insert into public.listing_pms_prices (
    property_id, pms_hotel_id, pms_category_id, currency,
    nightly_rate, weekly_rate, monthly_rate, annual_rate, pricing_verified,
    source_updated_at, synced_at
  ) values (
    p_property_id, p_hotel_id, p_category_id, p_currency,
    p_nightly_rate, p_weekly_rate, p_monthly_rate, p_annual_rate, true,
    coalesce(p_source_updated_at, now()), now()
  )
  on conflict (property_id) do update set
    pms_hotel_id = excluded.pms_hotel_id,
    pms_category_id = excluded.pms_category_id,
    currency = excluded.currency,
    nightly_rate = excluded.nightly_rate,
    weekly_rate = excluded.weekly_rate,
    monthly_rate = excluded.monthly_rate,
    annual_rate = excluded.annual_rate,
    pricing_verified = true,
    source_updated_at = excluded.source_updated_at,
    synced_at = now();

  return jsonb_build_object('ok', true, 'outcome', 'upserted', 'propertyId', p_property_id);
end;
$$;

comment on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz, numeric) is
  'Service-role PMS list-price upsert including optional annual rate. Does not update property_pricing or enquiries.';

revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz, numeric) from public;
revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz, numeric) from anon;
revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz, numeric) from authenticated;
grant execute on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz, numeric) to service_role;
