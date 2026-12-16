/**
 * Hosted-mode records, kept as JSON files in the data directory:
 *
 *   data/users.json      accounts (scrypt password hashes)
 *   data/files.json      files, their members and share links
 *   data/oauth.json      OAuth clients, codes and tokens (tokens stored as hashes)
 *   data/sessions.json   sign-in sessions (hashed)
 *   data/files/<id>.forma/   each file's design folder
 *   data/users/<id>/settings.json   each person's settings (API keys)
 *
 * Small and dependency-free: fine for a team. Writes are atomic (temp file + rename)
 * and serialized per collection.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { EXT, upgradeFolder } from "../format";
import { join } from "node:path";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export type Role = "edit" | "view";
export type UserRecord = { id: string; email: string; name: string; password: string; createdAt: number };
export type ShareLink = { token: string; role: Role; createdAt: number; createdBy: string };
export type FileRecord = {
  id: string;
  name: string;
  ownerId: string;
  members: Record<string, Role>;
  shares: ShareLink[];
  createdAt: number;
  updatedAt: number;
};
export type SessionRecord = { userId: string; expires: number };

export const newToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
export const shortId = () => randomBytes(9).toString("base64url").replace(/[-_]/g, "x").toLowerCase();

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, saltHex, hashHex] = stored.split(":");
  if (kind !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return timingSafeEqual(expected, actual);
}

/** One JSON file holding one collection, saved atomically on change. */
export class Collection<T> {
  data: T;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private file: string,
    initial: () => T,
  ) {
    this.data = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : initial();
  }

  /** Save the current data. One failed write doesn't block later ones. */
  save(): Promise<void> {
    const snapshot = `${JSON.stringify(this.data, null, 2)}\n`;
    this.writing = this.writing
      .catch(() => {})
      .then(async () => {
        const tmp = `${this.file}.${process.pid}.tmp`;
        await writeFile(tmp, snapshot, { mode: 0o600 });
        await rename(tmp, this.file);
      });
    return this.writing;
  }
}

export class HostedDb {
  readonly users: Collection<{ users: UserRecord[] }>;
  readonly files: Collection<{ files: FileRecord[] }>;
  readonly sessions: Collection<{ sessions: Record<string, SessionRecord> }>;

  constructor(readonly dir: string) {
    this.users = new Collection(join(dir, "users.json"), () => ({ users: [] }));
    this.files = new Collection(join(dir, "files.json"), () => ({ files: [] }));
    this.sessions = new Collection(join(dir, "sessions.json"), () => ({ sessions: {} }));
  }

  static async open(dir: string): Promise<HostedDb> {
    await mkdir(join(dir, "files"), { recursive: true, mode: 0o700 });
    await mkdir(join(dir, "users"), { recursive: true, mode: 0o700 });
    return new HostedDb(dir);
  }

  fileDir(id: string) {
    const dir = join(this.dir, "files", `${id}${EXT}`);
    // Files stored before the app was called Forma (<id>.design) move over when they're first used.
    const old = join(this.dir, "files", `${id}.design`);
    return !existsSync(dir) && existsSync(old) ? upgradeFolder(old) : dir;
  }

  settingsFile(userId: string) {
    return join(this.dir, "users", userId, "settings.json");
  }

  // ---------- users ----------

  userById(id: string) {
    return this.users.data.users.find((u) => u.id === id);
  }

  userByEmail(email: string) {
    const e = email.trim().toLowerCase();
    return this.users.data.users.find((u) => u.email === e);
  }

  async createUser(email: string, name: string, password: string): Promise<UserRecord> {
    const e = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error("Enter a valid email address.");
    if (password.length < 8) throw new Error("Use a password of at least 8 characters.");
    if (this.userByEmail(e)) throw new Error("There's already an account with that email.");
    const user: UserRecord = {
      id: shortId(),
      email: e,
      name: name.trim().slice(0, 60) || e.split("@")[0],
      password: await hashPassword(password),
      createdAt: Date.now(),
    };
    this.users.data.users.push(user);
    await this.users.save();
    return user;
  }

  // ---------- sessions ----------

  async createSession(userId: string, days = 30): Promise<string> {
    const token = newToken();
    const sessions = this.sessions.data.sessions;
    const now = Date.now();
    for (const [k, s] of Object.entries(sessions)) if (s.expires < now) delete sessions[k];
    sessions[hashToken(token)] = { userId, expires: now + days * 86_400_000 };
    await this.sessions.save();
    return token;
  }

  sessionUser(token: string | undefined): UserRecord | undefined {
    if (!token) return undefined;
    const s = this.sessions.data.sessions[hashToken(token)];
    if (!s || s.expires < Date.now()) return undefined;
    return this.userById(s.userId);
  }

  async endSession(token: string) {
    delete this.sessions.data.sessions[hashToken(token)];
    await this.sessions.save();
  }

  // ---------- files ----------

  file(id: string) {
    return this.files.data.files.find((f) => f.id === id);
  }

  roleOf(file: FileRecord, userId: string | undefined): Role | null {
    if (!userId) return null;
    if (file.ownerId === userId) return "edit";
    return file.members[userId] ?? null;
  }

  filesFor(userId: string): FileRecord[] {
    return this.files.data.files.filter((f) => this.roleOf(f, userId)).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async createFile(ownerId: string, name: string): Promise<FileRecord> {
    const f: FileRecord = {
      id: shortId(),
      name: name.trim().slice(0, 100) || "Untitled",
      ownerId,
      members: {},
      shares: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.files.data.files.push(f);
    await this.files.save();
    return f;
  }

  shareByToken(token: string): { file: FileRecord; share: ShareLink } | undefined {
    for (const file of this.files.data.files) {
      const share = file.shares.find((s) => s.token === token);
      if (share) return { file, share };
    }
    return undefined;
  }
}
