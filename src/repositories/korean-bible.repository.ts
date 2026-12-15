import type { PrismaClient } from "@prisma/client";
import koreanTranslation from "../models/translations/kor-korean";
import { getPrisma } from "../utils/prisma";

export type KoreanStoredChapter = Readonly<{
  book: string;
  chapter: number;
  verses: unknown;
}>;

type KoreanBibleChapterDelegate = Pick<PrismaClient["bibleChapter"], "findMany">;

/** Reads only the immutable KRV corpus written by the verified provisioner. */
export function createKoreanBibleRepository(bibleChapter: KoreanBibleChapterDelegate) {
  const revision = koreanTranslation.revision;
  if (!revision) throw new Error("Korean translation metadata has no pinned source revision.");

  return {
    findAll(): Promise<KoreanStoredChapter[]> {
      return bibleChapter.findMany({
        where: { version: koreanTranslation.id, revision },
        select: { book: true, chapter: true, verses: true },
      }) as Promise<KoreanStoredChapter[]>;
    },
  };
}

export const koreanBibleRepository = {
  findAll: () => createKoreanBibleRepository(getPrisma().bibleChapter).findAll(),
};
