import { Prisma } from "@prisma/client";
import { EmailAlreadyRegisteredError, TUserCreateOptions } from "../models/user.model";
import { getPrisma } from "../utils/prisma";

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export default class UserRepo {
  static table() {
    return getPrisma().user;
  }

  static findByEmail(email: string) {
    return this.table().findUnique({ where: { email } });
  }

  static findById(id: string) {
    return this.table().findUnique({ where: { id } });
  }

  static async create(user: TUserCreateOptions) {
    try {
      return await this.table().create({ data: user });
    } catch (error) {
      if (isUniqueViolation(error)) throw new EmailAlreadyRegisteredError();
      throw error;
    }
  }
}
