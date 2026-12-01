import { expect } from "chai";
import { describe, it } from "mocha";
import { createConnectionManager } from "../src/utils/prisma";

class FakePrismaClient {
  disconnectCalls = 0;
  private readonly connect: () => Promise<void>;

  constructor(connect: () => Promise<void>) {
    this.connect = connect;
  }

  $connect() {
    return this.connect();
  }

  async $disconnect() {
    this.disconnectCalls += 1;
  }
}

describe("Prisma connection manager", () => {
  it("discards a failed client and creates a fresh client for a later connection", async () => {
    const failedClient = new FakePrismaClient(async () => {
      throw new Error("connection failed");
    });
    const connectedClient = new FakePrismaClient(async () => undefined);
    const clients = [failedClient, connectedClient];
    const manager = createConnectionManager(() => {
      const client = clients.shift();
      if (!client) throw new Error("No fake client available");
      return client;
    });

    try {
      await manager.connect();
      expect.fail("Expected the initial connection to fail");
    } catch (error) {
      expect(error).to.be.instanceOf(Error);
    }

    expect(manager.get()).to.equal(undefined);
    expect(failedClient.disconnectCalls).to.equal(1);

    expect(await manager.connect()).to.equal(connectedClient);
    await manager.disconnect();
    expect(connectedClient.disconnectCalls).to.equal(1);
  });
});
