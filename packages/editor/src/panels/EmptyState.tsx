import { useState } from "react";
import { useEditor } from "../state";
import { Code } from "../ui/highlight";

function useMcpCommand() {
  const server = useEditor((s) => s.server);
  const url = server?.mcpUrl ?? `${location.origin}/mcp`;
  return `claude mcp add --transport http design ${url}`;
}

export function ConnectCard({ compact = false }: { compact?: boolean }) {
  const cmd = useMcpCommand();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className={"connect-card" + (compact ? " is-compact" : "")}>
      <p className="connect-title">Connect your AI</p>
      <p className="connect-body">
        Add this canvas to Claude Code (or any MCP client) using your own subscription:
      </p>
      <div className="command">
        <Code code={cmd} lang="shell" />
        <button className="btn" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
      </div>
    </div>
  );
}

export function EmptyState() {
  return (
    <div className="empty-state" onPointerDown={(e) => e.stopPropagation()}>
      <h1>Empty canvas</h1>
      <p>Ask your agent to design something, for example “Design a landing page for a coffee subscription.” Frames appear here as it works.</p>
      <ConnectCard />
    </div>
  );
}
