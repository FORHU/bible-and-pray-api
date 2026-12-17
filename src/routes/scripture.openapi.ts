/**
 * OpenAPI descriptions of the scripture routes; the routes themselves live in bible.route.ts.
 * swagger-jsdoc reads these comments from every file in this folder.
 *
 * These public scripture endpoints differ from the rest of the API in two ways the specification has to state, because a
 * client cannot guess either: they take no token, and they answer with bare JSON rather than the
 * `{message}` envelope every other route uses. That is why the mobile client reads them with
 * `envelope: false`.
 *
 * Existing translations come from a pinned, immutable revision of wldeh/bible-api and are cached
 * in `bible_chapters` on first read. Korean KRV is served from its separately provisioned pinned
 * source corpus. `/versions` is revalidated because its list grows when a translation is admitted.
 *
 * @openapi
 * components:
 *   schemas:
 *     Translation:
 *       type: object
 *       description: A translation as `/versions` lists it, without its book table.
 *       required: [id, name, abbreviation, language, languageCode, textDirection, attribution, offlineVoices]
 *       properties:
 *         id: { type: string, example: en-asv }
 *         name: { type: string, example: American Standard Version }
 *         abbreviation: { type: string, example: ASV }
 *         language: { type: string, example: English }
 *         languageCode: { type: string, example: en }
 *         textDirection: { type: string, enum: [ltr, rtl], description: "`rtl` for Arabic." }
 *         attribution: { type: string, description: The licence credit the app shows. }
 *         offlineVoices: { type: boolean, description: "Whether this translation's voice-overs can be downloaded for offline listening. Off until its rights check passes." }
 *     Book:
 *       type: object
 *       description: One of the 66 canonical books, named as this translation has it.
 *       required: [id, name, order, chapters, verses]
 *       properties:
 *         id: { type: string, example: psalms, description: Canonical id, the same in every translation. }
 *         name: { type: string, example: Psalms }
 *         order: { type: integer, minimum: 1, maximum: 66 }
 *         chapters: { type: integer, minimum: 1, description: Chapters this translation has. }
 *         verses: { type: integer, minimum: 1, description: Verses in the book (KJV numbering). }
 *         sourceVerses: { type: integer, minimum: 1, description: Present only for Korean KRV; counts native source rows. }
 *     Verse:
 *       type: object
 *       required: [verse, text]
 *       properties:
 *         verse: { type: integer, minimum: 1 }
 *         text: { type: string }
 *     Chapter:
 *       type: object
 *       required: [version, book, chapter, verses]
 *       properties:
 *         version: { type: string, example: en-asv }
 *         book: { type: string, example: psalms }
 *         chapter: { type: integer, minimum: 1 }
 *         verses: { type: array, items: { $ref: '#/components/schemas/Verse' } }
 *     Passage:
 *       type: object
 *       description: A single verse, with the reference it was asked for.
 *       required: [version, book, chapter, verse, text]
 *       properties:
 *         version: { type: string, example: en-asv }
 *         book: { type: string, example: psalms }
 *         chapter: { type: integer, minimum: 1 }
 *         verse: { type: integer, minimum: 1 }
 *         text: { type: string }
 *     CanonicalReference:
 *       type: object
 *       required: [book, chapter, verse]
 *       properties:
 *         book: { type: string, example: isaiah }
 *         chapter: { type: integer, minimum: 1 }
 *         verse: { type: integer, minimum: 1 }
 *     KoreanSourceVerse:
 *       type: object
 *       required: [verse, text, sourceReference, canonicalReferences]
 *       properties:
 *         verse: { type: integer, minimum: 1, description: Native KRV source verse number. }
 *         text: { type: string, description: Exact source text, unchanged. }
 *         sourceReference: { $ref: '#/components/schemas/CanonicalReference' }
 *         canonicalReferences:
 *           type: array
 *           items: { $ref: '#/components/schemas/CanonicalReference' }
 *     AbsenceNote:
 *       type: object
 *       required: [kind, text]
 *       properties:
 *         kind: { type: string, enum: [absence_note] }
 *         text: { type: string, example: 없음, description: Editorial absence note, never Scripture text. }
 *     KoreanChapter:
 *       type: object
 *       required: [version, book, chapter, referenceSystem, sourceRevision, verses, absenceNotes]
 *       properties:
 *         version: { type: string, enum: [kor-korean] }
 *         book: { type: string }
 *         chapter: { type: integer, minimum: 1 }
 *         referenceSystem: { type: string, enum: [source] }
 *         sourceRevision: { type: string, example: 68b2745a4373 }
 *         verses: { type: array, items: { $ref: '#/components/schemas/KoreanSourceVerse' } }
 *         absenceNotes:
 *           type: array
 *           items:
 *             type: object
 *             required: [canonicalReference, kind, text]
 *             properties:
 *               canonicalReference: { $ref: '#/components/schemas/CanonicalReference' }
 *               kind: { type: string, enum: [absence_note] }
 *               text: { type: string, example: 없음 }
 *     KoreanPassage:
 *       allOf:
 *         - { $ref: '#/components/schemas/Passage' }
 *         - type: object
 *           required: [referenceSystem, sourceRevision, sourceReference, canonicalReferences]
 *           properties:
 *             referenceSystem: { type: string, enum: [source] }
 *             sourceRevision: { type: string, example: 68b2745a4373 }
 *             sourceReference: { $ref: '#/components/schemas/CanonicalReference' }
 *             canonicalReferences:
 *               type: array
 *               items: { $ref: '#/components/schemas/CanonicalReference' }
 *     KoreanCanonicalSourceRow:
 *       type: object
 *       required: [sourceReference, canonicalReferences, text]
 *       properties:
 *         sourceReference: { $ref: '#/components/schemas/CanonicalReference' }
 *         canonicalReferences:
 *           type: array
 *           items: { $ref: '#/components/schemas/CanonicalReference' }
 *         text: { type: string, description: Exact Korean source text, unchanged. }
 *     KoreanCanonicalResolution:
 *       type: object
 *       required: [version, referenceSystem, canonicalReference, resolution, sourceRows]
 *       properties:
 *         version: { type: string, enum: [kor-korean] }
 *         referenceSystem: { type: string, enum: [canonical] }
 *         canonicalReference: { $ref: '#/components/schemas/CanonicalReference' }
 *         resolution: { type: string, enum: [mapped, absent] }
 *         sourceRows:
 *           type: array
 *           items: { $ref: '#/components/schemas/KoreanCanonicalSourceRow' }
 *         absenceNote: { $ref: '#/components/schemas/AbsenceNote' }
 *     ScriptureError:
 *       type: object
 *       description: "A scripture error: `message` only, never the `code` the rule-based routes send."
 *       required: [message]
 *       properties:
 *         message: { type: string, example: Book or chapter not found. }
 *
 * /v1/bible/versions:
 *   get:
 *     tags: [Scripture]
 *     summary: List the supported translations
 *     description: No token required. Answers a bare JSON array, not `{message}`.
 *     parameters:
 *       - { in: query, name: includeProgress, description: Include totalVerses and voicedVerses for each translation., schema: { type: boolean, default: false } }
 *     responses:
 *       200:
 *         description: Every translation, the default first.
 *         headers:
 *           Cache-Control: { schema: { type: string }, description: "`no-cache`: revalidate against the ETag." }
 *           ETag: { schema: { type: string }, description: Validator for a conditional GET. }
 *         content: { application/json: { schema: { type: array, items: { $ref: '#/components/schemas/Translation' } } } }
 *       304: { description: The list has not changed. }
 *       429: { description: Request limit exceeded (production only). }
 *
 * /v1/bible/{version}/books:
 *   get:
 *     tags: [Scripture]
 *     summary: List the 66 books in reading order
 *     description: No token required. Answers a bare JSON array, not `{message}`.
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, example: en-asv } }
 *     responses:
 *       200:
 *         description: The books of this translation, in canonical order.
 *         headers:
 *           Cache-Control: { schema: { type: string }, description: "`public, max-age=86400`." }
 *           ETag: { schema: { type: string }, description: Validator for a conditional GET. }
 *         content: { application/json: { schema: { type: array, items: { $ref: '#/components/schemas/Book' } } } }
 *       304: { description: The book list has not changed. }
 *       404: { description: "Unknown translation.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       503: { description: "The provisioned Korean source is unavailable or invalid.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       429: { description: Request limit exceeded (production only). }
 *
 * /v1/bible/{version}/books/{book}/chapters/{chapter}:
 *   get:
 *     tags: [Scripture]
 *     summary: Read a chapter
 *     description: No token required. Answers bare JSON, not `{message}`. Existing translations are cached in `bible_chapters`; Korean KRV reads its provisioned source records.
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, example: en-asv } }
 *       - { in: path, name: book, required: true, schema: { type: string, example: psalms } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1, example: 23 } }
 *     responses:
 *       200:
 *         description: The chapter's verses, in verse order.
 *         headers:
 *           Cache-Control: { schema: { type: string }, description: "`public, max-age=86400`." }
 *           ETag: { schema: { type: string }, description: Validator for a conditional GET. }
 *         content:
 *           application/json:
 *             schema:
 *               anyOf:
 *                 - { $ref: '#/components/schemas/Chapter' }
 *                 - { $ref: '#/components/schemas/KoreanChapter' }
 *       304: { description: The chapter has not changed. }
 *       400: { description: "Chapter and verse must be positive integers.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       404: { description: "Unknown translation, unknown book, or a chapter the book does not have.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       429: { description: Request limit exceeded (production only). }
 *       500: { description: "Unable to read or store scripture.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       502: { description: "The scripture provider is unavailable or sent an invalid chapter.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       504: { description: "The scripture provider timed out.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       503: { description: "The provisioned Korean source is unavailable or invalid.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *
 * /v1/bible/{version}/books/{book}/chapters/{chapter}/verses/{verse}:
 *   get:
 *     tags: [Scripture]
 *     summary: Read a single verse
 *     description: No token required. Answers bare JSON, not `{message}`. Reads the chapter, then picks the verse.
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, example: en-asv } }
 *       - { in: path, name: book, required: true, schema: { type: string, example: psalms } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1, example: 23 } }
 *       - { in: path, name: verse, required: true, schema: { type: integer, minimum: 1, example: 1 } }
 *     responses:
 *       200:
 *         description: The verse and its reference.
 *         headers:
 *           Cache-Control: { schema: { type: string }, description: "`public, max-age=86400`." }
 *           ETag: { schema: { type: string }, description: Validator for a conditional GET. }
 *         content:
 *           application/json:
 *             schema:
 *               anyOf:
 *                 - { $ref: '#/components/schemas/Passage' }
 *                 - { $ref: '#/components/schemas/KoreanPassage' }
 *       304: { description: The verse has not changed. }
 *       400: { description: "Chapter and verse must be positive integers.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       404: { description: "Unknown translation or book, a chapter the book does not have, or a verse the chapter does not have.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       429: { description: Request limit exceeded (production only). }
 *       500: { description: "Unable to read or store scripture.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       502: { description: "The scripture provider is unavailable or sent an invalid chapter.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       504: { description: "The scripture provider timed out.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       503: { description: "The provisioned Korean source is unavailable or invalid.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *
 * /v1/bible/{version}/canonical/{book}/{chapter}/{verse}:
 *   get:
 *     tags: [Scripture]
 *     summary: Resolve a canonical reference in Korean KRV
 *     description: "For `kor-korean`, returns every mapped native KRV source row. A valid absent reference returns 200 with `resolution: absent` and an empty `sourceRows`; Luke 23:17 also includes a separate `absenceNote`."
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, enum: [kor-korean] } }
 *       - { in: path, name: book, required: true, schema: { type: string, example: isaiah, description: Canonical BibleNPrayer book id. } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1 } }
 *       - { in: path, name: verse, required: true, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200:
 *         description: A mapped reference, or an intentional KRV absence.
 *         headers:
 *           Cache-Control: { schema: { type: string }, description: "`public, max-age=86400`." }
 *           ETag: { schema: { type: string }, description: Validator for a conditional GET. }
 *         content: { application/json: { schema: { $ref: '#/components/schemas/KoreanCanonicalResolution' } } }
 *       304: { description: The resolution has not changed. }
 *       404: { description: "Unknown translation or invalid canonical reference.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 *       429: { description: Request limit exceeded (production only). }
 *       503: { description: "The provisioned Korean source is unavailable or invalid.", content: { application/json: { schema: { $ref: '#/components/schemas/ScriptureError' } } } }
 */

// A real exported value, not `export {}`: TypeScript erases `export {}` completely, and the block
// above is its leading comment, so both vanish from dist/ and the compiled build serves an
// incomplete specification. test/scripture-docs.spec.ts pins the compiled path count, so reverting
// this will fail the suite rather than fail silently.
export const scriptureOpenApiDocumented = true;
