// Deleting a person's own account (POST /api/account/delete), for the iPhone app's Settings. Pure: the route wires in
// Supabase, tests pass fakes. A workspace they own goes first, through its own delete, since that one also cancels the
// paid plan and closes the brands.
export type AccountDeps = {
  /** Names of the workspaces this person owns. */
  owned: () => Promise<string[]>;
  remove: () => Promise<void>;
};
export const ACCOUNT_WORD = "DELETE";

export async function deleteAccount(body: { confirm?: unknown }, d: AccountDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  if (body.confirm !== ACCOUNT_WORD) return { status: 400, body: { error: `Type ${ACCOUNT_WORD} to confirm.` } };
  const owned = await d.owned();
  if (owned.length) return { status: 409, body: { error: `You own ${owned.join(", ")}. Delete ${owned.length === 1 ? "it" : "them"} first, then delete your account.` } };
  await d.remove();
  return { status: 200, body: { ok: true } };
}
