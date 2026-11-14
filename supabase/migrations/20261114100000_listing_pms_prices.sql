-- Trusted PMS category list prices for mapped website listings.
-- Does not write property_pricing and does not change enquiry quotes.
-- Public clients cannot write this table.

create table public.listing_pms_prices (
  property_id uuid primary key references public.listing_category_maps (property_id) on delete cascade,
  pms_hotel_id uuid not null,
  pms_category_id uuid not null,
  currency text not null default 'GHS' check (currency = 'GHS'),
  nightly_rate numeric(12,2) not null check (nightly_rate > 0),
  weekly_rate numeric(12,2) check (weekly_rate is null or weekly_rate >= 0),
  monthly_rate numeric(12,2) check (monthly_rate is null or monthly_rate >= 0),
  pricing_verified boolean not null default false,
  source_updated_at timestamptz not null,
  synced_at timestamptz not null default now(),
  constraint listing_pms_prices_verified_chk check (
    pricing_verified = true
  )
);

comment on table public.listing_pms_prices is
  'Verified PMS list rates for a mapped website listing. Not the public property_pricing catalog and not a stored enquiry quote.';

create index listing_pms_prices_hotel_category_idx
  on public.listing_pms_prices (pms_hotel_id, pms_category_id);

alter table public.listing_pms_prices enable row level security;

revoke all on table public.listing_pms_prices from public;
revoke all on table public.listing_pms_prices from anon;
revoke all on table public.listing_pms_prices from authenticated;
grant select, insert, update, delete on table public.listing_pms_prices to service_role;

create or replace function public.upsert_listing_pms_price(
  p_property_id uuid,
  p_hotel_id uuid,
  p_category_id uuid,
  p_currency text,
  p_nightly_rate numeric,
  p_weekly_rate numeric default null,
  p_monthly_rate numeric default null,
  p_source_updated_at timestamptz default now()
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
  if coalesce(p_weekly_rate, 0) < 0 or coalesce(p_monthly_rate, 0) < 0 then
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
     and v_existing.monthly_rate is not distinct from p_monthly_rate then
    return jsonb_build_object('ok', true, 'outcome', 'unchanged', 'propertyId', p_property_id);
  end if;

  insert into public.listing_pms_prices (
    property_id, pms_hotel_id, pms_category_id, currency,
    nightly_rate, weekly_rate, monthly_rate, pricing_verified,
    source_updated_at, synced_at
  ) values (
    p_property_id, p_hotel_id, p_category_id, p_currency,
    p_nightly_rate, p_weekly_rate, p_monthly_rate, true,
    coalesce(p_source_updated_at, now()), now()
  )
  on conflict (property_id) do update set
    pms_hotel_id = excluded.pms_hotel_id,
    pms_category_id = excluded.pms_category_id,
    currency = excluded.currency,
    nightly_rate = excluded.nightly_rate,
    weekly_rate = excluded.weekly_rate,
    monthly_rate = excluded.monthly_rate,
    pricing_verified = true,
    source_updated_at = excluded.source_updated_at,
    synced_at = now();

  return jsonb_build_object('ok', true, 'outcome', 'upserted', 'propertyId', p_property_id);
end;
$$;

comment on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz) is
  'Service-role PMS list-price upsert. Requires an existing listing_category_maps row. Does not update property_pricing or enquiries.';

revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz) from public;
revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz) from anon;
revoke all on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz) from authenticated;
grant execute on function public.upsert_listing_pms_price(uuid, uuid, uuid, text, numeric, numeric, numeric, timestamptz) to service_role;
