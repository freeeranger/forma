/**
 * OAuth 2.1 for the remote MCP endpoint, so claude.ai, ChatGPT and other
 * remote MCP clients can connect as connectors. The MCP SDK's auth router
 * handles the protocol (metadata, dynamic client registration, PKCE checks,
 * token endpoint); this provider stores clients, codes and tokens and sends
 * people to the consent page to approve a client.
 *
 * Codes and tokens are random, stored only as SHA-256 hashes, short-lived
 * (codes 10 min, access tokens 1 h) and single use; refresh tokens rotate.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Response } from "express";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { Collection, hashToken, newToken } from "./db";

const CODE_TTL = 10 * 60 * 1000;
const ACCESS_TTL = 60 * 60 * 1000;
const REFRESH_TTL = 60 * 86_400_000;
const PENDING_TTL = 15 * 60 * 1000;
export const SCOPE = "design";

type Pending = { clientId: string; params: SerializedParams; expires: number };
type SerializedParams = { state?: string; scopes?: string[]; codeChallenge: string; redirectUri: string; resource?: string };
type Code = SerializedParams & { clientId: string; userId: string; expires: number };
type Token = { kind: "access" | "refresh"; clientId: string; userId: string; scopes: string[]; resource?: string; expires: number };
type Data = {
  clients: OAuthClientInformationFull[];
  pending: Record<string, Pending>;
  codes: Record<string, Code>;
  tokens: Record<string, Token>;
};

export class DesignOAuth implements OAuthServerProvider {
  private store: Collection<Data>;

  constructor(dataDir: string) {
    this.store = new Collection(join(dataDir, "oauth.json"), () => ({ clients: [], pending: {}, codes: {}, tokens: {} }));
  }

  private get d() {
    return this.store.data;
  }

  private prune() {
    const now = Date.now();
    for (const map of [this.d.pending, this.d.codes, this.d.tokens] as Record<string, { expires: number }>[]) {
      for (const [k, v] of Object.entries(map)) if (v.expires < now) delete map[k];
    }
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (id) => this.d.clients.find((c) => c.client_id === id),
      registerClient: async (client) => {
        const full = {
          ...client,
          client_id: randomUUID(),
          client_id_issued_at: Math.floor(Date.now() / 1000),
        } as OAuthClientInformationFull;
        this.d.clients.push(full);
        if (this.d.clients.length > 5000) this.d.clients.splice(0, this.d.clients.length - 5000);
        await this.store.save();
        return full;
      },
    };
  }

  client(id: string) {
    return this.d.clients.find((c) => c.client_id === id);
  }

  /** Park the request and send the person to the consent page. */
  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    this.prune();
    const id = newToken(18);
    this.d.pending[id] = {
      clientId: client.client_id,
      params: { ...params, resource: params.resource?.href },
      expires: Date.now() + PENDING_TTL,
    };
    await this.store.save();
    res.redirect(302, `/oauth/consent?request=${encodeURIComponent(id)}`);
  }

  pending(id: string): (Pending & { client: OAuthClientInformationFull }) | undefined {
    const p = this.d.pending[id];
    const client = p && this.client(p.clientId);
    return p && client && p.expires > Date.now() ? { ...p, client } : undefined;
  }

  /** The person approved (or denied): returns where to send the browser. */
  async decide(requestId: string, userId: string, approve: boolean): Promise<string> {
    const p = this.pending(requestId);
    if (!p) throw new Error("This sign-in request expired. Start connecting again from your AI app.");
    delete this.d.pending[requestId];
    const target = new URL(p.params.redirectUri);
    if (p.params.state !== undefined) target.searchParams.set("state", p.params.state);
    if (!approve) {
      target.searchParams.set("error", "access_denied");
      await this.store.save();
      return target.href;
    }
    const code = newToken();
    this.d.codes[hashToken(code)] = { ...p.params, clientId: p.clientId, userId, expires: Date.now() + CODE_TTL };
    await this.store.save();
    target.searchParams.set("code", code);
    return target.href;
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const c = this.d.codes[hashToken(code)];
    if (!c || c.clientId !== client.client_id || c.expires < Date.now()) throw new InvalidGrantError("Invalid authorization code");
    return c.codeChallenge;
  }

  private async issue(clientId: string, userId: string, scopes: string[], resource?: string): Promise<OAuthTokens> {
    const access = newToken();
    const refresh = newToken();
    const now = Date.now();
    this.d.tokens[hashToken(access)] = { kind: "access", clientId, userId, scopes, resource, expires: now + ACCESS_TTL };
    this.d.tokens[hashToken(refresh)] = { kind: "refresh", clientId, userId, scopes, resource, expires: now + REFRESH_TTL };
    await this.store.save();
    return { access_token: access, token_type: "bearer", expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: scopes.join(" ") };
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    code: string,
    _verifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    this.prune();
    const key = hashToken(code);
    const c = this.d.codes[key];
    delete this.d.codes[key]; // single use, even when the exchange fails
    if (!c || c.clientId !== client.client_id || c.expires < Date.now()) throw new InvalidGrantError("Invalid authorization code");
    if (redirectUri && redirectUri !== c.redirectUri) throw new InvalidGrantError("redirect_uri doesn't match the authorization request");
    if (resource && c.resource && resource.href !== c.resource)
      throw new InvalidGrantError("resource doesn't match the authorization request");
    return this.issue(client.client_id, c.userId, c.scopes?.length ? c.scopes : [SCOPE], c.resource ?? resource?.href);
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL,
  ): Promise<OAuthTokens> {
    this.prune();
    const key = hashToken(refreshToken);
    const t = this.d.tokens[key];
    if (t?.kind !== "refresh" || t.clientId !== client.client_id || t.expires < Date.now())
      throw new InvalidGrantError("Invalid refresh token");
    if (scopes?.some((s) => !t.scopes.includes(s))) throw new InvalidGrantError("Can't widen scopes on refresh");
    delete this.d.tokens[key]; // rotate
    return this.issue(client.client_id, t.userId, scopes?.length ? scopes : t.scopes, t.resource ?? resource?.href);
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const t = this.d.tokens[hashToken(token)];
    if (t?.kind !== "access" || t.expires < Date.now()) throw new InvalidTokenError("Invalid or expired token");
    return {
      token,
      clientId: t.clientId,
      scopes: t.scopes,
      expiresAt: Math.floor(t.expires / 1000),
      resource: t.resource ? new URL(t.resource) : undefined,
      extra: { userId: t.userId },
    };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const key = hashToken(request.token);
    if (this.d.tokens[key]?.clientId === client.client_id) {
      delete this.d.tokens[key];
      await this.store.save();
    }
  }

  /** Connected apps for a person (for the account page), and revoking them. */
  connections(userId: string): { clientId: string; name: string }[] {
    const ids = new Set(
      Object.values(this.d.tokens)
        .filter((t) => t.userId === userId && t.expires > Date.now())
        .map((t) => t.clientId),
    );
    return [...ids].map((id) => ({ clientId: id, name: this.client(id)?.client_name ?? "MCP client" }));
  }

  async disconnect(userId: string, clientId: string) {
    for (const [k, t] of Object.entries(this.d.tokens)) if (t.userId === userId && t.clientId === clientId) delete this.d.tokens[k];
    await this.store.save();
  }
}
