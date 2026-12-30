# English OAT (`en-oat`) Baseline Translation Rules

> **Status:** Official Project Draft baseline (approved December 29, 2026). Pending human, native-English, and theological review. Not yet approved for public release without review.

## 1. Track Identity & Isolation
- **Translation ID:** `en-oat`
- **Display name:** `Bible: OAT`
- **Abbreviation:** `OAT`
- **Language:** `English` (`en`, `ltr`)
- **Storage path:** `prisma/seed/oat/<book>/<chapter>.en-oat.json` (never inside `prisma/seed/bible/`).
- **Fallback:** None. Untranslated chapters return an explicit HTTP `404` (`"This chapter is not translated yet."`) rather than substituting `en-asv` or `en-draft`.
- **Legacy preservation:** `en-asv` and `en-draft` remain untouched.

## 2. Authoritative Source Texts
- **Old Testament (39 books):** Westminster Leningrad Codex (WLC) v4.20 (public domain) via `openscriptures/morphhb @ db6c5c9b46b8f39346f10915ddb1a70dcd429901` (OSHB morphology CC BY 4.0). Follow the Masoretic *qere* reading where *ketiv/qere* differs, noting significant variants in review notes.
- **New Testament (27 books):** Greek Nestle 1904 (public domain) via `biblicalhumanities/Nestle1904 @ 713f28a3b7d4d66132f5aa809fa223fe79762e5d` (XML markup CC BY-SA 4.0).
- **No silent borrowing:** Translate directly from the pinned Hebrew/Aramaic and Greek source texts. Never copy `en-asv`, `en-draft`, or other English translations.

## 3. Translation Philosophy
- **Source-faithful natural modern English:** Render the meaning, grammar, emphasis, and rhetorical tone of the source faithfully in clear, readable, dignified contemporary English (avoid archaic `"thee/thou/eth"` forms).
- **Formal clarity without woodenness:** Preserve concrete metaphors, key theological terms, parallelism, and discourse markers where natural in English; unpack idioms only when literal wording would obscure the meaning.
- **No doctrinal harmonization or glossing:** Do not add theological commentary, explanatory brackets, or harmonizations absent from the source text.

## 4. Divine Names, Terminology & Proper Nouns
- **Tetragrammaton (`יהוה`):** Render as `the LORD` (or `LORD` in direct address/compound titles such as `LORD God`, `Sovereign LORD`). Wait — use consistent capitalization `LORD` across the OT, and `Lord` for `אֲדֹנָי` / `κύριος` (unless quoting an OT YHWH text where `LORD` clarifies).
- **`אֱלֹהִים` / `θεός`:** `God` (or `gods` when referring to idols/nations' deities).
- **`אֵל עֶלְיוֹן`:** `God Most High`.
- **`רוּחַ אֱלֹהִים` / `πνεῦμα ἅγιον`:** `Spirit of God` / `Holy Spirit` (lowercase `spirit` for human spirit/wind/breath).
- **Key terms (keep consistent):** `hesed` → `steadfast love` (or `covenant faithfulness` where context strongly favors loyalty); `mishpat` → `justice`; `tsedaqah` → `righteousness`; `berit` → `covenant`; `shabbat` → `Sabbath`; `shalom` → `peace` (or `well-being` in greetings/physical contexts); `sheol` → `Sheol`.
- **Proper names:** Standard widely recognized English biblical forms (e.g., `Moses`, `David`, `Jerusalem`, `Judah`, `Israel`, `Jesus`, `Peter`, `Paul`), consistent across OT and NT.

## 5. Verse Numbering & Formatting
- **Canonical versification:** Align chapter and verse numbers to the repository's canonical 66-book / 1,189-chapter English/KJV structure (`canonicalBooks`), documenting any versification shifts (e.g., Hebrew psalm superscriptions or chapter-boundary splits) in batch commit messages.
- **Plain UTF-8 NFC text:** No HTML, XML, markdown, footnotes, strong's tags, or leading/trailing whitespace. Single spaces only.
- **Quotation marks:** Standard straight double quotes `"` for direct speech, single quotes `'` for nested quotes (consistent with clean JSON seed formatting).
- **Verse omission rule:** Only omit NT verses genuinely absent from Nestle 1904 when permitted by the repository's `bible-seed.ts` validator. Never leave empty or placeholder verses.

## 6. Ambiguity & Review
- Choose the best grammatically supported reading in the text itself; never insert editorial brackets or parenthetical commentary into verse text.
- Record notable translation choices, *ketiv/qere* notes, or textual/versification shifts in batch commit/PR review notes for native-English and theological reviewers.
- Update `revision` in `src/models/translations/en-oat.ts` to match `seedRevision(...)` after every verified batch.
