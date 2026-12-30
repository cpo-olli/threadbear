/** What this Cloud may do on Sprites: a key that reaches only names starting with `prefix`. `expired`: it did, and has to be renewed. */
export type SpritesAccess = { token: string; prefix: string; expiresAt: number; expired?: true };

/** That key now, or undefined when this Cloud has none. `refused`: one Fly has just turned down. Throws when it can't be told, which isn't having none. */
export type AskSpritesKey = (refused?: string) => Promise<SpritesAccess | undefined>;
