# Shared database — identity baseline

This is a local design only. It is not a hosted migration and it does not change either Supabase project.

## Implementation plan

1. Keep the website and PMS as separate applications.
2. Keep PMS staff identity in `public.profiles`, including `auth_hotel_id()`, `auth_role()`, organization membership, hotel assignment, and MFA columns.
3. Add `public.website_identities` for website guest and website admin data. Website admin authorization reads this table only.
4. In the consolidated database, the auth signup function inserts a website guest identity and does not insert a PMS staff profile. PMS staff profiles stay application-created.
5. Allow one `auth.users` row to have both a website identity and a PMS staff profile.
6. Category inventory allocation is a separate local design in `supabase/design/shared-inventory/`. It does not set prices. Nightly and total amounts stay null until a pricing decision chooses which of category default rate, room rate, or website quote is authoritative.

## Schema ownership

| Object | Owner | Shared-database rule |
| --- | --- | --- |
| `auth.users` | Shared Supabase Auth | One directory for website and PMS sign-in. |
| `public.profiles` | PMS staff | Do not store website `guest` / `admin` roles here. Do not drop hosted-only columns. |
| `public.website_identities` | Website | `guest` or `admin` only. Keyed by `auth.users.id`. |
| `public.is_website_admin()` | Website | Must not read `public.profiles`. |
| `public.auth_role()`, `public.auth_hotel_id()` | PMS | Must not read `public.website_identities`. |
| Organization membership and hotel assignments | PMS | Unchanged until a test proves a safe replacement. |

## Hosted PMS profile drift

The PMS repository's original `public.profiles` definition is `id`, `hotel_id`, `role` (`owner`, `manager`, `technician`), `name`, `email`, `specialty`, `invited_by`, `is_active`, `created_at`.

Live PostgreSQL 17.6 also has: `phone`, `mfa_sms_enabled`, `mfa_enabled`, `mfa_method`, `mfa_totp_secret`, `mfa_totp_pending_secret`, `organization_id`, `onboarding_step`, `onboarding_completed_at`, `profile_image_path`, `auth_user_id`, `legacy_user_id`, `full_name`, `group_id`, `default_school_id`, `status`, `last_login_at`.

Later PMS migrations add some of those columns (phone, MFA, onboarding, profile image). `auth_user_id`, `legacy_user_id`, `full_name`, `group_id`, `default_school_id`, `status`, and `last_login_at` are hosted-only relative to the migration set inspected here. This design does not drop, rename, or overwrite them.

## Signup

The website migration `20260803220000_init_mojo.sql` creates `public.handle_new_user()` and inserts `public.profiles.role = 'guest'`. That insert is incompatible with PMS staff role checks. The isolated design replaces that function only when `supabase/design/shared-identity/001_website_identities.sql` is applied to a disposable database. Do not apply that file to either hosted project.

## Outstanding decisions

- Whether every live PMS `profiles.id` equals `profiles.auth_user_id`. Dual identity in this step keys both rows by `auth.users.id`, which matches both repositories. A distinct live `auth_user_id` needs a mapping check before cutover.
- Where `security definer` helpers should live. This step keeps the website helper in `public`, matching the current website function. A private schema is safer before production.
- Website profile copy uses `public.website_profiles` as a staging copy of the website `id`, `full_name`, `phone`, and `role` columns. It does not read or write PMS `public.profiles`. `backfill_website_identities()` still refuses every role, name, and phone conflict.
- Signup creates a guest identity before a historical admin can be copied. That guest is not promoted automatically. `migrate_historical_website_identities()` copies exact rows, and when the only difference is signup `guest` versus source `admin` with the same name and phone, it records `website_identity_reconciliations`. Applying the admin role requires `apply_website_identity_reconciliation(id, confirmed_role)` where `confirmed_role` equals the source role. A different name or phone, a source guest against an existing admin, an unsupported role, or a missing auth user aborts the migration and leaves no partial copy.
- Whether a person who is both website admin and PMS staff needs an explicit link table beyond the shared `auth.users` id. Not required for this step.
