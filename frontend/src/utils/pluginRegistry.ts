import { registerPlugin } from '@capacitor/core';

/**
 * Capacitor refuses a second registerPlugin() for the same name ("Cannot
 * register plugins twice"). That fires whenever a module's top-level
 * registration is evaluated more than once: Vite HMR re-evaluates modules
 * after edits, and some plugins are legitimately registered from two modules
 * (CallPermissions from services/callPermissions.ts AND PermissionService.ts,
 * MediaStoreSaver from mediaDownload.ts AND reels/shareService.ts).
 *
 * Park the proxy in a globalThis map keyed by plugin name so any later
 * evaluation — HMR, duplicate import graph, whatever — reuses the first
 * registration instead of throwing.
 */
type PluginRegistry = Map<string, unknown>;

const REGISTRY_KEY = '__sparkleCapacitorPlugins';

function getRegistry(): PluginRegistry {
  const g = globalThis as unknown as { [REGISTRY_KEY]?: PluginRegistry };
  if (!g[REGISTRY_KEY]) g[REGISTRY_KEY] = new Map<string, unknown>();
  return g[REGISTRY_KEY];
}

export function registerPluginOnce<T>(name: string): T {
  const registry = getRegistry();
  const existing = registry.get(name);
  if (existing !== undefined) return existing as T;
  const plugin = registerPlugin<T>(name);
  registry.set(name, plugin);
  return plugin;
}