import { Prisma } from "@prisma/client";

/** A unique constraint rejected the write (Prisma P2002). */
export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
