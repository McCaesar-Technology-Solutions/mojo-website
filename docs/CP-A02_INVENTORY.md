# CP-A02 inventory hardening

Request-to-Book calendar integrity. Paystack Instant Book is unchanged / deferred.

## Hosted status

Applied and verified on the hosted MOJO Hotels Supabase database. Do not reapply these objects or their migration files.

Confirmed live:

- Overlap census below returned zero conflicting rows before `availability_blocks_no_overlap` was added. The constraint is present. `20261007120100_availability_blocks_exclusion.sql` does not repair rows; it was not used to delete or merge any.
- `property_is_available`, `replace_pms_occupancy`, `lock_property_inventory`, and `approve_enquiry` exist.
- Trigger `availability_blocks_serialize` on `public.availability_blocks` exists and is enabled. Its function is owned by `postgres`, is `SECURITY DEFINER` with `search_path=public`, and `EXECUTE` is revoked from the API roles. Hosted migration history records version `20261015120000`. The SQL is in commit `f7c1d86` on `fix/booking-occupancy-concurrency` (`supabase/migrations/20261015120000_availability_blocks_serialize_trigger.sql`).

The census query remains the record of that preflight:



```sql
SELECT a.id, b.id, a.property_id, a.reason, b.reason,
       a.start_date, a.end_date, b.start_date, b.end_date
FROM public.availability_blocks a
JOIN public.availability_blocks b
  ON a.property_id = b.property_id
 AND a.id < b.id
 AND a.start_date < b.end_date
 AND b.start_date < a.end_date;
```

Migration `20261007120100_availability_blocks_exclusion.sql` does not repair rows.

## Empty PMS payload

`POST /api/pms/occupancy` with `"blocks": []` (after `PMS_SYNC_SECRET` auth) **clears** all `reason = 'pms'` rows for that property. Omitted or malformed `blocks` must not reach the RPC; Zod returns 400 and occupancy is unchanged.

## Disposable local check

`bash scripts/verify-occupancy-final-migrations.sh` passed on a temporary local PostgreSQL 16 cluster. It applied all 20 local migration files in filename order, then ran the sequential occupancy suite and the concurrency checks. That run did not change hosted Supabase and does not prove hosted HTTP routes, production rows, or every behavior below.

## Regression cases (scratch database only)

1. PMS 10–15, `property_is_available(..., 12, 14)` → false.
2. PMS 10–15, `property_is_available(..., 15, 20)` → true.
3. Two overlapping `booked` inserts → second fails `availability_blocks_no_overlap`.
4. `pms` 10–15 then `booked` 12–14 → exclusion rejects.
5. Existing PMS row, then `replace_pms_occupancy` with an invalid range → exception; original PMS row remains.
6. Two `replace_pms_occupancy` calls for one property → `lock_property_inventory` serializes them.
7. `approve_enquiry` vs `replace_pms_occupancy` on one property → same advisory lock.
8. Two `approve_enquiry` on the **same** enquiry id → `FOR UPDATE` then `enquiry already closed`.

## Apply order

Hosted already has this sequence, plus the later trigger repair. Do not run it again there. A new scratch database still uses this order. Run the overlap census and stop if it is not zero before the exclusion constraint.

1. `20261007120000_property_is_available_include_pms.sql`
2. Overlap census = 0
3. `20261007120100_availability_blocks_exclusion.sql`
4. `20261007120200_replace_pms_occupancy.sql`
5. `20261007120300_approve_enquiry_property_lock.sql`
6. `20261015120000_availability_blocks_serialize_trigger.sql` (hosted history version `20261015120000`; do not replay `20261007120200` to recreate the trigger)
