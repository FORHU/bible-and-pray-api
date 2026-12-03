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
