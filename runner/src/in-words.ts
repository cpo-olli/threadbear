/** The words an `update` command hibernates a thread until, if it does (docs/protocol/hibernation.md, "Hibernate in words"). The backend asks too: only Cloud can read them, so it's woken for them (convex/cloudControl.ts). */
export function inWords(snooze: unknown): string | undefined {
  const said = (snooze as { said?: unknown } | null | undefined)?.said;
  return typeof said === 'string' && said.trim() ? said : undefined;
}
