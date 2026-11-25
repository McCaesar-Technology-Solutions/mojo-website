# CP-A05.36 — Website/PMS release branch reconciliation

**Date:** 2026-11-25  
**Mode:** Branch reconcile + post-merge Playwright triage. Browser suite green; private backup push **eligible to resume** (not executed in triage).  
**No** production deploy, migrate, origin push, PR, or flag flip.

---

## 1. Verified tips

| Surface | SHA |
| --- | --- |
| Website `origin/main` | `cf35d311be57072b497342f7db52fefe90a5b329` |
| Website integration (post-merge) | `6f089eb77932098b0a3c83f7360b2f7de11ae162` |
| Website branch | `docs/cp-a05-30-staging-preflight` |
| PMS `origin/main` | `97ea21f30854650363f0bb8ee2eddf3439556e71` |
| PMS integration tip | `e4e0ab563d52455e3291da097fd86a9873b12121` |
| PMS branch | `feat/cp-a05-26-website-pricing-reconcile` |

Website after merge: **0 behind** `origin/main`, ahead with integration history.  
Dirty/unrelated website files preserved (`supabase/config.toml`, `vite.config.ts`, harness scripts, `test-results/`).

### PMS inclusions

| Item | Present |
| --- | --- |
| `8dfa925` omit `p_room_id` unless allocate | Yes |
| `7120d34` RPC compat tests | Yes |
| `ebd4996` CP-SEC-01 lockdown SQL | Yes (do **not** reapply to hosted DB) |
| CP-SEC-01 docs through `e4e0ab5` | Yes |

### CP-SEC-01 release-gate note

Catalog privileges remain verified on production. For **release preparation**, treat **authorized staff UI smoke as still pending** — do not treat CP-SEC-01 as deploy authorization for website/PMS integration.

---

## 2. Website merge outcome

- Controlled merge of `origin/main` into the integration branch (no rebase/rewrite of backup history).
- Conflicts: `enquiry-modal.tsx`, `properties/$slug.tsx`.
- Resolution: kept **integration (ours)** to preserve StayQuoteSummary, accepted-quote fields, annual rate-plan UI, `liveProperty` guest limits.
- No architectural stop condition. `origin/main` unchanged.

---

## 3. PMS review

Fast-forward candidate onto `97ea21f` (0 behind). Contains quote/enquiry/confirm contract, compatibility fix, and CP-SEC-01 migration in-repo. No cherry-pick to production main in this checkpoint.

---

## 4. Focused tests

| Suite | Result |
| --- | --- |
| Website units (legacy, quotes, annual plan) | **23 passed** |
| Website `npm run typecheck` | **pass** |
| PMS vitest (RPC compat, quotes, authorize, migrations) | **63 passed** / 8 files |
| Playwright `e2e/cp-a05-31a` desktop+mobile (post-merge) | **13 passed / 3 failed** (`/tmp/cp-a05-36-playwright.log`) |
| Playwright after triage | **16 passed / 0 failed** (`/tmp/cp-a05-36-triage-full-pw.log`) |
| Website enquiry/approval units (triage) | **34 passed** |
| PMS enquiry ingest/routes (triage) | **39 passed** |

### Post-merge Playwright failures (triaged)

Not application regressions from merge conflict resolutions (enquiry-modal / `$slug` unchanged vs pre-merge tip).

1. **Desktop guest annual submit** — UI stuck on `Sending…`; `submitEnquiryFn` `POST` status `-1` (client abort). DB row + PMS inquiry were written. Server logs showed AbortError; local cold compile / long sync exceeded the 60s UI wait. Mobile same test passed.
2. **Desktop + mobile admin Approve** — UI alert `PMS confirmation did not finish…`; audit `enquiry.pms_confirm` → `ROOM_UNAVAILABLE`. All **3** category rooms already held by leftover `confirmed` stays on fixed `2034-06-01`→`2035-06-01` from prior suite runs. Website block cleanup alone did not free PMS capacity.

### Triage fixes (fixture / harness only)

- Unique far-future anniversary windows per run.
- Disposable PMS capacity cleanup before Approve (cancel other website-linked stays on the window; keep current enquiry).
- Mobile-safe enquiries search before Approve.
- Warm `/api/website/enquiries/confirm`; longer local wait for `Request sent` (assertion unchanged).

---

## 5. Private backup

| Check | Result |
| --- | --- |
| `mojo-website-integration-backup` | private; 0 hooks; 0 deployments |
| `mcs-pms-integration-backup` | private; 0 hooks; 0 deployments; Dependabot workflow only |
| `backup-gh` push this pass | **Eligible to resume** after triage green — not executed in triage |

Bundles: refresh when backup push is authorized.

---

## 6. Remaining risks / blockers

- Website/PMS hosted migrations for booking activation incomplete.
- Feature flags / sync secrets not activated.
- Production deploy unauthorized.
- Staff UI smoke treated pending for release prep.
- Disposable DB can still accumulate confirmed stays if fixture cleanup is skipped.

## GO / NO-GO

| Decision | Verdict |
| --- | --- |
| Branch reconciliation (merge complete) | **GO** (done) |
| Post-merge Playwright triage | **GO** (16/16) |
| Controlled release preparation complete | **NO-GO** (deploy/activate still unauthorized; staff smoke pending) |
| Private backup preparation resume | **GO** |
| Deploy / migrate / activate | **NO-GO** |
