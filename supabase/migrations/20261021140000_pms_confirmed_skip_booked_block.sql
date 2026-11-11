-- A PMS-confirmed stay already represented by a covering reason=pms block
-- does not also insert reason=booked. manual and hold still block.
-- A pms row counts as this stay only when its pms_reservation_id equals
-- enquiries.pms_reservation_id. A null reservation id is not a match.
-- If that covering row is absent, booked is still inserted so a missed
-- occupancy push cannot leave the dates open.
--
-- replace_pms_occupancy may delete the booked row for that same reservation
-- inside the occupancy transaction, and only that row. A failed replace
-- rolls the delete back.
--
-- admin_update_booking is unchanged. It still does not update the PMS
-- reservation. A later edit of a booking that has no booked block repairs one,
-- which can then overlap the pms cache.

alter table public.enquiries
  add column if not exists pms_reservation_id uuid;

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
          and (
            e.pms_reservation_id is null
            or b.pms_reservation_id is distinct from e.pms_reservation_id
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
      and b.pms_reservation_id = e.pms_reservation_id
      and b.start_date <= e.check_in
      and b.end_date >= e.check_out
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
    jsonb_build_object('booking_id', bid, 'booked_block_skipped', v_covered)
  );

  return bid;
exception
  when exclusion_violation then
    raise exception 'dates unavailable';
end;
$$;

create or replace function public.replace_pms_occupancy(
  p_property_id uuid,
  p_blocks jsonb
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  n int;
  i int;
  j int;
  a jsonb;
  b jsonb;
  a_start date;
  a_end date;
  b_start date;
  b_end date;
  inserted int := 0;
begin
  if p_property_id is null then
    raise exception 'OCCUPANCY_INVALID: property_id is required'
      using errcode = '22023';
  end if;

  if p_blocks is null or jsonb_typeof(p_blocks) <> 'array' then
    raise exception 'OCCUPANCY_INVALID: blocks must be a JSON array'
      using errcode = '22023';
  end if;

  n := jsonb_array_length(p_blocks);
  if n > 2000 then
    raise exception 'OCCUPANCY_INVALID: too many blocks'
      using errcode = '22023';
  end if;

  if not exists (select 1 from public.properties p where p.id = p_property_id) then
    raise exception 'OCCUPANCY_NOT_FOUND: property not found'
      using errcode = 'P0002';
  end if;

  perform public.lock_property_inventory(p_property_id);

  for i in 0 .. n - 1 loop
    a := p_blocks -> i;
    if jsonb_typeof(a) <> 'object' then
      raise exception 'OCCUPANCY_INVALID: each block must be an object'
        using errcode = '22023';
    end if;
    begin
      a_start := (a ->> 'startDate')::date;
      a_end := (a ->> 'endDate')::date;
    exception
      when others then
        raise exception 'OCCUPANCY_INVALID: dates must be YYYY-MM-DD'
          using errcode = '22023';
    end;
    if a_start is null or a_end is null or a_end <= a_start then
      raise exception 'OCCUPANCY_INVALID: endDate must be after startDate'
        using errcode = '22023';
    end if;
    if (a ->> 'reservationId') is not null and (a ->> 'reservationId') <> '' then
      begin
        perform (a ->> 'reservationId')::uuid;
      exception
        when others then
          raise exception 'OCCUPANCY_INVALID: reservationId must be a uuid'
            using errcode = '22023';
      end;
    end if;
  end loop;

  for i in 0 .. n - 1 loop
    a := p_blocks -> i;
    a_start := (a ->> 'startDate')::date;
    a_end := (a ->> 'endDate')::date;
    for j in i + 1 .. n - 1 loop
      b := p_blocks -> j;
      b_start := (b ->> 'startDate')::date;
      b_end := (b ->> 'endDate')::date;
      if public.dates_overlap(a_start, a_end, b_start, b_end) then
        raise exception 'OCCUPANCY_OVERLAP: incoming PMS blocks overlap'
          using errcode = '23P01';
      end if;
    end loop;
  end loop;

  delete from public.availability_blocks
  where property_id = p_property_id
    and reason = 'pms';

  delete from public.availability_blocks ab
  using public.bookings bk
  join public.enquiries en on en.id = bk.enquiry_id
  where ab.booking_id = bk.id
    and ab.property_id = p_property_id
    and ab.reason = 'booked'
    and en.pms_reservation_id is not null
    and exists (
      select 1
      from jsonb_array_elements(p_blocks) elem
      where nullif(elem ->> 'reservationId', '')::uuid = en.pms_reservation_id
        and public.dates_overlap(
          ab.start_date,
          ab.end_date,
          (elem ->> 'startDate')::date,
          (elem ->> 'endDate')::date
        )
    );

  if n > 0 then
    insert into public.availability_blocks (
      property_id, start_date, end_date, reason, pms_reservation_id, notes, booking_id
    )
    select
      p_property_id,
      (elem ->> 'startDate')::date,
      (elem ->> 'endDate')::date,
      'pms',
      nullif(elem ->> 'reservationId', '')::uuid,
      coalesce(nullif(elem ->> 'notes', ''), 'PMS occupancy'),
      null
    from jsonb_array_elements(p_blocks) as elem;
    get diagnostics inserted = row_count;
  end if;

  return jsonb_build_object('ok', true, 'propertyId', p_property_id, 'blocks', inserted);
exception
  when exclusion_violation then
    raise exception 'OCCUPANCY_OVERLAP: PMS blocks overlap existing occupancy'
      using errcode = '23P01';
end;
$$;

