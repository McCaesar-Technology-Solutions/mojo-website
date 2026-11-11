-- CP-A03.6: trace pricing changes and the quote that approval replaces.
-- Approval still commits the current property_pricing row (Model A).
-- The enquiry row is still overwritten with that committed price.
-- audit_logs.meta keeps the pre-approval quote so it remains answerable.

create or replace function public.audit_property_pricing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.nightly_rate is not distinct from old.nightly_rate
      and new.original_nightly_rate is not distinct from old.original_nightly_rate
      and new.cleaning_fee is not distinct from old.cleaning_fee
      and new.service_fee_rate is not distinct from old.service_fee_rate
      and new.currency is not distinct from old.currency
      and new.discount_label is not distinct from old.discount_label
    then
      return new;
    end if;
  end if;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    case when tg_op = 'INSERT' then 'pricing.created' else 'pricing.updated' end,
    'property_pricing',
    new.property_id,
    jsonb_build_object(
      'property_id', new.property_id,
      'currency', new.currency,
      'old_nightly_rate', case when tg_op = 'UPDATE' then old.nightly_rate else null end,
      'new_nightly_rate', new.nightly_rate,
      'old_original_nightly_rate', case when tg_op = 'UPDATE' then old.original_nightly_rate else null end,
      'new_original_nightly_rate', new.original_nightly_rate,
      'old_cleaning_fee', case when tg_op = 'UPDATE' then old.cleaning_fee else null end,
      'new_cleaning_fee', new.cleaning_fee,
      'old_service_fee_rate', case when tg_op = 'UPDATE' then old.service_fee_rate else null end,
      'new_service_fee_rate', new.service_fee_rate,
      'old_discount_label', case when tg_op = 'UPDATE' then old.discount_label else null end,
      'new_discount_label', new.discount_label
    )
  );

  return new;
end;
$$;

drop trigger if exists property_pricing_audit on public.property_pricing;
create trigger property_pricing_audit
after insert or update on public.property_pricing
for each row execute function public.audit_property_pricing();

create or replace function public.approve_enquiry(p_enquiry_id uuid, p_admin_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
<<approve_enquiry>>
declare
  e public.enquiries%rowtype;
  pr public.property_pricing%rowtype;
  bid uuid;
  n int;
  subtotal numeric(12,2);
  service_fee numeric(12,2);
  total numeric(12,2);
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

  if not public.property_is_available(e.property_id, e.check_in, e.check_out) then
    raise exception 'dates unavailable';
  end if;

  select * into pr from public.property_pricing where property_id = e.property_id;
  if not found then raise exception 'property has no pricing'; end if;

  n := (e.check_out - e.check_in);
  subtotal := pr.nightly_rate * n;
  service_fee := round(subtotal * pr.service_fee_rate);
  total := subtotal + pr.cleaning_fee + service_fee;

  insert into public.bookings (
    property_id, enquiry_id, user_id, check_in, check_out, guests,
    guest_name, guest_email, guest_phone, status,
    nightly_rate, nights, cleaning_fee, service_fee, total, currency, admin_notes
  ) values (
    e.property_id, e.id, e.user_id, e.check_in, e.check_out, e.guests,
    e.full_name, e.email, e.phone, 'confirmed',
    pr.nightly_rate, n, pr.cleaning_fee, service_fee, total, 'GHS', p_admin_notes
  ) returning id into bid;

  insert into public.availability_blocks (property_id, start_date, end_date, reason, booking_id)
  values (e.property_id, e.check_in, e.check_out, 'booked', bid);

  update public.enquiries
  set
    status = 'approved',
    admin_notes = coalesce(p_admin_notes, admin_notes),
    nightly_rate = pr.nightly_rate,
    cleaning_fee = pr.cleaning_fee,
    service_fee = approve_enquiry.service_fee,
    total = approve_enquiry.total
  where id = e.id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'enquiry.approved',
    'enquiry',
    e.id,
    jsonb_build_object(
      'booking_id', bid,
      'currency', 'GHS',
      'nights', n,
      'quoted_nightly_rate', e.nightly_rate,
      'quoted_cleaning_fee', e.cleaning_fee,
      'quoted_service_fee', e.service_fee,
      'quoted_total', e.total,
      'quoted_currency', e.currency,
      'committed_nightly_rate', pr.nightly_rate,
      'committed_cleaning_fee', pr.cleaning_fee,
      'committed_service_fee', service_fee,
      'committed_total', total,
      'price_source', 'property_pricing'
    )
  );

  return bid;
end;
$$;

create or replace function public.admin_update_booking(
  p_booking_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings%rowtype;
  next_status text;
  next_in date;
  next_out date;
  next_notes text;
  next_nights int;
  dates_changed boolean;
  status_changed boolean;
  notes_changed boolean;
  occupying boolean;
  block_count int;
  block_row public.availability_blocks%rowtype;
  repaired boolean := false;
  key text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'BOOKING_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  if p_booking_id is null then
    raise exception 'BOOKING_INVALID: booking id is required'
      using errcode = '22023';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'BOOKING_INVALID: patch must be an object'
      using errcode = '22023';
  end if;

  for key in select jsonb_object_keys(p_patch) loop
    if key not in ('status', 'admin_notes', 'check_in', 'check_out') then
      raise exception 'BOOKING_INVALID: unsupported field %', key
        using errcode = '22023';
    end if;
  end loop;

  select * into b
  from public.bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'BOOKING_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  next_status := b.status;
  next_in := b.check_in;
  next_out := b.check_out;
  next_notes := b.admin_notes;

  if p_patch ? 'status' then
    next_status := p_patch ->> 'status';
    if next_status is null or next_status not in (
      'pending_payment', 'confirmed', 'checked_in', 'completed', 'cancelled', 'refunded'
    ) then
      raise exception 'BOOKING_INVALID: unknown status'
        using errcode = '22023';
    end if;
    if next_status is distinct from b.status then
      if not (
        (b.status = 'pending_payment' and next_status in ('confirmed', 'cancelled'))
        or (b.status = 'confirmed' and next_status in ('checked_in', 'completed', 'cancelled'))
        or (b.status = 'checked_in' and next_status in ('completed', 'cancelled'))
      ) then
        raise exception 'BOOKING_INVALID: status cannot change from % to %', b.status, next_status
          using errcode = '22023';
      end if;
    end if;
  end if;

  if p_patch ? 'check_in' then
    begin
      next_in := (p_patch ->> 'check_in')::date;
    exception
      when others then
        raise exception 'BOOKING_INVALID: check_in must be YYYY-MM-DD'
          using errcode = '22023';
    end;
    if next_in is null then
      raise exception 'BOOKING_INVALID: check_in is required'
        using errcode = '22023';
    end if;
  end if;

  if p_patch ? 'check_out' then
    begin
      next_out := (p_patch ->> 'check_out')::date;
    exception
      when others then
        raise exception 'BOOKING_INVALID: check_out must be YYYY-MM-DD'
          using errcode = '22023';
    end;
    if next_out is null then
      raise exception 'BOOKING_INVALID: check_out is required'
        using errcode = '22023';
    end if;
  end if;

  if next_out <= next_in then
    raise exception 'BOOKING_INVALID: check_out must be after check_in'
      using errcode = '22023';
  end if;

  if p_patch ? 'admin_notes' then
    next_notes := p_patch ->> 'admin_notes';
  end if;

  next_nights := next_out - next_in;
  dates_changed := next_in is distinct from b.check_in or next_out is distinct from b.check_out;
  status_changed := next_status is distinct from b.status;
  notes_changed := next_notes is distinct from b.admin_notes;

  if not dates_changed and not status_changed and not notes_changed then
    return jsonb_build_object('ok', true, 'booking_id', b.id, 'unchanged', true);
  end if;

  occupying := next_status in ('pending_payment', 'confirmed', 'checked_in', 'completed');

  perform public.lock_property_inventory(b.property_id);

  if occupying then
    select count(*) into block_count
    from public.availability_blocks
    where booking_id = b.id
      and reason = 'booked';

    if block_count > 1 then
      raise exception 'BOOKING_BLOCK_CORRUPT: multiple booked blocks'
        using errcode = 'P0001';
    end if;

    if block_count = 1 then
      select * into block_row
      from public.availability_blocks
      where booking_id = b.id
        and reason = 'booked';

      if block_row.property_id is distinct from b.property_id then
        raise exception 'BOOKING_BLOCK_CORRUPT: booked block property does not match booking'
          using errcode = 'P0001';
      end if;

      if dates_changed
        or block_row.start_date is distinct from next_in
        or block_row.end_date is distinct from next_out
      then
        update public.availability_blocks
        set start_date = next_in,
            end_date = next_out
        where id = block_row.id;
      end if;
    else
      insert into public.availability_blocks (
        property_id, start_date, end_date, reason, booking_id
      ) values (
        b.property_id, next_in, next_out, 'booked', b.id
      );
      repaired := true;
    end if;
  else
    delete from public.availability_blocks
    where booking_id = b.id
      and reason in ('booked', 'hold');
  end if;

  update public.bookings
  set
    status = next_status,
    check_in = next_in,
    check_out = next_out,
    nights = next_nights,
    admin_notes = next_notes
  where id = b.id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'booking.updated',
    'booking',
    b.id,
    jsonb_build_object(
      'status', next_status,
      'check_in', next_in,
      'check_out', next_out,
      'admin_notes', next_notes,
      'previous_status', b.status,
      'previous_check_in', b.check_in,
      'previous_check_out', b.check_out,
      'previous_nights', b.nights,
      'nights', next_nights,
      'nightly_rate', b.nightly_rate,
      'cleaning_fee', b.cleaning_fee,
      'service_fee', b.service_fee,
      'total', b.total,
      'currency', b.currency,
      'totals_repriced', false,
      'repaired_missing_block', repaired
    )
  );

  return jsonb_build_object(
    'ok', true,
    'booking_id', b.id,
    'status', next_status,
    'check_in', next_in,
    'check_out', next_out,
    'repaired_missing_block', repaired
  );
exception
  when exclusion_violation then
    raise exception 'BOOKING_DATES_UNAVAILABLE'
      using errcode = '23P01';
end;
$$;
