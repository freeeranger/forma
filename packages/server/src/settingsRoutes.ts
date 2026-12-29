/**
 * A person's settings over HTTP (settings.ts), with what goes with them: their profiles, the models their providers
 * have, and their Claude Code. The same routes are on each design, about the profile it's used with, and at the root
 * for a window with no design open (a dashboard, the app's start window), about the profile new designs start with.
 * `?profile=<id>` names one: the editor says which one it shows, so what's changed there is what changes.
 *
 *   GET  /settings                              the profile's settings, and which profiles there are (PublicSettings)
 *   PUT  /settings                              changes some (SettingsPatch)
 *   PUT  /settings/profile      { id }          uses another profile here, and for the designs that come
 *   POST /profiles              { name }        makes a profile that starts like this one, and uses it here
 *   PUT  /profiles/:id          { name }        renames one
 *   DELETE /profiles/:id
 *   GET  /models?provider=…[&fresh=1][&url=…]   the models a provider has (ModelList); `url`: a local server to try
 *   GET  /chat/claude-code[?fresh=1]            whether Claude Code is installed and signed in (never asked on a team's server)
 *   GET  /claude-code/update[?fresh=1]          whether a newer Claude Code is out, and an update under way (ClaudeUpdate)
 *   POST /claude-code/update                    starts updating it
 *
 * Changes to settings and profiles are answered with the settings to show next.
 */
import type { ModelList, ModelOption } from "@forma/core";
import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import { claudeCodeStatus } from "./chat/claudeCode";
import { claudeUpdate, startClaudeUpdate } from "./chat/claudeUpdate";
import { modelLists } from "./chat/models";
import { envOf, type Profile, PROVIDERS, type Provider, type PublicSettings, type SettingsPatch, type SettingsStore } from "./settings";

export type SettingsMount = {
  person: (req: Request) => SettingsStore;
  /** The person asking owns this machine: its Claude Code and its local models are theirs. Never on a team's server. */
  own: boolean;
  /** Why a change isn't allowed here. */
  refuse?: (patch: SettingsPatch) => string | undefined;
  /** After a change. */
  saved?: (req: Request, patch: SettingsPatch, settings: PublicSettings) => Promise<void>;
};

class NotAllowed extends Error {}

export function mountSettings(
  router: Router,
  base: string,
  guard: RequestHandler[],
  /** `dir`: the person's folder for the design these are on. */
  opts: SettingsMount & { dir?: (req: Request) => string },
) {
  /** The profile a request is about. */
  const about = (res: Response) => res.locals.profile as Profile;
  const here = (req: Request) => opts.person(req).of(opts.dir?.(req));
  const profile: RequestHandler = (req, res, next) => {
    const { profile: id } = req.query;
    const found = typeof id === "string" ? opts.person(req).profile(id) : here(req);
    if (!found) return void res.status(404).json({ error: "That profile is gone." });
    res.locals.profile = found;
    next();
  };
  const read: RequestHandler[] = [...guard, profile];
  const change: RequestHandler[] = [...guard, express.json(), profile];
  /** Answer with settings, or with what was wrong with the change. */
  const answer = (handle: (req: Request, res: Response) => Promise<PublicSettings> | PublicSettings): RequestHandler => {
    return async (req, res) => {
      try {
        res.json(await handle(req, res));
      } catch (e) {
        res.status(e instanceof NotAllowed ? 403 : 400).json({ error: (e as Error).message });
      }
    };
  };

  router.get(`${base}/settings`, ...read, (_req, res) => void res.json(about(res).view()));
  router.put(
    `${base}/settings`,
    ...change,
    answer(async (req, res) => {
      const patch = (req.body ?? {}) as SettingsPatch;
      // A team's accounts have their name.
      if (!opts.own) delete patch.name;
      const no = opts.refuse?.(patch);
      if (no) throw new NotAllowed(no);
      const settings = await about(res).update(patch);
      await opts.saved?.(req, patch, settings);
      return settings;
    }),
  );

  router.put(
    `${base}/settings/profile`,
    ...change,
    answer((req) => {
      opts.person(req).use(String(req.body?.id), opts.dir?.(req));
      return here(req).view();
    }),
  );
  router.post(
    `${base}/profiles`,
    ...change,
    answer((req, res) => {
      const made = opts.person(req).add(String(req.body?.name ?? ""), about(res));
      opts.person(req).use(made.id, opts.dir?.(req));
      return made.view();
    }),
  );
  router.put(
    `${base}/profiles/:id`,
    ...change,
    answer((req, res) => {
      opts.person(req).rename(String(req.params.id), String(req.body?.name ?? ""));
      return about(res).view();
    }),
  );
  router.delete(
    `${base}/profiles/:id`,
    ...guard,
    answer((req) => {
      opts.person(req).remove(String(req.params.id));
      return here(req).view();
    }),
  );

  router.get(`${base}/models`, ...read, async (req, res) => {
    const provider = req.query.provider as Provider;
    if (!PROVIDERS.includes(provider)) return void res.status(400).json({ error: "No such provider." });
    if (!opts.own && (provider === "local" || provider === "claude-code")) return void res.json({ models: [] });
    const url = typeof req.query.url === "string" ? req.query.url.trim().replace(/\/+$/, "") : "";
    const localUrl = provider === "local" && /^https?:\/\/./.test(url) ? url : undefined;
    const { models, error } = await modelLists(about(res)).get(provider, { fresh: req.query.fresh === "1", localUrl });
    // What a request to a model may have is only for the server.
    const options = models.map(({ adaptive, fallbacks, maxTokens, ...option }): ModelOption => option);
    res.json({ models: options, error } satisfies ModelList);
  });

  const vars = (res: Response) => envOf(about(res).get(), "claude-code");
  router.get(`${base}/chat/claude-code`, ...read, async (req, res) => {
    if (!opts.own) return void res.json({ installed: false, hosted: true });
    res.json(await claudeCodeStatus(vars(res), req.query.fresh === "1"));
  });
  if (!opts.own) return;
  router.get(`${base}/claude-code/update`, ...read, async (req, res) => {
    res.json(await claudeUpdate(vars(res), req.query.fresh === "1"));
  });
  router.post(`${base}/claude-code/update`, ...read, async (_req, res) => {
    await startClaudeUpdate(vars(res));
    res.json(await claudeUpdate(vars(res)));
  });
}
