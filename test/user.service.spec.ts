import { expect } from "chai";
import crypto from "crypto";
import { afterEach, beforeEach, describe, it } from "mocha";
import { UserNotFoundError } from "../src/models/user.model";
import ChurchRepo from "../src/repositories/church.repository";
import UserRepo from "../src/repositories/user.repository";
import UserSvc from "../src/services/user.service";

/** In-memory stand-ins for the Postgres-backed repositories, so these tests exercise the real
 * find-or-create/update logic in UserSvc without needing a database. */
type FakeChurchRow = { id: string; name: string };
type FakeUserRow = { id: string; email: string; displayName?: string; city?: string; country?: string; churchId?: string };

describe("UserSvc", () => {
  let users: FakeUserRow[];
  let churches: FakeChurchRow[];
  let originals: Record<string, unknown>;

  const withChurch = (user: FakeUserRow) => ({
    ...user,
    church: user.churchId ? churches.find((c) => c.id === user.churchId) ?? null : null,
  });

  beforeEach(() => {
    users = [{ id: crypto.randomUUID(), email: "jane@example.com" }];
    churches = [];

    originals = {
      findOrCreateByName: ChurchRepo.findOrCreateByName,
      update: UserRepo.update,
    };

    ChurchRepo.findOrCreateByName = (async (name: string) => {
      const existing = churches.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (existing) return existing;
      const church: FakeChurchRow = { id: crypto.randomUUID(), name };
      churches.push(church);
      return church;
    }) as any;

    UserRepo.update = (async (id: string, input: any) => {
      const user = users.find((u) => u.id === id);
      if (!user) throw new UserNotFoundError();
      Object.assign(user, input);
      return withChurch(user);
    }) as any;
  });

  afterEach(() => {
    ChurchRepo.findOrCreateByName = originals.findOrCreateByName as any;
    UserRepo.update = originals.update as any;
  });

  describe("updateProfile", () => {
    it("persists displayName, city and country", async () => {
      const user = users[0];
      const updated = await UserSvc.updateProfile(user.id, { displayName: "Jane", city: "Davao", country: "Philippines" });

      expect(updated.displayName).to.equal("Jane");
      expect(updated.city).to.equal("Davao");
      expect(updated.country).to.equal("Philippines");
    });

    it("creates a church on first use of a name", async () => {
      const user = users[0];
      const updated = await UserSvc.updateProfile(user.id, { churchName: "Davao Victory Church" });

      expect(churches).to.have.length(1);
      expect((updated as any).church.name).to.equal("Davao Victory Church");
    });

    it("reuses an existing church regardless of casing, instead of creating a duplicate", async () => {
      const user = users[0];
      const first = await UserSvc.updateProfile(user.id, { churchName: "Davao Victory Church" });
      const second = await UserSvc.updateProfile(user.id, { churchName: "davao victory church" });

      expect(churches).to.have.length(1);
      expect((second as any).church.id).to.equal((first as any).church.id);
    });

    it("throws UserNotFoundError when the user no longer exists", async () => {
      let error: unknown;
      try {
        await UserSvc.updateProfile("00000000-0000-0000-0000-000000000000", { displayName: "Ghost" });
      } catch (e) {
        error = e;
      }
      expect(error).to.be.instanceOf(UserNotFoundError);
    });
  });
});
