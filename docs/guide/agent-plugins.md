## Agent plugins
<!-- slug: agent-plugins -->

Agent plugins let you load portable [agent-plugins.org](https://agent-plugins.org/) v1.0.0 folders into Threadbear once and use their skills and MCP servers across Claude Code, Codex and OpenCode threads.

You add and manage them in **Settings > Plugins** (⌘,). The same folder can add buttons, side panels and checks to your threads too: those are on the **Plugins** page, in [Plugins](plugins.md).

### What a plugin folder looks like

An Agent Plugins v1.0.0 package is a local folder with a root `plugin.json` manifest, plus optional skills and MCP servers in fixed locations:

```text
my-plugin/
├── plugin.json
├── skills/
│   └── billing/
│       └── SKILL.md
└── mcp.json
```

- `plugin.json` declares the v1.0.0 `$schema` (`https://agent-plugins.org/schemas/1.0.0/plugin.schema.json`), `name`, optional metadata (`version`, `description`, `author`), and any client-specific `extensions` namespaces (which Threadbear ignores safely).
- `skills/` holds immediate child folders with a `SKILL.md` file whose frontmatter `name` matches its folder name.
- `mcp.json` declares `stdio`, `streamable-http` or `sse` MCP servers using the v1.0.0 MCP schema (`https://agent-plugins.org/schemas/1.0.0/mcp.schema.json`). Threadbear expands `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` and keeps every path contained inside the plugin root.

### Adding and trusting a plugin

1. Open **Settings > Plugins** (⌘,) and click **Add folder…** to pick a local plugin directory.
2. Expand the plugin's row to inspect its skills, MCP servers, ignored client extensions and any validation warnings.
3. A plugin with skills or MCP servers starts off until you click **Trust & turn on**, which shows the skills and the exact commands or URLs you are approving. A skill is instructions your agents follow with the thread's access, so it's trusted like a server.
4. Click **Reload** after editing `plugin.json`, `mcp.json` or a skill on disk. Trusting covers every file in the plugin folder, not just the ones `mcp.json` names, and the program each command finds on PATH (so after upgrading node or Python with Homebrew, trust the plugin again). If any of them changes after you trusted it, Threadbear unlinks its skills and stops injecting its MCP servers (checked again as each thread's session starts) until you review and click **Trust changes** (**Review…** for one that also adds buttons or panels, which opens it on the Plugins page).

Skills and MCP servers both come from a read-only copy of the folder Threadbear makes when you trust it, so a later edit to the folder (yours, a contributor's, or an agent's) reaches no thread until you trust it again, and put anything a server writes in `${PLUGIN_DATA}`. Outside Full access, an agent's edit of any file in an added plugin's folder always asks you first. A server started through a package runner that downloads code as it starts (`npx`, `pnpm dlx`, `bunx`, `uvx` and the like) is skipped, even with a pinned version: install the package into the plugin folder and run it from there (for example `./node_modules/.bin/<tool>`). A folder bigger than 10,000 files or 100 MB, or with a link pointing outside it (a Python venv made without `--copies`, say), can't be trusted to run servers, and a server whose arguments or environment name a file outside the folder (other than in `${PLUGIN_DATA}`) is skipped.

### How plugins bridge across harnesses

- **Skills** from enabled, trusted plugins are symlinked into your Claude Code (`~/.claude/skills`), Codex (`~/.codex/skills`) and OpenCode (`~/.config/opencode/skills`) skills folders, pointing at the read-only copy, never the plugin folder itself. Threadbear records the exact links it created in `agent-plugins-links.json` inside its data folder, never overwrites a skill you already have, and removes its own links when you turn a plugin off or remove it (and any link an older Threadbear made straight into an enabled plugin's folder).
- **MCP servers** from enabled, trusted plugins are passed into new sessions on Claude Code, Codex and OpenCode, with each plugin given its own writable `PLUGIN_DATA` folder.
- **Safety boundaries:** Agent threads cannot add, trust, enable, reload or remove plugins over RPC. Only you can manage plugins, in **Settings > Plugins** or on the **Plugins** page.
