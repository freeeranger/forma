/**
 * What the chat's settings show about the AI, beside the settings themselves (so once for a person, not per design):
 *
 *   GET  /models?provider=…[&fresh=1][&url=…]   the models a provider has (ModelList); `url`: a local server to try
 */
import type { Request, RequestHandler, Response, Router } from "express";
import { PROVIDERS, type Provider, type SettingsStore } from "../settings";
import { modelLists } from "./models";

export function mountAi(
  router: Router,
  base: string,
  guard: RequestHandler,
  opts: {
    settings: (req: Request, res: Response) => SettingsStore;
    /** The person asking owns this machine: its Claude Code and its local models are theirs. Never on a team's server. */
    own: boolean;
  },
) {
  router.get(`${base}/models`, guard, async (req, res) => {
    const provider = req.query.provider as Provider;
    if (!PROVIDERS.includes(provider)) return void res.status(400).json({ error: "No such provider." });
    if (!opts.own && (provider === "local" || provider === "claude-code")) return void res.json({ models: [] });
    const url = typeof req.query.url === "string" ? req.query.url.trim().replace(/\/+$/, "") : "";
    const localUrl = provider === "local" && /^https?:\/\/./.test(url) ? url : undefined;
    const { models, error } = await modelLists(opts.settings(req, res)).get(provider, { fresh: req.query.fresh === "1", localUrl });
    res.json({
      models: models.map(({ id, name, about, exact, older, needsUpdate }) => ({ id, name, about, exact, older, needsUpdate })),
      error,
    });
  });
}
