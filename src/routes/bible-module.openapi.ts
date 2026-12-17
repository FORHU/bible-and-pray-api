/**
 * OpenAPI descriptions of the Bible module (voice-overs, reading, moderation, store, payments). The
 * routes themselves live in voice-over.route.ts, reading.route.ts, admin.route.ts, store.route.ts and
 * payments.route.ts;
 * swagger-jsdoc reads these comments from every file in this folder.
 *
 * @openapi
 * components:
 *   schemas:
 *     RuleError:
 *       type: object
 *       description: A broken business rule. `message` is written to be shown to the user.
 *       properties:
 *         message: { type: string, example: "You have already contributed a voice-over for this book." }
 *         code: { type: string, example: book_limit }
 *     VoiceOver:
 *       type: object
 *       properties:
 *         id: { type: string, format: uuid }
 *         version: { type: string, example: en-asv }
 *         book: { type: string, example: genesis }
 *         chapter: { type: integer }
 *         verse: { type: integer }
 *         status: { type: string, enum: [active, flagged, under_review, approved, removed] }
 *         durationMs: { type: integer }
 *         createdAt: { type: string, format: date-time }
 *         audioUrl: { type: string, example: /v1/voice-overs/0b6c…/audio, description: Relative to /api. }
 *         contributor: { type: object, properties: { id: { type: string }, name: { type: string } } }
 *         mine: { type: boolean }
 *         reportedByMe: { type: boolean }
 *     Purchase:
 *       type: object
 *       properties:
 *         id: { type: string, format: uuid }
 *         bookId: { type: string }
 *         amountCents: { type: integer }
 *         currency: { type: string, example: USD }
 *         status: { type: string, enum: [pending, completed, failed, cancelled, refunded, refund_required] }
 *         provider: { type: string, example: sandbox }
 *         createdAt: { type: string, format: date-time }
 *         completedAt: { type: string, format: date-time, nullable: true }
 *
 * /v1/bible/{version}/progress:
 *   get:
 *     tags: [Voice-overs]
 *     summary: Voiced verses in a translation, overall and per book
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, example: en-asv } }
 *     responses:
 *       200: { description: "{ version, totalVerses, voicedVerses, books: [{ id, verses, voiced }] }" }
 *       404: { description: Unknown translation. }
 *
 * /v1/bible/{version}/books/{book}/chapters/{chapter}/voice-overs:
 *   get:
 *     tags: [Voice-overs]
 *     summary: The live voice-overs of a chapter
 *     description: Public. With a bearer token, `mine` and `reportedByMe` are filled in for that user.
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string } }
 *       - { in: path, name: book, required: true, schema: { type: string } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200:
 *         description: Voice-overs in verse order.
 *         content: { application/json: { schema: { type: object, properties: { message: { type: array, items: { $ref: '#/components/schemas/VoiceOver' } } } } } }
 *       401: { description: A token was sent but is invalid or expired. }
 *
 * /v1/bible/{version}/books/{book}/chapters/{chapter}/verses/{verse}/voice-over:
 *   post:
 *     tags: [Voice-overs]
 *     summary: Contribute the voice-over of a verse
 *     description: >
 *       The body is the recording itself (`audio/wav` or `audio/mp4`), at most 30 seconds and 6 MB by
 *       default. Its format and length are read from the file. First come, first served: one voice-over
 *       per verse and one per user per book (66 in all), enforced by database constraints.
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         audio/wav: { schema: { type: string, format: binary } }
 *         audio/mp4: { schema: { type: string, format: binary } }
 *     responses:
 *       201: { description: Stored. }
 *       400: { description: "Not a valid recording (invalid_audio), too short or too long.", content: { application/json: { schema: { $ref: '#/components/schemas/RuleError' } } } }
 *       401: { description: Not signed in. }
 *       404: { description: No such verse in this translation. }
 *       409: { description: "verse_taken: someone else voiced it first. book_limit: you already voiced a verse in this book.", content: { application/json: { schema: { $ref: '#/components/schemas/RuleError' } } } }
 *       413: { description: The file is too large. }
 *
 * /v1/bible/{version}/reading:
 *   get:
 *     tags: [Reading]
 *     summary: The chapters you marked as read in a translation, by book
 *     description: Reading is your own progress and is separate from voice-overs. A book's progress is its chapters read of its chapters.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string, example: en-asv } }
 *     responses:
 *       200: { description: "{ version, books: [{ id, chapters: [1, 2, …] }] } (books with at least one chapter read, in Bible order)" }
 *       401: { description: Not signed in. }
 *       404: { description: Unknown translation. }
 *
 * /v1/bible/{version}/books/{book}/chapters/{chapter}/read:
 *   put:
 *     tags: [Reading]
 *     summary: Mark a chapter as read
 *     description: Idempotent. Answers the book's read chapters.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string } }
 *       - { in: path, name: book, required: true, schema: { type: string } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200: { description: "{ id, chapters: [1, 2, …] }" }
 *       400: { description: The chapter is not a positive whole number. }
 *       401: { description: Not signed in. }
 *       404: { description: The translation has no such book or chapter. }
 *   delete:
 *     tags: [Reading]
 *     summary: Unmark a chapter
 *     description: Unmarking a chapter that was not read is fine. Answers the book's read chapters.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: version, required: true, schema: { type: string } }
 *       - { in: path, name: book, required: true, schema: { type: string } }
 *       - { in: path, name: chapter, required: true, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200: { description: "{ id, chapters: [1, 2, …] }" }
 *       401: { description: Not signed in. }
 *       404: { description: The translation has no such book or chapter. }
 *
 * /v1/voice-overs/mine:
 *   get:
 *     tags: [Voice-overs]
 *     summary: Your voice-overs and how many of the 66 you have used
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "{ limit: 66, used, items: VoiceOver[] } (removed ones included, with their status)" }
 *
 * /v1/voice-overs/{id}/audio:
 *   get:
 *     tags: [Voice-overs]
 *     summary: Stream a voice-over (supports Range)
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *       - in: query
 *         name: variant
 *         description: offline for the compressed copy (AAC 32 kbps) used by offline voice downloads.
 *         schema: { type: string, enum: [original, offline], default: original }
 *     responses:
 *       200: { description: The recording. }
 *       206: { description: Part of the recording. }
 *       307: { description: Stored in S3; redirects to a signed link valid for 5 minutes. }
 *       404: { description: "No such voice-over, or it was removed. For variant=offline also: not in offline packs (flagged, rights switch off) or its copy is not made yet." }
 *
 * /v1/voice-overs/{id}/reports:
 *   post:
 *     tags: [Voice-overs]
 *     summary: Report a voice-over (once per user)
 *     description: A voice-over with six reports from different listeners is flagged for moderators; it stays playable.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason: { type: string, enum: [profanity, unclear, wrong_verse, inappropriate, other] }
 *               description: { type: string, maxLength: 500, description: Kept for "other" only. }
 *     responses:
 *       201: { description: "{ reportCount, status }" }
 *       403: { description: Your own voice-over (own_voice_over). }
 *       404: { description: No such voice-over, or it was removed. }
 *       409: { description: You already reported it (already_reported). }
 *
 * /v1/admin/voice-overs:
 *   get:
 *     tags: [Moderation]
 *     summary: The moderation queue (moderators and admins)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: scope, schema: { type: string, enum: [review, reported], default: review } }
 *     responses:
 *       200: { description: "{ stats: { awaitingReview, totalReports, removedThisWeek }, items: [...with reasons tally and notes] }" }
 *       403: { description: Not staff. }
 *
 * /v1/admin/voice-overs/{id}:
 *   get:
 *     tags: [Moderation]
 *     summary: One voice-over with every report and decision
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Detail. }
 *
 * /v1/admin/voice-overs/{id}/decision:
 *   post:
 *     tags: [Moderation]
 *     summary: Review, approve or remove a voice-over
 *     description: Remove hides it and opens its verse (and the reader's book) again. Every decision is logged.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action: { type: string, enum: [review, approve, remove] }
 *               note: { type: string, maxLength: 500 }
 *     responses:
 *       200: { description: "{ status }" }
 *       409: { description: Not possible from the current status (invalid_transition). }
 *
 * /v1/admin/store/books/{bookId}/price:
 *   put:
 *     tags: [Store]
 *     summary: Set a book's price (admins)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: bookId, required: true, schema: { type: string, example: psalms } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [amountCents, currency]
 *             properties:
 *               amountCents: { type: integer, minimum: 0 }
 *               currency: { type: string, example: USD }
 *               active: { type: boolean, default: true }
 *     responses:
 *       200: { description: Saved. Purchases already started keep their price. }
 *
 * /v1/store/books:
 *   get:
 *     tags: [Store]
 *     summary: Every book with its price and whether you own it
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "[{ bookId, name, amountCents, currency, forSale, owned, pendingPurchaseId }]" }
 *
 * /v1/store/entitlements:
 *   get:
 *     tags: [Store]
 *     summary: The books you own (restore on a new device)
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: "[{ bookId, purchaseId, grantedAt }]" }
 *
 * /v1/store/books/{bookId}/purchases:
 *   post:
 *     tags: [Store]
 *     summary: Start buying a book
 *     description: The price comes from the server. Returns the purchase already in progress if there is one.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: bookId, required: true, schema: { type: string } }
 *     responses:
 *       201: { description: "{ purchase: Purchase, checkout: { provider, paymentId, ... } }" }
 *       409: { description: "already_owned (download it instead) or not_for_sale.", content: { application/json: { schema: { $ref: '#/components/schemas/RuleError' } } } }
 *       503: { description: No payment provider is configured (payments_unavailable). }
 *
 * /v1/store/purchases/{id}:
 *   get:
 *     tags: [Store]
 *     summary: One of your purchases
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { content: { application/json: { schema: { type: object, properties: { message: { $ref: '#/components/schemas/Purchase' } } } } }, description: The purchase. }
 *       404: { description: Not found (or not yours). }
 *
 * /v1/store/purchases/{id}/confirm:
 *   post:
 *     tags: [Store]
 *     summary: Check the payment with the provider and settle the purchase
 *     description: Ownership is granted only when the provider confirms, server to server.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { proof: { type: string, description: Store receipt or purchase token, for in-app purchase. } } }
 *     responses:
 *       200: { description: The purchase as it now stands. }
 *
 * /v1/store/books/{bookId}/download:
 *   get:
 *     tags: [Store]
 *     summary: Download an owned book for offline reading (free, as often as you like)
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: bookId, required: true, schema: { type: string } }
 *       - { in: query, name: version, schema: { type: string, default: en-asv } }
 *     responses:
 *       200: { description: "{ format: biblenprayer.book.v1, translation, book, chapters: [{ chapter, verses }], generatedAt }" }
 *       403: { description: You do not own this book (not_owned). }
 *
 * /v1/store/books/{bookId}/voices:
 *   get:
 *     tags: [Store]
 *     summary: List an owned book's voice-overs for offline listening
 *     description: >
 *       The manifest of the book's offline voice files: live recordings that are active or approved
 *       and whose compressed copy (AAC 32 kbps, M4A) is ready. Download each file from its audioUrl
 *       (the public audio route with variant=offline) and check it against sha256. Only for
 *       translations whose offline voices rights were signed off; every fetch is logged. Send the
 *       last ETag in If-None-Match to get 304 when nothing changed. Limited to 120 a reader an hour.
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: bookId, required: true, schema: { type: string } }
 *       - { in: query, name: version, schema: { type: string, default: en-asv } }
 *     responses:
 *       200: { description: "{ format: biblenprayer.voices.v1, translation, book, revision, totalBytes, pending, items: [{ id, chapter, verse, durationMs, sizeBytes, sha256, mimeType, contributorName, audioUrl }] }" }
 *       304: { description: Unchanged since the ETag sent. }
 *       403: { description: You do not own this book (not_owned). }
 *       409: { description: "Offline voices are not available for this translation yet (offline_voices_unavailable)." }
 *       429: { description: Too many manifest requests (rate_limited). }
 *
 * /v1/payments/webhooks/{provider}:
 *   post:
 *     tags: [Payments]
 *     summary: Payment provider notifications
 *     description: Authenticated by the provider's signature. Repeated events are recorded once and change nothing.
 *     parameters:
 *       - { in: path, name: provider, required: true, schema: { type: string, example: sandbox } }
 *     responses:
 *       200: { description: "{ processed: boolean }" }
 *       400: { description: Invalid signature. }
 *
 * /v1/payments/sandbox/payments/{paymentId}/{outcome}:
 *   post:
 *     tags: [Payments]
 *     summary: "Development only: pay, decline or cancel a sandbox payment"
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: paymentId, required: true, schema: { type: string } }
 *       - { in: path, name: outcome, required: true, schema: { type: string, enum: [succeeded, failed, cancelled] } }
 *     responses:
 *       200: { description: "{ status }" }
 *       404: { description: Sandbox not enabled, or not your payment. }
 */

// A real exported value, not `export {}`: TypeScript erases `export {}` completely, and the block
// above is its leading comment, so both vanish from dist/ and the compiled build serves an
// incomplete specification (this dropped all 20 Bible-module paths). test/scripture-docs.spec.ts
// pins the compiled path count, so reverting this will fail the suite rather than fail silently.
export const bibleModuleOpenApiDocumented = true;
