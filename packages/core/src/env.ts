/**
 * Environment variables for the chat's providers (Settings › AI chat). Claude Code is a program, so it gets any you set.
 * Anthropic and OpenAI are asked by Forma itself, which goes by the same names their own SDKs do.
 */

/** By name. An empty value leaves out one that Forma was started with. */
export type EnvVars = Record<string, string>;
/** As the editor gets it: without `value` there is one, which isn't shown again. */
export type EnvVar = { name: string; value?: string };

type Hint = { name: string; about: string };

/** What's worth offering, the most useful first. For all but Claude Code that's everything there is. */
export const ENV_HINTS: Partial<Record<string, Hint[]>> = {
  "claude-code": [
    { name: "CLAUDE_CONFIG_DIR", about: "Folder for settings and sign-in" },
    { name: "ANTHROPIC_BASE_URL", about: "Where requests go, such as a gateway" },
    { name: "ANTHROPIC_AUTH_TOKEN", about: "Token for a gateway" },
    { name: "ANTHROPIC_API_KEY", about: "Used instead of your Claude plan" },
    { name: "ANTHROPIC_CUSTOM_HEADERS", about: "An extra header, as Name: value" },
    { name: "ANTHROPIC_DEFAULT_OPUS_MODEL", about: "The model Opus stands for" },
    { name: "ANTHROPIC_DEFAULT_SONNET_MODEL", about: "The model Sonnet stands for" },
    { name: "ANTHROPIC_DEFAULT_HAIKU_MODEL", about: "The model Haiku stands for" },
    { name: "HTTPS_PROXY", about: "Proxy server" },
    { name: "NO_PROXY", about: "Addresses that skip the proxy" },
    { name: "NODE_EXTRA_CA_CERTS", about: "File with extra certificates" },
    { name: "CLAUDE_CODE_USE_BEDROCK", about: "1 to use Amazon Bedrock" },
    { name: "CLAUDE_CODE_USE_VERTEX", about: "1 to use Google Cloud" },
    { name: "CLAUDE_CODE_USE_FOUNDRY", about: "1 to use Microsoft Foundry" },
    { name: "AWS_PROFILE", about: "AWS profile for Bedrock" },
    { name: "AWS_REGION", about: "AWS region for Bedrock" },
    { name: "CLAUDE_CODE_MAX_OUTPUT_TOKENS", about: "Longest answer, in tokens" },
    { name: "API_TIMEOUT_MS", about: "How long a request may take, in ms" },
    { name: "MCP_TOOL_TIMEOUT", about: "How long an MCP tool may take, in ms" },
    { name: "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", about: "1 to turn off telemetry" },
  ],
  anthropic: [
    { name: "ANTHROPIC_BASE_URL", about: "Where requests go, such as a gateway" },
    { name: "ANTHROPIC_AUTH_TOKEN", about: "Used instead of the API key" },
    { name: "ANTHROPIC_CUSTOM_HEADERS", about: "An extra header, as Name: value" },
  ],
  openai: [
    { name: "OPENAI_BASE_URL", about: "Where requests go, such as a gateway" },
    { name: "OPENAI_ORG_ID", about: "Organization the usage counts for" },
    { name: "OPENAI_PROJECT_ID", about: "Project the usage counts for" },
    { name: "OPENAI_CUSTOM_HEADERS", about: "An extra header, as Name: value" },
  ],
};

/** Why a provider can't have this variable, for the person; undefined when it can. */
export function envProblem(provider: string, name: string, value = ""): string | undefined {
  const hints = ENV_HINTS[provider];
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name.length > 128) return "Use letters, numbers and _ for the name.";
  if (provider !== "claude-code") {
    if (/_API_KEY$/.test(name)) return "That's the API key above.";
    if (!hints?.some((h) => h.name === name)) return `Forma doesn't use ${name} here.`;
  }
  // Forma doesn't keep anyone's Claude sign-in (server/src/chat/claudeCode.ts).
  if (/^CLAUDE_CODE_OAUTH/.test(name)) return "Sign in with Claude Code itself: Forma doesn't keep Claude sign-ins.";
  if (value && /_BASE_URL$/.test(name) && !(/^https?:/.test(value) && URL.canParse(value)))
    return "The URL must start with http:// or https://.";
}

/** A value that isn't shown again once it's saved: a key, a token, an address with a password in it. */
export const isSecretEnv = (name: string, value = "") =>
  /(^|_)(API_?KEY|KEY|TOKEN|SECRET|PASS|PASSWORD|PASSPHRASE|HEADERS)(_|$)/i.test(name) || /^[\w+.-]+:\/\/[^/]*@/.test(value);
