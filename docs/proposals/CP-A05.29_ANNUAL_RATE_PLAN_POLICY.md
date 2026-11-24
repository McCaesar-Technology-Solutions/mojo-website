# CP-A05.29 — Website annual rate-plan policy

## Decision

Align website Request-to-Book with the approved PMS rule from `9fd162e`
(“annual rates that staff must select explicitly”).

Canonical PMS write-up:
`mojo-pms-cp-a05-26/docs/proposals/CP-A05.29_ANNUAL_RATE_PLAN_POLICY.md` (commit `f4db80c`).

## Contract

1. Nightly / weekly / monthly may still be inferred from stay length when the guest
   does not choose a plan.
2. **Annual is never inferred from dates alone**, even for an exact calendar-year stay.
3. Annual requires an explicit `rateType: "annual"` on the PMS quote request
   (website sends this only when the guest selects the Annual plan).
4. Explicit annual with no category annual rate fails closed. It must **not**
   silently substitute monthly.
5. Explicit annual with a non-anniversary date range fails (`INVALID_ANNUAL_DATES`).
6. Annual amounts are never prorated. February 29 anniversary → 28 February next year.
7. PMS remains the pricing authority; the website only forwards the chosen plan.

## Guest UX

When the category has an annual rate and the selected dates are an exact billing
period, the website offers an **Annual** rate-plan control (`src/lib/website-rate-plan.ts`).
Selecting it requests `rateType: "annual"`. Leaving the default uses the non-annual
channel heuristic.
