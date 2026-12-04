import { readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Dynamically load all tools from the tools/ directory.
 *
 * Each tool module exports: { name, tools, systemPrompt, requires?, createHandler }
 *   - requires: optional dependency key (e.g. "fileManager").
 *     If set and the dependency isn't in `deps`, the tool is skipped.
 *   - createHandler(deps): returns an async (toolName, toolInput) => result function.
 *
 * A tool that fails to load (its import rejects — e.g. a missing package in a
 * stale node_modules — or its createHandler throws) is logged and skipped, so
 * the other tools and the rest of startup still run.
 *
 * `toolsDir` defaults to this directory; tests pass a fixture directory.
 *
 * Returns { tools, systemPrompt, handleToolCall, startBackgroundTasks }.
 */
export async function loadTools(deps = {}, { toolsDir = __dirname } = {}) {
  const loaded = [];

  for (const dir of readdirSync(toolsDir, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;

    let toolModule;
    let handler;
    try {
      const mod = await import(pathToFileURL(join(toolsDir, dir.name, "skill.js")).href);
      toolModule = mod.default;

      // Skip if required dependency isn't available
      if (toolModule.requires && !deps[toolModule.requires]) {
        console.log(`  ⏭️  Tool "${toolModule.name}" skipped (missing ${toolModule.requires})`);
        continue;
      }

      handler = toolModule.createHandler(deps);
    } catch (err) {
      console.error(`  ❌ Tool "${dir.name}" failed to load: ${err?.message || err}`);
      continue;
    }

    loaded.push({ ...toolModule, handler });

    const toolCount = toolModule.tools.length;
    console.log(`  ✅ Tool "${toolModule.name}" loaded${toolCount ? ` (${toolCount} tools)` : ""}`);
  }

  // Build the tool→handler routing map
  const handlers = new Map();
  for (const toolModule of loaded) {
    for (const tool of toolModule.tools) {
      handlers.set(tool.name, toolModule.handler);
    }
  }

  // Collect tool modules that have background tasks
  const backgroundModules = loaded.filter((s) => typeof s.start === "function");

  return {
    tools: loaded.flatMap((s) => s.tools),
    systemPrompt: loaded.map((s) => s.systemPrompt).filter(Boolean).join(""),
    async handleToolCall(toolName, toolInput) {
      const handler = handlers.get(toolName);
      if (!handler) return `Unknown tool: ${toolName}`;
      return handler(toolName, toolInput);
    },
    async startBackgroundTasks(context) {
      const stops = [];
      for (const mod of backgroundModules) {
        const stop = await mod.start({ ...context, ...deps });
        stops.push(stop);
        console.log(`   🔄 Tool "${mod.name}" background tasks started`);
      }
      return () => stops.forEach((stop) => stop());
    },
  };
}
