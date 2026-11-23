# Adding Phase 2 roles (FR-EXT-01)

The SRS asks that Local Runner and Service Provider roles can be added in Phase 2 without restructuring core tables. This note says what is already generic, what is not, and the steps to add a role. It is a design review, not proof: nothing here has been built or tested with a real Phase 2 role.

## Already generic

| Concern | How it is modelled |
|---|---|
| Who a person is | One `User` row with a `role` enum value and one `Profile`. A role is a value, not a table. |
| What a role may do | The `@Roles(...)` list on each endpoint, checked by the guard, and tested as a matrix in `auth/rbac-matrix.spec.ts`. |
| Verification | `KycCase` and a checklist per role (`KycChecklistItem` rows keyed by role), so a new role gets its own checklist by adding rows. |
| Requests and quotes | A buyer's `SourcingRequest` is routed to providers through `RequestRecipient`, and each provider answers with a `Quotation`. Nothing in these tables names a role. |
| Orders, payments, ledger, disputes, reviews, messages | All keyed by user ids, not by role. |
| Settings and switches | The config store (`ConfigSetting`), including feature flags. |

## Not generic yet

- The `Role` enum and the `User.role` column in `schema.prisma` need new values (a migration).
- Routing (`requests/routing.service.ts`) picks providers by categories and destinations. A Local Runner would be picked by city and availability, so routing needs a rule per role.
- A Local Runner's work (errands in a city) is not a sourcing request for goods. It would need either a request `kind` column on `SourcingRequest` or its own table. This is the one real structural decision, and it should be made with the Phase 2 requirements in hand.
- The mobile role shell (`features/shell/role_shell.dart`) picks tabs per role; a new role needs its tab list.
- Payout rules assume a provider is paid from escrow when an order completes. Services paid per job may need another release scheme (`payments/ledger.ts`, `releaseDue`).

## Steps to add a role

1. Add the value to the `Role` enum and migrate.
2. Add its KYC checklist rows.
3. Add it to the `@Roles` lists it needs, and update the matrix test (the test fails until you do).
4. Add its routing rule and, if needed, a `kind` on requests.
5. Add its tabs in the mobile role shell and its labels in both languages.
6. Add notification copy for its events.
