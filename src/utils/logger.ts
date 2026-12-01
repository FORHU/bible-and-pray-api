import winston from "winston";
import Transport from "winston-transport";
import { tryGetPrisma } from "./prisma";

type LogInfo = {
  level: string;
  message: unknown;
  timestamp?: string;
  [key: string]: unknown;
};

export const serializeLogMessage = (message: unknown) => {
  if (typeof message === "string") return message;

  try {
    return JSON.stringify(message) ?? String(message);
  } catch {
    return "[unserializable log message]";
  }
};

export const persistLogRecord = async (write: () => Promise<unknown>, reportFailure: (error: unknown) => void = (error) => console.error("[logger] failed to persist log record:", error)) => {
  try {
    await write();
  } catch (error) {
    reportFailure(error);
  }
};

/**
 * Writes log records to the Postgres `logs` table via Prisma.
 * Replaces the winston-mongodb transport.
 *
 * Logging must never take the process down, so a write failure is reported on
 * stderr and swallowed. Records emitted before the database is connected are
 * dropped rather than buffered.
 */
class PrismaTransport extends Transport {
  log(info: LogInfo, next: () => void) {
    setImmediate(() => this.emit("logged", info));

    const prisma = tryGetPrisma();
    if (!prisma) return next();

    const { level, message, timestamp, ...meta } = info;

    void persistLogRecord(() =>
      prisma.log.create({
        data: {
          level,
          message: serializeLogMessage(message),
          meta: Object.keys(meta).length ? (meta as object) : undefined,
          ...(timestamp ? { timestamp: new Date(timestamp) } : {}),
        },
      }),
    );

    next();
  }
}

const transports: winston.transport[] = [
  new winston.transports.Console(),
  new winston.transports.File({ filename: "error.log", level: "error" }),
  new winston.transports.File({ filename: "combined.log" }),
  new PrismaTransport({ level: "info" }),
];

const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports,
});

export default logger;
