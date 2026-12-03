import type { Role } from "@prisma/client";
import { getPrisma } from "../utils/prisma";

export default class RoleRepo {
  static async rolesFor(userId: string): Promise<Role[]> {
    const rows = await getPrisma().userRole.findMany({ where: { userId }, select: { role: true } });
    return rows.map(row => row.role);
  }

  static grant(userId: string, role: Role) {
    return getPrisma().userRole.upsert({ where: { userId_role: { userId, role } }, create: { userId, role }, update: {} });
  }
}
