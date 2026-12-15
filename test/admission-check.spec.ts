import { expect } from "chai";
import { describe, it } from "mocha";
import { checkChapter } from "../src/scripts/admission/check";

const row = (verse: unknown, text: string, extra: object = {}) => ({ book: "1 Juan", chapter: "1", verse, text, ...extra });

describe("checkChapter", () => {
  it("passes a clean chapter and reports verses the text leaves out", () => {
    const result = checkChapter("1juan", 1, [row("1", "Lo que era desde el principio"), row("2", "la vida fue manifestada"), row("4", "Estas cosas")]);
    expect(result).to.deep.equal({ problems: [], gaps: [3], verses: 3 });
  });

  it("finds merged verses, repeats, empty verses and rows of another book", () => {
    const result = checkChapter("1juan", 1, [
      row("1", "Lo que era"),
      row("2-3", "merged"),
      row("1", "again"),
      row("4", "  "),
      row("5", "text", { book: "2 Juan" }),
    ]);
    expect(result.problems).to.deep.equal([
      "1juan 1:2-3: verse number is not a whole number",
      "1juan 1:1: repeated",
      "1juan 1:4: empty",
      "1juan 1:5: belongs to book 2 Juan",
    ]);
  });

  it("finds a row of another chapter and an empty chapter", () => {
    expect(checkChapter("1juan", 2, [row("1", "Hijitos míos")]).problems).to.deep.equal(["1juan 2:1: belongs to chapter 1"]);
    expect(checkChapter("1juan", 1, []).problems).to.deep.equal(["1juan 1: no verses"]);
  });

  it("admits clean Korean text and reports U+FFFD at its exact Bible reference", () => {
    expect(checkChapter("genesis", 1, [row("1", "태초에 하나님이 천지를 창조하시니라", { book: "Genesis" })]).problems).to.deep.equal([]);
    expect(checkChapter("genesis", 1, [row("2", "하나님이 \uFFFD을 보시기에 좋았더라", { book: "Genesis" })]).problems)
      .to.deep.equal(["genesis 1:2: contains Unicode replacement character U+FFFD"]);
  });

  it("finds a translator note glued into a verse, but not a reference after a space", () => {
    const glued = checkChapter("1wakorintho", 1, [
      { book: "1 Wakorintho", chapter: "1", verse: "12", text: "mwingine, “Mimi ni wa Kefa,”1:12 Yaani Petro. na mwingine" },
    ]);
    expect(glued.problems).to.have.length(1);
    expect(glued.problems[0]).to.match(/^1wakorintho 1:12: translator note glued into the verse: /);

    expect(checkChapter("1juan", 1, [row("1", "como está escrito en Juan 1:1 y más")]).problems).to.deep.equal([]);
  });

  it("sees a glued note through the invisible direction marks right-to-left texts carry", () => {
    // Kurdish Genesis 1:6 as the provider has it: a right-to-left mark (U+200F) inside "1:6".
    const text = "خودا فەرمووی: «با بۆشاییەک1\u200F:6 بۆشاییەک: بۆشاییەکی لێککشاوە.\u200F لەنێوان ئاوەکاندا ببێت»";
    const result = checkChapter("پەیدابوون", 1, [{ book: "پەیدابوون", chapter: "1", verse: "6", text }]);
    expect(result.problems).to.have.length(1);
    expect(result.problems[0]).to.match(/translator note glued into the verse/);
  });
});
