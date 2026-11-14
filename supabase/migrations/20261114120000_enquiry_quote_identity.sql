-- Accepted PMS quote identity. Public listing/enquiry flags stay legacy by default.
-- Additive: does not rewrite property_pricing or historical quote amounts.

alter table public.enquiries
  add column if not exists quote_source_updated_at timestamptz;

alter table public.enquiries
  add column if not exists accepted_nightly_rate numeric(12,2);

comment on column public.enquiries.quote_source_updated_at is
  'listing_pms_prices.source_updated_at accepted by the guest. Required for new PMS quotes.';
comment on column public.enquiries.accepted_nightly_rate is
  'Nightly rate shown when the guest accepted the quote. Trigger rejects a later PMS rate.';

drop policy if exists website_pricing_settings_public_read on public.website_pricing_settings;
create policy website_pricing_settings_public_read on public.website_pricing_settings
  for select using (true);

grant select on table public.website_pricing_settings to anon, authenticated;

drop policy if exists listing_pms_prices_public_read on public.listing_pms_prices;
create policy listing_pms_prices_public_read on public.listing_pms_prices
  for select using (pricing_verified = true);

drop policy if exists listing_pms_prices_admin_read on public.listing_pms_prices;
create policy listing_pms_prices_admin_read on public.listing_pms_prices
  for select using (public.is_admin());

grant select on table public.listing_pms_prices to anon, authenticated;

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

    if new.quote_source_updated_at is null
       or new.accepted_nightly_rate is null
       or lp.source_updated_at is distinct from new.quote_source_updated_at
       or lp.nightly_rate is distinct from new.accepted_nightly_rate then
      raise exception 'PMS quote is stale';
    end if;

    new.nightly_rate := lp.nightly_rate;
    new.cleaning_fee := 0;
    new.service_fee := 0;
    new.total := round(lp.nightly_rate * n, 2);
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
  'INSERT: legacy catalog unless new_enquiry_quote_source=pms, which requires an accepted quote identity. UPDATE preserves stored quotes.';
