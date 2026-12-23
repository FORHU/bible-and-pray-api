# Bible and Pray API

A Node.js + TypeScript RESTful API built on Express.js, **PostgreSQL** and **Prisma**, following
Domain-Driven Design (DDD) principles. It also uses `express-rate-limit` and `helmet` for
enhanced security, Redis for caching, and Socket.IO for realtime events.

## Windows quick start (fresh computer)

This guide gets the checked-in authentication release running locally. It does not copy database
data or secrets from another computer.

### Prerequisites

- GitHub Desktop, VS Code, and Docker Desktop installed. Start Docker Desktop before step 5.
- Node.js `24.22.3` was used to verify this repository. The repository does not currently pin a
  Node version, so install that version if possible.
- Corepack, included with the Node.js installation. This guide uses the locked Yarn `1.22.22`
  through `corepack`; a separate global Yarn installation is not required.

### Setup

1. Clone `FORHU/bible-and-pray-api` in GitHub Desktop. Choose a local folder.
2. In GitHub Desktop, select **Repository → Open in Visual Studio Code**.
3. In the VS Code terminal, install the exact locked dependencies:

   ```powershell
   corepack yarn install --frozen-lockfile
   ```

4. Create the local configuration file:

   ```powershell
   Copy-Item .env.example .env
   ```

   Edit `.env` only. Keep it untracked. Set `POSTGRES_DB`, `POSTGRES_USER`,
   `POSTGRES_PASSWORD`, `POSTGRES_PORT`, and the matching `DATABASE_URL`. Replace the three
   auth secrets (`SECRET_KEY`, `ACCESS_TOKEN_SECRET`, and `REFRESH_TOKEN_SECRET`) with local
   values. Keep `ACCESS_TOKEN_EXPIRY=15m` and `REFRESH_TOKEN_EXPIRY=30d` unless you
   intentionally need different durations.

   If port `5432` is unavailable, choose an unused local port for `POSTGRES_PORT` and use the
   same port in `DATABASE_URL`. If the password contains URL-reserved characters, percent-encode
   it in `DATABASE_URL`.

5. Start the local PostgreSQL 16 container:

   ```powershell
   docker compose up -d postgres
   docker compose ps
   ```

6. Regenerate Prisma Client and apply all checked-in migrations:

   ```powershell
   corepack yarn prisma:generate
   corepack yarn prisma:deploy
   ```

7. Verify the backend:

   ```powershell
   corepack yarn test
   .\node_modules\.bin\tsc.cmd --noEmit
   ```

   The test suite includes a PostgreSQL authentication integration test, so PostgreSQL must be
   running and migrations must be applied.

8. Start the API:

   ```powershell
   corepack yarn dev
   ```

9. Open Swagger UI at `http://localhost:3001/api/docs/`. The raw OpenAPI document is at
   `http://localhost:3001/api/docs.json`.

### Local services and data

`docker-compose.yml` starts PostgreSQL only. It stores data in the local named Docker volume
`bible-and-pray-postgres-data`; it is not shared with another computer or committed to Git.

Redis settings are present in `.env`, but Compose does not provision Redis. The current
authentication startup path does not establish a Redis connection, so PostgreSQL is sufficient for
the quick start. Configure a reachable Redis instance before working on code that uses caching.

Mailer and service-account settings are optional for the current authentication verification. Do
not copy production credentials into the local `.env`.

## Project Structure

The project is structured into several components that work together to handle HTTP requests and
interact with the database:

### Prisma schema

- `prisma/schema.prisma` is the single source of truth for the database. Models defined there are
  compiled into a fully typed client, so TypeScript types and table definitions cannot drift apart.
- `prisma/migrations/` holds the SQL migration history. `0_init` creates the `todos` and `logs` tables.

### Models

- The `models` directory contains TypeScript types for domain entities. Row types are re-exported
  from the generated Prisma client (`TTodo = Todo`); the hand-written types in this directory
  describe **input** shapes (`TTodoCreateOptions`, `TTodoUpdateOptions`) only.

### Utils

- `utils/prisma.ts` owns the Prisma client lifecycle: `connectToDatabase()`, `getPrisma()`,
  `runInTransaction()` and `disconnectFromDatabase()`.
- `utils/logger.ts` is a winston logger that writes to the console, to rotating files, and to the
  Postgres `logs` table through a small custom Prisma transport.
- `utils/redis.util.ts` wraps the Redis client; `utils/mailer.ts` sends mail via nodemailer.

### Config

- `config.ts` manages environment variables using `dotenv`. It exports `DATABASE_URL`, `PORT`,
  token secrets, Redis settings and mailer settings.

### Repositories

- The `repositories` directory contains the only code that talks to the database, via the Prisma
  client. Repositories take and return the types from `models`.

### Services

- The `services` directory encapsulates business logic and delegates persistence to repositories.

### Controllers

- The `controllers` directory handles HTTP requests and responses: it validates input with Joi,
  calls a service, and shapes the response.

### Routes

- The `routes` directory organizes route files per resource. `routes/index.ts` is the main router
  and mounts the resource routers.

## Configuration

Configuration is read from a `.env` file in the project root. Copy the template to get started:

```powershell
Copy-Item .env.example .env
```

### Key configuration variables

- `PORT` — port the server listens on. Default is `3001`.
- `DATABASE_URL` — PostgreSQL connection string, read by both the app and the Prisma CLI.
  Default is `postgresql://postgres:postgres@localhost:5432/bible_and_pray?schema=public`.
- `SECRET_KEY` — shared secret accepted by the `scoped-auth` header.
- `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` / `ACCESS_TOKEN_EXPIRY` — JWT settings.
- `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` — Redis connection.
- `MAILER_*` — SMTP transport settings.
- `AUDIO_STORAGE_DIR` — directory for local verse recordings. Default `storage/audio` (git-ignored).
- `AUDIO_S3_BUCKET` — set this and `AWS_REGION` in the API environment to store new verse recordings in a private S3 bucket. On the dev server, set the `dev` environment variable `AUDIO_S3_BUCKET` in GitHub; the dev deploy passes it on (and already sets `AWS_REGION`), and leaving it unset keeps recordings on the host's disk. Restart the API after changing these settings. Each uploaded file gets a `verse-recordings/<uuid>.wav` or `.m4a` object key, saved alongside its verse and contributor in PostgreSQL. Keep the bucket configured for playback.

The API uses the AWS SDK credential chain. Use an AWS profile locally or a workload role in deployment. Give that identity `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` on `arn:aws:s3:::YOUR-BUCKET/verse-recordings/*`.

For S3 uploads the app calls `POST …/voice-over/prepare`, posts the signed form and file directly to S3, then sends the `uploadId` to `POST …/voice-over/complete`. Each form expires after five minutes and permits one object key with the configured size limit. The API validates the uploaded bytes, saves the verified recording under a separate key, and links it to the verse. Configure a bucket lifecycle rule to expire abandoned objects under `verse-recordings/pending/` after one day. If bucket versioning is enabled, expire noncurrent versions under that prefix too.

The existing audio URL checks the recording's moderation status and redirects to a five-minute S3 playback URL. Local recordings continue to play from `AUDIO_STORAGE_DIR`. Keep S3 Block Public Access enabled. For the Flutter web app, merge the following rules into the bucket CORS configuration. Add the deployed app origin alongside the local origin. The playback rule permits cross-origin media redirects and seeking.

```json
[
  {
    "AllowedOrigins": ["http://localhost:8080"],
    "AllowedMethods": ["POST"],
    "AllowedHeaders": ["Content-Type"]
  },
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range"],
    "ExposeHeaders": ["Accept-Ranges", "Content-Length", "Content-Range"]
  }
]
```
- `VOICE_OVER_MAX_BYTES` / `VOICE_OVER_MAX_SECONDS` — upload limits. Defaults 6 MB and 30 seconds.
- `VOICE_OVER_FLAG_THRESHOLD` — reports from different listeners that flag a voice-over. Default 6.
- `TEST_DATABASE_URL` — a separate, disposable database for the database-backed tests. Its tables
  are emptied before every test and the target is validated first, so it can never be the
  development database (see Testing).

## Running the Project

1. Make sure you have Node.js, Yarn and Docker Desktop.

2. Create your `.env` (see above) and point `DATABASE_URL` at your database.

3. Update `POSTGRES_PASSWORD` and the matching password in `DATABASE_URL`. The
   `POSTGRES_*` values and `DATABASE_URL` must describe the same database, user and password.

4. Start local PostgreSQL:

   ```bash
   docker compose up -d postgres
   ```

5. Install dependencies. This also runs `prisma generate` via `postinstall`:

   ```bash
   yarn install
   ```

6. Create the database schema:

   ```bash
   yarn prisma:migrate      # development: applies and records migrations
   # or
   yarn prisma:deploy       # production: applies existing migrations only
   ```

7. Start the server in development:

   ```bash
   yarn dev
   ```

   Or build and run:

   ```bash
   yarn build
   yarn start
   ```

## Working with Prisma

| Command                | What it does                                                        |
| ---------------------- | ------------------------------------------------------------------- |
| `yarn prisma:generate` | Regenerates the typed client from `schema.prisma`                   |
| `yarn prisma:migrate`  | Creates and applies a migration in development                      |
| `yarn prisma:deploy`   | Applies pending migrations (production / CI)                        |
| `yarn prisma:studio`   | Opens Prisma Studio, a browser UI for the data                      |

After editing `prisma/schema.prisma`, run `yarn prisma:migrate` to produce a migration and
regenerate the client.

## Local PostgreSQL with Docker Desktop

`docker-compose.yml` pins the PostgreSQL 16 image used for local development and binds its port
to `127.0.0.1` only. The persistent named volume is `bible-and-pray-postgres-data`; stopping or
removing the container does not delete it.

| Task | Command |
| ---- | ------- |
| Start PostgreSQL | `docker compose up -d postgres` |
| View status | `docker compose ps` |
| View database logs | `docker compose logs -f postgres` |
| Stop PostgreSQL | `docker compose stop postgres` |
| Restart PostgreSQL | `docker compose restart postgres` |
| Remove the container, preserving data | `docker compose down` |

Do **not** use `docker compose down -v` unless you intentionally want to delete the local
database volume.

The application runs on the Windows host, so `DATABASE_URL` must use `localhost` and the same
database name, user and password configured by `POSTGRES_DB`, `POSTGRES_USER`, and
`POSTGRES_PASSWORD`. Keep passwords URL-safe or percent-encode reserved characters in
`DATABASE_URL`.

Apply the checked-in migration to the local container:

```bash
yarn prisma:deploy
```

For a new schema change during development, create a named migration after PostgreSQL is running:

```bash
yarn prisma:migrate -- --name describe_the_change
```

### Reproducing on another Windows PC

1. Install and start Docker Desktop, then clone the repository.
2. Copy `.env.example` to `.env` and choose a local development password. Update the matching
   password in `DATABASE_URL`.
3. Run `docker compose up -d postgres`.
4. Run `yarn install`, then `yarn prisma:deploy`.
5. Run `yarn dev`.

Each machine has its own named Docker volume. The same pinned image and Compose configuration
provide the same PostgreSQL setup; the volume is deliberately not shared or removed automatically.

## API

| Method   | Path                  | Body                     |
| -------- | --------------------- | ------------------------ |
| `GET`    | `/api/v1`             | —                        |
| `POST`   | `/api/v1/todos`       | `{ title, description }` |
| `PUT`    | `/api/v1/todos/:id`   | `{ title, description }` |
| `DELETE` | `/api/v1/todos/:id`   | —                        |

`:id` is a UUID.

### Bible module

Scripture comes from [wldeh/bible-api](https://github.com/wldeh/bible-api) at a pinned revision
(jsDelivr, falling back to raw GitHub for files jsDelivr will not serve) and is cached per chapter
in `bible_chapters`. Eight translations are offered, English (ASV, `en-asv`) first as the default,
then Arabic (`arb-kehm`), Chichewa (`ny-tccl`), Czech (`cs-bkr`), Ewe (`ee-oal`), German (`de-tkw`),
Serbian (`sr-Latn-srp1865`) and Spanish (`es-bes`). Each is public domain or CC BY-SA 4.0, credited
in its `attribution`; Arabic has `textDirection: "rtl"`. Book ids (`genesis`, `1kings`, …) are the same in every translation; each
file in `src/models/translations/` maps them to the translation's own folder, name and chapter count.

Most wldeh texts cannot be offered: many have translator notes or cross-references glued into the
verses, merge verses into ranges, lack books, or carry a non-commercial licence. To add one, give it
an entry (name, credit, direction) in `src/scripts/admission/sources.ts` and run
`npm run translation:admit -- <wldeh-id>`. The script maps its folders to our books, checks every
chapter, and writes its translation file; then add that file to `src/models/translations/index.ts`.
Read the book names in the written file: the check does not catch character-set damage. Two
repairs were approved one text at a time and live in `sources.ts`: Arabic's single merged row
(Acts 15:25-26, served as verse 25) and Serbian's garbled letters (è, æ, ð for č, ć, đ).

**Seeded translations** are text we keep ourselves, in `prisma/seed/bible/<book id>/<chapter>.<translation id>.json`
(one folder per book, one file per chapter per translation: `{ "book", "chapter", "verses": [{ "verse", "text" }] }`).
Verses run 1, 2, 3... with no gaps, except the verses the Greek Nestle 1904 text does not have (Matthew 17:21, 18:11 and
23:14, Romans 16:24 and others, listed in `omittedVerses` in `src/scripts/admission/bible-seed.ts`), which a chapter may leave out.
Their translation file says `source: "seeded"` and carries the `revision` its files give; `yarn translation:seed --check`
checks every file and prints the right revision when it differs, and `yarn translation:seed` writes the rows to
`bible_chapters` (safe to run again; changed text gets a new revision and new rows). The dev deploy runs it by
itself after the migrations (`node dist/scripts/seed-bible.js`); if it fails, the deploy stops and the running API stays as it was. A chapter that was not seeded
yet is served from the translation's `fallback`, a published translation read the usual way: its saved rows first,
otherwise the provider, and what the provider sends is saved under the fallback's own id (never under the seeded
id). The drafts fall back to `en-asv` (English and our Tagalog; the app has no other Tagalog translation) and `kor-korean`
(Korean). A seeded translation with no `fallback` answers 404 ("not translated yet") for such a chapter. Our English and Korean text (`en-draft`, `ko-draft`,
listed in `src/models/translations/override-sources.ts`; not in `/versions` and not routable on their own) is served inside
`en-asv` and `kor-korean` instead (`src/models/translations/seeded-overrides.ts`, since 2026-12-20): a chapter we have
seeded replaces that translation's text, every other chapter is its own, and its credit line says some chapters are
our own translation. Readers see one English and one Korean entry. Our Tagalog text (`tl-draft`, Filipino since 2026-12-20, following the BibleNpray translation prompts) is listed under
Tagalog, where the app has no other translation. They hold Genesis 1 to 50, Exodus 1 to 40, Leviticus 1 to 27, Numbers 1 to 36, Deuteronomy 1 to 34, Joshua 1 to 24, Judges 1 to 21, Ruth 1 to 4, 1 Samuel 1 to 31, 2 Samuel 1 to 24, 1 Kings 1 to 22, 2 Kings 1, 3, 5 to 8, 10 to 12, 14, 16, 23 and 25, 1 Chronicles 1, 5, 6, 8 to 12, 14 to 18 and 22 to 29, 2 Chronicles 1 to 5, 7 to 9, 11, 14, 16, 18, 19, 21, 23 to 33 and 35, Ezra 1 to 3 and 5 to 9, Nehemiah 1, 2, 4, 5, 7 and 10 to 12, Esther 1, 4 to 8 and 10, Job 1 to 42, Psalms 1 to 150, Proverbs 1 to 31, Ecclesiastes 1 to 12, Song of Solomon 1 to 8, Isaiah 1 to 4, Jeremiah 1 to 52, Lamentations 1 to 5, Ezekiel 1 to 48, Daniel 1 to 12, Hosea 1 to 14, Joel 1 to 3, Amos 1 to 9, Obadiah 1, Jonah 1 to 4, Micah 1 to 7, Nahum 1 to 3, Habakkuk 1 to 3, Zephaniah 1 to 3, Haggai 1 to 2, Zechariah 1 to 14, Malachi 1 to 4, Matthew 1 to 28, Mark 1 to 16, Luke 1 to 24, John 1 to 21, Acts 1 to 28, Romans 1 to 16, 1 Corinthians 1 to 16, 2 Corinthians 1 to 13, Galatians 1 to 6, Ephesians 1 to 6, Philippians 1 to 4, Colossians 1 to 4, 1 Thessalonians 1 to 5, 2 Thessalonians 1 to 3, 1 Timothy 1 to 6, 2 Timothy 1 to 4, Titus 1 to 3, Philemon, Hebrews 1 to 13, James 1 to 5, 1 Peter 1 to 5, 2 Peter 1 to 3, 1 John 1 to 5, 2 John, 3 John, Jude and Revelation 1 to 22 for now. The Korean draft alone also holds 2 Kings 2, 4, 9, 13, 15, 17 to 22 and 24; 1 Chronicles 2 to 4, 7, 13 and 19 to 21; 2 Chronicles 6, 10, 12, 13, 15, 17, 20, 22, 34 and 36; Ezra 4 and 10; Nehemiah 3, 6, 8, 9 and 13; Esther 2, 3 and 9 (English and Tagalog fall back there). Offline voices are
off for `tl-draft` until its release licence is settled; recordings already made on an overridden chapter were read
from the old text.

| Method | Path (under `/api`) | Auth | What it does |
| ------ | ------------------- | ---- | ------------ |
| `GET` | `/v1/bible/versions` | — | Translations, with language |
| `GET` | `/v1/bible/:version/books` | — | 66 books: localized name, chapters, verses |
| `GET` | `/v1/bible/:version/books/:book/chapters/:n` | — | A chapter's verses |
| `GET` | `/v1/bible/:version/progress` | — | Voiced verses, overall and per book |
| `GET` | `/v1/bible/:version/reading` | user | The chapters you marked read, by book |
| `PUT` | `/v1/bible/:version/books/:book/chapters/:n/read` | user | Mark a chapter read (idempotent) |
| `DELETE` | `/v1/bible/:version/books/:book/chapters/:n/read` | user | Unmark it |
| `GET` | `/v1/bible/:version/books/:book/chapters/:n/voice-overs` | optional | A chapter's voice-overs |
| `POST` | `/v1/bible/:version/books/:book/chapters/:n/verses/:v/voice-over` | user | Upload a recording (body: `audio/wav` or `audio/mp4`) |
| `GET` | `/v1/voice-overs/mine` | user | Your voice-overs, used of 66 |
| `GET` | `/v1/voice-overs/agreement` | user | The recording agreement, and whether you accepted it |
| `POST` | `/v1/voice-overs/agreement` | user | `{ version }`: accept it |
| `DELETE` | `/v1/voice-overs/agreement` | user | Withdraw it |
| `GET` | `/v1/voice-overs/:id/audio` | — | Stream a recording (Range supported) |
| `POST` | `/v1/voice-overs/:id/reports` | user | `{ reason, description? }` |
| `GET` | `/v1/admin/voice-overs?scope=review\|reported` | moderator | Moderation queue with reason tallies |
| `GET` | `/v1/admin/voice-overs/:id` | moderator | One voice-over with its reports and decisions |
| `POST` | `/v1/admin/voice-overs/:id/decision` | moderator | `{ action: review\|approve\|remove, note? }` |
| `GET` | `/v1/store/books/:bookId/download?version=` | user | The whole book for offline reading (free) |
| `GET` | `/v1/store/books/:bookId/voices?version=` | user | The book's offline voice files (free; the translation's rights switch must be on) |

Errors that break a rule answer `{ message, code }`; `message` is written for the user.

**Where each rule is enforced**

- *One voice-over per verse, first come, first served* and *one per user per book (so 66 in all)*:
  unique constraints on `voice_overs`. A row's `live` column is `TRUE` while it holds its slots and
  `NULL` once removed (Postgres treats NULLs as distinct), so a removed recording frees its verse
  and its reader's book. CHECK constraints tie `live` to `status`. Concurrent uploads for one verse
  store exactly one; the losers get 409 and their files are deleted.
- *One report per user per voice-over*: unique `(voice_over_id, reporter_id)`. The sixth report
  from different listeners moves it from `active` to `flagged` in the same transaction and logs a
  `moderation_actions` row; only one report can make that move. Flagged recordings stay playable.
- *Reading progress* (separate from voice-overs): one `chapter_reads` row per user, translation,
  book and chapter (the primary key), so marking twice changes nothing; the chapter must exist in
  that translation. A book's progress is its chapters read of its chapters. Rows go with the account.
- *Moderation*: `active → flagged → under_review → approved | removed` (moderators can also approve
  or remove at any point before removal). Every decision is logged with who made it.
- *Uploads*: format (PCM WAV or MP4 audio), duration and size are read from the file itself
  (`src/utils/audio.util.ts`); storage keys are generated server-side.
- *Offline downloads*: free for every signed-in reader, with no purchase. Voices download only for
  translations whose rights switch is on (`src/models/translations/offline-voices-rights.ts`: every
  translation but Korean), and only recordings whose reader accepted the current recording agreement
  (`src/models/recording-agreement.ts`, table `recording_agreements`). The agreement's wording is a
  placeholder until legal review; give reviewed wording a new `version`, and readers are asked again.
  Recordings from readers who have not agreed keep streaming. Each manifest carries the translation's
  credit line (`translation.attribution`), which the app shows with the downloaded files. The old `book_prices`, `book_purchases`,
  `book_entitlements` and `payment_events` tables are no longer used by the code but keep their rows.

**Staff roles.** Give an existing account a role with:

```bash
yarn role:grant reader@example.com moderator   # reviews reported voice-overs
yarn role:grant reader@example.com admin       # also sets book prices
```

**Not built yet.** Real payments: App Store / Google Play in-app purchase must verify receipts in a
`PaymentGateway` (`src/services/payments/`), which already has the shape for it (`proof` on
confirm, webhooks for server notifications). Until then only the development sandbox exists.

## API Documentation (Swagger)

Swagger (OpenAPI) is a machine-readable description of every endpoint — its request body,
response shapes and status codes — rendered as interactive, always-up-to-date documentation. It's
generated directly from JSDoc comments on the route files (`src/routes/*.ts`), so it can't drift
out of sync with hand-maintained docs the way a separate document can.

1. Install dependencies (also runs `prisma generate` via `postinstall`):

   ```bash
   yarn install
   ```

2. Start the API locally (see "Running the Project" above for full setup, including Postgres):

   ```bash
   yarn build
   yarn start
   # or, for development:
   yarn dev
   ```

3. Open the interactive UI:

   ```
   http://localhost:3001/api/docs
   ```

4. Or fetch the raw OpenAPI JSON spec (e.g. to import into Postman/Insomnia):

   ```
   http://localhost:3001/api/docs.json
   ```

### Trying endpoints from the UI

Swagger UI lets you send real requests to your locally running server, no separate HTTP client
needed:

1. Expand an endpoint and click **"Try it out"**.
2. Fill in the request body / path parameters and click **"Execute"**.
3. The actual response (status code and body) from your local server is shown below.

For `GET /v1/auth/me`, which requires a bearer token: sign up or log in via their own "Try it
out" first to get an `accessToken`, then click the **"Authorize"** button (top right) and paste
it in as `Bearer <accessToken>` before trying `/me`.

## Testing

Tests use Mocha, Chai and Supertest:

```bash
yarn test
```

`DATABASE_URL` is the database you develop against, and `yarn test` never writes to it.

Most suites need no database at all. The voice-over, moderation, store and reading suites, plus the
auth API integration suite, do run against a real PostgreSQL database, because the rules they cover
are database constraints (including concurrent uploads and reports). Those suites are reported as
**pending** unless `TEST_DATABASE_URL` points at a separate, disposable database with the
migrations applied.

### Configuring the test database

Create the database once, apply the migrations to it, then run the suite:

```bash
# 1. Start PostgreSQL (see "Local PostgreSQL with Docker Desktop" above).
docker compose up -d postgres

# 2. Create the disposable test database next to the development one.
docker exec bible-and-pray-postgres psql -U bible_and_pray -d bible_and_pray   -c "CREATE DATABASE bible_and_pray_test"

# 3. Apply the checked-in migrations to it (this touches only the test database).
DATABASE_URL="postgresql://bible_and_pray:<password>@localhost:<port>/bible_and_pray_test?schema=public"   yarn prisma:deploy

# 4. Run the full suite against it.
TEST_DATABASE_URL="postgresql://bible_and_pray:<password>@localhost:<port>/bible_and_pray_test?schema=public"   yarn test
```

Use the password and host port from your own `.env` (`POSTGRES_PASSWORD` and `POSTGRES_PORT`).
Setting `TEST_DATABASE_URL` in `.env` works too, and keeps it out of your shell history:
`test/setup.ts` loads `.env` before it checks the target. A value exported in the shell wins over
`.env`, so you can still redirect a single run from the command line.

### Test cleanup empties the test database

`test/helpers/db.ts` runs `TRUNCATE "chapter_reads", … , "users" CASCADE` before **every**
database-backed test. Everything in the configured test database is deleted repeatedly, so it must
never hold data you want to keep.

Because that is destructive, `test/helpers/test-database.ts` validates the target from its parsed
URL — scheme, host, port and database name — before anything connects, and stops the run when:

| Condition | Why |
| --------- | --- |
| The database name does not carry `test` as a word | An unmarked database is not opted in. `bible_and_pray` is refused; `bible_and_pray_test` is accepted. `latest` and `testing` are not the word `test` |
| The name reads as a real environment | `prod`, `production`, `live`, `staging`, `release`, `backup` and `main` are refused even alongside `test` |
| It is the same host, port and database as `DATABASE_URL` (from the shell or `.env`) | Local aliases (`localhost`, `127.0.0.1`, `::1`) and the default port are normalised first, so the two cannot be made to look different |
| `NODE_ENV` is `production` | These suites must never run against a production environment |
| `DATABASE_URL` cannot be parsed | The two databases cannot then be shown to differ |

A refusal fails the run with the reason; the suites never quietly fall back to `DATABASE_URL`.
With `DATABASE_URL` set nowhere at all, the comparison uses the same fallback `src/config.ts`
applies at runtime, so an unset variable cannot hide the development database either.

`test/test-database.spec.ts` covers the rules and `test/setup-env.spec.ts` covers the load order
that makes them see the right values; neither needs a database.

### Commands

| Task | Command |
| ---- | ------- |
| Every suite that needs no database | `yarn test` |
| Everything, database-backed suites included | `TEST_DATABASE_URL="…/bible_and_pray_test?schema=public" yarn test` |
| Just the safety rules | `npx mocha --require ts-node/register --require ./test/setup.ts test/test-database.spec.ts` |
