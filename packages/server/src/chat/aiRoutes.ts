/**
 * What the chat's settings show about the AI, beside the settings themselves (so once for a person, not per design):
 *
 *   GET  /models?provider=…[&fresh=1][&url=…]   the models a provider has (ModelList); `url`: a local server to try
 *   GET  /claude-code/update[?fresh=1]          whether a newer Claude Code is out, and an update under way (ClaudeUpdate)
 *   POST /claude-code/update                    starts updating it
 */
import type { ModelList, ModelOption } from "@forma/core";
import type { Request, RequestHandler, Response, Router } from "express";
import { envOf, PROVIDERS, type Provider, type SettingsStore } from "../settings";
import { claudeUpdate, startClaudeUpdate } from "./claudeUpdate";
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
    // What a request to a model may have is only for the server.
    const options = models.map(({ adaptive, fallbacks, maxTokens, ...option }): ModelOption => option);
    res.json({ models: options, error } satisfies ModelList);
  });
  if (!opts.own) return;
  const vars = (req: Request, res: Response) => envOf(opts.settings(req, res).get(), "claude-code");
  router.get(`${base}/claude-code/update`, guard, async (req, res) => {
    res.json(await claudeUpdate(vars(req, res), req.query.fresh === "1"));
  });
  router.post(`${base}/claude-code/update`, guard, async (req, res) => {
    await startClaudeUpdate(vars(req, res));
    res.json(await claudeUpdate(vars(req, res)));
  });
}
