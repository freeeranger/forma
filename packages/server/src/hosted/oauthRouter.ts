/**
 * The MCP SDK's OAuth endpoints (its mcpAuthRouter), for a personal server or one on a tailnet, which can be at a plain
 * http address: the SDK's own router only starts on https. There the network is what keeps tokens to yourself.
 */
import { Router } from "express";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { metadataHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/metadata.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import type { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";

type Options = Parameters<typeof mcpAuthRouter>[0];

export function authRouter({ provider, issuerUrl, resourceServerUrl = issuerUrl, scopesSupported, resourceName }: Options): Router {
  const at = (path: string) => new URL(path, issuerUrl).href;
  const router = Router();
  router.use("/authorize", authorizationHandler({ provider }));
  router.use("/token", tokenHandler({ provider }));
  router.use("/register", clientRegistrationHandler({ clientsStore: provider.clientsStore }));
  router.use("/revoke", revocationHandler({ provider }));
  router.use(
    `/.well-known/oauth-protected-resource${resourceServerUrl.pathname === "/" ? "" : resourceServerUrl.pathname}`,
    metadataHandler({
      resource: resourceServerUrl.href,
      authorization_servers: [issuerUrl.href],
      scopes_supported: scopesSupported,
      resource_name: resourceName,
    }),
  );
  router.use(
    "/.well-known/oauth-authorization-server",
    metadataHandler({
      issuer: issuerUrl.href,
      authorization_endpoint: at("/authorize"),
      response_types_supported: ["code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint: at("/token"),
      token_endpoint_auth_methods_supported: ["client_secret_post", "none"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      scopes_supported: scopesSupported,
      revocation_endpoint: at("/revoke"),
      revocation_endpoint_auth_methods_supported: ["client_secret_post"],
      registration_endpoint: at("/register"),
    }),
  );
  return router;
}
