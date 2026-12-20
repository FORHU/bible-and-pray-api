import express, { NextFunction, Request, Response } from "express";
import {
  draftTranslations,
  findAnyTranslation,
  findAnyTranslationBook,
  findTranslation,
  isDraft,
  isSeeded,
  publicBook,
  seededOverrideOf,
  publicTranslation,
  ScriptureError,
  translations,
  canonicalBooks,
  totalVerses,
} from "../models/bible.model";
import { CanSeeDrafts, canSeeDrafts as defaultCanSeeDrafts } from "../middleware/draft-access";
import { getPrisma } from "../utils/prisma";
import { handle } from "../utils/http.util";
import { readChapter, readSeededOverride } from "../services/bible.service";
import koreanTranslation from "../models/translations/kor-korean";
import { koreanBibleService } from "../services/korean-bible.service";

/**
 * Scripture at the pinned revision never changes, so browsers may keep it for a day. A draft is
 * staff-only and its text still changes, so nothing may keep it. A seeded translation is offered
 * to everyone but gains chapters as they are seeded, so browsers must check it each time (304 via
 * the ETag).
 */
function send(res: Response, body: unknown, cacheControl = "public, max-age=86400") {
  if (res.locals.draft === true) cacheControl = "private, no-store";
  else if (res.locals.seeded === true) cacheControl = "no-cache";
  return res.set("Cache-Control", cacheControl).json(body);
}

function numberParam(value: string) {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) {
    throw new ScriptureError(400, "Chapter and verse must be positive integers.");
  }
  return n;
}

/** Invalid canonical reference path segments are reference errors, so they return 404. */
function canonicalNumberParam(value: string) {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) {
    throw new ScriptureError(404, "Canonical reference not found.");
  }
  return n;
}

function sendScriptureError(res: Response, error: unknown) {
  if (error instanceof ScriptureError) return res.status(error.status).json({ message: error.message });
  return res.status(500).json({ message: "Unable to read or store scripture." });
}

async function voicedByVersion() {
  const counts = await getPrisma().voiceOver.groupBy({
    by: ["version"],
    where: { live: true, bookId: { in: canonicalBooks.map(book => book.id) } },
    _count: { _all: true },
  });
  return new Map(counts.map(row => [row.version, row._count._all]));
}

export function createBibleRouter(
  read = readChapter,
  progress = voicedByVersion,
  korean = koreanBibleService,
  canSeeDrafts: CanSeeDrafts = defaultCanSeeDrafts,
  seeded = readSeededOverride,
) {
  const router = express.Router();
  // The list grows when a translation is admitted: browsers check it each time (304 via the ETag).
  const catalogue = translations.map(publicTranslation);
  // Drafts follow the published list, and only staff are sent them.
  const withDrafts = [...catalogue, ...draftTranslations.map(publicTranslation)];
  router.get("/versions", handle(async (req: Request, res) => {
    const staff = draftTranslations.length > 0 && await canSeeDrafts(req);
    const list = staff ? withDrafts : catalogue;
    // A staff answer differs from a reader's, so no shared cache may keep it.
    const cacheControl = staff ? "private, no-cache" : "no-cache";
    if (req.query.includeProgress !== "true") return send(res, list, cacheControl);
    const counts = await progress();
    return send(res, list.map(version => ({ ...version, totalVerses, voicedVerses: counts.get(version.id) ?? 0 })), cacheControl);
  }));
  router.param("version", (req: Request, res: Response, next: NextFunction, value: string) => {
    const published = findTranslation(value);
    if (published) {
      if (isSeeded(published)) res.locals.seeded = true;
      return next();
    }
    const draft = findAnyTranslation(value);
    if (!draft || !isDraft(draft)) return void res.status(404).json({ message: "Version not found." });
    canSeeDrafts(req)
      .then(staff => {
        if (!staff) return void res.status(404).json({ message: "Version not found." });
        res.locals.draft = true;
        next();
      })
      .catch(next);
  });
  router.get("/:version/books", async (req, res) => {
    const translation = findAnyTranslation(req.params.version)!;
    if (translation.id !== koreanTranslation.id) {
      return send(res, translation.books.map(publicBook));
    }
    try {
      const sourceVerseCounts = await korean.sourceVerseCounts();
      return send(res, translation.books.map(book => {
        const sourceVerses = sourceVerseCounts[book.id];
        if (!Number.isSafeInteger(sourceVerses) || sourceVerses < 1) {
          throw new ScriptureError(503, "Provisioned Korean book catalogue is incomplete.");
        }
        return { ...publicBook(book), sourceVerses };
      }));
    } catch (error) {
      return sendScriptureError(res, error);
    }
  });

  async function passage(req: Request, res: Response) {
    try {
      const { version, book } = req.params;
      const chapter = numberParam(req.params.chapter);
      const verse = req.params.verse === undefined ? undefined : numberParam(req.params.verse);
      const entry = findAnyTranslationBook(version, book);
      if (!entry || chapter > entry.chapters) throw new ScriptureError(404, "Book or chapter not found.");

      const ref = { version, book, chapter };
      // An overridden translation's chapters change as chapters are seeded, so browsers check them each time.
      if (seededOverrideOf(version)) res.locals.seeded = true;
      // Our seeded text overrides the translation's own text wherever we have the chapter. `read`
      // does this itself; Korean is read from its provisioned source here, so it is checked here.
      const overridden = version === koreanTranslation.id ? await seeded(ref) : null;
      if (overridden === null && version === koreanTranslation.id) {
        const koreanChapter = await korean.chapter(book, chapter);
        if (verse === undefined) return send(res, { ...ref, ...koreanChapter });
        const found = koreanChapter.verses.find(item => item.verse === verse);
        if (!found) throw new ScriptureError(404, "Verse not found in Korean source numbering.");
        return send(res, { ...ref, referenceSystem: "source", sourceRevision: koreanChapter.sourceRevision, ...found });
      }
      const verses = overridden ?? await read(ref);
      if (verse === undefined) return send(res, { ...ref, verses });
      const found = verses.find(item => item.verse === verse);
      if (!found) throw new ScriptureError(404, "Verse not found.");
      return send(res, { ...ref, ...found });
    } catch (error) {
      return sendScriptureError(res, error);
    }
  }

  async function canonicalReference(req: Request, res: Response) {
    try {
      if (req.params.version !== koreanTranslation.id) {
        throw new ScriptureError(404, "Canonical Korean reference not found.");
      }
      const canonicalReference = {
        book: req.params.book,
        chapter: canonicalNumberParam(req.params.chapter),
        verse: canonicalNumberParam(req.params.verse),
      };
      const resolution = await korean.canonicalReference(canonicalReference);
      return send(res, {
        version: koreanTranslation.id,
        referenceSystem: "canonical",
        canonicalReference,
        ...resolution,
      });
    } catch (error) {
      return sendScriptureError(res, error);
    }
  }

  router.get("/:version/books/:book/chapters/:chapter", passage);
  router.get("/:version/books/:book/chapters/:chapter/verses/:verse", passage);
  router.get("/:version/canonical/:book/:chapter/:verse", canonicalReference);
  return router;
}
