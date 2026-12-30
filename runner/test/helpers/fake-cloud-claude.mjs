#!/usr/bin/env node
// A stand-in for Cloud's own Claude Code, asked for a few words on a login
// (ClaudeAdapter.tryLogin). Beside it, `says` is what becomes of them (answer,
// limit, signedOut, unreachable or hang) and `seen` gets a line for each run.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const beside = (name) => path.join(path.dirname(process.argv[1]), name);
const out = (v) => process.stdout.write(`${JSON.stringify({ session_id: 's', uuid: crypto.randomUUID(), ...v })}\n`);
const seen = { args: process.argv.slice(2), env: process.env, cwd: process.cwd(), files: fs.readdirSync('.'), mode: fs.statSync('.').mode & 0o777 };
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], agents: [], models: [], output_style: 'default', available_output_styles: [], account: {} } } });
  if (m.type !== 'user') return;
  fs.appendFileSync(beside('seen'), `${JSON.stringify({ ...seen, said: m.message.content })}\n`);
  const [says, resetsAt] = fs.readFileSync(beside('says'), 'utf8').split(' ');
  if (says === 'hang') return;
  out({ type: 'system', subtype: 'init', model: 'claude-opus-5-6', cwd: '.', tools: [], mcp_servers: [], claude_code_version: '2.1.310' });
  if (says === 'limit') out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: Number(resetsAt) } });
  const wrong = { limit: "You've hit your limit", signedOut: 'Failed to authenticate: OAuth token has expired. Please run /login', unreachable: "API Error: Can't reach the API server" }[says];
  out({ type: 'result', subtype: 'success', is_error: Boolean(wrong), result: wrong ?? 'OK', num_turns: 1, duration_ms: 1, total_cost_usd: 0, usage: {} });
});
