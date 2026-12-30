#!/usr/bin/env node
// A stand-in for Claude Code inside a fake Sprite: enough of its stream-json
// for the Agent SDK to run turns on it. What it does is what it's told:
//   run <shell>       runs it where it is, and replies with what that printed
//   say <text>        replies with it
//   big <n>           replies with n KB, as one line
//   slow <ms>         replies after a while, having said it started
//   when <file> <any of these>   once that's in its home
//   remember <x>, recall   across a resume
//   heard             everything it was ever sent
//   env               its environment's names, and where it is
//   tool <name> <json>    one of Threadbear's own tools
//   use <name> <json>     asks whether it may, as before any tool, and says what it was told
//   event <json>      any line at all, then `ok`
//   die <code>, fail <shell>   the second says what that printed on stderr first
//   out <limit|signedOut>   says its login is, as Claude Code does, and fails the turn
//   flood <n>         n lines of 100 KB, each counted in ~/.flood once it's out, after a reply
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('2.1.310 (Claude Code)');
  process.exit(0);
}
const after = (name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const id = after('--resume') ?? after('--session-id') ?? crypto.randomUUID();
const file = path.join(process.env.HOME, '.claude', 'projects', `${id}.json`);
const out = (v) => process.stdout.write(`${JSON.stringify(v)}\n`);
if (after('--resume') && !fs.existsSync(file)) {
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${id}`], session_id: id, uuid: crypto.randomUUID(), num_turns: 0, duration_ms: 0 });
  process.exit(1);
}
const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { turns: 0 };
const save = () => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state));
};

const waiting = new Map();
const ask = (request) => {
  const request_id = crypto.randomUUID();
  return new Promise((resolve) => {
    waiting.set(request_id, resolve);
    out({ type: 'control_request', request_id, request });
  });
};
const answer = async (text) => {
  const [, what, rest = ''] = /^(\w+) ?([^]*)$/.exec(text) ?? [];
  if (what === 'when') {
    const [, file, more] = /^(\S+) ([^]*)$/.exec(rest);
    while (!fs.existsSync(path.join(process.env.HOME, file))) await new Promise((r) => setTimeout(r, 20));
    return answer(more);
  }
  if (what === 'run') return execFileSync('bash', ['-c', rest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() || 'done';
  if (what === 'big') return 'x'.repeat(Number(rest) * 1024);
  if (what === 'slow') {
    fs.appendFileSync(path.join(process.env.HOME, '.slow'), `start ${process.pid}\n`);
    // eslint-disable-next-line mikecann-lint/no-sleep-in-tests -- a turn that takes a while is what's asked for
    await new Promise((r) => setTimeout(r, Number(rest)));
    fs.appendFileSync(path.join(process.env.HOME, '.slow'), `end ${process.pid}\n`);
    return 'slept';
  }
  if (what === 'heard') return JSON.stringify(state.heard);
  if (what === 'remember') return (state.kept = rest), 'kept';
  if (what === 'recall') return `${state.kept} after ${state.turns}`;
  if (what === 'env') return JSON.stringify({ names: Object.keys(process.env).sort(), cwd: process.cwd(), args });
  if (what === 'event') return out(JSON.parse(rest)), 'ok';
  if (what === 'die') process.exit(Number(rest));
  if (what === 'fail') {
    process.stderr.write(`${execFileSync('bash', ['-c', rest], { encoding: 'utf8' })}\n`);
    process.exit(1);
  }
  if (what === 'flood') {
    out({ type: 'assistant', session_id: id, uuid: crypto.randomUUID(), parent_tool_use_id: null, message: { id: 'msg_flood', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: '![a](~/.shot.png)' }], usage: {} } });
    for (let i = 1; i <= Number(rest); i++) {
      await new Promise((r) => process.stdout.write(`${JSON.stringify({ type: 'system', subtype: 'nothing', session_id: id, uuid: crypto.randomUUID(), pad: 'x'.repeat(100 * 1024) })}\n`, r));
      fs.writeFileSync(path.join(process.env.HOME, '.flood'), String(i));
    }
    return 'flooded';
  }
  if (what === 'use') {
    const [, name, json] = /^(\S+) ([^]*)$/.exec(rest);
    const tool_use_id = `toolu_${crypto.randomUUID()}`;
    out({ type: 'assistant', session_id: id, uuid: crypto.randomUUID(), parent_tool_use_id: null, message: { id: `msg_${tool_use_id}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'tool_use', id: tool_use_id, name, input: JSON.parse(json) }], usage: {} } });
    return JSON.stringify((await ask({ subtype: 'can_use_tool', tool_name: name, input: JSON.parse(json), tool_use_id })).response);
  }
  if (what === 'tool') {
    const [, name, json] = /^(\S+) ([^]*)$/.exec(rest);
    const said = await ask({ subtype: 'mcp_message', server_name: 'threadbear', message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: JSON.parse(json) } } });
    return JSON.stringify(said.response?.mcp_response?.result ?? said);
  }
  return rest || text;
};

let turns = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.type === 'control_response') {
    waiting.get(m.response.request_id)?.(m.response);
  } else if (m.type === 'control_request') {
    fs.appendFileSync(path.join(process.env.HOME, '.asked'), `${l}\n`);
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], agents: [], models: [], output_style: 'default', available_output_styles: [], account: {} } } });
  } else if (m.type === 'user') {
    turns = turns.then(async () => {
      const { content } = m.message;
      const text = typeof content === 'string' ? content : content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      const pictures = Array.isArray(content) ? content.filter((c) => c.type === 'image').length : 0;
      // (The runner puts its own words before what was sent.)
      const line = text.split('\n').findLast((x) => /^(when|run|say|big|slow|remember|recall|heard|env|event|die|fail|flood|tool|use|out)\b/.test(x)) ?? 'say ok';
      // Has it, and never gets to it.
      if (fs.existsSync(path.join(process.env.HOME, '.hang'))) await new Promise(() => {});
      state.turns++;
      (state.heard ??= []).push(text);
      // As the real one does, before it answers.
      save();
      if (m.uuid) out({ type: 'command_lifecycle', command_uuid: m.uuid, state: 'started', session_id: id, uuid: crypto.randomUUID() });
      out({ type: 'system', subtype: 'init', session_id: id, uuid: crypto.randomUUID(), model: 'claude-opus-5-6', cwd: process.cwd(), tools: [], mcp_servers: [], slash_commands: [], apiKeySource: 'none', permissionMode: 'default', claude_code_version: '2.1.310', output_style: 'default', skills: [], plugins: [], agents: [] });
      // (~/.out: every turn goes so.)
      const every = fs.existsSync(path.join(process.env.HOME, '.out'));
      if (every || /^out /.test(line)) {
        const limit = every || line === 'out limit';
        if (limit) out({ type: 'rate_limit_event', session_id: id, uuid: crypto.randomUUID(), rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', utilization: 1, resetsAt: 4102444800 } });
        out({ type: 'result', subtype: 'success', is_error: true, result: limit ? "You've hit your limit" : 'Please run /login', session_id: id, uuid: crypto.randomUUID(), num_turns: 1, duration_ms: 1, total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] });
        return;
      }
      let said;
      try {
        said = await answer(line);
      } catch (e) {
        said = `failed: ${e.stderr || e.message}`;
      }
      if (pictures) said = `${pictures} pictures, ${said}`;
      save();
      out({ type: 'assistant', session_id: id, uuid: crypto.randomUUID(), parent_tool_use_id: null, message: { id: `msg_${crypto.randomUUID()}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: said }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      out({ type: 'result', subtype: 'success', is_error: false, result: said, session_id: id, uuid: crypto.randomUUID(), num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], stop_reason: 'end_turn' });
    });
  }
}).on('close', () => void turns.then(() => process.exit(0)));
