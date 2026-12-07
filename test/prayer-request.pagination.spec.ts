import { expect } from "chai";
import { PrismaClient } from "@prisma/client";
import { createPrayerRequestService } from "../src/services/prayer-request.service";

const now = new Date("2026-12-07T12:00:00.000Z");
const ownerId = "10000000-0000-4000-8000-000000000001";
const requestId = "20000000-0000-4000-8000-000000000001";
const roundId = "30000000-0000-4000-8000-000000000001";

describe("Prayer pagination without a database", () => {
  it("serves all 25 response records from the service in stable pages", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      id: `response-${String(index).padStart(2, "0")}`,
      roundId,
      createdAt: new Date(now.getTime() - (25 - index) * 1000),
      durationMs: 5000 + index,
      mimeType: "audio/wav",
      audioKey: `prayers/${index}.wav`,
      audioExpiresAt: new Date(now.getTime() + 60_000),
      participant: {
        id: `participant-${index}`,
        accountId: `account-${index}`,
        account: {
          displayName: `Contributor ${index}`,
          city: "Davao",
          country: "Philippines",
        },
      },
    }));
    const requestedPages: number[] = [];
    const fakeDb = {
      prayerRound: {
        findFirst: async (args: {
          where: { id: string; requestId: string };
        }) => {
          expect(args.where).to.deep.equal({ id: roundId, requestId });
          return {
            id: roundId,
            status: "active",
            expiresAt: new Date(now.getTime() + 60_000),
            request: { id: requestId, anonymous: false, ownerId },
          };
        },
      },
      prayerVoice: {
        findMany: async (args: {
          skip: number;
          take: number;
          orderBy: unknown;
        }) => {
          expect(args.orderBy).to.deep.equal([
            { createdAt: "asc" },
            { id: "asc" },
          ]);
          requestedPages.push(args.skip / args.take + 1);
          return [...rows]
            .sort(
              (a, b) =>
                a.createdAt.getTime() - b.createdAt.getTime() ||
                a.id.localeCompare(b.id),
            )
            .slice(args.skip, args.skip + args.take);
        },
        count: async () => rows.length,
      },
    } as unknown as PrismaClient;
    const service = createPrayerRequestService({
      db: () => fakeDb,
      now: () => now,
    });

    const pages = [];
    for (const page of [1, 2, 3]) {
      pages.push(
        await service.responses({
          requestId,
          roundId,
          viewerId: ownerId,
          page,
          pageSize: 10,
        }),
      );
    }
    const responses = pages.flatMap((page) => page.items);

    expect(requestedPages).to.deep.equal([1, 2, 3]);
    expect(pages.map((page) => page.total)).to.deep.equal([25, 25, 25]);
    expect(responses).to.have.length(25);
    expect(new Set(responses.map((response) => response.id)).size).to.equal(25);
    expect(responses.map((response) => response.responder.name)).to.deep.equal(
      rows.map((row) => row.participant.account.displayName),
    );
    expect(responses.every((response) => response.audioAvailable)).to.equal(
      true,
    );
    expect(responses[0].audioUrl).to.equal(
      `/v1/prayers/recordings/${responses[0].id}/audio`,
    );
  });

  it("keeps 25 wall requests globally newest first across three service pages", async () => {
    const rows = Array.from({ length: 25 }, (_, index) => {
      const id = `request-${String(index).padStart(2, "0")}`;
      const createdAt = new Date(now.getTime() - (25 - index) * 1000);
      return {
        id: `round-${String(index).padStart(2, "0")}`,
        requestId: id,
        number: 1,
        startedAt: createdAt,
        expiresAt: new Date(now.getTime() + 60_000),
        status: "active",
        prayerCount: 0,
        answeredAt: null,
        audioKey: null,
        durationMs: null,
        voices: [],
        request: {
          id,
          ownerId: `owner-${index}`,
          createdAt,
          title: `Request ${index}`,
          category: "Care",
          kind: "text",
          text: "Please pray.",
          anonymous: false,
          owner: {
            displayName: `Requester ${index}`,
            city: "Davao",
            country: "Philippines",
          },
          saves: [],
        },
      };
    });
    const requestedPages: number[] = [];
    const fakeDb = {
      prayerRound: {
        findMany: async (args: {
          skip: number;
          take: number;
          orderBy: unknown;
        }) => {
          expect(args.orderBy).to.deep.equal([
            { request: { createdAt: "desc" } },
            { requestId: "desc" },
          ]);
          requestedPages.push(args.skip / args.take + 1);
          return [...rows]
            .sort(
              (a, b) =>
                b.request.createdAt.getTime() - a.request.createdAt.getTime() ||
                b.requestId.localeCompare(a.requestId),
            )
            .slice(args.skip, args.skip + args.take);
        },
        count: async () => rows.length,
      },
      prayerRequest: {
        groupBy: async () => [{ category: "Care" }],
      },
      prayerVoice: {
        findMany: async () => [],
      },
    } as unknown as PrismaClient;
    const service = createPrayerRequestService({
      db: () => fakeDb,
      now: () => now,
    });

    const pages = [];
    for (const page of [1, 2, 3]) {
      pages.push(
        await service.wall({
          viewerId: ownerId,
          sort: "newest",
          saved: false,
          notPrayedToday: false,
          page,
          pageSize: 10,
        }),
      );
    }
    const requests = pages.flatMap((page) => page.items);

    expect(requestedPages).to.deep.equal([1, 2, 3]);
    expect(pages.map((page) => page.total)).to.deep.equal([25, 25, 25]);
    expect(requests).to.have.length(25);
    expect(new Set(requests.map((request) => request.id)).size).to.equal(25);
    expect(requests.map((request) => request.title)).to.deep.equal(
      Array.from({ length: 25 }, (_, index) => `Request ${24 - index}`),
    );
  });
});
