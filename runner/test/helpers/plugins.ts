// A plugin that adds things you see (docs/protocol/plugins.md), on in a
// harness's runner, for tests that aren't about plugins themselves.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AgentPluginsStore, PLUGIN_SCHEMA_V1 } from '../../src/agent-plugins.ts';
import { createLogger } from '../../src/log.ts';
import { PluginEngine } from '../../src/plugin-engine.ts';
import { PluginPanels } from '../../src/plugin-panels.ts';
import { PLUGIN_NAMESPACE } from '../../src/plugin-ui.ts';
import type { Harness } from './fakes.ts';
import { tmpDir } from './tmp.ts';

export type PluginUi = { reach?: unknown; contributions: unknown[] };

export function writePlugin(dir: string, name: string, ui: PluginUi, scripts: Record<string, string> = {}): string {
  const own = path.join(dir, PLUGIN_NAMESPACE);
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA_V1, name, version: '1.0.0', extensions: { [PLUGIN_NAMESPACE]: { api: 1, ui: `${PLUGIN_NAMESPACE}/ui.json` } } }));
  fs.writeFileSync(path.join(own, 'ui.json'), JSON.stringify(ui));
  for (const [file, text] of Object.entries(scripts)) fs.writeFileSync(path.join(own, file), text);
  return dir;
}

// The harness's runner given a list of plugins of its own: `turnOn` adds one
// and says yes to it, and `start` presses Start for a project. One with a
// read needs an `engine` the test stops, and a button that has just come takes no
// press for 5 s of `now`.
export function pluginsFor(h: Harness, engine = new PluginEngine(), now = Date.now) {
  const root = fs.realpathSync(tmpDir('tb-plugins-'));
  const log = createLogger(null);
  const store = new AgentPluginsStore({ dataDir: path.join(root, 'data'), homeDir: path.join(root, 'home'), log, publish: () => {}, skillRoots: () => [] });
  h.runner.pluginPanels = new PluginPanels({ plugins: store, engine, log, now, changed: (cwd) => h.runner.rereadPluginPanels(cwd) });
  return {
    store,
    turnOn(name: string, ui: PluginUi, scripts?: Record<string, string>): string {
      store.add(writePlugin(path.join(root, name), name, ui, scripts));
      const { id, digest } = store.reload().plugins.find((p) => p.name === name)!;
      store.trust(id, true, digest!);
      return id;
    },
    start(id: string, project: string): void {
      const { running } = store.list().plugins.find((p) => p.id === id)!;
      assert.equal(store.startIn(id, running!.digest, project), true, `Start in ${project}`);
    },
  };
}
