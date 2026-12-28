/** A personal server's parts: codes, devices, and finding a place on the tailnet (e2e/personal.spec.ts runs the whole thing). */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HostedDb } from "./hosted/db";
import { CODE_MINUTES, deviceName, PairingCodes, pairUrl, showCode } from "./hosted/pairing";
import { choosePort } from "./hosted/tailscale";

const folder = () => mkdtempSync(join(tmpdir(), "forma-personal-"));

test("a pairing code works once, until it expires", () => {
  const dir = folder();
  const codes = new PairingCodes(dir);
  const code = codes.create();
  assert.match(code, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/);
  assert.equal(codes.redeem("ABCD-2345"), false);
  // Made by one process (forma pair), used in another (the server), typed by hand.
  assert.equal(new PairingCodes(dir).redeem(` ${code.toLowerCase().replace("-", " ")}`), true);
  assert.equal(codes.redeem(code), false);

  const late = codes.create();
  assert.equal(codes.redeem(late, Date.now() + CODE_MINUTES * 60_000 + 1), false);
});

test("only the newest codes are kept, and a broken file means no codes", () => {
  const dir = folder();
  const codes = new PairingCodes(dir);
  const made = Array.from({ length: 7 }, () => codes.create());
  assert.equal(codes.redeem(made[0]), false);
  assert.equal(codes.redeem(made[6]), true);
  writeFileSync(join(dir, "pairing.json"), "{");
  assert.equal(codes.redeem(made[5]), false);
  assert.equal(codes.redeem(codes.create()), true);
});

test("the link carries the code", () => {
  assert.equal(pairUrl("https://box.example.ts.net:8443/", "ABCD-EFGH"), "https://box.example.ts.net:8443/pair/ABCDEFGH");
  assert.equal(pairUrl("http://box:7777", ""), "http://box:7777/pair");
  assert.equal(showCode("abcdefgh"), "ABCD-EFGH");
  assert.equal(showCode("abc"), "ABC");
});

test("devices are named after their browser", () => {
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0";
  const names: [string | undefined, string][] = [
    [`Mozilla/5.0 (Linux; Android 15; Pixel 9) ${chrome} Mobile Safari/537.36`, "Chrome on Android"],
    [
      `Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 SamsungBrowser/28.0 Chrome/130.0.0.0 Safari/537.36`,
      "Samsung Internet on Android",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      "Safari on iPhone",
    ],
    [`Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/140.0.0.0`, "Edge on Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "Firefox on Linux"],
    [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome} Safari/537.36`, "Chrome on Mac"],
    ["curl/8.0", "Unknown device"],
    [undefined, "Unknown device"],
  ];
  for (const [ua, name] of names) assert.equal(deviceName(ua), name);
});

test("one owner, whose sessions are devices", async () => {
  const dir = folder();
  const db = await HostedDb.open(dir);
  assert.equal(db.personal, null);
  const owner = await db.owner("Ada");
  assert.equal((await db.owner("Someone else")).id, owner.id);
  assert.equal(db.personal, true);
  const phone = await db.createSession(owner.id, 365, "Chrome on Android");
  const laptop = await db.createSession(owner.id, 365, "Firefox on Linux");

  const reopened = await HostedDb.open(dir);
  const devices = reopened.devices(laptop);
  assert.deepEqual(
    devices.map((d) => [d.name, d.current]),
    [
      ["Firefox on Linux", true],
      ["Chrome on Android", false],
    ],
  );
  assert.ok(!JSON.stringify(devices).includes(phone));
  assert.equal(await reopened.removeDevice("nope"), false);
  assert.equal(await reopened.removeDevice(devices[1].id), true);
  assert.equal(reopened.sessionUser(phone), undefined);
  assert.equal(reopened.sessionUser(laptop)?.id, owner.id);
});

test("the owner's older names stay known", async () => {
  const dir = folder();
  const db = await HostedDb.open(dir);
  const owner = await db.owner("ada");
  await db.rename(owner, "Ada");
  await db.rename(owner, "Ada L.");
  await db.rename(owner, "Ada L.");
  const saved = (await HostedDb.open(dir)).users.data.users[0];
  assert.deepEqual([saved.name, saved.was], ["Ada L.", ["ada", "Ada"]]);
  await db.rename(owner, "ada");
  assert.deepEqual([owner.name, owner.was], ["ada", ["Ada", "Ada L."]]);
});

test("on the tailnet: our port if it's there, else a free one, never someone else's", () => {
  const host = "box.example.ts.net";
  const us = "http://127.0.0.1:7777";
  const web = (port: number, to: string) => ({ [`${host}:${port}`]: { Handlers: { "/": { Proxy: to } } } });
  assert.deepEqual(choosePort({}, host, us), { port: 443, ready: false });
  assert.deepEqual(choosePort({ Web: web(443, us) }, host, us), { port: 443, ready: true });
  assert.deepEqual(choosePort({ Web: web(443, "http://127.0.0.1:3000") }, host, us), { port: 8443, ready: false });
  assert.deepEqual(choosePort({ Web: { ...web(443, "http://127.0.0.1:3000"), ...web(8443, us) } }, host, us), { port: 8443, ready: true });
  // A plain TCP forward has no web entry.
  assert.deepEqual(choosePort({ TCP: { 443: {} } }, host, us), { port: 8443, ready: false });
  assert.equal(choosePort({ TCP: { 443: {}, 8443: {}, 10000: {} } }, host, us), null);
});
