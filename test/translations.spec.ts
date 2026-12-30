import { expect } from "chai";
import { describe, it } from "mocha";
import { canonicalBooks, publicTranslation, translations } from "../src/models/bible.model";
import { BookRow, defineTranslation } from "../src/models/translations/define";

describe("Translation files", () => {
  for (const translation of translations) {
    describe(translation.id, () => {
      it("has the 66 canonical books in order, each with its own folder, a name and chapters", () => {
        expect(translation.books.map(book => book.id)).to.deep.equal(canonicalBooks.map(book => book.id));
        expect(new Set(translation.books.map(book => book.folder)).size).to.equal(canonicalBooks.length);
        for (const book of translation.books) {
          expect(book.name.trim(), book.id).to.not.equal("");
          expect(book.chapters, book.id).to.be.greaterThan(0);
        }
      });

      it("says which way its text runs and credits its source", () => {
        expect(["ltr", "rtl"]).to.include(translation.textDirection);
        if (translation.source === "seeded") {
          if (translation.id.endsWith("-oat")) {
            // Standalone OAT edition: no silent fallback, attributed directly to WLC/source pin.
            expect(translation.attribution).to.contain("Seeded from prisma/seed/oat");
            expect(translation.attribution).to.contain("openscriptures/morphhb");
            expect(translation.fallback).to.equal(undefined);
          } else {
            // Our own text, plus a credit for the translation its untranslated chapters show.
            expect(translation.attribution).to.contain("Seeded from prisma/seed/bible");
            expect(translation.attribution).to.contain(translation.fallback === "kor-korean" ? "seven1m/open-bibles" : "wldeh/bible-api");
          }
        } else if (translation.id === "kor-korean") {
          expect(translation.attribution).to.contain("seven1m/open-bibles");
          expect(translation.attribution).to.contain("68b2745a4373");
        } else {
          expect(translation.attribution).to.contain("wldeh/bible-api");
        }
        expect(publicTranslation(translation)).to.include({ textDirection: translation.textDirection });
      });

      it("keeps its repairs to the provider's copy to itself", () => {
        expect(publicTranslation(translation)).to.not.have.any.keys("books", "letters", "merged");
      });
    });
  }

  it("refuses a book table that is not the 66 canonical books in order", () => {
    const meta = {
      id: "xx-test",
      name: "Test",
      abbreviation: "T",
      language: "Test",
      languageCode: "xx",
      textDirection: "ltr" as const,
      attribution: "Test. Source: wldeh/bible-api.",
    };
    const rows = canonicalBooks.map((book): BookRow => [book.id, book.id, book.name, book.chapters]);
    expect(() => defineTranslation(meta, rows.slice(1))).to.throw("expected 66 books, got 65");
    expect(() => defineTranslation(meta, [rows[1], rows[0], ...rows.slice(2)])).to.throw("book 1 is exodus, expected genesis");
    expect(defineTranslation(meta, rows).books[0]).to.deep.equal({ ...canonicalBooks[0], folder: "genesis" });
  });
});
