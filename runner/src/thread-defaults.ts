// Settings > Models > New threads, stored alongside the existing runner defaults.
import type { Config } from './config.ts';
import { ErrorCode, RpcError, isEffortLevel, isProvider, type EffortLevel, type Provider } from './protocol.ts';

export type ThreadDefaults = {
  pool: string | null;
  models: Partial<Record<Provider, string>>;
  efforts: Partial<Record<Provider, EffortLevel>>;
  useSaved: boolean;
};

export type ThreadDefaultsPatch = {
  pool?: string | null;
  models?: Partial<Record<Provider, string | null>>;
  efforts?: Partial<Record<Provider, EffortLevel | null>>;
};

export function threadDefaults(defaults: Config['defaults']): ThreadDefaults {
  return {
    pool: defaults.poolId ?? null,
    models: { ...(defaults.model ? { claude: defaults.model } : {}), ...defaults.models },
    efforts: { ...defaults.efforts },
    useSaved: defaults.useSaved === true,
  };
}

function bad(message: string): never {
  throw new RpcError(ErrorCode.badParams, message);
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad(`${name} must be an object`);
  return value as Record<string, unknown>;
}

export function parseThreadDefaults(value: unknown): ThreadDefaultsPatch {
  const raw = object(value, 'newThreads');
  const patch: ThreadDefaultsPatch = {};
  if (raw.pool !== undefined) {
    if (raw.pool !== null && (typeof raw.pool !== 'string' || !raw.pool.trim())) bad('newThreads.pool must be a pool id or null');
    patch.pool = raw.pool === null ? null : (raw.pool as string).trim();
  }
  if (raw.models !== undefined) {
    patch.models = {};
    for (const [provider, model] of Object.entries(object(raw.models, 'newThreads.models'))) {
      if (!isProvider(provider)) bad(`Unknown provider ${provider}`);
      if (model !== null && (typeof model !== 'string' || !model.trim())) bad('Default models must be nonblank strings or null');
      patch.models[provider] = model === null ? null : (model as string).trim();
    }
  }
  if (raw.efforts !== undefined) {
    patch.efforts = {};
    for (const [provider, effort] of Object.entries(object(raw.efforts, 'newThreads.efforts'))) {
      if (!isProvider(provider)) bad(`Unknown provider ${provider}`);
      if (effort !== null && (!isEffortLevel(effort) || effort === 'persistent')) bad('Default reasoning must be a supported effort level, excluding persistent, or null');
      patch.efforts[provider] = effort as EffortLevel | null;
    }
  }
  return patch;
}

export function patchedThreadDefaults(defaults: Config['defaults'], patch: ThreadDefaultsPatch): Config['defaults'] {
  const next = { ...defaults, models: { ...defaults.models }, efforts: { ...defaults.efforts } };
  if (!Object.keys(patch).length) return next;
  next.useSaved = true;
  if (patch.pool === null) delete next.poolId;
  else if (patch.pool !== undefined) next.poolId = patch.pool;
  for (const [provider, model] of Object.entries(patch.models ?? {})) {
    if (!isProvider(provider)) continue;
    if (model === null) {
      delete next.models[provider];
      if (provider === 'claude') delete next.model;
    } else next.models[provider] = model;
  }
  for (const [provider, effort] of Object.entries(patch.efforts ?? {})) {
    if (!isProvider(provider)) continue;
    if (effort === null) delete next.efforts[provider];
    else next.efforts[provider] = effort;
  }
  return next;
}
