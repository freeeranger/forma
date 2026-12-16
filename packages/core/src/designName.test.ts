import assert from "node:assert/strict";
import { test } from "node:test";
import { designNameProblem, MAX_DESIGN_NAME } from "./designName";

test("a design's name: anything that works as a folder name on every system", () => {
  for (const name of ["Landing page", "v2 (final)", "Été — 2027", "a.b", "con-cept"]) assert.equal(designNameProblem(name), null);
  assert.match(designNameProblem("") ?? "", /empty/);
  for (const name of ["a/b", "a\\b", "a:b", "what?", 'say "hi"', "a|b", "tab\there"])
    assert.match(designNameProblem(name) ?? "", /can't have/);
  assert.match(designNameProblem(".hidden") ?? "", /start with a dot/);
  assert.match(designNameProblem("end.") ?? "", /end with a dot/);
  assert.match(designNameProblem("CON") ?? "", /Windows/);
  assert.match(designNameProblem("lpt1") ?? "", /Windows/);
  assert.match(designNameProblem("x".repeat(MAX_DESIGN_NAME + 1)) ?? "", /at most/);
});
