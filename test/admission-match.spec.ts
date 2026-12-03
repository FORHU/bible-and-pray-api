import { expect } from "chai";
import { describe, it } from "mocha";
import { distance, matchFolders, Shape } from "../src/scripts/admission/match";

const canon = new Map<string, Shape>([
  ["obadiah", [21]],
  ["philemon", [25]],
  ["jude", [25]],
  ["2john", [13]],
  ["3john", [14]],
  ["ruth", [22, 23, 18, 22]],
]);

describe("matchFolders", () => {
  it("measures shapes by missing chapters first, then by verses", () => {
    expect(distance([22, 23, 18, 22], [22, 23, 18, 22])).to.equal(0);
    expect(distance([15], [14])).to.equal(1);
    expect(distance([20, 32, 21], [20, 27, 5, 21])).to.equal(100 + 0 + 5 + 16);
  });

  it("matches each folder to the book of the same shape, allowing small differences", () => {
    const result = matchFolders(new Map([["abdías", [21]], ["2juan", [13]], ["3juan", [15]], ["rut", [22, 23, 18, 22]]]), canon);
    expect([...result.matched]).to.deep.equal([["obadiah", "abdías"], ["2john", "2juan"], ["3john", "3juan"], ["ruth", "rut"]]);
    expect(result.ambiguous).to.deep.equal([]);
    expect(result.missing).to.deep.equal(["philemon", "jude"]);
  });

  it("leaves books of the same shape to be mapped by hand", () => {
    const folders = new Map<string, Shape>([["filemón", [25]], ["judas", [25]]]);
    expect(matchFolders(folders, canon).ambiguous).to.deep.equal([
      { folder: "filemón", candidates: ["philemon", "jude"] },
      { folder: "judas", candidates: ["philemon", "jude"] },
    ]);

    // The hand-made entry may be in another Unicode normalization than the provider's folder.
    const mapped = matchFolders(folders, canon, { "filemón": "philemon", judas: "jude" });
    expect(mapped.ambiguous).to.deep.equal([]);
    expect(mapped.matched.get("philemon")).to.equal("filemón");
    expect(mapped.matched.get("jude")).to.equal("judas");
  });

  it("flags two folders that pick the same book", () => {
    // German Joel has four chapters (Hebrew division), the shape of Ruth.
    const result = matchFolders(new Map([["ruth", [22, 23, 18, 22]], ["joel", [20, 27, 5, 21]]]), canon);
    expect(result.ambiguous).to.deep.equal([
      { folder: "ruth", candidates: ["ruth"] },
      { folder: "joel", candidates: ["ruth"] },
    ]);
    expect(result.matched.has("ruth")).to.equal(false);
  });

  it("refuses a hand-made entry for a folder or book that does not exist", () => {
    const folders = new Map<string, Shape>([["judas", [25]]]);
    expect(() => matchFolders(folders, canon, { judás: "jude" })).to.throw("Hand-mapped folder judás does not exist");
    expect(() => matchFolders(folders, canon, { judas: "judas" })).to.throw("Hand-mapped book judas is not a canonical book");
  });
});
