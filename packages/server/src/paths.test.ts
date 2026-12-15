import { test } from "node:test";
import assert from "node:assert/strict";
import { posix, win32 } from "node:path";
import { isInside } from "./paths";

test("isInside: files in a folder, not the folder itself or outside it, on POSIX and Windows paths", () => {
  assert.equal(isInside("/a/frames", "/a/frames/x.html", posix), true);
  assert.equal(isInside("/a/frames", "/a/frames", posix), false);
  assert.equal(isInside("/a/frames", "/a/frames-old/x.html", posix), false);
  assert.equal(isInside("/a/frames", "/a/x.html", posix), false);
  assert.equal(isInside("/a/frames", "/a/frames/..x.html", posix), true);
  assert.equal(isInside("C:\\d\\frames", "C:\\d\\frames\\x.html", win32), true, "backslashes");
  assert.equal(isInside("C:\\d\\frames", "C:\\d\\other\\x.html", win32), false);
  assert.equal(isInside("C:\\d\\frames", "D:\\frames\\x.html", win32), false, "another drive");
});
