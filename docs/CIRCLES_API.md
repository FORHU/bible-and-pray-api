# Circles API foundation

This document describes the Phase 1 Circles API. The migration is additive and remains pending
until it is applied through the reviewed deployment workflow. It adds no Circle Bible progress or
Circle Prayer data.

## Data model

- `Circle` stores its required owner, name, optional description/language/country, public/private
  visibility, and active/archived/suspended status.
- `CircleMembership` stores one durable row per Circle and user. Leaving marks the row `left`;
  joining again reactivates that row as an ordinary `member`. Removal by an owner/admin marks the
  row `removed`, which also sets `leftAt`; a `removed` member cannot rejoin themselves. The owner
  membership is created in the same transaction as the Circle.
- `CircleInvite` stores only a SHA-256 hash of a cryptographically random 32-byte code. The raw
  code is returned once on creation or rotation. Invite types are `reusable` and `single_use`.
  Optional expiration and use limits are enforced during redemption.

Foreign keys restrict deletion so Circle records and membership history cannot be removed by a
parent-row cascade. There is no member-count field or member count in any response.

## Permissions and lifecycle

- Every route requires a bearer-authenticated user. The user ID always comes from the verified
  token.
- A Circle creator is its owner. Owners and existing admins can update metadata, manage private
  Circle invitations, and remove other members. Ordinary members cannot do any of those.
- The Circle owner can never be removed, by anyone, regardless of role; ownership transfer must
  exist before that becomes possible. Removal takes effect immediately: a removed member's
  existing session loses access to private Circle content on its next request, because every
  Circle read re-checks live membership status rather than a cached role.
- Phase 1 has no role-promotion, ownership-transfer, archive, or suspension endpoint. The `admin`,
  `archived`, and `suspended` values are persisted for those future operations; this API does not
  let a caller assign them.
- Active public Circles are discoverable and can be joined immediately. Repeated joins are
  idempotent.
- Private Circles are omitted from discovery. A non-member receives the same not-found response for
  private details and private member listings.
- Active members may view archived Circles read-only. Archived Circles cannot be joined, edited, or
  sent new invitations.
- Suspended Circles are hidden from discovery and member lists. Detail requests return not found,
  including for members. A current member may still leave.
- Owners cannot leave. Ownership transfer must exist before owner departure can be enabled.
- Admins can perform the same Phase 1 settings and invitation operations as owners. This phase
  does not expose an endpoint to assign admins; existing admin membership rows must be created by
  an authorized future role-management flow.

Circle member responses contain only user ID, display name (or `Member`), role, and join time.
They omit email, location, private profile fields, invitation data, and total member count.
Member pagination returns `hasMore` and does not return a total.

## Endpoints

All paths below are under `/api/v1`.

| Method and path | Access | Result |
|---|---|---|
| `GET /circles?page=1&pageSize=20` | Authenticated | Caller’s active memberships, including archived Circles the caller belongs to |
| `POST /circles` | Authenticated | Creates a Circle and owner membership atomically |
| `GET /circles/discover?q=&page=1&pageSize=20` | Authenticated | Active public Circles only |
| `GET /circles/:id` | Authenticated | Active public details, or member-only private/archived details |
| `POST /circles/:id/membership` | Authenticated | Immediately joins an active public Circle |
| `POST /circles/invitations/redeem` | Authenticated | Redeems a private Circle invitation |
| `POST /circles/:id/invitations` | Owner/admin | Creates a private Circle invitation; `rotate: true` revokes earlier invitations |
| `DELETE /circles/:id/invitations/:inviteId` | Owner/admin | Revokes one invitation |
| `DELETE /circles/:id/membership` | Active non-owner member | Leaves while preserving membership history |
| `GET /circles/:id/members?page=1&pageSize=20` | Active member | Paginated minimum-profile member list; no total |
| `DELETE /circles/:id/members/:userId` | Owner/admin | Removes an active member; the owner cannot be removed |
| `PATCH /circles/:id` | Owner/admin | Updates only name, description, visibility, language, and country |

Create body:

```json
{
  "name": "Tuesday Bible Study",
  "description": "Weekly reading",
  "visibility": "private",
  "language": "English",
  "country": "Philippines"
}
```

Invitation creation body:

```json
{
  "type": "single_use",
  "expiresAt": "2027-01-01T00:00:00.000Z",
  "maxUses": 1,
  "rotate": false
}
```

Invitation redemption body:

```json
{
  "code": "the one-time code returned by invitation creation"
}
```

Paginated Circle lists use `{message: {items, total, page, pageSize}}`, with page size capped at
50. The member list uses `{message: {items, page, pageSize, hasMore}}` so it does not reveal a
member count. Successful operations use the existing `{message: ...}` envelope. Validation errors
use `400` with `code: "invalid_request"`. Other stable codes include `circle_not_found`,
`circle_forbidden`, `circle_unavailable`, `owner_transfer_required`, `membership_removed`,
`owner_cannot_be_removed`, and `invite_invalid`. Member removal responds `{message: {removed:
true}}`; removing someone who is not an active member (already left, already removed, or never a
member) responds `circle_not_found`, matching the rest of this API's pattern of not confirming who
is or isn't a member.

Invalid, expired, revoked, exhausted, and wrong-type invitation codes return the same not-found
response. This avoids revealing whether a code or private Circle exists. Redemption reserves
usage with a conditional `UPDATE` inside a transaction; both membership creation/reactivation and
the use-count increment commit or roll back together. An active member can redeem a still-valid
code idempotently without consuming another use. A code that has already reached its limit is
rejected, including on replay by the member who used it.

## Migration and verification

Migration: `20261207100000_circles_foundation`. It creates only the Circle enums, tables, indexes,
constraints, and foreign keys. It has not been applied to any database.

The API does not yet expose a role-promotion or lifecycle-management endpoint. Circle Bible progress
and Circle Prayer remain out of scope for this phase. Database-backed service tests run only against
the repository’s explicitly configured disposable test database. No database was reset or modified
during this implementation task. If those tests are explicitly enabled later, the existing test
helper truncates only its validated disposable database before each test.
