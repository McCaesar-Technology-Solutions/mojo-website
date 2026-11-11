-- CP-A03.7: keep properties.rating / review_count aligned with approved
-- reviews, and expose all-time admin metrics as SQL aggregates.
--
-- This migration does not update existing property rows. Cached ratings
-- can already disagree with approved reviews. Recompute them only after
-- this census, and only where the product owner accepts the correction:
--
-- select p.id, p.slug, p.rating, p.review_count,
--        round(avg(r.rating)::numeric, 2) as approved_avg,
--        count(r.id)::int as approved_count
-- from public.properties p
-- left join public.reviews r
--   on r.property_id = p.id and r.status = 'approved'
-- group by p.id
-- having p.review_count is distinct from count(r.id)
--     or p.rating is distinct from round(avg(r.rating)::numeric, 2);
--
-- Uniqueness is already booking_id unique: one review per booking.
-- Duplicate census (expect zero rows if that constraint is present):
--
-- select booking_id, count(*)
-- from public.reviews
-- group by booking_id
-- having count(*) > 1;

create index if not exists reviews_property_status_idx
  on public.reviews (property_id, status);

create or replace function public.apply_property_review_stats(p_property_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.properties p
  set
    rating = stats.avg_rating,
    review_count = stats.review_count
  from (
    select
      round(avg(r.rating)::numeric, 2) as avg_rating,
      count(*)::int as review_count
    from public.reviews r
    where r.property_id = p_property_id
      and r.status = 'approved'
  ) stats
  where p.id = p_property_id;
exception
  when triggered_data_change_violation then
    return;
end;
$$;

comment on function public.apply_property_review_stats(uuid) is
  'Sets properties.rating and review_count from approved reviews only. rating is null when none are approved. Round half away from zero to 2 decimal places.';

create or replace function public.refresh_property_review_stats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.property_id is distinct from new.property_id then
    perform public.apply_property_review_stats(old.property_id);
  end if;
  perform public.apply_property_review_stats(coalesce(new.property_id, old.property_id));
  return null;
end;
$$;

drop trigger if exists reviews_refresh_property_stats on public.reviews;
create trigger reviews_refresh_property_stats
after insert or update or delete on public.reviews
for each row execute function public.refresh_property_review_stats();

revoke all on function public.apply_property_review_stats(uuid) from public;
revoke all on function public.refresh_property_review_stats() from public;

-- Status change and audit row commit together. The stats trigger runs
-- in the same transaction.
create or replace function public.moderate_review(p_review_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  prev public.reviews%rowtype;
  action_name text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'REVIEW_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  if p_status is null or p_status not in ('pending', 'approved', 'rejected') then
    raise exception 'REVIEW_INVALID_STATUS'
      using errcode = '22023';
  end if;

  select * into prev
  from public.reviews
  where id = p_review_id
  for update;

  if not found then
    raise exception 'REVIEW_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if prev.status = p_status then
    return;
  end if;

  update public.reviews
  set status = p_status
  where id = p_review_id;

  action_name := case p_status
    when 'approved' then 'review.approved'
    when 'rejected' then 'review.rejected'
    else 'review.reopened'
  end;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    action_name,
    'review',
    p_review_id,
    jsonb_build_object(
      'review_id', p_review_id,
      'property_id', prev.property_id,
      'previous_status', prev.status,
      'new_status', p_status,
      'rating', prev.rating
    )
  );
end;
$$;

comment on function public.moderate_review(uuid, text) is
  'Admin review status change. Updates the review and writes the audit row in one transaction. Approved-review aggregates refresh via trigger.';

create or replace function public.delete_review(p_review_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  prev public.reviews%rowtype;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'REVIEW_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  select * into prev
  from public.reviews
  where id = p_review_id
  for update;

  if not found then
    raise exception 'REVIEW_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  delete from public.reviews
  where id = p_review_id;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, meta)
  values (
    auth.uid(),
    'review.deleted',
    'review',
    p_review_id,
    jsonb_build_object(
      'review_id', p_review_id,
      'property_id', prev.property_id,
      'previous_status', prev.status,
      'rating', prev.rating
    )
  );
end;
$$;

comment on function public.delete_review(uuid) is
  'Admin review delete. Removes the review and writes the audit row in one transaction. Approved-review aggregates refresh via trigger.';

-- All-time definitions already used by the admin dashboard and analytics page.
-- Revenue and nights include confirmed, checked_in, and completed only.
-- Cancelled, refunded, and pending bookings are excluded from those sums.
-- Booking count is every booking row. There is no date window.
create or replace function public.admin_ops_metrics()
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'ANALYTICS_NOT_AUTHORIZED'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'published_properties', (select count(*)::int from public.properties where status = 'published'),
    'new_enquiries', (select count(*)::int from public.enquiries where status = 'new'),
    'enquiries', (select count(*)::int from public.enquiries),
    'approved_enquiries', (select count(*)::int from public.enquiries where status = 'approved'),
    'bookings', (select count(*)::int from public.bookings),
    'revenue', coalesce((
      select sum(total)
      from public.bookings
      where status in ('confirmed', 'checked_in', 'completed')
    ), 0),
    'nights_booked', coalesce((
      select sum(nights)
      from public.bookings
      where status in ('confirmed', 'checked_in', 'completed')
    ), 0)
  )
  into result;

  return result;
end;
$$;

comment on function public.admin_ops_metrics() is
  'Admin-only all-time counts. Revenue and nights are sums of confirmed, checked_in, and completed bookings.';

revoke all on function public.moderate_review(uuid, text) from public;
revoke all on function public.delete_review(uuid) from public;
revoke all on function public.admin_ops_metrics() from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.apply_property_review_stats(uuid) from anon;
    revoke all on function public.refresh_property_review_stats() from anon;
    revoke all on function public.moderate_review(uuid, text) from anon;
    revoke all on function public.delete_review(uuid) from anon;
    revoke all on function public.admin_ops_metrics() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.apply_property_review_stats(uuid) from authenticated;
    revoke all on function public.refresh_property_review_stats() from authenticated;
    revoke all on function public.moderate_review(uuid, text) from authenticated;
    revoke all on function public.delete_review(uuid) from authenticated;
    revoke all on function public.admin_ops_metrics() from authenticated;
    grant execute on function public.moderate_review(uuid, text) to authenticated;
    grant execute on function public.delete_review(uuid) to authenticated;
    grant execute on function public.admin_ops_metrics() to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.apply_property_review_stats(uuid) to service_role;
    grant execute on function public.moderate_review(uuid, text) to service_role;
    grant execute on function public.delete_review(uuid) to service_role;
    grant execute on function public.admin_ops_metrics() to service_role;
  end if;
end
$$;
