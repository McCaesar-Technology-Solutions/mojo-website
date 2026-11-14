-- PMS date-range stay quotes. Amount is copied from the accepted PMS quote.
-- Website SQL does not reimplement calculateStayTotal.

alter table public.enquiries
  add column if not exists accepted_stay_total numeric(12,2);

alter table public.enquiries
  add column if not exists accepted_rate_basis text;

alter table public.enquiries
  add column if not exists accepted_weekly_rate numeric(12,2);

alter table public.enquiries
  add column if not exists accepted_monthly_rate numeric(12,2);

alter table public.enquiries
  add column if not exists quote_fingerprint text;

alter table public.enquiries
  add column if not exists quote_expires_at timestamptz;

alter table public.enquiries
  drop constraint if exists enquiries_accepted_rate_basis_chk;

alter table public.enquiries
  add constraint enquiries_accepted_rate_basis_chk
  check (
    accepted_rate_basis is null
    or accepted_rate_basis in ('nightly', 'weekly', 'monthly')
  );

comment on column public.enquiries.accepted_stay_total is
  'PMS-calculated accommodation subtotal accepted by the guest. Not recomputed from nightly * nights.';
comment on column public.enquiries.quote_fingerprint is
  'HMAC of the PMS stay-quote identity. Weekly-only rate changes mint a new fingerprint.';

revoke insert (
  accepted_stay_total,
  accepted_rate_basis,
  accepted_weekly_rate,
  accepted_monthly_rate,
  quote_fingerprint,
  quote_expires_at
) on public.enquiries from anon, authenticated;

revoke update (
  accepted_stay_total,
  accepted_rate_basis,
  accepted_weekly_rate,
  accepted_monthly_rate,
  quote_fingerprint,
  quote_expires_at
) on public.enquiries from anon, authenticated;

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

    -- Listing rates may lag PMS. Stay identity is the accepted PMS quote, not nightly * nights.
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
  'INSERT: legacy catalog unless new_enquiry_quote_source=pms, which stores the accepted PMS stay total. UPDATE preserves stored quotes.';

drop trigger if exists enquiries_reprice on public.enquiries;
create trigger enquiries_reprice
  before insert or update on public.enquiries
  for each row execute function public.reprice_enquiry();
