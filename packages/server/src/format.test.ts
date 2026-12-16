import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isDesignFolder, upgradeFolder } from "./format";

const tmp = () => mkdtempSync(join(tmpdir(), "forma-format-"));
const oldDesign = (dir: string) => {
  mkdirSync(join(dir, "frames"), { recursive: true });
  writeFileSync(join(dir, "design.json"), '{"version":2,"pages":[],"frames":[]}');
};

test("format: a .design folder from before Forma becomes .forma with forma.json", () => {
  const root = tmp();
  const old = join(root, "Landing.design");
  oldDesign(old);
  assert.ok(isDesignFolder(old), "an older folder still counts as a design");
  const now = upgradeFolder(old);
  assert.equal(now, join(root, "Landing.forma"));
  assert.ok(!existsSync(old));
  assert.equal(readFileSync(join(now, "forma.json"), "utf8"), '{"version":2,"pages":[],"frames":[]}');
  assert.ok(!existsSync(join(now, "design.json")));
  assert.equal(upgradeFolder(now), now, "a .forma folder stays where it is");
});

test("format: the folder stays put when the new name is taken or an older server has it open", () => {
  const root = tmp();
  const taken = join(root, "A.design");
  oldDesign(taken);
  mkdirSync(join(root, "A.forma"));
  assert.equal(upgradeFolder(taken), taken);
  assert.ok(existsSync(join(taken, "forma.json")), "…but its design.json still becomes forma.json");

  const locked = join(root, "B.design");
  oldDesign(locked);
  writeFileSync(join(locked, ".design-lock.json"), "{}");
  assert.equal(upgradeFolder(locked), locked);
});

test("format: other folders are left alone", () => {
  const root = tmp();
  const plain = join(root, "notes.design");
  mkdirSync(plain);
  assert.equal(upgradeFolder(plain), plain, "no design.json: not a design");
  assert.equal(upgradeFolder(join(root, "missing.design")), join(root, "missing.design"));
});
