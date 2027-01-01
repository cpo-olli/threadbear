// /connect: where an agent outside Threadbear (claude.ai, Claude Code) is
// let in to the backend's MCP server (convex/mcp.ts), and where the ones
// let in are listed.
//
// With ?request=<id> it's the consent page. An agent that starts connecting
// is sent here by the MCP server's /mcp/oauth/authorize, and Allow or Deny
// calls mcp:authorize, which answers with the address to send the browser
// back to. Without a request it lists the connected agents and API keys
// (mcp:connections), with Disconnect, Connect an agent and a form that makes an
// API key.
//
// Anyone can start connecting an agent of their own and send somebody else the
// link to its request, so there's only something to allow for ten minutes after
// Connect an agent is pressed here, once (convex/outsideAgents.ts openWindow).
// Outside that the consent page says so, and has no button or link that opens
// it: whoever sent the link would only have to say to press that first.
//
// Those need this browser signed in, since the functions take its token
// (App.tsx shows the sign-in page otherwise). Only the browser the agent sent
// here is ever sent back to it: a request allowed in one browser for another
// could be a link somebody else sent.
//
// It's an experiment (convex/outsideAgents.ts): while it's off, both pages say
// so in the backend's words, which name where the switch is.
import { useEffect, useState, type ReactNode } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '../../convex/_generated/api';
import { go } from './route';
import { day } from './format';
import type { FunctionReturnType } from 'convex/server';

const SCOPE_WORDS: Record<string, string> = { 'threads:read': 'read', 'threads:write': 'send messages and start threads' };

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="signin connect">
      <img src="/icon.png" alt="" width={72} height={72} />
      {children}
    </main>
  );
}

// What a failed call says: the backend's own words when it refused, else
// that it couldn't be reached.
function problem(e: unknown): string {
  if (e instanceof ConvexError) {
    const data = e.data as { message?: string } | string;
    return typeof data === 'string' ? data : (data.message ?? 'Threadbear refused that.');
  }
  return 'Threadbear couldn’t be reached. Check the connection and try again.';
}

/** The request a /connect address is about, if it names one. */
function connectRequestId(): string | null {
  return new URLSearchParams(location.search).get('request');
}

export function ConnectPage({ token }: { token: string }) {
  const requestId = connectRequestId();
  return requestId ? <Consent token={token} requestId={requestId} /> : <Connections token={token} />;
}

function SwitchedOff({ children }: { children: ReactNode }) {
  return (
    <Page>
      <h1>Agents outside Threadbear can’t connect</h1>
      <p>{children}</p>
    </Page>
  );
}

// Whether that time is still to come. The page draws itself again as it
// passes, which nothing the backend sends would make it do.
function useBefore(until: number | undefined): boolean {
  const [passed, setPassed] = useState<number>();
  useEffect(() => {
    if (until === undefined) return;
    const timer = setTimeout(() => setPassed(until), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  return until !== undefined && passed !== until;
}

type AuthRequest = FunctionReturnType<typeof api.mcp.authRequest>;

function Consent({ token, requestId }: { token: string; requestId: string }) {
  const now = useQuery(api.mcp.authRequest, { token, requestId });
  // As it was when a button was pressed: allowing one ends it, and the page
  // stays as it is until the browser has gone back to the agent.
  const [pressed, setPressed] = useState<AuthRequest>();
  const request = pressed ?? now;
  const open = useBefore(request && 'until' in request ? request.until : undefined);
  const authorize = useAction(api.mcp.authorize);
  // Which button was pressed, while its answer is on its way: both are
  // disabled until then, and the page leaves for the agent when it lands.
  const [deciding, setDeciding] = useState<'allow' | 'deny' | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (request === undefined)
    return (
      <Page>
        <h1>Threadbear</h1>
        <p>Loading…</p>
      </Page>
    );
  if (request && 'off' in request) return <SwitchedOff>{request.off}</SwitchedOff>;
  if (request && ('closed' in request || (!open && !pressed)))
    return (
      <Page>
        <h1>No agent to connect</h1>
        <p>Nobody asked to connect an agent from Threadbear just now, so there’s nothing to allow here.</p>
        <p className="muted small">If you’re connecting one yourself, start from Connected agents, in Threadbear’s menu on this website, then connect again from the agent. If a link brought you here, you can close this page.</p>
      </Page>
    );
  if (request === null || request.status !== 'pending')
    return (
      <Page>
        <h1>This request has ended</h1>
        <p className="muted">A request to connect lasts ten minutes and can be answered once. Start connecting again from your agent.</p>
      </Page>
    );
  const decide = async (approve: boolean) => {
    setDeciding(approve ? 'allow' : 'deny');
    setPressed(request);
    setFailed(null);
    try {
      const { redirectUrl } = await authorize({ token, requestId, approve });
      window.location.assign(redirectUrl);
    } catch (e) {
      setFailed(problem(e));
      setPressed(undefined);
      setDeciding(null);
    }
  };
  const canSend = request.scopes.some((s) => s.name === 'threads:write');
  return (
    <Page>
      <h1>Connect an agent to Threadbear?</h1>
      <p>
        An agent that calls itself <b>“{request.clientName ?? 'An agent'}”</b> is asking to:
      </p>
      <ul className="connect-scopes">
        {request.scopes.map((s) => (
          <li key={s.name}>{s.description}</li>
        ))}
      </ul>
      {canSend ? <p className="muted small">What it sends never counts as yours. A thread it writes in, or starts, works on Auto at most and asks you before it sends anything out, until you write there yourself.</p> : null}
      <p className="muted small">
        Nobody has checked that name: any app can use any name. {request.redirectHost || request.redirectApp ? <>Allowing hands the connection to <b>{request.redirectHost ?? request.redirectApp}</b>{request.redirectApp ? ', an app on this device' : ''}. </> : null}
        Only allow this if you started connecting an agent yourself just now, and that’s where it lives. If a link brought you here, press Deny.
      </p>
      {request.redirectHost && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(request.redirectHost) ? <p className="muted small">That address is a program on the computer this browser is on, such as Claude Code in a terminal there.</p> : null}
      {failed ? <p className="connect-failed">{failed}</p> : null}
      <div className="connect-buttons">
        <button className="btn" disabled={deciding !== null} title="Refuse, and go back to the agent" onClick={() => void decide(false)}>
          {deciding === 'deny' ? <span className="spinner" /> : null}
          Deny
        </button>
        <button className="btn primary" disabled={deciding !== null} title="Let this agent use your threads, and go back to it" onClick={() => void decide(true)}>
          {deciding === 'allow' ? <span className="spinner" /> : null}
          Allow
        </button>
      </div>
    </Page>
  );
}

function Connections({ token }: { token: string }) {
  const data = useQuery(api.mcp.connections, { token });
  const revoke = useMutation(api.mcp.revokeConnection);
  const createApiKey = useAction(api.mcp.createApiKey);
  const openConnecting = useMutation(api.mcp.openConnecting);
  const open = useBefore(data?.connecting?.until);
  const [opening, setOpening] = useState(false);
  // The connection whose Disconnect is on its way.
  const [revoking, setRevoking] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [readOnly, setReadOnly] = useState(false);
  const [making, setMaking] = useState(false);
  // A key just made: shown once, as the backend keeps only its hash.
  const [made, setMade] = useState<{ apiKey: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!data)
    return (
      <Page>
        <h1>Connected agents</h1>
        <p>Loading…</p>
      </Page>
    );
  const connect = async () => {
    setOpening(true);
    setFailed(null);
    try {
      const { url } = await openConnecting({ token });
      // Some browsers only let a press copy at once: the address has its own Copy button then.
      await navigator.clipboard.writeText(url).catch(() => {});
    } catch (e) {
      setFailed(problem(e));
    }
    setOpening(false);
  };
  const disconnect = async (id: string) => {
    setRevoking(id);
    setFailed(null);
    try {
      await revoke({ token, id });
    } catch (e) {
      setFailed(problem(e));
    }
    setRevoking(null);
  };
  const make = async () => {
    setMaking(true);
    setFailed(null);
    try {
      setMade(await createApiKey({ token, name: name.trim() || 'API key', readOnly }));
      setName('');
    } catch (e) {
      setFailed(problem(e));
    }
    setMaking(false);
  };
  return (
    <Page>
      <h1>Connected agents</h1>
      {data.off ? (
        <p className="connect-off">
          <b>Off.</b> {data.off} {data.connections.length ? 'The ones below are kept, and none of them works until then.' : null}
        </p>
      ) : null}
      <p className="muted">Agents outside Threadbear, such as Claude, can list your threads, read them, send them messages and start new ones. Threads in private folders and archived ones are left out.</p>
      {data.connecting && open ? (
        <div className="connect-made">
          <p>
            One agent can connect until <b>{new Date(data.connecting.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</b>. Add this address to it as a custom connector or MCP server, and it brings you back here to allow it.
          </p>
          <Copyable text={data.connecting.url} what="the address" />
        </div>
      ) : (
        <p>
          <button className="btn primary" disabled={opening || !!data.off} title={data.off ? 'Agents outside Threadbear are switched off' : 'Copy the address to give an agent, and let one connect in the next ten minutes'} onClick={() => void connect()}>
            {opening ? <span className="spinner" /> : null}
            Connect an agent
          </button>
        </p>
      )}
      {data.connections.length ? <p className="muted small">Disconnect stops an agent reading or sending anything more at once. A message a thread has already been given stays there.</p> : null}
      {data.connections.length ? (
        <ul className="connect-list">
          {data.connections.map((c) => (
            <li key={c.id}>
              <span className="connect-name">
                <b>{c.name}</b>
                <span className="muted small">
                  {c.kind === 'apiKey' ? 'API key' : 'Signed in'} · can {c.scopes.map((s) => SCOPE_WORDS[s] ?? s).join(' and ')} · added {day(new Date(c.createdAt).toISOString())}
                  {c.lastUsedAt ? ` · last used ${day(new Date(c.lastUsedAt).toISOString())}` : ' · never used'}
                </span>
              </span>
              <button className="btn danger" disabled={revoking !== null} title="Stop this agent using your threads" onClick={() => void disconnect(c.id)}>
                {revoking === c.id ? <span className="spinner" /> : null}
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing is connected yet.</p>
      )}
      <h2>API key</h2>
      <p className="muted small">For an agent that takes a key instead of signing in through the browser, such as Claude Code in a terminal.</p>
      <form
        className="connect-key"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <input value={name} maxLength={100} placeholder="What it’s for, e.g. Claude Code on my laptop" title="A name for this key, shown in the list above" aria-label="A name for this key" onChange={(e) => setName(e.target.value)} />
        <label title="A key that can list and read threads but not write in them or start any">
          <input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} /> Read only
        </label>
        <button className="btn" disabled={making || !!data.off} title={data.off ? 'Agents outside Threadbear are switched off' : 'Make a new API key'}>
          {making ? <span className="spinner" /> : null}
          Make a key
        </button>
      </form>
      {failed ? <p className="connect-failed">{failed}</p> : null}
      {made ? (
        <div className="connect-made">
          <p>This key is shown once. Copy it now.</p>
          <Copyable text={made.apiKey} what="the key" />
          <p className="muted small">In a terminal:</p>
          <Copyable text={`claude mcp add --transport http threadbear ${made.url} --header "Authorization: Bearer ${made.apiKey}"`} what="the command" />
        </div>
      ) : null}
      <p>
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go('/');
          }}
        >
          Back to the threads
        </a>
      </p>
    </Page>
  );
}

// A line of text to copy, with the button that copies it and says so.
function Copyable({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="connect-copy">
      <code>{text}</code>
      <button
        className="btn"
        title={`Copy ${what}`}
        // eslint-disable-next-line mikecann-lint/click-shows-progress -- copying to the clipboard is instant, and the button then says Copied
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
