import { getPrisma } from "../utils/prisma";

export default class RefreshTokenRepo {
  static table() {
    return getPrisma().refreshToken;
  }

  static create(options: { userId: string; tokenHash: string; expiresAt: Date }) {
    return this.table().create({ data: options });
  }

  static findByTokenHash(tokenHash: string) {
    return this.table().findUnique({ where: { tokenHash } });
  }

  static revoke(id: string) {
    return this.table().update({ where: { id }, data: { revokedAt: new Date() } });
  }
}
