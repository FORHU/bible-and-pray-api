# Circles API foundation

This document describes the Phase 1 Circles API, the Circle Prayer Board added in Milestone 2, the
Circle Updates Feed added in Milestone 3, the Circle Shared Bible Reading selection added in
Milestone 4, and marking a Circle prayer request answered, added in Milestone 5. All five
migrations are additive and remain pending until applied through the reviewed deployment workflow.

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
- `CirclePrayerRequest`, `CirclePrayerMark`, and `CirclePrayerSave` are a Circle's own prayer
  board. They are entirely separate tables from the global `PrayerRequest`/`PrayerRound`/
  `PrayerParticipant`/`PrayerVoice`/`PrayerSave` models: no 24-hour round, no daily open-request
  cap, no voice recordings, and a Circle's requests are never reachable through any global Prayer
  Wall endpoint, nor vice versa. `CirclePrayerMark` (one row per member who prayed) and
  `CirclePrayerSave` (one row per member who saved) each use a composite primary key, so a
  duplicate mark or save is impossible at the database level, not only in application logic.
  `CirclePrayerRequest.status`/`answeredAt` existed since Milestone 2 but were write-only-at-rest
  until Milestone 5: a request now actually transitions from `open` to `answered` when its author
  marks it so (see Endpoints below), via a conditional `UPDATE ... WHERE status = 'open'` that
  makes the transition atomic and idempotent without a row lock.
- `CircleActivity` is a Circle's own activity feed (its Updates tab). Each row is a fact that a
  prayer-related action already happened: `prayer_asked` when a member creates a prayer request,
  `prayer_answered` when a member prays for someone else's request, and `prayer_request_answered`
  when the request's own author marks it answered (Milestone 5) - a deliberately distinct kind, so
  `prayer_answered`'s original meaning (someone prayed for it) is never confused with the request
  itself being marked resolved. It is a separate table from the prayer board and from the global
  Prayer Wall; it is never written to directly by a route, only by the service action that causes
  it, in the same database transaction. A duplicate prayer mark, or a repeat attempt to mark an
  already-answered request, writes no second activity, and a failed or rejected action (an invalid
  request, a rejected self-prayer, a non-author's attempt to answer) leaves no orphaned activity
  row, because the write only happens after every rule check passes, inside the same transaction as
  the triggering write. `save`/`unsave` is deliberately not an activity type. Milestone 4 adds a
  third kind, `reading_changed` (see below); it keeps `requestId` null, since its message is
  self-contained and needs no joined record.
- `CircleReadingSelection` is a Circle's own shared reading reference: the translation version,
  canonical book ID and chapter its active members are reading together right now. It is
  append-only, like the rest of this API's history-preserving models — changing the selection
  inserts a new row rather than updating or deleting the previous one. The *current* selection is
  simply the newest row for a Circle; Milestone 4 does not expose a history endpoint, though the
  data to build one later already exists. It does not duplicate or alter `ChapterRead` (each
  reader's own global per-chapter reading mark) or `VoiceOver` (global voice recordings) in any
  way — shared progress is computed by reading `ChapterRead`, never by writing to it.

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
- The Circle prayer board is visible and usable only to a Circle's own active members, public
  Circles included — the same rule the member list already applies. A removed or otherwise
  inactive member loses access on their very next request, because every prayer-board operation
  re-checks live membership status rather than a cached role. Archived and suspended Circles are
  read-only here too: existing requests can still be listed, but creating, praying for, or
  saving/unsaving one is refused with `circle_unavailable`.
- A member cannot pray for their own request (`circle_prayer_own_request`). Praying for a request
  a second time is a safe no-op, not an error; so is saving a request that is already saved (saving
  toggles, so a second call simply unsaves it — see Endpoints below).
- Only a request's own author may mark it answered (`circle_prayer_not_author`) - not the Circle's
  owner or admins, who have no special authority over someone else's individual request. Marking
  an already-answered request answered again is a safe no-op: the response is unchanged and
  `answeredAt` keeps its original value, not a new one.
- The Circle updates feed uses the exact same active-membership rule as the prayer board: only a
  Circle's own active members can read it, public Circles included, and a removed or inactive
  member loses access on their very next request. Suspended Circles return not found there too.
  Reading the feed has no effect on archived/suspended read-only status, since it has no write
  operation of its own.
- The Circle's shared reading selection follows the same active-membership rule for *reading* it
  (any active member, public Circles included; removed members and non-members 404; suspended
  Circles 404 even for members). *Changing* it is narrower than the rest of this API's "any active
  member" convention: only owners and admins may set or change the selection, the same tier
  already used for Circle settings (`PATCH /circles/:id`) and invitation management. Archived and
  suspended Circles follow the existing lifecycle rules exactly: an archived Circle's selection
  stays readable but cannot be changed (`circle_unavailable`); a suspended Circle hides it
  entirely, including from the owner.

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
| `GET /circles/:id/prayers?page=1&pageSize=20` | Active member | The Circle's own prayer requests, newest first |
| `POST /circles/:id/prayers` | Active member | Creates a request on the Circle's own board |
| `POST /circles/:id/prayers/:requestId/pray` | Active member, not the author | Marks the request prayed for by the caller; idempotent |
| `POST /circles/:id/prayers/:requestId/answer` | The request's author only | Marks the request answered; idempotent |
| `POST /circles/:id/prayers/:requestId/save` | Active member | Toggles whether the caller has saved the request |
| `GET /circles/:id/updates?page=1&pageSize=20` | Active member | The Circle's own activity feed, newest first |
| `GET /circles/:id/reading` | Active member | The Circle's current shared reading selection, or `null` if none has been set |
| `POST /circles/:id/reading` | Owner/admin | Appends a new shared reading selection, superseding the previous one |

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

Circle prayer request creation accepts a `title` of 1 to 400 user-perceived characters after trimming surrounding whitespace. Each Unicode grapheme cluster counts once, including a joined emoji or a letter with combining marks.

Example creation body:

```json
{
  "title": "Strength for Pastor Ben this Sunday"
}
```

A Circle prayer request, as returned by its list and create endpoints:

```json
{
  "id": "…",
  "circleId": "…",
  "authorId": "…",
  "authorName": "Pastor Ben",
  "title": "Strength for Pastor Ben this Sunday",
  "status": "open",
  "createdAt": "2026-12-11T10:00:00.000Z",
  "answeredAt": null,
  "prayedCount": 8,
  "prayedByMe": false,
  "savedByMe": false,
  "mine": false
}
```

`POST .../pray` responds `{message: {prayedCount, prayedByMe: true}}`. `POST .../answer` responds
with the full, updated Circle prayer request (the same shape list/create return, with `status:
"answered"` and `answeredAt` set). `POST .../save` responds `{message: {savedByMe}}`, reflecting
the new state after the toggle.

A Circle activity, as returned by the updates feed:

```json
{
  "id": "…",
  "circleId": "…",
  "kind": "prayer_answered",
  "actorId": "…",
  "actorName": "Maria Santos",
  "requestId": "…",
  "message": "Pastor Ben's request",
  "createdAt": "2026-12-11T10:05:00.000Z"
}
```

`kind` is one of `prayer_asked` (`message` is the new request's title), `prayer_answered`
(`message` is `"<author>'s request"`, naming the prayer request's author, not the person who
prayed — the actor who prayed is already `actorId`/`actorName`), `prayer_request_answered`
(`message` is the request's own title again, and the actor is always that request's author - this
fires only when the author marks their own request answered, never when someone prays for it), or
`reading_changed` (`message` is `"<book name> <chapter>"`, e.g. `"John 3"`, naming what the
selection changed to; the actor who changed it is `actorId`/`actorName`). `requestId` is present
for all three prayer-related kinds; it is always `null` for `reading_changed`, since that message
is self-contained and does not reference a `CirclePrayerRequest` row at all.

Circle shared reading selection creation body:

```json
{
  "version": "en-asv",
  "bookId": "john",
  "chapter": 3
}
```

`version` and `bookId` are validated against this API's real translation/canon data (the same
tables `GET /v1/bible/:version/books` and the reader's own `PUT .../chapters/:chapter/read` already
validate against) — an unknown translation, an unknown book, or a chapter beyond that book's count
in that translation all reject with `400 circle_reading_invalid_reference`, and no selection or
activity is created.

A Circle's shared reading selection, as returned by both endpoints:

```json
{
  "version": "en-asv",
  "bookId": "john",
  "chapter": 3,
  "setBy": { "userId": "…", "displayName": "Pastor Ben" },
  "setAt": "2026-12-11T10:00:00.000Z",
  "readCount": 4
}
```

`GET /circles/:id/reading` responds `{message: null}` when no selection has ever been set.
`readCount` is how many of the Circle's *currently active* members have this exact
`{version, bookId, chapter}` in their own individual reading progress (`ChapterRead`) — it is
recalculated live against the current selection on every read, counts a member's pre-existing mark
even if they read that chapter before the selection was made, and excludes removed members and
non-members. It is not a separate progress table and it never writes to `ChapterRead`: setting a
selection changes nothing about any member's own reading history.

Paginated Circle lists, including the updates feed, use `{message: {items, total, page,
pageSize}}`, with page size capped at 50 and defaulting to 20. The member list uses `{message:
{items, page, pageSize, hasMore}}` so it does not reveal a member count. Successful operations use
the existing `{message: ...}` envelope. Validation errors use `400` with `code: "invalid_request"`
— `page` must be supplied explicitly on every paginated Circle endpoint, including the updates
feed, consistent with the rest of this API; `pageSize` is genuinely optional and defaults as
documented above.

Other stable codes include `circle_not_found`, `circle_forbidden`, `circle_unavailable`,
`owner_transfer_required`, `membership_removed`, `owner_cannot_be_removed`, `invite_invalid`,
`circle_prayer_request_not_found`, `circle_prayer_own_request`, `circle_prayer_not_author`, and
`circle_reading_invalid_reference`. Member removal responds `{message: {removed: true}}`; removing
someone who is not an active member (already left, already removed, or never a member) responds
`circle_not_found`, matching the rest of this API's pattern of not confirming who is or isn't a
member.

Invalid, expired, revoked, exhausted, and wrong-type invitation codes return the same not-found
response. This avoids revealing whether a code or private Circle exists. Redemption reserves
usage with a conditional `UPDATE` inside a transaction; both membership creation/reactivation and
the use-count increment commit or roll back together. An active member can redeem a still-valid
code idempotently without consuming another use. A code that has already reached its limit is
rejected, including on replay by the member who used it.

## Mobile integration note

The mobile `CircleRepository` interface's `CirclePrayerRequest` model also carries `place`,
`hasVoice`, `voiceSeconds`, `day`, and `hoursLeft` fields, none of which this board has a live
equivalent for: there is no location field, no voice recordings, and no 24-hour round or expiry
for a Circle request (it stays open until answered, with no deadline). This API deliberately does
not invent values for those fields. `ApiCircleRepository`'s mapping from this response will need
those mobile-side fields to become optional (or given a fixed fallback, such as an empty `place`
and `hasVoice: false`) before it can parse a live response — the fields this API *does* return
(`authorName`, `title`, `createdAt`, `prayedCount`, `prayedByMe`, `savedByMe`) line up with the
mobile model's fields of the same name exactly.

Mobile's `CirclePrayerStatus.answered` and its "History" tab (`circle_detail_view.dart`, filtering
`status == CirclePrayerStatus.answered`) have existed since the prototype but had no way to ever
become true for a live Circle, since nothing could set it. Milestone 5 makes `POST
.../prayers/:requestId/answer` available for exactly this; mobile will need one new
`CircleRepository` method (e.g. `markAnswered({circleId, requestId})`, author-only - the UI should
only offer this action on the caller's own requests) to let the History tab finally show live
data.

The mobile `CircleRepository` interface has no method at all for a shared reading selection yet —
its only Bible-related member, `fetchBookProgress`, models a different concept entirely (a
Circle's aggregate *voice-over* completion of the whole Bible, `CircleBookProgress`/
`Circle.versesVoiced`/`Circle.percent`, always empty for a Circle loaded from the live API). This
milestone is backend-only by design: mobile will need two new repository methods
(`fetchReadingSelection`/`setReadingSelection` or equivalent) and new UI, deferred to a later
milestone.

`CircleUpdateKind` has only `prayerAsked`/`prayerAnswered` today; it will eventually need two more
values, `readingChanged` and `prayerRequestAnswered`, whenever mobile starts reading the live
Updates feed instead of its own mock data - neither exists on the mobile side yet.

## Migration and verification

Migrations: `20261207100000_circles_foundation`, `20261211071650_circle_prayer_board`,
`20261211080043_circle_activities`, `20261211085519_circle_shared_reading`, and
`20261211093258_circle_prayer_request_answered`. Each creates only its own enums, tables, indexes,
constraints, and foreign keys; the last two each add a single additive value
(`reading_changed`, then `prayer_request_answered`) to the existing `circle_activity_kind` enum,
neither of which touches `prayer_asked` or `prayer_answered` rows. None has been applied to any
shared or production database.

The API does not yet expose a role-promotion or lifecycle-management endpoint. Database-backed
service tests run only against the repository's explicitly configured disposable test database.
No shared or production database was reset or modified during this implementation task. If those
tests are explicitly enabled later, the existing test helper truncates only its validated
disposable database before each test.
