import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const listing = JSON.parse(readFileSync("paseo-plugin.json", "utf8"));
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

test("English and Simplified Chinese listings ship their overviews and screenshots", () => {
  assert.equal(pkg.description, listing.description);
  assert.ok(pkg.files.includes("assets/"));
  for (const locale of ["en", "zh-CN"]) {
    const en = locale === "en";
    const entry = en ? listing : listing.translations[locale];
    const overview = readFileSync(
      en ? "OVERVIEW.md" : "OVERVIEW.zh-CN.md",
      "utf8",
    );
    assert.ok(entry.name.trim() && entry.description.trim() && overview.trim());
    assert.doesNotMatch(overview, /paseo plugin add|npm i/i);
    assert.equal(/\p{Script=Han}/u.test(overview), !en);
    assert.equal(/\p{Script=Han}/u.test(entry.description), !en);
    assert.ok(entry.media.length > 0);
    for (const file of entry.media) {
      assert.match(file, /^assets\/[\w-]+\.png$/);
      assert.ok(file.endsWith(`-${locale}.png`), file);
      const image = readFileSync(file);
      assert.equal(
        image.subarray(0, 8).toString("hex"),
        "89504e470d0a1a0a",
        file,
      );
    }
  }
});
