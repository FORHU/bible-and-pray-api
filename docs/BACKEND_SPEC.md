# BibleNPrayer — Backend Implementation Specification

**Source of truth:** the "BibleNPrayer V3" Claude artifact (a self-contained HTML/JS click-through prototype, no real backend, no real audio storage). Everything below is derived from reading that prototype's actual code and in-page product notes ("What we agreed to build" meeting log), not from the home screen alone and not from invented requirements.

**Target backend:** the existing `template-api-node` skeleton in this repo — Express + TypeScript, Prisma + PostgreSQL, JWT auth (`sessionMiddleware`), Joi validation, `node-cron`, `redis`, `socket.io`, `winston` (DB-backed logs), layered `controller → service → repository` pattern, Mocha/Chai/Supertest tests. Today it contains only a `Todo` CRUD sample and a `Log` table — no BibleNPrayer domain code exists yet. "Integration" below means building on this skeleton's conventions, not replacing them.

**How to read the flags in this document:**
- `[PROTOTYPE]` — this is simulated/stubbed in the artifact (e.g. fake audio, no network calls) and must be built for real.
- `[CONFIRMED RULE]` — stated explicitly in the artifact's own product notes (the "meeting log"), not inferred.
- `[INFERRED]` — this is what the prototype's client-side code *does*, but it was never stated as a deliberate rule. Treat as a strong hint, not a spec. Needs confirmation.
- `[OPEN]` — the artifact explicitly says this is undecided. Do not invent an answer.

---

## 0. What the prototype actually is

A single HTML file that renders a fake phone frame with a client-side-only React-less JS app (`S` = one big in-memory state object, re-rendered on every interaction). There is **no backend, no network call, no persisted storage** anywhere in it:

- "Recording" uses the real `MediaRecorder`/`getUserMedia` APIs *when available*, with a live canvas waveform and a hard max-duration auto-stop. The resulting blob is only ever played back locally via `URL.createObjectURL` — **it is never uploaded**.
- Where the mic isn't available (the normal case inside the artifact preview), recording is fully simulated: a fake animated waveform, a canned duration, and playback of a pre-written transcript via browser `speechSynthesis` or a Claude-preview-only TTS capability (`window.claude.use('tts')`), with pitch/voice varied by a numeric index to fake "different speakers." **No real audio exists in this prototype at all** — not for Bible verses, not for prayers, not for the admin queue's "reported recording." Every voice you hear is text-to-speech reading a hardcoded string.
- All "other users" (readers, prayer participants, church-leaderboard members) are a hardcoded 8-person roster (`PEOPLE`) plus the current user as a synthetic `-1` index. Only Genesis chapter 1 (14 verses) is modeled verse-by-verse; every other book is represented only as aggregate totals (`total`/`voiced` counts) in an 8-book `BOOKS` sample array.
- Points, purchases, downloads, gifts, reports, and prayer requests are all just mutations of the in-memory object — nothing survives a page reload.

This matters for the spec below: **the prototype's own "meeting log" text (embedded in the page, see §4) is the actual source of agreed business rules.** The *interactive behavior* of the demo is a second, weaker source — useful for inferring rules nobody wrote down, but it was built by one engineer encoding their own guesses, so several things it enforces (e.g. "one prayer per user per request") are not confirmed anywhere in the meeting log. Those are called out as `[INFERRED]` throughout and collected in §10.

---

## 1. Complete feature inventory

### 1.1 Global navigation / shell
- Bottom tab bar: **Home**, **Bible**, **Prayers**, **Points**. A 5th surface, **Admin report queue**, is reachable only via a button on Home — in the prototype with no access control at all `[PROTOTYPE — needs real admin role gate, see §6]`.
- Top bar on every tab: avatar, screen title, a tappable points-balance button that jumps to Points.
- Welcome/auth screen (shown once per session): "Create new account" / "I already have an account" / Apple / Google / Facebook buttons. **All four buttons do the exact same thing** — dismiss the welcome screen and reveal the app. No real auth, no form fields, no validation. `[PROTOTYPE — needs real auth, see §3.1]`

### 1.2 Home tab
- **Verse of the Day** card: one hardcoded verse (Psalm 23:1), always the same reader, always the same text. Tapping plays it (TTS). Backend needs: real daily verse-of-the-day selection (must be a verse that already has a voice — see §4.12) and real audio playback. `[OPEN — selection algorithm not specified: curated list? random among voiced verses? rotate daily per UTC day or per user timezone?]`
- **"Today's journey"** — 3 horizontally-scrolling tiles, each a shortcut:
  1. "Read a verse" → jumps into Bible → Genesis chapter 1 → opens the record sheet for the user's next assignable verse (see §4.3 for the exact assignment rule — it is *not* "whatever verse you tapped").
  2. "Pray for someone" → jumps to Prayers → Wall tab. Badge = count of wall requests that are neither full nor already prayed-for by this user.
  3. "Prayers for you" → jumps to Prayers → "For me" tab. Badge = count of unseen/unplayed prayers across all of the user's own open requests.
- **Level panel** — a 5-step progress tracker (Listener → Reader → Faithful Reader → Voice of the Word → Psalmist) based on **count of distinct Bible books the user has voiced a verse in** (not verse count, not points). Thresholds: 0 / 5 / 10 / 25 / 50 books. See §4.13 for the open question about whether this is a lifetime cap.
- **Language race panel** — ranks the configured Bible languages (prototype: Korean, English, Spanish, Tagalog, Japanese) by number of fully-completed rounds of the whole Bible, and shows the current round's % voiced. Explanatory copy: *"When every verse has a voice, that Bible is finished and a new round starts from Genesis 1:1."* `[CONFIRMED RULE]`
- **Church race panel** — leaderboard of churches by verses voiced by their members, this month. The user's own church is pinned/highlighted even if not #1.
- **Admin entry point** — button with an unread-reports badge. No gating. `[PROTOTYPE]`

### 1.3 Bible tab
- **Books list view**: language selector (chips), one progress panel for the selected language (round number, verses finished this round / 31,102 total, a "Finished N×" badge for completed rounds), then a scrollable list of books with per-book progress bars. A book the user has already voiced a verse in shows "You read `<Book> <ref>`" + a "Done" pill instead of a percentage.
  - In the prototype only **Genesis** is tappable into a real chapter view; every other book shows a toast and does nothing — this is a demo limitation, not a product rule. Production needs all 66 books × all their chapters navigable.
- **Chapter view** (prototype only implements Genesis 1, 14 verses):
  - Hero image, "Play chapter" (plays every *voiced* verse in order via TTS, skipping unvoiced ones — production needs real sequential audio-file playback/streaming, not skip-silently; decide whether unvoiced verses should play silence, a chime, or be skipped — `[OPEN]`).
  - Font-size control: Small/Medium/Large, affects verse text only. Purely a client display preference; recommend persisting it as a user setting but no other backend need.
  - "Next verse" CTA banner with 3 states: (a) user has already voiced a verse in this book → calm banner pointing at their book, no action; (b) an open verse exists → actionable banner that opens the record sheet for **the next assignable verse, not necessarily the one displayed on the banner's book cover** (see §4.3); (c) every verse in the chapter is voiced → calm "Every verse has a voice" message.
  - Verse-by-verse list: each verse shows its text; if voiced, the reader's name + place/church and a play button; if open, either "Next in line. Tap to read it." (only for the single next-assignable verse, if the user is eligible) or "Open, waiting for a voice." Tapping any verse opens the verse detail sheet.
- **Verse detail sheet**:
  - Voiced, not the user's own, not yet reported by this user → play button + "Report this recording" (flag reasons flow, §1.5).
  - Voiced, not the user's own, already reported by this user → "You reported this recording. An admin will review it." (button hidden/disabled — `[INFERRED]` one-report-per-user-per-recording; not stated in the meeting log).
  - Voiced, is the user's own → "This is your verse" badge, no report option.
  - Open, but the user has already voiced a different verse in this book → blocking message, no recorder shown: *"You already read Genesis 1:N. One verse per book, so this one is for someone else."* `[CONFIRMED RULE]`
  - Open, user is eligible → recorder (max 30s) → "Upload my verse" (disabled until something is recorded) → on submit, claims the verse for this user and shows a success screen.
  - **Important, easy to miss in the code:** opening *any* open verse's sheet silently redirects the user to record the single next-assignable open verse in canonical order, not the specific verse they tapped. See §4.3 — confirm this is really the intended assignment algorithm before building it that way, since it's a significant UX/backend contract decision (users don't get to pick which open verse they take).

### 1.4 Prayers tab (3 sub-tabs: **Wall**, **For me**, **History**)
- **Wall**: every open public prayer request. Each card: title, requester label (name or "Anonymous") + place, round number if this is a repost, a 24-hour countdown ring, the request body (voice playback card, or inline text if posted as text), "who prayed" count out of 100 with up to 3 playable prayer-voice cards and a "+N more" link, and a primary action that is one of: "Pray" (not yet prayed, not full), "You prayed" (disabled, already prayed), or "Full · listen" (disabled recording, still playable) — see §4.5 for the 100-cap rule. A floating "Ask for prayer" button opens the compose sheet.
- **Prayer request detail sheet** (opened from Wall): full request playback/text, full (up to visible) list of prayer voices, and if eligible, a 20-second recorder + "Send my prayer." On send: marks the user as having prayed (see §4.5.1 open question on whether this is enforced once-ever or once-per-round), success message explicitly states the user's **name is attached to the request even when the request itself is anonymous**, because a later love gift must be split to them by name — i.e. *anonymity hides the requester's identity from readers, never a prayer-giver's identity from the requester.*
- **Compose ("Ask for prayer") sheet**:
  - Blocked entirely with a read-only "you're at the limit" screen if the user already has 3 open requests (`[CONFIRMED RULE — MAXOPEN = 3]`), listing those 3 with their remaining time.
  - Otherwise: title (required, ≤60 chars), a Voice/Text segmented toggle, voice branch = recorder max 60s, text branch = textarea ≤400 chars with a live counter, an "anonymous" toggle (default **on**, copy: "Only your city is shown"), and a note that responses are always voice regardless of the request's own type. Submit disabled until title + (recording or text) present. On submit: appears on the Wall immediately with `hoursLeft=24, count=0` and simultaneously appears under "For me."
- **"For me"**: list of the user's own open requests (≤3), sorted new-prayers-first then soonest-expiring. Each card: type/anonymity labels, countdown ring, up to 4 "praying faces," count/cap, new-prayer badge, "Play new"/"Play all," and an "Open" link into a detail view with: full text/voice of the original request, a big "N people prayed for you" counter, "Play all," and either a "God answered" button (while status = praying) or a "Love gift" button (once status = answered, disabled after first use), plus the individually-listed prayer voices (new ones badged; tapping one marks only that one as seen).
- **History**: everything that has fallen off the live Wall (24h expired) or been explicitly resolved. Audio is gone; only title, status ("God answered" / "Still praying"), cumulative "people prayed" count + faces across *all* rounds, round number, dates, and a "posted today" flag remain. Actions: "Love gift" (if answered, once-ever), or "Pray again" (if still praying, see §4.9) + "God answered."
- **"Pray again" sheet**: re-edit the title, optional 60s voice update ("what has changed"), a summary panel (people prayed so far, "24 hours · up to 100 prayers," "Limit: Once a day"), "Post again" → increments the round counter, re-appears on the live Wall with a fresh `hoursLeft=24, count=0`, and *keeps* the cumulative "people prayed" history.
- **Love gift sheet**: pick an amount (100/300/500/1000 points, disabled past the user's balance), shows "each gets ⌊amount / participant-count⌋," a note that this is split across **every person who has ever prayed for this request, across every round**, confirm → deducts points, marks the request as gifted (forever — not per round), logs a points-activity entry.

### 1.5 Reporting & moderation (feeds the Admin dashboard, §6)
- From any voiced verse that isn't the user's own and hasn't already been reported by them: tap "Report this recording" → pick exactly one reason from a fixed list (**Not the Bible verse, Cursing or insults, Sexual content, Politics or ads, Other**) → "Send report." Explicit copy: *"Accents, age and pronunciation are never a reason to report. An admin listens and decides."* `[CONFIRMED RULE]` Reporting does **not** hide or mute the recording — it stays fully live/playable until an admin acts. `[CONFIRMED RULE]`
- Multiple reports against the same recording accumulate into one admin-queue item with a per-reason tally, not one row per report.

### 1.6 Points tab
- Balance (prototype: "100 pts = $1"), "Add points" with 3 fixed packs (500/$5, 1000/$10, 2500/$25) that credit instantly with **no real payment** `[PROTOTYPE — real IAP needed, see §7 and §10]`.
- "Download books" — 10 points each, per book, for offline listening; already-downloaded books show "Saved." Copy also mentions **whole finished Bible rounds are a separate downloadable product** once 100% voiced (e.g., "English round 200") — not implemented in the UI at all, just mentioned in text. `[OPEN — no price, no UI, no packaging defined]`
- Activity feed: reverse-chronological ledger of every points-affecting event (purchases, downloads, gifts sent/received).

### 1.7 Admin report queue
Covered fully in §6.

### 1.8 Frontend-only vs. needs-backend summary

| Area | Frontend-only (no backend needed) | Needs real backend |
|---|---|---|
| Font-size toggle | ✅ (maybe persist as a user pref) | — |
| Welcome/marketing copy, screen gallery, meeting-log section of the artifact page itself | ✅ (not part of the real app) | — |
| Everything else: auth, recording upload/storage/streaming, verse assignment, reports/moderation, prayer requests/responses/expiry, points/purchases/downloads, love gifts, leaderboards, levels, VOTD selection | — | ✅ |

---

## 2. Database requirements

Below is a target Prisma schema shape — not literal `.prisma` syntax everywhere, but every entity, field, relationship, constraint and index implied by §1 and §4. Confirm the `[OPEN]`/`[INFERRED]` items in §10 before finalizing — several directly change the schema (e.g. whether "one verse per book" is per-language or global; whether it resets per round).

### 2.1 Users & identity
**User**
- `id` (uuid, pk), `email` (unique, nullable if social-only), `passwordHash` (nullable), `displayName`, `avatarInitials`/`avatarColor` or avatar image ref, `city`, `country`, `churchId` (fk, nullable), `createdAt`, `updatedAt`, `deletedAt` (soft delete — needed for §7 privacy/erasure). *(`city`/`country`/`churchId` — superseding the earlier `homeCity`/`homePlace` placeholder names — are the fields actually implemented in the User Profiles module, matching the mobile app's `CurrentUser.city`/`CurrentUser.country`; `place` stays a client-side computed `"$city, $country"`, not a stored field. Note: the mobile model currently exposes `church` as a plain display string, while the API returns `church: {id, name} | null` — that mapping is still open for whoever wires up the real API call, since the mobile app's auth is still fully mocked.)*
- `AuthProvider` (1:N): `userId`, `provider` (`email`|`apple`|`google`|`facebook`), `providerUserId`, `createdAt`. Unique on (`provider`,`providerUserId`).
- Indexes: `email` unique, `churchId`.

**Role / Permission** (admin gating — see §10, "who staffs the queue" is `[OPEN]`, but *some* mechanism is required regardless of the answer)
- `UserRole`: `userId`, `role` (enum: `user`, `moderator`, `admin`), unique (`userId`,`role`). Keep roles data-driven (table) rather than a single enum column on `User`, so a user can hold more than one and so church/regional-scoped moderation is possible later without a migration.

### 2.2 Bible content — on-demand cache, not preloaded reference data `[DECIDED — supersedes the original Language/Translation/Book/Chapter/Verse design below]`
**Decision:** verse text is not bulk-imported or hand-licensed up front. It's fetched lazily, per chapter, from [`wldeh/bible-api`](https://github.com/wldeh/bible-api) (a free, static JSON mirror of many Bible editions, served over the jsDelivr CDN — no API key, no per-request cost) and cached into our own Postgres table on first request. This directly resolves §10 item 2 (the NIV/Biblica 500-verse licensing blocker) — see the updated §4.8.

**Verified, not assumed:** this catalog is *not* blanket-openly-licensed — each edition carries its own `copyright` metadata in the catalog (`bibles/bibles.json`), and many entries are blank/unclear. English v1 uses `en-kjv`, directly confirmed as `"copyright":"PUBLIC DOMAIN"` in that catalog. Any additional language/edition must be checked the same way before use — treat "it's in this catalog" as no license guarantee by itself.

Flow (cache-aside), for `GET /v1/books/:bookId/chapters/:chapterNumber` and any other verse-text read:
1. Validate the requested reference (book/chapter/verse numbers are in range for the canonical 66-book structure).
2. Look up `BibleChapter` by (`revision`, `bookId`, `chapterNumber`).
3. **Hit:** return the cached verses directly.
4. **Miss:** fetch the full chapter JSON from `wldeh/bible-api` via jsDelivr, validate + sort the verses, write it into `BibleChapter`, then return it.

**`BibleChapter`** (the cache table) — `id`, `revision` (the upstream API's own edition identifier, e.g. a language+version slug — this *is* our "which translation" key, so there's no separate `Translation` table to keep in sync), `bookId` (fk → `Book`, canonical structure only, see below), `chapterNumber`, `verses` (`Json` — `[{ number, text }]`, exactly as fetched and sorted), `fetchedAt`. Unique (`revision`,`bookId`,`chapterNumber`).
- Index: (`revision`,`bookId`,`chapterNumber`) (covered by the unique constraint above).

**`Book`** (kept, but now *language/translation-agnostic structural metadata only* — no text, no per-language rows) — `id`, `canonicalOrder` (1–66), `name`, `chapterCount`. Needed for the Books-list progress UI (§1.3) and §4.2/§4.3's "one verse per book"/next-open-verse bookkeeping, independent of which edition's text a user is reading. Per-chapter verse counts, if needed before a chapter's ever been fetched, can themselves be lazily cached the same way (e.g. alongside the first `BibleChapter` fetch for that chapter) rather than seeded — do not hand-maintain a second source of truth for verse counts.

**Risk to track, not a blocker:** `wldeh/bible-api`/jsDelivr is third-party infrastructure outside our control — availability and rate limits aren't guaranteed the way our own DB is. The cache above already absorbs most of this (each chapter is fetched at most once, ever, unless deliberately invalidated), but confirm the exact license terms of whichever specific edition/revision string(s) get used before launch (same spirit as §4.8, much lower stakes than the NIV situation).

<details>
<summary>Original design (superseded, kept for context on what changed and why)</summary>

**Language** — `id`, `code` (e.g. `en`, `ko`), `name`, `isActive`.
**Translation** — `id`, `languageId` (fk), `abbreviation` (e.g. `NIV`, `KJV`), `name`, `publisher`, `licenseStatus` (enum: `licensed`, `public_domain`, `free_quota_limited`, `pending`), `freeQuotaVerseLimit` (nullable int — e.g. 500 for NIV), `isActive`. One **active** translation per language at a time per §4.1/§4.8.
**Verse** — `id`, `chapterId` (fk), `number`, `translationId` (fk), `text` (the canonical scripture text — licensed content), unique (`chapterId`,`number`,`translationId`).

This required bulk-loading and licensing full translation text per language before launch — the `BibleChapter` cache above replaces that with on-demand, per-chapter fetches against an already-openly-licensed source.
</details>

### 2.3 Bible rounds & recordings (the core user-generated content)
**BibleRound** — tracks one full pass through a language's whole Bible.
- `id`, `languageId` (fk), `roundNumber` (int, starts at 1), `startedAt`, `completedAt` (nullable — null while in progress), unique (`languageId`,`roundNumber`).
- Only one round per language may have `completedAt IS NULL` at a time (partial unique index or app-level invariant).

**VerseRecording** — one claimed/recorded verse, for one round.
- `id`, `verseId` (fk → Verse, i.e. implicitly book+chapter+verse+translation), `bibleRoundId` (fk), `userId` (fk), `audioAssetId` (fk → AudioAsset, §5), `durationSeconds`, `status` (enum: `active`, `removed`), `createdAt`, `removedAt` (nullable), `removedByUserId` (nullable fk, admin who removed it), `removedReasonSummary` (nullable).
- **Unique constraint:** (`verseId`,`bibleRoundId`) where `status='active'` — this *is* the "one voice per verse per round" rule, enforced at the DB level, not just app logic. Use a partial unique index (Postgres supports `WHERE status = 'active'`) so a removed recording frees the slot for a new one without a key collision.
- **Unique constraint for "one verse per user per book [per round? per language? — OPEN, see §10]":** (`userId`,`bookId`,`bibleRoundId`[, `languageId`]) where `status='active'`. The exact column set depends on resolving §10's open question — build this as a named, easily-adjustable constraint/service check rather than hardcoding it in five places.
- Indexes: `bibleRoundId`, `userId`, `verseId`.

**VerseReport**
- `id`, `verseRecordingId` (fk), `reporterUserId` (fk), `reason` (enum matching the 5 fixed reasons), `createdAt`.
- Unique (`verseRecordingId`,`reporterUserId`) — `[INFERRED]` one report per user per recording; confirm (§10).
- Index: `verseRecordingId`.

**ModerationAction** (audit log — not shown in the prototype but standard practice for an admin queue; recommended, not invented-as-requirement)
- `id`, `verseRecordingId` (fk), `adminUserId` (fk), `action` (enum: `kept`, `removed`), `createdAt`.

### 2.4 Churches
**Church** — `id`, `name`, `city`/`place`, `createdAt`.
- `User.churchId` fk as above. Church leaderboard is a derived/aggregated query (sum of active `VerseRecording`s by users of that church, windowed "this month") — can be a materialized view or a scheduled aggregation job depending on scale; no new write-table strictly required, though a `ChurchMonthlyScore` cache table is reasonable if the live query is too slow.

### 2.5 Prayer requests
**PrayerRequest**
- `id`, `userId` (fk, the requester — always stored even when `isAnonymous=true`), `threadId` (fk → PrayerThread, see below — groups all rounds of the "same" ask together for cumulative history and love-gift eligibility), `roundNumber` (int, starts at 1, increments on "Pray again"), `title`, `bodyType` (enum: `voice`,`text`), `bodyText` (nullable), `bodyAudioAssetId` (nullable fk), `isAnonymous` (bool), `status` (enum: `open`,`expired`,`answered`), `createdAt`, `expiresAt` (store the real timestamp, **not** a decrementing "hoursLeft" counter like the prototype does — compute remaining time on read), `answeredAt` (nullable).
- Index: `status`,`expiresAt` (for the expiry job), `userId`.

**PrayerThread** (new, not literally named in the prototype but required to model "cumulative people across all rounds" and "gift once, ever, across all rounds" correctly)
- `id`, `userId` (fk), `isAnonymous` (bool — can this change between rounds? `[OPEN]`), `firstPostedAt`, `giftedAt` (nullable — a thread/request can only ever be gifted once, per §1.4/§4.11).
- `PrayerRequest.threadId` fk here; each "Pray again" creates a new `PrayerRequest` row under the same thread.

**PrayerResponse** (a single voice prayer given in answer to a request)
- `id`, `prayerRequestId` (fk — scoped to the specific round/post, since the 100-cap and 24h-audio-deletion are per round), `responderUserId` (fk), `audioAssetId` (fk, nullable after 24h deletion), `isSeenByRequester` (bool, default false), `createdAt`.
- **Unique constraint** (`prayerRequestId`,`responderUserId`) — `[INFERRED]` one prayer per user per request-round; confirm (§10). If confirmed false (a user can pray more than once per round), drop the constraint but keep a rate limit instead.
- Index: `prayerRequestId`.

**PrayerThreadParticipant** (durable, survives the 24h audio purge — this is what "names are kept so they can be thanked" and "love gift split across all N rounds" actually require)
- `id`, `threadId` (fk), `userId` (fk), `firstPrayedAt`, unique (`threadId`,`userId`) — one row per distinct person who has ever prayed anywhere in the thread's history, regardless of audio retention. Populate it when a `PrayerResponse` is created (or when its round expires), never delete it.

### 2.6 Love gifts & points
**PointsAccount** — `userId` (pk/fk), `balance` (int). Keep balance as a derived/cached column updated transactionally alongside `PointsLedger` inserts (never trust a client-sent balance).
**PointsLedger** — `id`, `userId` (fk), `amount` (signed int), `type` (enum: `purchase`,`book_download`,`bible_download`,`gift_sent`,`gift_received`,`admin_adjustment`), `relatedPrayerThreadId` (nullable fk), `relatedBookId` (nullable fk), `description`, `createdAt`. Index `userId`+`createdAt` (activity feed).
**LoveGift** — `id`, `threadId` (fk → PrayerThread), `giverUserId` (fk), `totalAmount`, `participantCount` (snapshot at send time), `amountPerParticipant` (`floor(totalAmount/participantCount)`), `remainderAmount` (`totalAmount - amountPerParticipant*participantCount` — see §10 for what to do with it), `createdAt`.
**LoveGiftDistribution** — `id`, `loveGiftId` (fk), `recipientUserId` (fk), `amount` — one row per `PrayerThreadParticipant`, inserted transactionally with the `PointsLedger` credit rows.
**Purchase** (real IAP, replacing the "Demo purchase" stub) — `id`, `userId` (fk), `platform` (enum: `app_store`,`google_play`), `platformTransactionId` (unique), `pointsCredited`, `amountPaidCents`, `currency`, `status` (enum: `pending`,`verified`,`refunded`,`failed`), `createdAt`, `verifiedAt`. See §7/§10 for receipt-verification requirements — flow itself is `[OPEN]`.
**BookDownload** — `id`, `userId` (fk), `bookId` (fk), `pointsSpent`, `createdAt`. Unique (`userId`,`bookId`) — can't be charged twice for the same book; re-downloading an owned book is free.
**BibleDownload** (the "finished Bible round" product mentioned in copy but not built in the UI — `[OPEN]`, see §10) — `id`, `userId` (fk), `bibleRoundId` (fk, must be `completedAt IS NOT NULL`), `pointsSpent`, `createdAt`.

### 2.7 Audio assets
**AudioAsset** — `id`, `ownerUserId` (fk), `purpose` (enum: `verse_recording`,`prayer_request`,`prayer_response`), `storageKey`, `mimeType`, `durationSeconds`, `sizeBytes`, `status` (enum: `processing`,`ready`,`failed`,`purged`), `createdAt`, `purgedAt` (nullable). `VerseRecording.audioAssetId`, `PrayerRequest.bodyAudioAssetId`, `PrayerResponse.audioAssetId` all reference this table so storage/retention logic lives in one place. See §5 for lifecycle.

### 2.8 Suggested indexes recap (beyond those inline above)
- `VerseRecording(bibleRoundId, status)` for "next open verse" queries.
- `PrayerRequest(status, expiresAt)` for the expiry cron.
- `User(deletedAt)` partial index to exclude soft-deleted users from leaderboards/queries efficiently.
- `VerseReport` and `ModerationAction` both indexed by their target recording for the admin queue's grouped view.

---

## 3. API endpoint requirements

Conventions follow the existing skeleton: base path `/v1`, JWT bearer auth via the existing `sessionMiddleware` (populates `req.user`), Joi request validation per route, controller → service → repository layering, consistent error shape `{ message: string, code?: string, details?: any }`.

### 3.1 Auth
| Method | Endpoint | Body | Auth | Notes |
|---|---|---|---|---|
| POST | `/v1/auth/signup` | email, password, displayName | none | Real signup; `[OPEN]` whether social signup is launch-required or email-only is enough for v1 |
| POST | `/v1/auth/login` | email, password | none | Issues JWT (reuse existing `jsonwebtoken`/`ACCESS_TOKEN_SECRET` pattern) |
| POST | `/v1/auth/social/:provider` | provider token | none | `provider` ∈ apple/google/facebook; verify token server-side with the provider's SDK/JWKS |
| POST | `/v1/auth/refresh` | refresh token | none | If refresh tokens are adopted (not present in current skeleton — currently single access token only) |
| GET | `/v1/me` | — | user | Profile, church, points balance, level |

### 3.2 Bible content & reading
| Method | Endpoint | Params | Auth | Notes |
|---|---|---|---|---|
| GET | `/v1/languages` | — | none | List languages + active translation + current round progress |
| GET | `/v1/languages/:languageId/books` | — | none | Books with per-book voiced/total counts for the language's current round |
| GET | `/v1/books/:bookId/chapters/:chapterNumber` | — | none | Verses with text + (if voiced) reader name/place/church + duration; "mine" flag if `req.user` voiced one |
| GET | `/v1/books/:bookId/next-open-verse` | — | user | Returns the single next-assignable verse for this user under the current round, honoring one-per-book (§4.3). 404/`null` if none eligible (already voiced this book, or chapter fully voiced) |
| POST | `/v1/verses/:verseId/recordings` | multipart audio + duration | user | Claims + records the verse. **Must** re-validate server-side that this is still *the* next-assignable verse and that the user hasn't already voiced this book this round — see §7 for the concurrency requirement. 409 if already claimed or already-voiced-this-book |
| GET | `/v1/verses/:verseId/recording/audio` | — | user (or none, `[OPEN]`) | Signed/streamed URL to the recording |
| POST | `/v1/recordings/:recordingId/reports` | reason | user | 409 if this user already reported it; creates/increments the admin queue item |
| GET | `/v1/bible/votd` | — | none | Verse-of-the-day; selection algorithm `[OPEN]` |

### 3.3 Admin / moderation
| Method | Endpoint | Params | Auth | Notes |
|---|---|---|---|---|
| GET | `/v1/admin/reports/queue` | pagination, sort | admin/moderator | Sorted unresolved-first, then by report count desc, grouped per recording with per-reason tallies |
| GET | `/v1/admin/reports/stats` | — | admin/moderator | Open count, lifetime total, removed-this-week (real rolling window, not an ever-incrementing counter) |
| POST | `/v1/admin/recordings/:recordingId/remove` | — | admin/moderator | Sets `status='removed'`, frees the verse slot for reassignment, writes `ModerationAction`, and if the removed recording was the only one blocking that user's "one verse per book" slot, frees it too (see §4.3's removal-reopen behavior) |
| POST | `/v1/admin/recordings/:recordingId/keep` | — | admin/moderator | Marks all open reports on it resolved, writes `ModerationAction` |

### 3.4 Prayer requests
| Method | Endpoint | Params | Auth | Notes |
|---|---|---|---|---|
| GET | `/v1/prayers/wall` | pagination | user | Open requests, excludes the current user's own (or includes — `[OPEN]`, not shown in prototype) |
| POST | `/v1/prayers` | title, bodyType, body/audio, isAnonymous | user | 409 if the user already has 3 open requests (server-enforced, see §7) |
| GET | `/v1/prayers/mine` | — | user | The user's own open requests |
| GET | `/v1/prayers/:id` | — | user | Full detail incl. responses |
| POST | `/v1/prayers/:id/responses` | audio (≤20s) | user | 409 if request is full (100) or already expired; 409 if this user already prayed for this round (pending confirmation, §10) |
| POST | `/v1/prayers/:id/responses/:responseId/seen` | — | user (must own request) | Marks one response seen, decrements unseen badge |
| POST | `/v1/prayers/:id/mark-answered` | — | user (must own) | `status → answered` |
| POST | `/v1/prayers/:id/pray-again` | optional updated title/audio | user (must own) | Creates a new `PrayerRequest` row in the same thread, `roundNumber+1`. Enforce the daily limit here — exact rule is `[OPEN]`, see §10 |
| GET | `/v1/prayers/history` | — | user | Thread-level view: status, cumulative participant count, rounds, dates |
| POST | `/v1/prayers/threads/:threadId/love-gift` | amount | user (must own thread) | 409 if already gifted (ever); splits across all `PrayerThreadParticipant` rows |

### 3.5 Points & commerce
| Method | Endpoint | Params | Auth | Notes |
|---|---|---|---|---|
| GET | `/v1/points/balance` | — | user | — |
| GET | `/v1/points/activity` | pagination | user | Ledger feed |
| POST | `/v1/points/purchases` | platform, receipt | user | **Must** server-verify the receipt with Apple/Google before crediting — flow is `[OPEN]`, §7/§10 |
| POST | `/v1/points/books/:bookId/download` | — | user | Deduct 10 pts (idempotent if already owned), return signed download URL(s) |
| GET | `/v1/points/books/:bookId/download` | — | user (must own) | Re-download, free |
| POST | `/v1/points/bibles/:bibleRoundId/download` | — | user | The "finished Bible round" product — price/packaging `[OPEN]`, §10 |

### 3.6 Leaderboards / gamification
| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/v1/leaderboards/languages` | none | Round/finish counts per language |
| GET | `/v1/leaderboards/churches?window=month` | none | Church race |
| GET | `/v1/me/level` | user | Books-voiced count, current level, books to next |

All list endpoints should be paginated (cursor or offset+limit, matching whatever convention is chosen for the `Todo` sample's pagination if any exists — none currently does, so this is a new convention to establish). All mutating endpoints should be idempotent where plausible (e.g. re-posting the same `download` call shouldn't double-charge) and return 4xx with the shared error shape for every rule violation named in §4.

---

## 4. Business logic and rules

Each rule below is tagged per the legend in the preamble.

### 4.1 One verse, one voice `[CONFIRMED RULE]`
Every one of the ~31,102 verses in a language's Bible gets exactly one recorded voice per round. Playing a whole chapter/book/Bible in order plays all those voices back to back — effectively a crowd-read audio Bible. Enforced via the partial-unique `VerseRecording(verseId, bibleRoundId) WHERE status='active'` constraint (§2.3).

### 4.2 One verse per user per book, first come first served `[CONFIRMED RULE, mechanics PARTIALLY INFERRED]`
Confirmed: each person may read **one** verse in each of the 66 books; assignment is first-come-first-served; no voting/quality gating — *"kids, grandmothers and every accent are welcome."* This explicitly replaced an earlier "many takes, best wins" design from the first meeting.
Not confirmed (the prototype just implements *something*, see §10 for the exact open questions):
- Whether this is a **lifetime** constraint for the user or resets **every round** (the prototype only ever models round 1 for a single user, so it can't demonstrate which).
- Whether it's scoped **per language** independently, or **globally across all languages** a user participates in.

### 4.3 Verse assignment algorithm `[CONFIRMED mechanism, exact scope INFERRED]`
The UI never lets a user freely pick *which* open verse to record. "Read a verse," the chapter banner's CTA, and even tapping directly on a specific open verse all resolve to **the single lowest-numbered open verse in canonical order that this user is eligible for** (i.e., still within a book they haven't voiced yet). This is true first-come-first-served at the verse level — the "line" is global and ordered, not a free-for-all. Build `GET /v1/books/:bookId/next-open-verse` (and really, a cross-book "next verse anywhere in the Bible" variant may be needed too — `[OPEN]`, not shown in the prototype since it only models one book) as the authoritative source, and have the client never allow recording against an arbitrary verse id the server doesn't agree is currently assignable to that user.

### 4.4 Recording upload & playback `[PROTOTYPE → real feature]`
Record (client-side, hard max duration: 30s verses, 20s prayer responses, 60s prayer requests/updates) → review/re-record → upload. See §5 for the real audio pipeline this must become.

### 4.5 Reports & moderation `[CONFIRMED RULE]`
Fixed 5-reason list; accent/pronunciation explicitly invalid reasons; reporting never auto-hides content; admin queue sorted unresolved-first then by report count; "Remove" deletes/hides the recording **and reopens the verse** for the next person in line (§4.3); "Keep" dismisses. Explicitly **no AI moderation** — *"No AI checking, because of token costs"* — human-only queue by design, not a cost-cutting placeholder to later automate. 4.5.1 `[INFERRED]`: one report per user per recording (not stated in the meeting log — confirm, §10).

### 4.6 Bible round completion & restart `[CONFIRMED RULE]`
When every verse in a language's current round has a voice, that round is "finished," the finish counter increments, and a new round begins immediately from Genesis 1:1 — same 66 books, fresh assignment pool. This should be a transactional/event-driven check ("did this submission complete the round?") rather than a periodic poll, to avoid a window where the Bible is 100% done but no new round has started yet.

### 4.7 Language rankings `[CONFIRMED RULE]`
Each language tracks its own round count and progress independently; languages are ranked by rounds finished. Each language needs its own licensed translation (§4.8).

### 4.8 Translations / licensing `[DECIDED — see §2.2]`
Originally a hard launch blocker: the NIV (Biblica) free quota is 500 verses vs. ~31,102 needed. **Resolved** by sourcing verse text from `wldeh/bible-api` (§2.2) instead of licensing NIV directly. This is not a blanket fix for every language, though: each edition in that catalog has its own licensing status, verified per-edition via its `copyright` metadata, not assumed from the catalog's existence. English v1 uses `en-kjv`, confirmed `"copyright":"PUBLIC DOMAIN"`. Every additional language needs the same individual check before its revision is added — a quick lookup, not the Biblica-scale negotiation this used to require.

### 4.9 Church rankings `[CONFIRMED feature, aggregation mechanics not specified]`
Leaderboard by verses voiced per church, windowed "this month" in the prototype. Decide refresh cadence/materialization strategy based on real scale — not a business rule per se, an implementation choice.

### 4.10 Maximum 3 open prayer requests per user `[CONFIRMED RULE — MAXOPEN=3]`
Hard cap, enforced at creation time, with no override path shown. A new request becomes postable only once one of the existing 3 ends (expires, or presumably also when manually resolved — `[OPEN]` whether marking "God answered" frees a slot immediately or only expiry/history-migration does).

### 4.11 Maximum 100 voice prayers per request `[CONFIRMED RULE — CAP=100]`
At 100, the request becomes "full": no further recording, but all existing prayers remain listenable indefinitely (within the 24h audio-retention window, §4.12). This cap is explicitly a cost-control decision from the second meeting (*"unlimited prayers would cost too much in data"*), so treat 100 as a real limit to enforce, not an arbitrary UI number.

### 4.12 Automatic deletion of voice prayers after 24 hours; prayer history preserved `[CONFIRMED RULE]`
A request (and, implicitly, each individual prayer response audio file) lives 24 hours from posting. After that: the **audio is deleted**, but the request's **text/title, status, and the full list of everyone who ever prayed (by name) are kept forever** in History — explicitly described as costing "almost nothing" to retain, which is the deliberate reason audio is dropped but names aren't. Needs a background job (§5, §9) that, per request nearing/at expiry: deletes/purges its `AudioAsset`s, upserts `PrayerThreadParticipant` rows for every responder (so the retained name-list survives the audio purge), and flips `PrayerRequest.status` appropriately (keeping it visible in History via the thread, not deleting the row).

### 4.13 God answered / Still praying statuses, and levels `[CONFIRMED feature; one scope question flagged]`
A request's owner can mark it "God answered" at any time (not an automated inference). "Still praying" is simply the default/non-answered state. Separately: user **level** is based on count of distinct books voiced (thresholds 0/5/10/25/50 of 66 books → Listener/Reader/Faithful Reader/Voice of the Word/Psalmist). Because of §4.2's open scope question, whether a user can ever exceed a lifetime cap of ~66 "books voiced" (one per book, globally, forever) or can accumulate more across rounds/languages directly determines whether level 5 is realistically reachable more than once or ever resettable — see §10.

### 4.14 Pray Again and its daily restriction `[CONFIRMED feature, exact rule OPEN]`
Reposts the same thread for another 24 hours with a fresh 100-prayer cap, incrementing `roundNumber`, while keeping the cumulative participant history. Explicit UI copy: "Limit: Once a day." But: once per *calendar* day, once per rolling 24h, in what timezone, and does it reset at expiry or at the original post time — none of this is specified. `[OPEN, see §10]` — do not hardcode a guess; this is listed by the artifact itself as still-to-decide.

### 4.15 Equal love gift distribution `[CONFIRMED RULE, remainder handling OPEN]`
A gift amount is split **evenly across every person who has ever prayed for the thread, across every round** — the requester cannot choose who benefits. The prototype uses integer floor division (`⌊amount/participantCount⌋`) with no stated remainder handling. `[OPEN, see §10]`: does the remainder stay with the giver, go to the platform, or get redistributed? Also confirmed: a thread can receive a love gift only **once, ever** (not once per round) — the "gifted" state never resets even as new rounds/participants accumulate, meaning late joiners to round 2+ before the gift, and anyone who joined after it, are both included/excluded per whatever cutoff you choose — `[OPEN]` whether a gift locks in the participant set at send time (the schema in §2.6 snapshots `participantCount` at send time, which is the safer default, but confirm).

### 4.16 Points purchases and spending `[CONFIRMED conversion rate shown, real payment flow OPEN]`
Shown conversion: 100 points = $1, sold in fixed packs (500/$5, 1000/$10, 2500/$25). Spends: 10 points per book download; an unpriced "finished Bible round" download product is mentioned in copy only. Real App Store/Google Play in-app purchase integration, receipt verification, and how it reconciles with this points ledger are explicitly flagged by the artifact as **still to decide** — do not invent a flow; see §10.

---

## 5. Audio architecture

The prototype has literally no real audio pipeline to draw from (everything is TTS or a local blob that's discarded) — this section is a recommendation built from the constraints the rest of the spec implies (24h deletion for prayers, indefinite retention for Bible verses, licensing-sensitive text, "reuse the upload/streaming systems we already have" per the artifact's own notes), not an extraction from the prototype's code.

- **Upload**: client records (max duration enforced client-side *and* re-validated server-side on upload — 30s/20s/60s per context, §4.4), then uploads via multipart or a presigned-URL flow to object storage (S3-compatible). Validate: actual duration against the context's max, file size cap, MIME/codec allow-list, and (recommended) a basic silence/empty-audio check before accepting a Bible-verse upload, since that content is permanent and public.
- **Storage**: two different retention regimes on the *same* `AudioAsset` table (§2.7), distinguished by `purpose`:
  - `verse_recording` → **retained indefinitely** (this is the permanent crowd-read Bible).
  - `prayer_request` / `prayer_response` → **purged at 24h** from the owning request's `createdAt`, per §4.12. Implement as a scheduled job (§9) that finds expired requests, deletes the underlying objects, updates `AudioAsset.status='purged'`, and nulls/orphans the FK pointers gracefully (don't cascade-delete the `PrayerResponse`/`PrayerRequest` rows themselves — the text/metadata must survive, only the audio goes).
- **Streaming/playback**: serve via signed, short-TTL URLs or a CDN in front of the object store; never expose permanent public URLs to raw storage keys. Bible verse audio is effectively public content (no auth needed to stream, matching the Wall/Books being browsable in the prototype without a gate) — decide whether prayer audio requires the listener to be authenticated at minimum (`[OPEN]`, not addressed in prototype, since there's only ever one logged-in user in the demo).
- **"Play chapter/book"**: this needs real sequential multi-file playback (a client-side playlist hitting one streaming URL per voiced verse) rather than TTS-reading an array — budget for gapless or near-gapless playback if that's a product goal; not specified either way.
- **Downloads** (`BookDownload`/`BibleDownload`, §2.6): bundling many individual verse audio files into one downloadable package (format `[OPEN]` — zip of per-verse files vs. one concatenated track) for offline listening; must respect the Bible-text licensing constraint from §4.8 for any bundled transcript/metadata shipped alongside the audio.
- **Security/access**: verse recordings are read-many/write-once-per-(user,book,round) and publicly listenable; prayer audio should be restricted at minimum to authenticated users and arguably only to people who are themselves eligible to pray (to deter scraping of vulnerable people's prayer requests) — recommend gating prayer-audio streaming behind auth even though the Bible side can stay open.
- **Reuse note**: the artifact's own meeting log explicitly says *"upload and streaming on the backend we already have"* is still to-do — i.e., the product team believes there's existing infra elsewhere (outside this repo, which only has the generic skeleton) meant to be reused for recording upload/streaming rather than built fresh. **Confirm what that existing system is before building a parallel one** — this is the single highest-value question to ask the user before writing any audio-pipeline code (§10).

---

## 6. Admin dashboard

Everything the prototype's `vAdmin()` screen and the meeting log actually specify:

- **Report queue**, one row per *recording* (not per report), each showing: total report count, the verse/content reference, the reader's name + church, a per-reason tally (e.g. "Not the Bible verse ×3, Cursing or insults ×2"), and a play control for the reported audio.
- **Sort**: unresolved items first, then by report count descending.
- **Stats strip**: count awaiting review, lifetime total report count, recordings removed in a real rolling "this week" window (the prototype's counter just increments forever and is not actually time-windowed — build the real, time-windowed version, don't port the prototype's bug).
- **Actions**: **Remove** (hides the recording, reopens its verse slot for reassignment per §4.3/§4.5, and — per the prototype's own behavior — if the removed recording belonged to the acting admin themself, frees their one-verse-per-book slot too, which generalizes to: removal always frees *the recording's owner's* book-slot, admin or not); **Keep** (dismisses all open reports on that item, no further action).
- **Explicitly no automated content moderation** — human review only, by design (cost-driven decision stated in the meeting log).
- **Not addressed anywhere in the prototype, recommended rather than invented-as-requirement:**
  - A persisted **audit log** of every admin decision (who, what, when) — `ModerationAction` in §2.3.
  - **Role/permission gating** for who can even open this dashboard — the prototype has none at all; §2.1's `UserRole` table is the minimum needed regardless of how §10's "who staffs the queue" question is answered.
  - Whether **prayer request/response content** (not just Bible-verse recordings) can also be reported/moderated — the prototype only wires up reporting for Bible verses; user-generated prayer audio and text seem at least as likely to need it in production. `[OPEN, flag to product]`.

---

## 7. Security and reliability

- **Race conditions (the big one):** "first-come-first-served" verse assignment (§4.3) and the 100-prayer cap (§4.11) are both classic read-then-write races under concurrency. Enforce both with DB-level constraints, not just application checks: the partial unique index on `VerseRecording` (§2.3) makes a double-claim fail at insert time regardless of how many requests race; the 100-cap should be enforced by a conditional update (`UPDATE ... SET count = count + 1 WHERE count < 100`, checking rows-affected) or an actual `COUNT(*)` inside the same transaction as the insert with `SERIALIZABLE`/row-locking — not a separate read-then-insert.
- **Duplicate submissions:** idempotency keys recommended on the verse-upload and prayer-response endpoints (a retried multipart upload after a flaky connection shouldn't double-claim or double-count).
- **The one-report-per-user and one-prayer-per-user constraints are `[INFERRED]`**, not confirmed rules (§10) — but *if* they're confirmed true, they too need DB-level uniqueness, not just client-side `S.reported`/`S.prayed` style flags like the prototype uses (which trivially don't survive a page reload, let alone a malicious client).
- **Abuse prevention / rate limiting:** the skeleton already depends on `express-rate-limit` and `redis` — use them for: recording-submission rate limits (prevent one user from flooding book after book via scripted requests, though §4.2's one-per-book cap already strongly limits this), report-flooding prevention (a small number of accounts shouldn't be able to get a legitimate recording removed by mass-reporting — consider weighting or requiring a minimum account age/history before a report counts), and prayer-request/response spam limits. None of this is specified by the prototype; it's a standard-practice recommendation, flagged here rather than invented as a numbered "rule."
- **Authentication/authorization:** every mutating endpoint needs the existing `sessionMiddleware` (JWT); admin endpoints additionally need the `UserRole` check (§2.1/§6) that doesn't exist anywhere yet — building it is a prerequisite for §6, not optional.
- **Data privacy:** "anonymous" only suppresses a requester's display name to other users — the real identity is always stored and always shown to the requester's own system for love-gift crediting, and prayer-givers' identities are *never* anonymous to the requester. Account deletion/right-to-erasure needs a defined policy for the data this product deliberately keeps forever (voiced verse attributions, `PrayerThreadParticipant` names) — recommend anonymizing display (e.g. "A listener") rather than deleting rows outright, to avoid corrupting completed Bible rounds or breaking historical love-gift math, but this is a product/legal decision to confirm, not something to assume silently (§10).
- **Background jobs** (detailed timing/ownership in §9, mechanics here): the 24h prayer-audio purge (§4.12), round-completion detection (§4.6), and the "removed this week" rolling stat (§6) all need `node-cron` (already a dependency) or a dedicated worker. Design the purge job to be safely re-runnable (idempotent) since it deletes storage objects — a crash mid-run must not leave orphaned or double-deleted state.
- **Payment security:** real purchases (§3.5/§4.16) must server-verify receipts with Apple/Google before crediting points — never trust a client-reported "I paid" call. The exact integration shape is `[OPEN]` (§10), but "verify before credit" is non-negotiable regardless of which flow is chosen.

---

## 8. Existing backend integration

What's actually in this repo today (read directly, not assumed): a generic `template-api-node` skeleton — Express + TS, Prisma/Postgres (just migrated off MongoDB per the git history), JWT auth (`src/middleware/valid-session.middleware.ts`, bearer token *or* a `scoped-auth` header bypass for service-to-service calls), Joi validation, `helmet`/`cors`, `express-rate-limit`, `redis`, `socket.io`, `node-cron`, `winston` logging to a Postgres `Log` table, Handlebars + `nodemailer` for email, and one sample domain (`Todo`) built in the `controller → service → repository` layering with Mocha/Chai/Supertest tests. There is **no existing BibleNPrayer-specific code to avoid breaking** — "integrate without replacing working functionality" here mostly means: *keep using this skeleton's established patterns* rather than introducing a second framework/ORM/validation library, since nothing BibleNPrayer-specific exists yet to collide with.

Recommended integration approach:
1. **Reuse, don't replace:** auth middleware, Joi-based validation style, the controller/service/repository split, Prisma as the ORM, `node-cron` for the background jobs in §9, `redis` for rate limiting and for caching hot leaderboard/progress reads, `socket.io` for real-time "new prayer" badge pushes (a natural fit — nothing else in the spec needs a new real-time layer).
2. **Extend the Prisma schema incrementally**, module by module (per the phases in §9), rather than one giant migration — each domain in §2 (Bible content, recordings, prayers, points) can land as its own migration.
3. **Routing:** keep the `/v1` prefix and the `router.use('/v1/<domain>', domainRouter)` pattern already established in `src/routes/index.ts`; add `bible.route.ts`, `prayer.route.ts`, `admin.route.ts`, `points.route.ts` siblings to `todo.route.ts`.
4. **Logging:** the existing winston→Postgres `Log` model is suitable as-is for app logs; consider whether the admin `ModerationAction` audit log should be a distinct domain table (recommended, §2.3) rather than overloading generic `Log` rows, since it needs structured querying (by admin, by recording) that a free-form `meta Json?` column makes awkward.
5. **Before writing the audio pipeline specifically**, resolve the "systems we already have" question (§5, §10) — if there's a pre-existing upload/streaming service elsewhere in the organization, this repo should call out to it rather than stand up a parallel S3/CDN pipeline.
6. **The `Todo` sample** can stay (harmless reference/health-check code) or be removed once BibleNPrayer domains exist — not urgent either way, not part of this spec's scope.

---

## 9. Implementation priorities (phases)

Dependencies flow roughly top-to-bottom; items in the same phase can be parallelized.

**Phase 0 — Foundations**
- Real auth (signup/login/social), `User`, `AuthProvider`, `UserRole`, `Church`. *(Auth is done and merged. The `Church`/profile slice (`city`, `country`, `churchId`) is implemented and verified, but not yet committed or merged — see the User Profiles module.)*
- Static canonical `Book` structure (names, canonical order, chapter counts — no text, no licensing concern; see §2.2). No bulk translation-text load needed anymore — that's now Phase 1's on-demand `BibleChapter` cache, not a Phase 0 preload.
- *Test focus:* auth flows (incl. social token verification), `Book` structural data integrity, role-gating smoke tests.

**Phase 1 — Core Bible voicing** (depends on Phase 0)
- `BibleChapter` cache + the `wldeh/bible-api` fetch-on-miss flow (§2.2), `BibleRound`, `VerseRecording`, the next-assignable-verse algorithm (§4.3), upload endpoint with server-side re-validation of eligibility, book/chapter browse endpoints, round-completion detection (§4.6).
- *Test focus:* **concurrency tests are mandatory here** — simulate N parallel claim attempts on the same verse and assert exactly one succeeds; simulate a user attempting a second verse in an already-voiced book and assert rejection; round-completion edge case (last verse of a round submitted concurrently with another "last verse" attempt elsewhere in the same round); cache-aside correctness (a concurrent double-miss on the same chapter doesn't fetch/write twice or crash on the resulting unique-constraint race).

**Phase 2 — Moderation** (depends on Phase 1)
- `VerseReport`, admin queue endpoints, `ModerationAction`, remove/keep actions incl. verse-slot reopening and book-slot freeing.
- *Test focus:* report-then-remove-then-reclaim end-to-end; duplicate-report rejection (pending §10 confirmation); admin-role gating.

**Phase 3 — Prayer requests** (independent of Phases 1–2's content, but shares `User`/`Church`; can start in parallel with Phase 1 if staffing allows)
- `PrayerThread`, `PrayerRequest`, `PrayerResponse`, `PrayerThreadParticipant`, the 3-open-request cap, the 100-response cap, the 24h expiry+purge job (§4.12/§5), "God answered," "Pray again" (pending §10's daily-limit resolution — build the enforcement mechanism generically enough to reconfigure once that's answered).
- *Test focus:* cap-enforcement concurrency tests (same shape as Phase 1's); expiry job correctness under a mocked clock (audio purged, participants preserved, history still queryable); pray-again round increments correctly.

**Phase 4 — Points & love gifts** (depends on Phase 3 for gift targets; purchases are independent)
- `PointsAccount`, `PointsLedger`, `BookDownload`, `LoveGift`/`LoveGiftDistribution`, and — gated on §10's answer — real `Purchase`/IAP verification.
- *Test focus:* ledger/balance consistency under concurrent spends; gift-split math incl. remainder handling (once §10 resolves it); "gift once ever" enforcement across multiple rounds.

**Phase 5 — Leaderboards & levels** (depends on Phases 1–4 having real data to aggregate)
- Language race, church race, level computation; decide live-query vs. materialized/cached based on real traffic expectations.
- *Test focus:* aggregation correctness against seeded fixtures; performance test if materializing.

**Phase 6 — Licensing & compliance gate** `[Largely resolved — see §4.8]` (what remains is no longer engineering-blocking)
- Confirm license terms for the specific `wldeh/bible-api` edition/revision used per language (§2.2/§4.8) — a quick check, not the Biblica-scale blocker this phase originally was.

**Phase 7 — Hardening**
- Rate limiting/abuse prevention tuning, admin audit-log review, privacy/erasure policy implementation, load testing the concurrency-sensitive paths from Phases 1 & 3 at realistic scale, monitoring/alerting on the background jobs.

---

## 10. Missing information — do not assume these, confirm with the product owner

These are called out individually above; collected here as the single checklist to resolve before/while implementing.

1. **Audio upload/streaming reuse** — the artifact's own notes say an existing system should be reused for this ("which of our voice-upload and streaming systems to reuse"). What system, and where does it live? (§5, §8) — **highest-priority question, ask before writing the audio pipeline.**
2. ~~**Bible text licensing**~~ — **Resolved**: sourcing verse text from `wldeh/bible-api` via jsDelivr instead of NIV, cached on-demand per chapter rather than bulk-licensed/loaded. (§2.2, §4.8) Residual, non-blocking: confirm the exact edition/revision string's license per language before launch.
3. **"One verse per book" scope** — lifetime for the user, or per-round? Per-language independently, or global across all languages the user participates in? (§4.2, §4.13)
4. **"Pray again" daily limit** — explicitly flagged by the artifact as undecided: exact cadence (calendar day vs. rolling 24h), timezone, and whether the clock starts at the prior post or at its expiry. (§4.14)
5. **Admin queue staffing/roles** — who can be an admin/moderator, and is there more than one tier (e.g. regional moderators vs. global admins)? The prototype has zero access control here. (§6)
6. **Points ↔ in-app purchase integration** — exact flow for reconciling App Store/Google Play purchases with the internal points ledger, including receipt verification and refund handling. (§3.5, §4.16, §7)
7. **Love gift remainder handling** — floor-division leaves a remainder; who gets it (giver keeps it, platform keeps it, redistributed)? (§4.15)
8. **Love gift participant cutoff** — does a gift apply to whoever prayed *as of the gift's send time*, or must it always include every participant ever, even ones who join after the gift was sent (impossible) — i.e., confirm the "once ever" gift is final and locks in the roster at send time. (§4.15)
9. **Finished-Bible-round downloads** — mentioned in copy ("English round 200") with no price, packaging, or UI ever specified. Is this in scope for v1? (§1.6, §2.6, §5)
10. **One report per user per recording / one prayer per user per request** — both are only inferred from the prototype's client-side flags, never stated as agreed rules. Confirm both before hard-coding unique constraints. (§2.3, §2.5, §7)
11. **Prayer audio access control** — must a listener be authenticated to stream prayer-request/response audio, the way Bible verses are open to everyone? (§5)
12. **Moderation scope beyond Bible verses** — should prayer requests/responses also be reportable/moderatable, not just verse recordings? (§6)
13. **Verse-of-the-day selection algorithm** — curated, random-among-voiced, rotation cadence/timezone? (§1.2)
14. **Data retention / right-to-erasure** vs. the product's deliberate permanent retention of voiced-verse attribution and prayer-participant names — what happens on account deletion? (§7)
15. **Anonymity mutability** — can a prayer request's anonymity flag change between "Pray again" rounds of the same thread? (§2.5)
16. **Does marking "God answered" free up one of the user's 3 open-request slots immediately**, or only once the request's 24h window actually expires and it moves to History? (§4.10)
17. **Cross-book "next verse" scope** — the prototype only ever models one book (Genesis) at a time; is there meant to be a single global "next verse anywhere in the Bible" queue, or is assignment always scoped to whichever book the user is currently browsing? (§4.3)

---

## 11. Deferred decisions (Release A)

Recorded here so they are tracked rather than rediscovered. Neither is implemented: Release A adds no
endpoint, no migration, no curated data and no mobile change for either.

### 11.1 Verse of the Day — deferred `[DEFERRED, owner decision recorded]`

The mobile client currently computes the verse of the day itself: `ApiBibleRepository.fetchVerseOfTheDay`
returns a hardcoded Psalm 23:1, fetches that chapter through the real scripture routes, and attaches
whatever voice-over the verse has. Only the *choice of verse* is fabricated; the voice-over half is live.

Future implementation should pick the verse **deterministically from an owner-approved curated reference
list, keyed on the UTC date**. Deterministic selection needs no table, no scheduled job and no per-user
state, and gives every replica the same answer. A curated list keeps the day's verse pastorally
appropriate, which selection across the whole canon would not.

Not in Release A: no endpoint, no curated reference list, no migration, no mobile change. Supersedes the
open question in §10.13. `BibleStore` already wraps the call in `_optional(...)`, so an endpoint can be
adopted later without breaking the home screen.

### 11.2 Church standings — deferred `[DEFERRED, owner decision recorded]`

`fetchChurchRace` returns `MockBibleData.churchRace` in live API mode, so a signed-in user sees three
invented churches on the home screen with one marked as theirs. The monthly metric itself is computable
from existing tables (`voice_overs` joined through `users.church_id`, filtered `live = true` and on the
current month), but two things block a real endpoint:

- `Church` holds only `id`, `name` and `created_at`. `ChurchStanding` expects a city, and there is no
  column for one; users carry `city`, churches do not.
- Churches are unverified free text. `ChurchRepo.findOrCreateByName` creates one from any profile string
  up to 150 characters, deduplicating only on exact case-insensitive match, so a public ranked leaderboard
  would surface typo-duplicates and unmoderated names.

Not in Release A: no backend endpoint and no database change. See §4.9, which this record qualifies.

**Mobile follow-up (separate repository, not part of Release A):** hide `ChurchRacePanel`
(`lib/features/home/components/progress_panels.dart`) when the app is in live API mode, and keep it in
mock/demo mode. `MockBibleData.churchRace` and all sample recordings stay as they are.

---

*Compiled by inspecting the BibleNPrayer V3 artifact's full source (HTML/CSS/JS) and this repository's existing `template-api-node` skeleton (Prisma schema, package.json, routing, and auth middleware) directly — not from the artifact's home screen alone, and not from invented business rules.*
