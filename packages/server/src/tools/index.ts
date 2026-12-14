/**
 * The tools agents use (tools/registry.ts has the registry and how calls run). Importing the
 * groups registers their tools, in this order (the order agents see them in).
 */
import "./orient";
import "./draw";
import "./shape";
import "./components";
import "./tokens";
import "./pages";
import "./comments";
import "./media";
import "./history";
import "./more";

export * from "./registry";
