import { Prisma, PrismaClient } from "@prisma/client";
import { DATABASE_URL, isDev } from "../config";

type PrismaConnection = Pick<PrismaClient, "$connect" | "$disconnect">;

export const createConnectionManager = <T extends PrismaConnection>(createClient: () => T) => {
  let client: T | undefined;
  let connecting: Promise<T> | undefined;

  const connect = async () => {
    if (client) return client;
    if (connecting) return connecting;

    const candidate = createClient();
    connecting = candidate
      .$connect()
      .then(() => {
        client = candidate;
        return candidate;
      })
      .catch(async (error: unknown) => {
        await candidate.$disconnect().catch(() => undefined);
        throw error;
      })
      .finally(() => {
        connecting = undefined;
      });

    return connecting;
  };

  const disconnect = async () => {
    await connecting?.catch(() => undefined);
    if (!client) return;

    const connectedClient = client;
    client = undefined;
    await connectedClient.$disconnect();
  };

  return {
    connect,
    disconnect,
    get: () => client,
  };
};

const connectionManager = createConnectionManager(
  () =>
    new PrismaClient({
      datasources: { db: { url: DATABASE_URL } },
      log: isDev ? ["warn", "error"] : ["error"],
    }),
);

/**
 * Creates the Prisma client and opens the connection pool.
 * Replaces the former `connectToMongo`.
 *
 * The connection string is passed in explicitly from `config.ts` rather than
 * left to the client's own `env("DATABASE_URL")` lookup, so the app and the
 * Prisma CLI cannot end up pointed at different databases, and so the fallback
 * default in `config.ts` actually applies at runtime.
 */
export const connectToDatabase = async () => {
  return connectionManager.connect();
};

/**
 * Returns the connected client. Replaces the former `getDB`.
 */
export const getPrisma = (): PrismaClient => {
  const prisma = connectionManager.get();
  if (!prisma) {
    throw new Error("Database not connected!");
  }
  return prisma;
};

/**
 * Returns the client if it is connected, otherwise `undefined`.
 * For callers that must not throw (e.g. the logger transport).
 */
export const tryGetPrisma = (): PrismaClient | undefined => connectionManager.get();

/**
 * Runs `fn` inside an interactive transaction.
 * Replaces the former `useMongoClient` + `useTransactionOptions` pair.
 */
export const runInTransaction = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: { maxWait?: number; timeout?: number }) =>
  getPrisma().$transaction(fn, options);

export const disconnectFromDatabase = async () => {
  await connectionManager.disconnect();
};
