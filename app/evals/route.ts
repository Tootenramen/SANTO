// A configured local model server for the evals, loaded exactly as the app loads it: Tools/santo_<name>.json (or
// SANTO_<NAME>_CONFIG) plus that server's token variable, private network only. No token, no config: no route, and
// the eval stops instead of scoring something else.
import { createLocalProvider, loadLocalModels, LOCAL_SPECS } from "../server/ai/labase.ts";
import type { LocalName } from "../server/ai/labase.ts";
import type { AIProvider } from "../server/ai/provider.ts";

export function localRouteOrExit(name: LocalName): AIProvider {
  const load = loadLocalModels(process.env, { autoDefaults: true }).loads[name];
  const spec = LOCAL_SPECS[name];
  if (!load.config?.enabled || !process.env[spec.tokenEnv]?.trim()) {
    console.error(`${spec.label} is not usable here (${load.problems.join("; ") || `needs an enabled config and ${spec.tokenEnv}`}); refusing to pretend.`);
    process.exit(2);
  }
  return createLocalProvider(name, load.config);
}
