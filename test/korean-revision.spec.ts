import { expect } from "chai";
import { describe, it } from "mocha";
import { revision, translationRevision, translations } from "../src/models/bible.model";
import { KOREAN_SOURCE_COMMIT } from "../src/scripts/admission/korean-import";

describe("translation cache revisions", () => {
  it("preserves the original provider revision for the existing eight translations", () => {
    const existing = translations.filter(translation => translation.id !== "kor-korean");
    expect(existing.map(translation => translation.id)).to.deep.equal([
      "en-asv", "arb-kehm", "ny-tccl", "cs-bkr", "ee-oal", "de-tkw", "sr-Latn-srp1865", "es-bes",
    ]);
    for (const translation of existing) expect(translationRevision(translation.id)).to.equal(revision);
    expect(translationRevision("kor-korean")).to.equal(KOREAN_SOURCE_COMMIT);
    expect(translationRevision("unregistered-version")).to.equal(revision);
  });
});
