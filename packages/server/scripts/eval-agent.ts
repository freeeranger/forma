/**
 * Agent evaluation: real Claude Code (the `claude` CLI on PATH, on its own
 * sign-in) does realistic design tasks through the MCP server, each on a
 * fresh design, and we measure how it went: tool calls, tool errors, turns,
 * time, cost, and (afterwards) the result's renders and layout problems.
 *
 *   npx tsx packages/server/scripts/eval-agent.ts <out-dir> [task …]
 *   EVAL_MODEL=sonnet (default) · EVAL_PORT=7850 · EVAL_LABEL=baseline
 *
 * Uses the plan's usage: run it deliberately, not in CI.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createFrame, framesOf, frameInfo } from "@design/core";
import { DesignStore } from "../src/store";
import { closeRenderer } from "../src/render";
import { withView } from "../src/view";

const [out = "./eval-out", ...only] = process.argv.slice(2);
const model = process.env.EVAL_MODEL ?? "sonnet";
const label = process.env.EVAL_LABEL ?? "run";
const basePort = Number(process.env.EVAL_PORT ?? 7850);
/** The parts of a stream-json content block the eval reads. */
type Block = { type?: string; name?: string; is_error?: boolean; content?: string | { text?: string }[] };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- seeded designs ----------

const btn = (label: string, primary = true) =>
  `<a data-name="Button" href="#" style="display: inline-flex; padding: 12px 20px; border-radius: 8px; background: ${primary ? "#2563eb" : "#ffffff"}; color: ${primary ? "#ffffff" : "#2563eb"}; border: 1px solid #2563eb; font-weight: 600; text-decoration: none">${label}</a>`;
const plan = (name: string, price: string, items: string[]) => `
  <div data-name="Plan ${name}" style="display: flex; flex-direction: column; gap: 12px; padding: 24px; border: 1px solid #e5e7eb; border-radius: 8px; flex: 1">
    <h3 style="font-size: 18px; font-weight: 600">${name}</h3>
    <p style="font-size: 32px; font-weight: 700">${price}<span style="font-size: 14px; color: #6b7280">/mo</span></p>
    <ul style="display: flex; flex-direction: column; gap: 6px; padding-left: 18px; color: #374151">${items.map((i) => `<li>${i}</li>`).join("")}</ul>
    ${btn(`Choose ${name}`, name === "Team")}
  </div>`;
const HOME = `
<header data-name="Header" style="display: flex; align-items: center; justify-content: space-between; padding: 20px 64px; border-bottom: 1px solid #e5e7eb">
  <strong style="font-size: 20px">Northwind Analytics</strong>
  <nav data-name="Nav" style="display: flex; gap: 24px; color: #374151"><a href="#">Product</a><a href="#">Pricing</a><a href="#">Docs</a></nav>
  ${btn("Start free trial")}
</header>
<section data-name="Hero" style="display: flex; flex-direction: column; align-items: center; gap: 20px; padding: 96px 64px; text-align: center">
  <h1 style="font-size: 48px; font-weight: 700; max-width: 760px">Dashboards your whole team understands</h1>
  <p style="font-size: 18px; color: #4b5563; max-width: 600px">Connect your data in minutes and share live reports with everyone, without writing SQL.</p>
  <div style="display: flex; gap: 12px">${btn("Start free trial")}${btn("Book a demo", false)}</div>
</section>
<section data-name="Features" style="display: flex; gap: 24px; padding: 48px 64px">
  ${["Live dashboards", "Scheduled reports", "Granular sharing"].map((t) => `<div style="flex: 1; display: flex; flex-direction: column; gap: 8px"><h3 style="font-size: 18px; font-weight: 600">${t}</h3><p style="color: #4b5563">Everything updates as your data changes, so the numbers are always current.</p></div>`).join("")}
</section>
<section data-name="Pricing" style="display: flex; flex-direction: column; gap: 32px; padding: 64px">
  <h2 style="font-size: 32px; font-weight: 700; text-align: center">Pricing</h2>
  <div data-name="Plans" style="display: flex; gap: 24px">
    ${plan("Starter", "$19", ["3 dashboards", "Daily refresh", "Email support"])}
    ${plan("Team", "$49", ["Unlimited dashboards", "Hourly refresh", "Shared workspaces"])}
    ${plan("Business", "$99", ["SSO", "Real-time refresh", "Priority support"])}
  </div>
</section>
<footer data-name="Footer" style="padding: 32px 64px; border-top: 1px solid #e5e7eb; color: #6b7280; font-size: 14px">© 2026 Northwind Analytics</footer>`;

// Deliberate problems: clipped title, low-contrast text, a tiny button, a broken image without alt, text running out of its box.
const CHECKOUT = `
<div data-name="Top bar" style="display: flex; align-items: center; padding: 16px; border-bottom: 1px solid #eee">
  <h1 data-name="Title" style="width: 120px; overflow: hidden; white-space: nowrap; font-size: 20px; font-weight: 700">Review your order</h1>
</div>
<div data-name="Items" style="display: flex; flex-direction: column; gap: 12px; padding: 16px">
  <div style="display: flex; gap: 12px; align-items: center">
    <img data-name="Product photo" src="https://example.invalid/missing.jpg" style="width: 64px; height: 64px; background: #f3f4f6">
    <div><p style="font-weight: 600">Ceramic pour-over set</p><p data-name="Meta" style="color: #cfcfcf; font-size: 11px">Color: Sand · Qty 1</p></div>
    <p style="margin-left: auto; font-weight: 600">$64.00</p>
  </div>
  <div data-name="Promo" style="width: 200px; padding: 8px; border: 1px dashed #ccc"><p>Use code SUPERCALIFRAGILISTICEXPIALIDOCIOUS2026 for 10% off</p></div>
</div>
<div data-name="Footer" style="position: absolute; left: 0; right: 0; bottom: 0; display: flex; justify-content: space-between; align-items: center; padding: 16px; border-top: 1px solid #eee">
  <p style="font-weight: 700">Total $64.00</p>
  <button data-name="Pay" style="background: #16a34a; color: #e5ffe5; font-size: 10px; padding: 2px 8px; border-radius: 4px">Pay now</button>
</div>`;

type Task = { id: string; seed: ("home" | "checkout")[]; prompt: string };
const TASKS: Task[] = [
  {
    id: "landing",
    seed: [],
    prompt:
      "Design a desktop landing page (1440px wide) for 'Ember & Oak', a specialty coffee subscription. Include a header with navigation, a hero with a headline and call to action, three subscription plans, customer testimonials and a footer. Make it look like a polished, distinctive brand.",
  },
  {
    id: "premium",
    seed: ["home"],
    prompt:
      "In the 'Home' frame, make the pricing section feel more premium: more generous whitespace, a stronger type hierarchy, and make the Team plan clearly the recommended one.",
  },
  {
    id: "mobile",
    seed: ["home"],
    prompt:
      "Create a mobile version of the 'Home' frame (390px wide) next to it, adapting the layout properly for a phone rather than just shrinking it.",
  },
  {
    id: "fix",
    seed: ["checkout"],
    prompt: "Review the 'Checkout' frame and fix every visual or usability problem you find.",
  },
  {
    id: "system",
    seed: ["home"],
    prompt:
      "In the 'Home' frame, turn the repeated buttons into a component with instances used everywhere, and move the brand colors into design tokens that the frame uses.",
  },
  {
    id: "variations",
    seed: ["home"],
    prompt:
      "Explore three different directions for the hero section of the 'Home' frame — bold, minimal and editorial — as separate frames side by side, so I can compare them.",
  },
  {
    id: "dark",
    seed: ["home"],
    prompt:
      "Add a dark mode to the Home design: move its colors into design tokens with light and dark values, and add a dark version of the Home frame next to the light one.",
  },
  {
    id: "responsive",
    seed: ["home"],
    prompt:
      "Make the 'Home' frame itself responsive, without making a separate mobile frame: on phones the header, hero, features and plans should adapt properly (stacking, padding, type sizes), and give its buttons a clear hover state.",
  },
  {
    id: "logo",
    seed: [],
    prompt:
      "Design a logo for 'Ember & Oak', a specialty coffee subscription, in a new frame: a mark built from shapes (for example a coffee bean combined with an oak leaf, or a flame cut out of a circle) next to a wordmark, plus a one-colour version of the mark on a dark background. Keep the mark's shapes editable.",
  },
  {
    id: "shapes",
    seed: ["home"],
    prompt:
      "In the 'Home' frame, mark the Team plan with a ticket-shaped 'Most popular' badge (a rounded rectangle with semicircle notches cut out of its left and right sides), and add a decorative ring (a circle with a smaller circle cut out of its middle) behind the hero headline.",
  },
  {
    id: "rebrand",
    seed: ["home"],
    prompt: "Rebrand Home from blue to a deep teal (#0f766e) and switch every heading to an elegant serif font, everywhere in the frame.",
  },
];

async function seed(dir: string, which: Task["seed"]) {
  const store = new DesignStore(dir);
  await store.open({ watch: false });
  if (which.includes("home")) createFrame(store.doc, { name: "Home", width: 1440, html: HOME }, "seed");
  if (which.includes("checkout")) createFrame(store.doc, { name: "Checkout", width: 390, height: 844, html: CHECKOUT }, "seed");
  await store.save();
  await store.close();
}

// ---------- running one task ----------

type Result = {
  task: string;
  ok: boolean;
  turns: number;
  seconds: number;
  cost: number;
  outTokens: number;
  calls: number;
  errors: number;
  byTool: Record<string, number>;
  errorSamples: string[];
  final: string;
  problems: { errors: number; warnings: number; samples: string[] };
};

/** Render every frame of a saved design: pictures for review, and the design review's problem counts. */
async function score(design: string, outDir: string) {
  const store = new DesignStore(design);
  await store.open({ watch: false });
  const problems = { errors: 0, warnings: 0, samples: [] as string[] };
  const frames = framesOf(store.doc).toArray();
  if (frames.length) {
    await withView(
      {
        doc: store.doc,
        allowPrivate: true,
        assets: async (n) => {
          try {
            return readFileSync(join(design, "assets", n));
          } catch {
            return null;
          }
        },
      },
      frames,
      { pictureWidth: 720 },
      async (v) => {
        for (const id of frames) {
          const name = frameInfo(store.doc, id).name;
          const insp = await v.inspect(id);
          for (const p of insp.problems) {
            if (p.severity === "error") problems.errors++;
            else problems.warnings++;
            if (problems.samples.length < 10) problems.samples.push(`${name}: ${p.name}: ${p.message}`);
          }
          const pic = await v.picture(id, 4);
          pic.chunks.forEach((c, i) => {
            writeFileSync(join(outDir, `frame-${name.replace(/[^\w-]+/g, "_")}${pic.chunks.length > 1 ? `-${i + 1}` : ""}.png`), c.png);
          });
        }
      },
    );
  }
  await store.close();
  return problems;
}

async function runTask(task: Task, port: number): Promise<Result> {
  const dir = join(out, label, task.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "cfg"), { recursive: true });
  const design = join(dir, "design.design");
  await seed(design, task.seed);

  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const server: ChildProcess = spawn(process.execPath, [tsx, join(import.meta.dirname, "../src/cli.ts"), design, "--port", String(port)], {
    env: { ...process.env, DESIGN_CONFIG_DIR: join(dir, "cfg") },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 80; i++) {
    if (
      await fetch(`http://127.0.0.1:${port}/api/info`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await sleep(250);
  }

  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const mcp = { mcpServers: { design: { type: "http", url: `http://127.0.0.1:${port}/mcp` } } };
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--input-format",
    "text",
    "--mcp-config",
    JSON.stringify(mcp),
    "--strict-mcp-config",
    "--tools",
    "",
    "--allowedTools",
    "mcp__design",
    "--append-system-prompt",
    "You're working in a design tool through its MCP tools. The person isn't available for questions: make good decisions and finish the task completely.",
    "--max-turns",
    "80",
    "--model",
    model,
    "--no-session-persistence",
  ];
  const started = Date.now();
  const r: Result = {
    task: task.id,
    ok: false,
    turns: 0,
    seconds: 0,
    cost: 0,
    outTokens: 0,
    calls: 0,
    errors: 0,
    byTool: {},
    errorSamples: [],
    final: "",
    problems: { errors: 0, warnings: 0, samples: [] },
  };
  const transcript: string[] = [];
  await new Promise<void>((resolve) => {
    const child = spawn("claude", args, { cwd: dir, env, stdio: ["pipe", "pipe", "inherit"] });
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c: string) => {
      buf += c;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        transcript.push(line);
        // A line of Claude Code's stream-json output.
        let m: { type?: string; message?: { content?: Block[] } };
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.type === "assistant") {
          for (const b of m.message?.content ?? []) {
            if (b.type !== "tool_use") continue;
            const name = String(b.name).replace(/^mcp__design__/, "");
            r.calls++;
            r.byTool[name] = (r.byTool[name] ?? 0) + 1;
          }
        } else if (m.type === "user") {
          for (const b of m.message?.content ?? []) {
            if (b.type === "tool_result" && b.is_error) {
              r.errors++;
              const t = typeof b.content === "string" ? b.content : (b.content ?? []).map((x) => x.text ?? "").join(" ");
              if (r.errorSamples.length < 8) r.errorSamples.push(t.slice(0, 200));
            }
          }
        } else if (m.type === "result") {
          r.ok = !m.is_error;
          r.turns = m.num_turns ?? 0;
          r.cost = m.total_cost_usd ?? 0;
          r.outTokens = m.usage?.output_tokens ?? 0;
          r.final = String(m.result ?? "").slice(0, 400);
        }
      }
    });
    child.on("close", () => resolve());
    child.stdin.end(task.prompt);
  });
  r.seconds = Math.round((Date.now() - started) / 1000);
  writeFileSync(join(dir, "transcript.jsonl"), transcript.join("\n"));

  // Stop the server (it saves), then render and review every frame.
  const exited = new Promise((res) => server.once("exit", res));
  server.kill("SIGTERM");
  await exited;
  r.problems = await score(design, dir);
  return r;
}

// EVAL_RESCORE=1: only re-score designs from an earlier run of this label (e.g. after improving the review).
if (process.env.EVAL_RESCORE) {
  for (const t of TASKS.filter((t) => !only.length || only.includes(t.id))) {
    const dir = join(out, label, t.id);
    const p = await score(join(dir, "design.design"), dir);
    console.log(`${t.id}: ${p.errors} errors, ${p.warnings} warnings${p.samples.length ? `\n  ${p.samples.join("\n  ")}` : ""}`);
  }
  await closeRenderer();
  process.exit(0);
}

const tasks = TASKS.filter((t) => !only.length || only.includes(t.id));
const results = await Promise.all(tasks.map((t, i) => runTask(t, basePort + i)));
await closeRenderer();

const lines = [
  `# Eval: ${label} (${model})`,
  "",
  "| task | ok | turns | tool calls | tool errors | seconds | cost $ | design errors | design warnings |",
  "|---|---|---|---|---|---|---|---|---|",
  ...results.map(
    (r) =>
      `| ${r.task} | ${r.ok ? "yes" : "no"} | ${r.turns} | ${r.calls} | ${r.errors} | ${r.seconds} | ${r.cost.toFixed(2)} | ${r.problems.errors} | ${r.problems.warnings} |`,
  ),
  "",
  ...results.flatMap((r) => [
    `## ${r.task}`,
    `tools: ${Object.entries(r.byTool)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}×${v}`)
      .join(", ")}`,
    ...(r.errorSamples.length ? ["tool errors:", ...r.errorSamples.map((e) => `- ${e}`)] : []),
    ...(r.problems.samples.length ? ["design problems:", ...r.problems.samples.map((e) => `- ${e}`)] : []),
    `final: ${r.final}`,
    "",
  ]),
];
writeFileSync(join(out, label, "report.md"), lines.join("\n"));
console.log(lines.join("\n"));
process.exit(0);
