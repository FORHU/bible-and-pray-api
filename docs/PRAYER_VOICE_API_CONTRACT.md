# Prayer Voice API contract

**Status:** Stage 1 contract approved for implementation planning. The voice
endpoints and future response behavior below are not implemented by R1.
This contract supersedes conflicting prayer-voice timing and access proposals
in [BACKEND_SPEC.md](BACKEND_SPEC.md). It does not authorize implementation or
deployment.

## 1. Conventions and durable data

The deployed API prefix is `/api/v1`; paths below include it. JSON successes
use the existing `{ "message": ... }` envelope. Errors use `message` and a
stable `code` as specified below. Every endpoint in this contract requires
`Authorization: Bearer <access-token>`. Resolve the caller from the verified
token, never a user ID or contributor supplied in the body.

All timestamps are UTC ISO 8601, with a `Z` suffix. Compare instants, not
display dates or timezones. A `PrayerRequest` is a durable request containing
its text and metadata. A `PrayerRound` belongs to one request and has a
distinct server-generated ID, a positive number unique within that request,
`startedAt`, `expiresAt`, and status. A voice prayer belongs to exactly one
request, one of its rounds, and its authenticated contributor.

`PrayerParticipant` is a persistent association between one authenticated
account and one durable `PrayerRequest`. Enforce uniqueness of
`(requestId, accountId)` and generate an opaque participant ID scoped to that
request. The same account uses the same participant ID in every round of that
request. Each `VoicePrayer` references that participant as well as its
request and round; the participant must belong to the same request. Multiple
recordings by that account in different rounds reference the same participant.
The private account ID and private account details are not API response fields.
Preserve the participant after its audio expires or is physically deleted.
This association is not a global social profile.

Each round lasts exactly 24 hours: `expiresAt = startedAt + 24 hours`.
It is active only when its status permits activity and server time is strictly
before `expiresAt`; at equality it is expired even if a background status
update has not run. A round reaching 100 submissions is full, not expired.
It remains visible and listenable under the access rules until its normal
expiry, but accepts no further submissions.

`prayerCount` is the count of successful voice submissions in that round,
including recordings whose audio has expired or been physically deleted.
The 100th success makes `full` true. Failed, rejected, incomplete, and
abandoned uploads create no participant and consume no slot. A successful
participant and submission remain recorded after audio cleanup. Each caller
may submit successfully at most once per request **per round**; a new round
has a fresh allowance and capacity.

The server records `createdAt` for a voice prayer at successful acceptance in
the final committed transaction, not at upload start or staging. Each
recording's `audioExpiresAt` is exactly `createdAt + 24 hours`. At or after
that instant playback is denied, even if physical deletion is delayed.
Request text, round records, voice-prayer metadata, and participant history
survive audio deletion.

## 2. Authentication, authorization, and privacy

| Round state | Caller | List | Playback |
| --- | --- | --- | --- |
| Active | Any authenticated user | All round recording metadata | Unexpired recordings |
| Expired | Request owner | All retained round recording metadata | Unexpired recordings |
| Expired | Contributor | Only their own recording metadata | Only their own unexpired recording |
| Expired | Unrelated user | `404` | `404` |
| Any | Authorized caller; recording audio expired | Retained metadata remains visible within the caller's scope | `410 audio_expired` |

An expired contributor can see their own retained metadata even after its
audio expires; they cannot list other contributors. Check authorization
before exposing whether audio has expired, and use `404` for inaccessible or
nonexistent recording/round resources. Missing or invalid credentials return
`401`. The request owner alone can create the next round; an authenticated
non-owner receives `403` for a known request.

For an anonymous request, do not expose or make searchable the requester's
name, location, account ID, email, or other private identity. If that owner
also contributes a voice, do not reveal their ownership or identity through
the contributor fields to other viewers. Opaque recording URLs must not encode
account IDs or storage keys. `contributor.id` is the opaque
`PrayerParticipant` ID, not the account ID. Use `contributor.name` as the
displayed contributor identity on every individual recording in Wall, Mine,
and History: use the contributor's public display name, or `"Prayer partner"`
when none is available. Do not label an individual recording with a generic
title such as "Your recordings" instead of its contributor's name. Display
names are presentation data, not unique identifiers; use the stable
request-scoped participant ID for identity across rounds. Resolve the same
participant's name consistently across its rounds, subject to changes in the
account's public display name.

For an anonymous owner's own contribution shown to another viewer, protect
the owner's identity instead: use `id: null` and `name: "A prayer partner"`.
Never expose private contributor identity or email addresses. The server
retains the private account association for authorization and participant
history, without returning it to other callers.

For a contributor with no public display name, the contributor field is:

```json
{
  "id": "40000000-0000-4000-8000-000000000001",
  "name": "Prayer partner"
}
```

For an anonymous request owner's own contribution shown to another viewer:

```json
{
  "id": null,
  "name": "A prayer partner"
}
```

## 3. Shared voice and round representation

`VoicePrayer` fields:

| Field | Meaning |
| --- | --- |
| `id`, `requestId`, `roundId` | Opaque server-generated IDs; `roundId` identifies the exact round. |
| `contributor` | `{ "id": string | null, "name": string }`: persistent request-scoped participant ID and displayed public name or safe fallback, subject to privacy rules above. |
| `durationMs`, `mimeType` | Duration measured by the server from inspected content and its validated audio media type. |
| `createdAt`, `audioExpiresAt` | Successful acceptance and its individual 24-hour deadline. |
| `audioAvailable` | `true` only when the caller is authorized and the audio has not expired; it does not promise storage is healthy. |
| `audioUrl` | Relative authenticated API URL while available; otherwise `null`. Never a public object URL or storage key. |
| `transcript` | `null` until a real transcription capability exists. |
| `mine` | Whether the verified caller is this recording's contributor. |

For example, before its deadline, an authorized caller receives:

```json
{
  "id": "30000000-0000-4000-8000-000000000001",
  "requestId": "10000000-0000-4000-8000-000000000001",
  "roundId": "20000000-0000-4000-8000-000000000001",
  "contributor": {
    "id": "40000000-0000-4000-8000-000000000001",
    "name": "Maria"
  },
  "durationMs": 12000,
  "mimeType": "audio/wav",
  "createdAt": "2026-12-05T09:50:00.000Z",
  "audioExpiresAt": "2026-12-06T09:50:00.000Z",
  "audioAvailable": true,
  "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000001/audio",
  "transcript": null,
  "mine": false
}
```

After that recording expires, an authorized metadata response retains the
same IDs, contributor, duration, media type, and timestamps, but sets
`audioAvailable` to `false` and `audioUrl` to `null`. A previously obtained
audio URL also returns `410` after authorization. Do not infer participant
absence from missing audio.

Round responses include `id`, `roundNumber`, `startedAt`, `expiresAt`,
`status` (`active` or `expired`), `prayerCount`, `capacity` (always `100`),
`full`, and the caller's
`hasPrayedInRound`. Where voice entries are included, they use `VoicePrayer`.
`hasPrayedInRound` is based on successful participation, not the audio's
continued presence.

## 4. Upload validation, idempotency, and transactional guarantees

The initial configurable limits are **20 seconds**, **6 MiB** (6,291,456
bytes) per upload, and **seven days** for completed idempotency keys. They are
not immutable product rules. Verify the actual mobile recording formats,
duration behavior, and sizes, and test the configured limits before
production enforcement. Resolve any encoder timing tolerance explicitly
rather than silently relaxing the limit.

Accept raw audio bytes with a supported `Content-Type`; the initial candidates
are `audio/wav`, `audio/mp4`, and `application/octet-stream` when inspection
identifies an allowed format. The production allow-list and codecs must be
verified with real mobile output. A header, extension, or client-reported
duration alone is insufficient. Inspect actual content, reject malformed,
empty, unsupported, audio-free, or video-bearing uploads, and calculate
duration server-side. Existing Bible-audio inspection is useful context, not
proof that every valid mobile encoding is supported or that a file can be
decoded successfully. A valid file exceeding the configured duration is
rejected with `400 invalid_audio`.

An optional `Idempotency-Key` is scoped to the authenticated caller and
operation. Fingerprint the target request and round plus the uploaded bytes
and relevant content type. A first completed submission returns `201`; a
matching completed retry within retention returns `200` with the same voice
ID and current availability. Look up a completed retry before rejecting it
for a now-full or expired round. A key reused with a different fingerprint
returns `409 idempotency_conflict`; a matching operation still in progress
returns `409 submission_in_progress` and `Retry-After`. After key retention
ends, the unique participation rule still prevents a second success; the
client can list its own recording to recover.

Stage upload bytes privately and validate them before successful acceptance.
In one transaction, lock or conditionally update the intended round, recheck
its request association, active status and expiry, the 100 cap, and
contributor eligibility, then record the successful voice and participation.
Create or reuse the request's `PrayerParticipant` within that successful
transaction and reference it from the `VoicePrayer`. Failed uploads must not
create a participant; an already existing participant remains intact.
Enforce `(requestId, accountId)`, `(roundId, participantId)` and round
numbering uniqueness with database constraints as a second defense.
A conditional count increment or round row lock must serialize concurrent
submissions to the same round; checks performed outside the transaction
alone are insufficient. An upload that arrives after its specified round
expires or changes must not be redirected to another round.

Private staged objects, completed idempotency records, and failed or
interrupted transactions need recoverable reconciliation. A failure must not
leave a successful-looking participant or consume capacity; a committed
success with a lost response must be recoverable through the idempotency
result. Retry and delete orphaned staged objects safely.

## 5. Submit a voice prayer

`POST /api/v1/prayers/requests/{requestId}/prayers?roundId={roundId}`

Send bearer authentication, an allowed `Content-Type`, the raw recording
bytes, and optionally `Idempotency-Key`. Both IDs are required and identify
the intended request and round. Do not send contributor identity.

Example headers and request:

```http
POST /api/v1/prayers/requests/10000000-0000-4000-8000-000000000001/prayers?roundId=20000000-0000-4000-8000-000000000001 HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: audio/wav
Idempotency-Key: upload-7a8a

<raw audio bytes>
```

Example `201 Created`:

```json
{
  "message": {
    "id": "30000000-0000-4000-8000-000000000001",
    "requestId": "10000000-0000-4000-8000-000000000001",
    "roundId": "20000000-0000-4000-8000-000000000001",
    "contributor": { "id": "40000000-0000-4000-8000-000000000001", "name": "Maria" },
    "durationMs": 12000,
    "mimeType": "audio/wav",
    "createdAt": "2026-12-05T09:50:00.000Z",
    "audioExpiresAt": "2026-12-06T09:50:00.000Z",
    "audioAvailable": true,
    "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000001/audio",
    "transcript": null,
    "mine": true
  }
}
```

A completed matching idempotent replay returns `200 OK`. The returned
timestamp is the successful submission time, not the start of the upload.
At or after the intended round's expiry, reject a new submission with
`409 round_expired`; completed idempotent retries retain their behavior in
section 4.
Duplicate, full, expired, invalid, oversized, or unsupported uploads use the
errors in section 10.

## 6. List a round's voice prayers

`GET /api/v1/prayers/requests/{requestId}/rounds/{roundId}/prayers?page=1&pageSize=50`

The IDs must belong together. A successful request returns `200 OK` with the
envelope below. Apply section 2 before querying or counting.
For an expired round the owner sees all metadata, a contributor sees only
their own, and an unrelated caller receives `404`. Pagination counts only
items visible to that caller. Default `page=1`, `pageSize=50`; positive
integers only, with maximum page size 50. Order by `createdAt` ascending and
then `id` ascending. `total` is the number of visible records before paging.

Example response:

```json
{
  "message": {
    "items": [
      {
        "id": "30000000-0000-4000-8000-000000000001",
        "requestId": "10000000-0000-4000-8000-000000000001",
        "roundId": "20000000-0000-4000-8000-000000000001",
        "contributor": { "id": "40000000-0000-4000-8000-000000000001", "name": "Maria" },
        "durationMs": 12000,
        "mimeType": "audio/wav",
        "createdAt": "2026-12-05T09:50:00.000Z",
        "audioExpiresAt": "2026-12-06T09:50:00.000Z",
        "audioAvailable": true,
        "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000001/audio",
        "transcript": null,
        "mine": false
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 50
  }
}
```

## 7. Authenticated audio retrieval

`GET /api/v1/prayers/recordings/{voicePrayerId}/audio`

Require the access token on **every** request, including every HTTP range
request used for streaming or seeking. Authenticate, authorize against the
current round and caller, and check the individual audio deadline each time.
Serve `200` for a complete response or `206` for a valid range with correct
`Content-Type`, `Content-Length`, `Content-Range` where applicable,
`Accept-Ranges: bytes`, and `Cache-Control: private, no-store`. Invalid ranges
return `416`; authorized expired audio returns `410`, and inaccessible audio
returns `404`. A storage outage is `503`, not a false expiry.

Do not start or continue streaming past the audio deadline; terminate an
in-progress response at expiry. No server can revoke bytes already received by
a client, so this rule controls server delivery rather than claiming to erase
previously downloaded bytes. Private storage keys and permanent public object
URLs must never be returned. Cleanup success is not a prerequisite for access
denial.

**Release gate:** integration-test the actual mobile audio player with the
bearer token on the initial stream and on range requests while seeking. A
Swagger or browser request alone is insufficient. Direct URL playback must
not be assumed to send authentication headers.

## 8. Pray Again

`POST /api/v1/prayers/requests/{requestId}/rounds`

The authenticated request owner may send an empty JSON object or no body:

```http
POST /api/v1/prayers/requests/10000000-0000-4000-8000-000000000001/rounds HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: application/json

{}
```

The client must not choose or submit `roundNumber`; reject unexpected fields.
The server selects the next number and generates a new round ID. The new
round is linked to the same durable request, with zero submissions and fresh
per-user eligibility.

Eligibility uses a rolling 24 hours from the previous round's `startedAt`.
The prior round lasts 24 hours. Before it expires, return
`409 active_round_exists`; do not create a new round. At
`now >= previous.startedAt + 24 hours`, its owner is immediately
eligible to create the next round without any additional daily wait. No
calendar-day or timezone boundary is used. The separate existing limit of
three active, unexpired rounds per owner still applies if those slots have
been filled by other requests.

Under concurrency, lock the owner and request/round in a consistent order,
recheck both the three-open limit and the latest round's eligibility, then
create exactly one next round with a unique request/number. Different owners
should not unnecessarily block each other. Retried creation may use the same
idempotency rules as section 4, with a fingerprint of the request and
operation; a successful retry returns the originally created round.

Example `201 Created`:

```json
{
  "message": {
    "id": "20000000-0000-4000-8000-000000000002",
    "requestId": "10000000-0000-4000-8000-000000000001",
    "roundNumber": 2,
    "startedAt": "2026-12-05T10:00:00.000Z",
    "expiresAt": "2026-12-06T10:00:00.000Z",
    "status": "active",
    "prayerCount": 0,
    "capacity": 100,
    "full": false,
    "hasPrayedInRound": false
  }
}
```

## 9. Wall, Mine, and History

All three endpoints remain authenticated. The following describes the target
voice-aware contract; it is not a statement of current R1 behavior.

### Wall

`GET /api/v1/prayers/wall` returns active, unexpired rounds, including full
rounds for listening. There must be at most one active round per request.
Retain existing request fields and the `{ items, categories, total, page,
pageSize }` envelope. Round-specific fields refer to the displayed round.
`prayerCount`, `capacity`, and `full` reflect the round; `prayedToday` is
a deprecated compatibility alias for `hasPrayedInRound`, not a calendar-day
test. Likewise, `notPrayedToday=true` filters to callers without a successful
submission in that round. Validate this semantic change with mobile clients.

Search title, text, and category; requester name/location may match only when
the request is not anonymous. Do not expose anonymous identity through search,
facets, contributor data, or ordering. Categories are deduplicated and
deterministically sorted. Retain the supported filters and deterministic
`newest` and `endingSoon` sorts with ID tie-breakers. `saved=true` remains
unsupported until a real saved-request feature exists; do not fabricate
saved state. `prayers` is a preview of up to the first three visible voices
ordered by `createdAt` and ID ascending; use the round-list endpoint to page
through the rest. Counts reflect the whole round, not the preview.

For a caller who has not yet prayed, a zero-submission Wall response is:

```json
{
  "message": {
    "items": [
      {
        "id": "10000000-0000-4000-8000-000000000001",
        "roundId": "20000000-0000-4000-8000-000000000002",
        "roundNumber": 2,
        "title": "Healing",
        "category": "Health",
        "kind": "text",
        "text": "Please pray for healing.",
        "anonymous": false,
        "isMine": false,
        "requester": { "name": "Grace", "location": "" },
        "createdAt": "2026-12-04T10:00:00.000Z",
        "day": "2026-12-05",
        "dayStartedAt": "2026-12-05T10:00:00.000Z",
        "expiresAt": "2026-12-06T10:00:00.000Z",
        "status": "active",
        "prayerCount": 0,
        "capacity": 100,
        "full": false,
        "saved": false,
        "hasPrayedInRound": false,
        "prayedToday": false,
        "requestAudioUrl": null,
        "requestDurationMs": null,
        "prayers": []
      }
    ],
    "categories": ["Health"],
    "total": 1,
    "page": 1,
    "pageSize": 50
  }
}
```

### Mine

`GET /api/v1/prayers/mine` returns only the authenticated owner's durable
requests, including those with expired rounds. Paginate **requests**, not
rounds, and represent each once with its current or latest round; sort by
latest round `startedAt` descending, then request ID descending. Include the
same truthful round fields as Wall. A request with multiple rounds must not
create duplicate Mine entries. The `prayers` preview contains up to the first
four visible voices in the same order as the round-list endpoint; it is not
the complete History list.

For the request's owner, with its latest round expired and no submissions:

```json
{
  "message": {
    "items": [
      {
        "id": "10000000-0000-4000-8000-000000000001",
        "roundId": "20000000-0000-4000-8000-000000000002",
        "roundNumber": 2,
        "title": "Healing",
        "category": "Health",
        "kind": "text",
        "text": "Please pray for healing.",
        "anonymous": false,
        "isMine": true,
        "requester": { "name": "Grace", "location": "" },
        "createdAt": "2026-12-04T10:00:00.000Z",
        "day": "2026-12-05",
        "dayStartedAt": "2026-12-05T10:00:00.000Z",
        "expiresAt": "2026-12-06T10:00:00.000Z",
        "status": "expired",
        "prayerCount": 0,
        "capacity": 100,
        "full": false,
        "saved": false,
        "hasPrayedInRound": false,
        "prayedToday": false,
        "requestAudioUrl": null,
        "requestDurationMs": null,
        "prayers": []
      }
    ],
    "categories": [],
    "total": 1,
    "page": 1,
    "pageSize": 50
  }
}
```

### History

`GET /api/v1/prayers/history?page=1&pageSize=50` paginates owned durable
requests, not rounds. Include requests with historical rounds even if a later
round is active; include all relevant rounds under each request and all
authorized nested voice metadata, without silently truncating either. Order
requests by request `createdAt` descending then request `id` descending;
order rounds by `roundNumber` ascending then round `id` ascending; order
voices by `createdAt` ascending then voice `id` ascending. `total` counts
requests. `people` counts distinct persistent `PrayerParticipant` records
for the request across all rounds, not names or voice recordings.
`prayerIds` contains those request-scoped participant IDs, not private account
IDs. The participant records and count remain after audio expiry or physical
deletion. Do not invent transcripts or answered state.

For compatibility, `postedToday` is a deprecated presentation alias indicating
the latest round started less than 24 hours ago, not a calendar-day eligibility
rule. `hasActiveRound` states whether the request currently has an active
round. An integration change may be required to the actual mobile parser;
verify it rather than assuming compatibility. Payload-size and performance
testing with realistic numbers of rounds and recordings is mandatory before
release. Any future nested pagination must be explicit and versioned or
otherwise negotiated, never silent truncation.

Example at `2026-12-06T05:00:00.000Z`: the first round has expired but its
late submission remains within its own 24-hour audio window; the second round
is active. The authenticated caller is the owner. Maria appears in both rounds
with the same participant ID, so her two recordings count as one person.

```json
{
  "message": {
    "items": [
      {
        "id": "10000000-0000-4000-8000-000000000001",
        "title": "Healing",
        "category": "Health",
        "kind": "text",
        "text": "Please pray for healing.",
        "anonymous": false,
        "createdAt": "2026-12-04T10:00:00.000Z",
        "people": 2,
        "prayerIds": [
          "40000000-0000-4000-8000-000000000001",
          "40000000-0000-4000-8000-000000000002"
        ],
        "answered": false,
        "postedToday": true,
        "hasActiveRound": true,
        "rounds": [
          {
            "id": "20000000-0000-4000-8000-000000000001",
            "roundNumber": 1,
            "startedAt": "2026-12-04T10:00:00.000Z",
            "expiresAt": "2026-12-05T10:00:00.000Z",
            "status": "expired",
            "prayerCount": 1,
            "capacity": 100,
            "full": false,
            "hasPrayedInRound": false,
            "answeredAt": null,
            "prayers": [
              {
                "id": "30000000-0000-4000-8000-000000000001",
                "requestId": "10000000-0000-4000-8000-000000000001",
                "roundId": "20000000-0000-4000-8000-000000000001",
                "contributor": { "id": "40000000-0000-4000-8000-000000000001", "name": "Maria" },
                "durationMs": 12000,
                "mimeType": "audio/wav",
                "createdAt": "2026-12-05T09:50:00.000Z",
                "audioExpiresAt": "2026-12-06T09:50:00.000Z",
                "audioAvailable": true,
                "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000001/audio",
                "transcript": null,
                "mine": false
              }
            ]
          },
          {
            "id": "20000000-0000-4000-8000-000000000002",
            "roundNumber": 2,
            "startedAt": "2026-12-05T10:00:00.000Z",
            "expiresAt": "2026-12-06T10:00:00.000Z",
            "status": "active",
            "prayerCount": 2,
            "capacity": 100,
            "full": false,
            "hasPrayedInRound": false,
            "answeredAt": null,
            "prayers": [
              {
                "id": "30000000-0000-4000-8000-000000000002",
                "requestId": "10000000-0000-4000-8000-000000000001",
                "roundId": "20000000-0000-4000-8000-000000000002",
                "contributor": { "id": "40000000-0000-4000-8000-000000000002", "name": "Daniel" },
                "durationMs": 15000,
                "mimeType": "audio/mp4",
                "createdAt": "2026-12-05T16:00:00.000Z",
                "audioExpiresAt": "2026-12-06T16:00:00.000Z",
                "audioAvailable": true,
                "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000002/audio",
                "transcript": null,
                "mine": false
              },
              {
                "id": "30000000-0000-4000-8000-000000000003",
                "requestId": "10000000-0000-4000-8000-000000000001",
                "roundId": "20000000-0000-4000-8000-000000000002",
                "contributor": { "id": "40000000-0000-4000-8000-000000000001", "name": "Maria" },
                "durationMs": 11000,
                "mimeType": "audio/wav",
                "createdAt": "2026-12-05T17:00:00.000Z",
                "audioExpiresAt": "2026-12-06T17:00:00.000Z",
                "audioAvailable": true,
                "audioUrl": "/api/v1/prayers/recordings/30000000-0000-4000-8000-000000000003/audio",
                "transcript": null,
                "mine": false
              }
            ]
          }
        ]
      }
    ],
    "total": 1,
    "page": 1,
    "pageSize": 50
  }
}
```

For a full, active round, a standalone round representation is:

```json
{
  "id": "20000000-0000-4000-8000-000000000002",
  "requestId": "10000000-0000-4000-8000-000000000001",
  "roundNumber": 2,
  "startedAt": "2026-12-05T10:00:00.000Z",
  "expiresAt": "2026-12-06T10:00:00.000Z",
  "status": "active",
  "prayerCount": 100,
  "capacity": 100,
  "full": true,
  "hasPrayedInRound": false
}
```

## 10. Stable errors

JSON errors use `{ "message": "Human-readable explanation.", "code":
"stable_code" }`; no private identity, object key, or internal exception is
returned. The following codes are the target voice contract. Existing R1 auth
currently returns a message without `code`, so implementation must handle
that compatibility difference deliberately.

| HTTP | Code | Condition |
| --- | --- | --- |
| 400 | `invalid_request` | Invalid IDs, parameters, body, or unexpected fields. |
| 400 | `invalid_audio` | Malformed, empty, audio-free, or otherwise invalid recording. |
| 401 | `unauthorized` | Missing, invalid, or expired bearer token. |
| 403 | `forbidden` | Authenticated non-owner tries Pray Again on a known request. |
| 404 | `not_found` | Unknown or concealed inaccessible request, round, or recording. |
| 409 | `already_prayed_this_round` | Caller already succeeded in the intended round. |
| 409 | `prayer_limit_reached` | The intended round already has 100 successful submissions. |
| 409 | `round_expired` | Intended round reached its expiry before successful acceptance, even if a newer round exists. |
| 409 | `round_changed` | Intended round has not expired but is no longer the current round; never redirect. |
| 409 | `active_round_exists` | Pray Again attempted before the previous round expires. |
| 409 | `open_request_limit` | The owner's separate three-open-round limit is reached. |
| 409 | `idempotency_conflict` | A key is reused for a different operation fingerprint. |
| 409 | `submission_in_progress` | The matching idempotent operation is still processing. |
| 410 | `audio_expired` | Authorized caller requests audio at or after its deadline. |
| 413 | `audio_too_large` | Upload exceeds the configured byte limit. |
| 415 | `unsupported_media_type` | Format or media type is not allowed. |
| 416 | `invalid_range` | Requested byte range cannot be satisfied. |
| 429 | `rate_limited` | Rate limit exceeded; include `Retry-After`. |
| 503 | `storage_unavailable` | Private audio storage is temporarily unavailable. |
| 500 | `internal_error` | Unexpected failure without internal details. |

A database uniqueness conflict must be mapped to the corresponding stable
business error. Specify a consistent precedence when more than one business
condition fails; clients must not rely on an undocumented ordering.

For a new submission, evaluate the intended round and current round using a
consistent server-time instant and request/round state in the transaction.
If `now >= expiresAt`, return `round_expired`, even if a newer round exists.
Otherwise, if the intended round is no longer current, return `round_changed`.
This order gives the same response for the same upload state. Completed
idempotent retries retain their behavior in section 4.

Example `410 Gone` for an authorized caller:

```json
{
  "message": "This prayer recording has expired.",
  "code": "audio_expired"
}
```

Example `409 Conflict` after this caller has already submitted:

```json
{
  "message": "You already sent your prayer for this request.",
  "code": "already_prayed_this_round"
}
```

Example `404 Not Found` for an unrelated caller attempting historical
playback, without revealing whether the recording exists:

```json
{
  "message": "Prayer recording not found.",
  "code": "not_found"
}
```

## 11. Retention, cleanup, and R1 compatibility

Playback authorization and deadline checks are synchronous and independent
of cleanup. A recoverable, idempotent worker must delete expired private
audio objects, retry failures, reconcile staged or orphaned uploads, and
monitor deletion lag. It must not cascade-delete request text, rounds,
successful voice metadata, or participant history. An audio object may be
physically present briefly after expiry, but cannot be served then. Storage
versioning, backups, and the allowed physical-deletion lag require an
explicit operational policy; do not promise instant physical deletion.

The current R1 has durable requests and rounds, authenticated Wall/Mine/
History, and a three-open limit. It has no voice submissions or real
participation, so voice counts are zero, audio fields are null, and
`saved=true` yields no results. Its current Mine repository pages rounds,
which can duplicate a request once multiple rounds exist; its History query
excludes a request when any active round exists. Implementations must update
these behaviors to the target contract above. Existing R1 `prayedToday` and
`notPrayedToday` are placeholders, not proof of participation.

This is a contract change, not evidence that the actual mobile parser already
supports these fields, new pagination, authenticated audio, or changed
semantics. Coordinate rollout and verify compatibility before release.

## 12. Implementation sequence and remaining decisions

After separate authorization for implementation:

1. Confirm actual mobile recording formats and authenticated streaming and
   seeking; validate configured upload limits against representative files.
2. Design the private storage adapter, durable submission/idempotency and
   cleanup state, round constraints, and transactional concurrency strategy.
3. Implement submission, listing, authenticated range playback, Pray Again,
   and the Wall/Mine/History changes behind the established route →
   controller → service → repository layers.
4. Test duplicate and 100th-submission races, stale rounds, same-owner
   concurrent Pray Again and three-open limits, individual expiry boundaries,
   private historical access, cleanup recovery, and idempotency recovery
   against a disposable database and storage.
5. Test real mobile upload and bearer-authenticated playback including
   seeking, plus History payload size and performance, before release.

Open infrastructure and policy decisions, separate from the approved
product rules above:

- Private object-storage provider, deployment topology, and cleanup-worker
  ownership, scheduling, retry, and monitoring.
- Maximum acceptable physical-deletion lag, handling of object versions and
  backups, and account deletion/right-to-erasure policy for retained history.
- Exact mobile-produced MIME types/codecs and any explicitly approved
  server-measured duration tolerance; verify the initial configurable limits
  and seven-day idempotency retention before production enforcement.
- Actual mobile parser and player compatibility, including bearer headers on
  streams and seeks; required client changes and rollout sequencing.
- History response size and performance at realistic scale, and any explicit
  future pagination strategy for nested data.
