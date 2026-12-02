import express, { Request, Response } from "express";
import { books, ScriptureError, translation } from "../models/bible.model";
import { readChapter } from "../services/bible.service";

function send(res: Response, body: unknown) {
  return res.set("Cache-Control", "public, max-age=86400").json(body);
}

function numberParam(value: string) {
  const n = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(n)) {
    throw new ScriptureError(400, "Chapter and verse must be positive integers.");
  }
  return n;
}

export function createBibleRouter(read = readChapter) {
  const router = express.Router();
  router.get("/versions", (_, res) => send(res, [translation]));
  router.param("version", (_, res, next, value) => {
    if (value === translation.id) return next();
    res.status(404).json({ message: "Version not found." });
  });
  router.get("/:version/books", (_, res) => send(res, books));

  async function passage(req: Request, res: Response) {
    try {
      const { version, book } = req.params;
      const chapter = numberParam(req.params.chapter);
      const verse = req.params.verse === undefined ? undefined : numberParam(req.params.verse);
      const entry = books.find(item => item.id === book);
      if (!entry || chapter > entry.chapters) throw new ScriptureError(404, "Book or chapter not found.");

      const ref = { version, book, chapter };
      const verses = await read(ref);
      if (verse === undefined) return send(res, { ...ref, verses });
      const found = verses.find(item => item.verse === verse);
      if (!found) throw new ScriptureError(404, "Verse not found.");
      return send(res, { ...ref, ...found });
    } catch (error) {
      if (error instanceof ScriptureError) return res.status(error.status).json({ message: error.message });
      return res.status(500).json({ message: "Unable to read or store scripture." });
    }
  }
  router.get("/:version/books/:book/chapters/:chapter", passage);
  router.get("/:version/books/:book/chapters/:chapter/verses/:verse", passage);
  return router;
}
