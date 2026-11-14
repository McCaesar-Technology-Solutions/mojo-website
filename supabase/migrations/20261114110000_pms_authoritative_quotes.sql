-- Option A: PMS-authoritative new-enquiry quotes, gated off by default.
-- Does not rewrite property_pricing. Does not enable public listing prices.
-- Historical enquiry and booking amounts are preserved on update and approval.

create table public.website_pricing_settings (
  id integer primary key default 1 check (id = 1),
  new_enquiry_quote_source text not null default 'legacy'
    check (new_enquiry_quote_source in ('legacy', 'pms')),
  public_listing_price_source text not null default 'legacy'
    check (public_listing_price_source in ('legacy', 'pms')),
  updated_at timestamptz not null default now()
);

comment on table public.website_pricing_settings is
  'Activation gates for PMS list pricing. Both sources stay legacy until explicitly switched.';

insert into public.website_pricing_settings (id) values (1);

alter table public.website_pricing_settings enable row level security;

revoke all on table public.website_pricing_settings from public;
revoke all on table public.website_pricing_settings from anon;
revoke all on table public.website_pricing_settings from authenticated;
grant select, insert, update, delete on table public.website_pricing_settings to service_role;

create policy website_pricing_settings_admin_read on public.website_pricing_settings
  for select using (public.is_admin());

alter table public.enquiries
  add column if not exists price_source text not null default 'property_pricing';

alter table public.enquiries
  drop constraint if exists enquiries_price_source_chk;

alter table public.enquiries
  add constraint enquiries_price_source_chk
  check (price_source in ('property_pricing', 'pms_list'));

comment on column public.enquiries.price_source is
  'Origin of the stored enquiry quote. Approval copies these amounts; it does not reprice from catalog.';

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
  'INSERT: legacy property_pricing unless new_enquiry_quote_source=pms. UPDATE: preserve stored quote. PMS path never adds website cleaning or service fees.';

create or replace function public.approve_enquiry(p_enquiry_id uuid, p_admin_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.enquiries%rowtype;
  bid uuid;
  n int;
  v_covered boolean;
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;

  select * into e from public.enquiries where id = p_enquiry_id for update;
  if not found then raise exception 'enquiry not found'; end if;
  if e.status in ('approved', 'declined', 'expired') then
    raise exception 'enquiry already closed';
  end if;

  perform public.lock_property_inventory(e.property_id);

  if exists (
    select 1
    from public.availability_blocks b
    where b.property_id = e.property_id
      and public.dates_overlap(b.start_date, b.end_date, e.check_in, e.check_out)
      and (
        b.reason in ('booked', 'manual', 'hold')
        or (
          b.reason = 'pms'
          and not (
            e.pms_reservation_id is not null
            and b.pms_reservation_id = e.pms_reservation_id
          )
          and not (
            e.pms_reservation_id is not null
            and e.pms_sync_error = 'aggregate_verified:' || e.pms_reservation_id::text
            and b.pms_reservation_id is null
            and b.start_date <= e.check_in
            and b.end_date >= e.check_out
          )
        )
      )
  ) then
    raise exception 'dates unavailable';
  end if;

  n := (e.check_out - e.check_in);

  insert into public.bookings (
    property_id, enquiry_id, user_id, check_in, check_out, guests, quantity,
    pms_category_id, guest_name, guest_email, guest_phone, status,
    nightly_rate, nights, cleaning_fee, service_fee, total, currency, admin_notes
  ) values (
    e.property_id, e.id, e.user_id, e.check_in, e.check_out, e.guests,
    coalesce(e.quantity, 1), e.pms_category_id,
    e.full_name, e.email, e.phone, 'confirmed',
    e.nightly_rate, n, e.cleaning_fee, e.service_fee, e.total,
    coalesce(e.currency, 'GHS'), p_admin_notes
  ) returning id into bid;

  v_covered := e.pms_reservation_id is not null and exists (
    select 1
    from public.availability_blocks b
    where b.property_id = e.property_id
      and b.reason = 'pms'
      and b.start_date <= e.check_in
      and b.end_date >= e.check_out
      and (
        b.pms_reservation_id = e.pms_reservation_id
        or (
          b.pms_reservation_id is null
          and e.pms_sync_error = 'aggregate_verified:' || e.pms_reservation_id::text
        )
      )
  );

  if not v_covered then
    insert into public.availability_blocks (property_id, start_date, end_date, reason, booking_id)
    values (e.property_id, e.check_in, e.check_out, 'booked', bid);
  end if;

  update public.enquiries
  set
    status = 'approved',
    admin_notes = coalesce(p_admin_notes, admin_notes)
  where id = e.id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'enquiry.approved',
    'enquiry',
    e.id,
    jsonb_build_object(
      'booking_id', bid,
      'booked_block_skipped', v_covered,
      'currency', coalesce(e.currency, 'GHS'),
      'nights', n,
      'quantity', coalesce(e.quantity, 1),
      'quoted_nightly_rate', e.nightly_rate,
      'quoted_cleaning_fee', e.cleaning_fee,
      'quoted_service_fee', e.service_fee,
      'quoted_total', e.total,
      'quoted_currency', coalesce(e.currency, 'GHS'),
      'committed_nightly_rate', e.nightly_rate,
      'committed_cleaning_fee', e.cleaning_fee,
      'committed_service_fee', e.service_fee,
      'committed_total', e.total,
      'price_source', coalesce(e.price_source, 'property_pricing'),
      'payable_total_known', false,
      'tax_disclosure',
        'GRA hospitality taxes and other hotel charges are calculated by the PMS at confirmation. This accommodation subtotal is not the final payable total.'
    )
  );

  return bid;
exception
  when exclusion_violation then
    raise exception 'dates unavailable';
end;
$$;

comment on function public.approve_enquiry(uuid, text) is
  'Commits the stored enquiry quote onto the booking. Does not reprice from property_pricing.';
