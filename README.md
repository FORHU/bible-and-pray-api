# Restful API Template

A Node.js + TypeScript RESTful API built on Express.js, **PostgreSQL** and **Prisma**, following
Domain-Driven Design (DDD) principles. It also uses `express-rate-limit` and `helmet` for
enhanced security, Redis for caching, and Socket.IO for realtime events.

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

### Scripture reads for the mobile app

Apply `yarn prisma:deploy` to the configured PostgreSQL database before starting the API.
Open `/api/docs` for interactive Swagger documentation or `/api/openapi.json` for the OpenAPI contract.
The public scripture endpoints are:

| GET path | Result |
| --- | --- |
| `/api/v1/bible/versions` | Supported translations and attribution |
| `/api/v1/bible/en-asv/books` | Book IDs, reading order, and chapter counts |
| `/api/v1/bible/en-asv/books/psalms/chapters/23` | Psalm 23 with ordered verses |
| `/api/v1/bible/en-asv/books/psalms/chapters/23/verses/1` | Psalm 23:1 |

The initial translation is the public-domain American Standard Version (1901).
The catalog ships with the app. Passage requests first read `bible_chapters`.
On the first read of a chapter, the service fetches the entire chapter from the
pinned `wldeh/bible-api` dataset on jsDelivr, validates it, and commits one row
to PostgreSQL before responding. Every verse in that chapter then works from
the database, including after a restart or during a provider outage. A new
dataset revision uses a separate cache key. When updating the revision in
`src/models/bible.model.ts`, verify the book catalog against the same revision.

## Testing

Tests use Mocha, Chai and Supertest:

```bash
yarn test
```
