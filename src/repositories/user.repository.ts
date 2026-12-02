import { Prisma } from "@prisma/client";
import { EmailAlreadyRegisteredError, TUserCreateOptions, TUserUpdateOptions, UserNotFoundError } from "../models/user.model";
import { getPrisma } from "../utils/prisma";

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
const isNotFound = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";

export default class UserRepo {
  static table() {
    return getPrisma().user;
  }

  static findByEmail(email: string) {
    return this.table().findUnique({ where: { email }, include: { church: true } });
  }

  static findById(id: string) {
    return this.table().findUnique({ where: { id }, include: { church: true } });
  }

  static async create(user: TUserCreateOptions) {
    try {
      return await this.table().create({ data: user, include: { church: true } });
    } catch (error) {
      if (isUniqueViolation(error)) throw new EmailAlreadyRegisteredError();
      throw error;
    }
  }

  static async update(id: string, input: TUserUpdateOptions & { churchId?: string }) {
    const { churchId, ...rest } = input;

    try {
      return await this.table().update({
        where: { id },
        data: { ...rest, ...(churchId ? { churchId } : {}) },
        include: { church: true },
      });
    } catch (error) {
      if (isNotFound(error)) throw new UserNotFoundError();
      throw error;
    }
  }
}
