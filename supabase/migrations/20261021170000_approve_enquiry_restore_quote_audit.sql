-- Restore enquiry.approved quote and committed-price audit keys lost when
-- 20261021140000 / 20261021150000 replaced approve_enquiry.
-- Occupancy, locking, authorization, repricing, and return behavior are unchanged.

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
    property_id, enquiry_id, user_id, check_in, check_out, guests,
    guest_name, guest_email, guest_phone, status,
    nightly_rate, nights, cleaning_fee, service_fee, total, currency, admin_notes
  ) values (
    e.property_id, e.id, e.user_id, e.check_in, e.check_out, e.guests,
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
