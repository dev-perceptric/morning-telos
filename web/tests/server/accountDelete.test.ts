// POST /api/account/delete with a fake database. Run with: node --conditions=react-server --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import { fakeDb } from "./fakeDb.ts";
import { auth } from "./stubs/serverAuth.ts";

register("./tsResolve.mjs", import.meta.url);
const route = await import("../../src/app/api/account/delete/route.ts");

const deleted: string[] = [];
let db: ReturnType<typeof fakeDb>;
beforeEach(() => {
  deleted.length = 0;
  db = fakeDb();
  db.tables.workspaces = [{ id: "w1", name: "Ana's Bakery" }, { id: "w2", name: "Bo's Shop" }];
  db.tables.workspace_members = [{ workspace_id: "w1", user_id: "ana", role: "owner" }, { workspace_id: "w1", user_id: "ed", role: "editor" }];
  auth.db = { ...db, auth: { admin: { deleteUser: async (id: string) => (deleted.push(id), { error: null }) } } };
});
const post = async (user: string | null, body: Record<string, unknown>) => {
  const res = await route.POST(new Request("https://app.test/api/account/delete", { method: "POST", headers: user ? { Authorization: `Bearer ${user}` } : {}, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { error?: string } };
};

test("a person deletes their own account, whoever else the body names", async () => {
  assert.equal((await post("ed", { confirm: "DELETE", userId: "ana" })).status, 200);
  assert.deepEqual(deleted, ["ed"]);
});

test("nothing goes without a sign-in, without the word, or while they own a workspace", async () => {
  assert.equal((await post(null, { confirm: "DELETE" })).status, 401);
  assert.equal((await post("ed", {})).status, 400);
  const own = await post("ana", { confirm: "DELETE" });
  assert.equal(own.status, 409);
  assert.match(own.body.error!, /You own Ana's Bakery\. Delete it first/);
  assert.deepEqual(deleted, []);
});
