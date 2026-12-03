import { Prisma } from "@prisma/client";
import { getPrisma } from "../utils/prisma";

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export default class ChurchRepo {
  static table() {
    return getPrisma().church;
  }

  /**
   * Resolves a church name to its row, creating one on first use. Case-insensitive,
   * so "Davao Victory Church" and "davao victory church" are the same church.
   */
  static async findOrCreateByName(name: string) {
    const existing = await this.table().findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
    if (existing) return existing;

    try {
      return await this.table().create({ data: { name } });
    } catch (error) {
      // Two concurrent first-uses of the same new name: the loser re-fetches
      // rather than failing, since the row now exists either way.
      if (isUniqueViolation(error)) {
        const row = await this.table().findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
        if (row) return row;
      }
      throw error;
    }
  }
}
