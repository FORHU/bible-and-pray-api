/**
 * Gives an existing account a staff role:
 *
 *   yarn role:grant reader@example.com moderator
 *   yarn role:grant reader@example.com admin
 *
 * Moderators review reported voice-overs; admins can also set book prices.
 */
import type { Role } from "@prisma/client";
import RoleRepo from "../repositories/role.repository";
import UserRepo from "../repositories/user.repository";
import { connectToDatabase, disconnectFromDatabase } from "../utils/prisma";

const roles: Role[] = ["admin", "moderator"];

async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || !roles.includes(role as Role)) {
    console.error("Usage: yarn role:grant <email> <admin|moderator>");
    process.exitCode = 1;
    return;
  }
  await connectToDatabase();
  try {
    const user = await UserRepo.findByEmail(email.trim().toLowerCase());
    if (!user) {
      console.error(`No account with the email ${email}.`);
      process.exitCode = 1;
      return;
    }
    await RoleRepo.grant(user.id, role as Role);
    console.log(`${email} is now ${role === "admin" ? "an admin" : "a moderator"}.`);
  } finally {
    await disconnectFromDatabase();
  }
}

void main();
