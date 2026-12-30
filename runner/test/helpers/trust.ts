// Saying yes to a repo's worktree setup in a test, the way its card does.
import assert from 'node:assert/strict';
import { cardHash, type PatchTrust } from '../../src/patch-trust.ts';

export function trustNow(trust: PatchTrust, ...files: string[]): void {
  for (const file of files) assert.equal(trust.trust(file, cardHash(file)), true, `trusting ${file}`);
}
