// Google's own MCP servers for Drive, Docs and Sheets, on one sign-in that
// can read everything in the owner's Drive but change only files made
// through it. What Google leaves open is closed here rather than in the
// policy, so a policy.json that doesn't know these services can't open it:
// agents never share a file, move it (into a shared folder is sharing it)
// or put it in the bin.

const SCOPE_ROOT = "https://www.googleapis.com/auth/";
export const FILES_SCOPES = [`${SCOPE_ROOT}drive.readonly`, `${SCOPE_ROOT}drive.file`];

// v1self is the set without Google's share_file and request_access.
const FILES_SERVER = /^https:\/\/(drive|docs|sheets)mcp\.googleapis\.com\/mcp\/v1self$/;

/** The only addresses the sign-in is ever sent to. */
export function isFilesServer(url: string): boolean {
  return FILES_SERVER.test(url);
}

// By name, not by Google's readOnlyHint: a wrong hint would let a tool
// that changes something through. A new one waits until it's added here.
const READ_TOOLS = new Set([
  "search_files",
  "list_recent_files",
  "get_file_metadata",
  "get_file_permissions",
  "get_shared_drive_metadata",
  "list_file_revisions",
  "read_file_content",
  "download_file_content",
  "read_doc",
  "get_values",
  "get_spreadsheet",
]);

// The tools that change something, each with the arguments it may be given:
// null for any, as those edit only what's inside a file. Listed by what's
// allowed, because Google also takes an argument's other spelling
// (parent_id) and may add more.
const WRITE_TOOLS = new Map<string, readonly string[] | null>([
  [
    "create_file",
    ["title", "textContent", "base64Content", "content", "contentMimeType", "mimeType", "disableConversionToGoogleType", "pregeneratedId", "addAppProperties"],
  ],
  // The copy goes beside the original, or in My Drive.
  ["copy_file", ["fileId", "title", "pregeneratedId"]],
  [
    "update_file",
    ["fileId", "title", "description", "etag", "starred", "folderColorRgb", "readOnly", "readOnlyReason", "upsertAppProperties", "removeAppProperties"],
  ],
  ["update_doc", null],
  ["update_spreadsheet", null],
  ["update_values", null],
  ["update_formulas", null],
  ["append_values", null],
  ["batch_clear_values", null],
  ["insert_dimension", null],
  ["copy_sheet_to_another_spreadsheet", null],
]);

type FilesTool = { name: string; inputSchema: Record<string, unknown> };

/** Google's tools as agents get them: reads and the writes above, without the arguments they can't set. */
export function limitFilesTools<T extends FilesTool>(tools: readonly T[]): T[] {
  return tools
    .filter((tool) => READ_TOOLS.has(tool.name) || WRITE_TOOLS.has(tool.name))
    .map((tool) => {
      const allowed = WRITE_TOOLS.get(tool.name);
      const properties = tool.inputSchema.properties;
      if (!allowed || typeof properties !== "object" || properties === null) return tool;
      const kept = Object.fromEntries(Object.entries(properties).filter(([name]) => allowed.includes(name)));
      return { ...tool, inputSchema: { ...tool.inputSchema, properties: kept } };
    });
}

// A batch update names its kind as its key (deleteProtectedRange), in either
// spelling. A protection can follow a named range, so changing one of those counts.
function changesProtection(request: unknown): boolean {
  return typeof request === "object" && request !== null && Object.keys(request).some((kind) => /protectedrange|(update|delete)namedrange/i.test(kind.replaceAll("_", "")));
}

/** Why a call can't go to Google, if it can't. */
export function findFilesRefusal(tool: string, args: Record<string, unknown>): string | undefined {
  if (READ_TOOLS.has(tool)) return undefined;
  if (!WRITE_TOOLS.has(tool)) return `Agents can't use ${tool}.`;
  if (tool === "update_spreadsheet" && [args.requests].flat().some(changesProtection)) {
    return "Agents can't change protected ranges, which say who may edit those cells.";
  }
  const allowed = WRITE_TOOLS.get(tool);
  const refused = allowed && Object.keys(args).filter((name) => !allowed.includes(name));
  if (!refused?.length) return undefined;
  return `Agents can't set ${refused.join(", ")} with ${tool}. New files go in My Drive, and the user moves or shares them.`;
}
