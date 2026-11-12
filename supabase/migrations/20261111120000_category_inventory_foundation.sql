-- Website-side category inventory foundation.
-- PMS remains the owner of physical rooms and operational stock.
-- This file stores listing→category identity and requested/confirmed quantity.
-- It does not create rooms, does not drop availability_blocks_no_overlap,
-- and does not allocate inventory at enquiry insert.
-- Quantity greater than 1 is storable; the booking workflow still uses 1.

create table public.listing_category_maps (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null unique references public.properties (id) on delete restrict,
  pms_hotel_id uuid not null,
  pms_category_id uuid not null,
  category_name text,
  unit_count integer not null default 1 check (unit_count >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (pms_hotel_id, pms_category_id)
);

comment on table public.listing_category_maps is
  'Trusted website listing to PMS hotel and room-category identity. Physical rooms are not stored here. Pricing is not stored here.';
comment on column public.listing_category_maps.pms_category_id is
  'Authoritative PMS room-category id. Browser-supplied category ids must match this row.';
comment on column public.listing_category_maps.unit_count is
  'Reported sellable unit count for this category. Default 1 covers single-unit properties. Not used as live occupancy.';

create trigger listing_category_maps_updated_at
before update on public.listing_category_maps
for each row execute function public.set_updated_at();

alter table public.enquiries
  add column quantity integer not null default 1 check (quantity >= 1),
  add column pms_category_id uuid;

alter table public.bookings
  add column quantity integer not null default 1 check (quantity >= 1),
  add column pms_category_id uuid;

comment on column public.enquiries.quantity is
  'Requested accommodation units. Existing rows and omitted inserts default to 1. Enquiry insert does not hold inventory.';
comment on column public.enquiries.pms_category_id is
  'PMS category identity copied from listing_category_maps at insert. Null when the listing is unmapped.';
comment on column public.bookings.quantity is
  'Confirmed accommodation units copied from the enquiry. Existing rows default to 1.';
comment on column public.bookings.pms_category_id is
  'PMS category identity copied from the enquiry at approval.';

create or replace function public.stamp_enquiry_category()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_map public.listing_category_maps%rowtype;
begin
  new.quantity := coalesce(new.quantity, 1);
  if new.quantity < 1 then
    raise exception 'invalid quantity'
      using errcode = '23514';
  end if;

  select * into v_map
  from public.listing_category_maps
  where property_id = new.property_id;

  if found then
    if new.pms_category_id is not null
       and new.pms_category_id is distinct from v_map.pms_category_id then
      raise exception 'category does not match listing map'
        using errcode = '23514';
    end if;
    new.pms_category_id := v_map.pms_category_id;
  elsif new.pms_category_id is not null then
    raise exception 'category does not match listing map'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists enquiries_stamp_category on public.enquiries;
create trigger enquiries_stamp_category
before insert or update of property_id, pms_category_id, quantity
on public.enquiries
for each row execute function public.stamp_enquiry_category();

comment on function public.stamp_enquiry_category() is
  'Forces quantity >= 1 and stamps pms_category_id from listing_category_maps. Client category ids are accepted only when they match the trusted map.';

revoke all on function public.stamp_enquiry_category() from public;
revoke all on function public.stamp_enquiry_category() from anon;
revoke all on function public.stamp_enquiry_category() from authenticated;

create or replace function public.approve_enquiry(p_enquiry_id uuid, p_admin_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.enquiries%rowtype;
  pr public.property_pricing%rowtype;
  bid uuid;
  n int;
  subtotal numeric(12,2);
  v_service_fee numeric(12,2);
  v_total numeric(12,2);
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

  select * into pr from public.property_pricing where property_id = e.property_id;
  if not found then raise exception 'property has no pricing'; end if;

  n := (e.check_out - e.check_in);
  subtotal := pr.nightly_rate * n;
  v_service_fee := round(subtotal * pr.service_fee_rate);
  v_total := subtotal + pr.cleaning_fee + v_service_fee;

  insert into public.bookings (
    property_id, enquiry_id, user_id, check_in, check_out, guests, quantity,
    pms_category_id, guest_name, guest_email, guest_phone, status,
    nightly_rate, nights, cleaning_fee, service_fee, total, currency, admin_notes
  ) values (
    e.property_id, e.id, e.user_id, e.check_in, e.check_out, e.guests,
    coalesce(e.quantity, 1), e.pms_category_id,
    e.full_name, e.email, e.phone, 'confirmed',
    pr.nightly_rate, n, pr.cleaning_fee, v_service_fee, v_total, 'GHS', p_admin_notes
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
    admin_notes = coalesce(p_admin_notes, admin_notes),
    nightly_rate = pr.nightly_rate,
    cleaning_fee = pr.cleaning_fee,
    service_fee = v_service_fee,
    total = v_total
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
      'currency', 'GHS',
      'nights', n,
      'quantity', coalesce(e.quantity, 1),
      'quoted_nightly_rate', e.nightly_rate,
      'quoted_cleaning_fee', e.cleaning_fee,
      'quoted_service_fee', e.service_fee,
      'quoted_total', e.total,
      'quoted_currency', e.currency,
      'committed_nightly_rate', pr.nightly_rate,
      'committed_cleaning_fee', pr.cleaning_fee,
      'committed_service_fee', v_service_fee,
      'committed_total', v_total,
      'price_source', 'property_pricing'
    )
  );

  return bid;
exception
  when exclusion_violation then
    raise exception 'dates unavailable';
end;
$$;

alter table public.listing_category_maps enable row level security;

create policy listing_category_maps_admin_read on public.listing_category_maps
  for select using (public.is_admin());
create policy listing_category_maps_admin_write on public.listing_category_maps
  for all using (public.is_admin()) with check (public.is_admin());

revoke insert (quantity, pms_category_id) on public.enquiries from anon, authenticated;
revoke update (quantity, pms_category_id) on public.enquiries from anon, authenticated;
revoke insert (quantity, pms_category_id) on public.bookings from anon, authenticated;
revoke update (quantity, pms_category_id) on public.bookings from anon, authenticated;
