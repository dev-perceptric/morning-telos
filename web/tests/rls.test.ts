// Loads schema.sql and then every numbered migration (002_*.sql, ...) in order into a throwaway Postgres database,
// and checks who can see and change what.
// Uses TEST_DATABASE_URL only (default: local mt/mt), never DATABASE_URL. Skips when no database answers.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import pg from "pg";
import { goalInsert, stepInserts } from "../src/lib/goals.ts";
import { effectivePlan } from "../src/lib/plans.ts";

// schema.sql first, then the numbered migrations in number order, the way they are run in Supabase.
const SQL_DIR = new URL("../supabase/", import.meta.url);
const MIGRATIONS = readdirSync(SQL_DIR)
  .filter((f) => /^\d+_.*\.sql$/.test(f))
  .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b));

const BASE = process.env.TEST_DATABASE_URL || "postgres://mt:mt@localhost:5432/mt";
const dbName = `mt_rls_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
let admin: pg.Client | null = null;
let db: pg.Client | null = null;
/** The throwaway database's address, for tests that need a second connection. */
let dbUrl = "";

async function connect(url: string) {
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000 });
  await c.connect();
  return c;
}

before(async () => {
  try {
    admin = await connect(BASE);
  } catch {
    admin = null;
    return;
  }
  await admin.query(`create database ${dbName}`);
  const url = new URL(BASE);
  url.pathname = `/${dbName}`;
  dbUrl = url.toString();
  db = await connect(dbUrl);
  await db.query(readFileSync(new URL("./sql/supabase-shim.sql", import.meta.url), "utf8"));
  for (const f of ["schema.sql", ...MIGRATIONS]) await db.query(readFileSync(new URL(f, SQL_DIR), "utf8"));
});

after(async () => {
  await db?.end();
  if (admin) {
    await admin.query(`drop database if exists ${dbName}`);
    await admin.end();
  }
});

type User = { id: string; email: string };

async function signUp(email: string, meta: Record<string, string> = {}): Promise<User> {
  const id = randomUUID();
  await db!.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [id, email, meta]);
  return { id, email };
}

// Runs fn as this user, the way PostgREST does: role authenticated plus the JWT claims. Rolls back after.
async function as<T>(u: User | null, fn: (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  await db!.query("begin");
  try {
    await db!.query(`set local role ${u ? "authenticated" : "anon"}`);
    await db!.query("select set_config('request.jwt.claims', $1, true)", [u ? JSON.stringify({ sub: u.id, email: u.email, role: "authenticated" }) : ""]);
    return await fn((sql, args) => db!.query(sql, args));
  } finally {
    await db!.query("rollback");
  }
}

// Same, but keeps the changes.
async function asCommit<T>(u: User, fn: (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> {
  await db!.query("begin");
  try {
    await db!.query("set local role authenticated");
    await db!.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: u.id, email: u.email, role: "authenticated" })]);
    const r = await fn((sql, args) => db!.query(sql, args));
    await db!.query("commit");
    return r;
  } catch (e) {
    await db!.query("rollback");
    throw e;
  }
}

const wsOf = async (u: User) => (await db!.query("select workspace_id from workspace_members where user_id = $1 and role = 'owner'", [u.id])).rows[0]?.workspace_id as string;

test("sign-up with a business name makes a workspace with the person as owner", async (t) => {
  if (!db) return t.skip("no test database");
  const ana = await signUp("ana@example.com", { business: "Ana's Bakery", website: "anasbakery.com", timezone: "Asia/Ho_Chi_Minh" });
  const ws = await wsOf(ana);
  assert.ok(ws);
  const row = (await db.query("select name, website, timezone, plan from workspaces where id = $1", [ws])).rows[0];
  assert.deepEqual(row, { name: "Ana's Bakery", website: "anasbakery.com", timezone: "Asia/Ho_Chi_Minh", plan: "trial" });
});

test("sign-up from an invite (no business name) makes no workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const bo = await signUp("bo@example.com");
  const n = (await db.query("select count(*)::int n from workspace_members where user_id = $1", [bo.id])).rows[0].n;
  assert.equal(n, 0);
});

test("one customer can't see another's workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await signUp("a1@example.com", { business: "A Co" });
  const b = await signUp("b1@example.com", { business: "B Co" });
  const bws = await wsOf(b);
  await as(a, async (q) => {
    const seen = (await q("select id, name from workspaces")).rows;
    assert.equal(seen.length, 1);
    assert.equal(seen[0].name, "A Co");
    assert.equal((await q("select * from workspace_members where workspace_id = $1", [bws])).rowCount, 0);
    const upd = await q("update workspaces set name = 'hacked' where id = $1", [bws]);
    assert.equal(upd.rowCount, 0);
  });
});

test("signed-out visitors see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  await signUp("c1@example.com", { business: "C Co" });
  await as(null, async (q) => {
    assert.equal((await q("select * from workspaces")).rowCount, 0);
    assert.equal((await q("select * from workspace_members")).rowCount, 0);
  });
});

test("members can't change their plan or billing", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("o1@example.com", { business: "O Co" });
  const ws = await wsOf(o);
  await as(o, async (q) => {
    await assert.rejects(q("update workspaces set plan = 'pro' where id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("update workspaces set trial_ends_at = now() + interval '1 year' where id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    const r = await q("update workspaces set name = 'O Company', website = 'o.com' where id = $1", [ws]);
    assert.equal(r.rowCount, 1);
  });
});

test("members can't add themselves to a workspace directly", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("o2@example.com", { business: "O2 Co" });
  const x = await signUp("x2@example.com");
  const ws = await wsOf(o);
  await as(x, async (q) => {
    await assert.rejects(q("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'owner')", [ws, x.id]), /permission denied/);
  });
});

test("invites: admins invite, the right email accepts, roles are enforced", async (t) => {
  if (!db) return t.skip("no test database");
  const owner = await signUp("own@example.com", { business: "Invite Co" });
  const ws = await wsOf(owner);
  const viewerUser = await signUp("view@example.com");
  const stranger = await signUp("stranger@example.com");

  // Owner invites a viewer.
  const token = await asCommit(owner, async (q) =>
    (await q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'view@example.com', 'viewer', $2) returning token", [ws, owner.id])).rows[0].token as string);

  // Someone with another email can't use it.
  await as(stranger, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [token]), /This invite is for view@example.com/);
  });

  // The right person joins as a viewer.
  const joined = await asCommit(viewerUser, async (q) => (await q("select accept_invite($1) id", [token])).rows[0].id as string);
  assert.equal(joined, ws);
  const role = (await db.query("select role from workspace_members where workspace_id = $1 and user_id = $2", [ws, viewerUser.id])).rows[0]?.role;
  assert.equal(role, "viewer");

  // The link only works once. Opening it again just goes back to the workspace.
  await as(viewerUser, async (q) => {
    assert.equal((await q("select accept_invite($1) id", [token])).rows[0].id, ws);
  });
  await as(stranger, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [token]), /already used/);
  });

  // A viewer can see the workspace but can't invite, rename it, or delete it.
  await as(viewerUser, async (q) => {
    await assert.rejects(q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'z@example.com', 'admin', $2)", [ws, viewerUser.id]), /row-level security/);
  });
  await as(viewerUser, async (q) => {
    assert.equal((await q("select * from workspaces where id = $1", [ws])).rowCount, 1);
    assert.equal((await q("update workspaces set name = 'Mine now' where id = $1", [ws])).rowCount, 0);
    await assert.rejects(q("delete from workspaces where id = $1", [ws]), /permission denied/);
  });

  // Nobody can be promoted to owner, and the owner can't be removed.
  await as(owner, async (q) => {
    await assert.rejects(q("update workspace_members set role = 'owner' where workspace_id = $1 and user_id = $2", [ws, viewerUser.id]), /row-level security/);
  });
  await as(owner, async (q) => {
    assert.equal((await q("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, owner.id])).rowCount, 0);
  });

  // The viewer can leave.
  await as(viewerUser, async (q) => {
    assert.equal((await q("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, viewerUser.id])).rowCount, 1);
  });
});

test("an expired invite can't be used", async (t) => {
  if (!db) return t.skip("no test database");
  const owner = await signUp("own2@example.com", { business: "Late Co" });
  const late = await signUp("late@example.com");
  const ws = await wsOf(owner);
  const token = (await db.query("insert into workspace_invites (workspace_id, email, role, expires_at) values ($1, 'late@example.com', 'editor', now() - interval '1 minute') returning token", [ws])).rows[0].token;
  await as(late, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [token]), /expired/);
  });
});

test("a workspace is deleted by the server only, which cancels its plan first", async (t) => {
  if (!db) return t.skip("no test database");
  const owner = await signUp("own3@example.com", { business: "Bye Co" });
  const ws = await wsOf(owner);
  await as(owner, async (q) => {
    await assert.rejects(q("delete from workspaces where id = $1", [ws]), /permission denied/);
  });
  // Without the right to delete, no rule lets a member through either.
  assert.deepEqual((await db.query("select policyname from pg_policies where schemaname = 'public' and tablename = 'workspaces' and cmd in ('DELETE', 'ALL')")).rows, []);
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    assert.equal((await db.query("delete from public.workspaces where id = $1", [ws])).rowCount, 1);
  } finally {
    await db.query("rollback");
  }
});

test("a second workspace never gets a fresh trial", async (t) => {
  if (!db) return t.skip("no test database");
  const id = randomUUID();
  await db.query("insert into auth.users (id, email, created_at) values ($1, 'old@example.com', now() - interval '20 days')", [id]);
  const ws = await asCommit({ id, email: "old@example.com" }, async (q) => (await q("select create_workspace('Second Co') id")).rows[0].id as string);
  const ends = (await db.query("select trial_ends_at < now() expired from workspaces where id = $1", [ws])).rows[0].expired;
  assert.equal(ends, true);
});

// ─────────────── P1.5: settings, members, invites, delete ───────────────

/** A workspace with an owner, an admin, an editor and a viewer. */
async function team(tag: string) {
  const owner = await signUp(`own-${tag}@example.com`, { business: `${tag} Co` });
  const ws = await wsOf(owner);
  const people: Record<"admin" | "editor" | "viewer", User> = {
    admin: await signUp(`adm-${tag}@example.com`),
    editor: await signUp(`ed-${tag}@example.com`),
    viewer: await signUp(`vw-${tag}@example.com`),
  };
  for (const [role, u] of Object.entries(people)) {
    await db!.query("insert into workspace_members (workspace_id, user_id, email, role) values ($1, $2, $3, $4)", [ws, u.id, u.email, role]);
  }
  return { ws, owner, ...people };
}

test("settings: admins and the owner change name, website and time zone; editors and viewers can't", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("set");
  for (const u of [owner, admin]) {
    await as(u, async (q) => {
      const r = await q("update workspaces set name = 'New', website = 'new.com', timezone = 'Europe/London' where id = $1", [ws]);
      assert.equal(r.rowCount, 1);
    });
  }
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q("update workspaces set name = 'Mine' where id = $1", [ws])).rowCount, 0);
    });
  }
  await as(owner, async (q) => {
    await assert.rejects(q("update workspaces set timezone = $2 where id = $1", [ws, "x".repeat(65)]), /workspaces_timezone_check/);
  });
});

test("invites: only admins and the owner can see, make or cancel them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("inv");
  const id = (await db.query("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'new-inv@example.com', 'editor', $2) returning id", [ws, owner.id])).rows[0].id;
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q("select * from workspace_invites where workspace_id = $1", [ws])).rowCount, 0);
      assert.equal((await q("delete from workspace_invites where id = $1", [id])).rowCount, 0);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'x@example.com', 'viewer', $2)", [ws, u.id]), /row-level security/);
    });
  }
  await as(admin, async (q) => {
    assert.equal((await q("select token from workspace_invites where workspace_id = $1", [ws])).rowCount, 1);
    assert.equal((await q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'y@example.com', 'admin', $2)", [ws, admin.id])).rowCount, 1);
    assert.equal((await q("delete from workspace_invites where id = $1", [id])).rowCount, 1);
  });
  // Nobody can invite someone as owner, and an invite must name who sent it.
  await as(owner, async (q) => {
    await assert.rejects(q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'z@example.com', 'owner', $2)", [ws, owner.id]), /check/);
  });
  await as(admin, async (q) => {
    await assert.rejects(q("insert into workspace_invites (workspace_id, email, role, invited_by) values ($1, 'z@example.com', 'viewer', $2)", [ws, owner.id]), /row-level security/);
  });
});

test("roles: admins change and remove others; editors and viewers can't; the owner stays", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("role");
  const setRole = "update workspace_members set role = $3 where workspace_id = $1 and user_id = $2";
  const remove = "delete from workspace_members where workspace_id = $1 and user_id = $2";
  for (const u of [owner, admin]) {
    await as(u, async (q) => {
      assert.equal((await q(setRole, [ws, editor.id, "viewer"])).rowCount, 1);
      assert.equal((await q(remove, [ws, viewer.id])).rowCount, 1);
    });
  }
  // Admins can't touch the owner.
  await as(admin, async (q) => {
    assert.equal((await q(setRole, [ws, owner.id, "viewer"])).rowCount, 0);
    assert.equal((await q(remove, [ws, owner.id])).rowCount, 0);
  });
  // Editors and viewers can't change anyone, themselves included.
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q(setRole, [ws, viewer.id, "editor"])).rowCount, 0);
      assert.equal((await q(setRole, [ws, u.id, "admin"])).rowCount, 0);
      assert.equal((await q(remove, [ws, admin.id])).rowCount, 0);
    });
  }
  // A role change can't also rewrite who the member is.
  await as(admin, async (q) => {
    await assert.rejects(q("update workspace_members set email = 'me@evil.com' where workspace_id = $1 and user_id = $2", [ws, editor.id]), /permission denied/);
  });
  await as(admin, async (q) => {
    await assert.rejects(q("update workspace_members set user_id = $3 where workspace_id = $1 and user_id = $2", [ws, editor.id, admin.id]), /permission denied/);
  });
  // Everyone but the owner can leave.
  for (const u of [admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q(remove, [ws, u.id])).rowCount, 1);
    });
  }
  await as(owner, async (q) => {
    assert.equal((await q(remove, [ws, owner.id])).rowCount, 0);
  });
});

test("accept_invite says what is wrong: cancelled, expired, used or another email", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("acc");
  const pat = await signUp("pat-acc@example.com");
  const other = await signUp("other-acc@example.com");
  await as(pat, async (q) => {
    await assert.rejects(q("select accept_invite('no-such-token-here')"), /does not work.*cancelled/);
  });
  const mk = async (late = false) =>
    (
      await db!.query(
        `insert into workspace_invites (workspace_id, email, role, invited_by, expires_at) values ($1, 'Pat-Acc@example.com', 'editor', $2, ${late ? "now() - interval '1 second'" : "now() + interval '7 days'"}) returning token`,
        [ws, owner.id],
      )
    ).rows[0].token as string;
  const late = await mk(true);
  await as(pat, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [late]), /has expired/);
  });
  const good = await mk();
  await as(other, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [good]), /This invite is for Pat-Acc@example.com/);
  });
  // The email check ignores case.
  assert.equal(await asCommit(pat, async (q) => (await q("select accept_invite($1) id", [good])).rows[0].id), ws);
  const role = (await db.query("select role from workspace_members where workspace_id = $1 and user_id = $2", [ws, pat.id])).rows[0].role;
  assert.equal(role, "editor");
  // A cancelled invite stops working.
  const cancelled = await mk();
  await db.query("delete from workspace_invites where token = $1", [cancelled]);
  await as(other, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [cancelled]), /does not work/);
  });
  // Signed-out visitors can't call it at all.
  await as(null, async (q) => {
    await assert.rejects(q("select accept_invite($1)", [good]), /permission denied/);
  });
});

test("deleting a workspace removes its members and invites, and no member can do it directly", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("del");
  await db.query("insert into workspace_invites (workspace_id, email, role) values ($1, 'gone@example.com', 'viewer')", [ws]);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      await assert.rejects(q("delete from workspaces where id = $1", [ws]), /permission denied/);
    });
  }
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from workspace_members where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from workspace_invites where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from workspaces where id = $1", [ws])).rows[0].n, 0);
});

test("every SQL file is loaded: schema.sql, then the numbered migrations in order", () => {
  const all = readdirSync(SQL_DIR).filter((f) => f.endsWith(".sql"));
  assert.deepEqual([...all].sort(), ["schema.sql", ...MIGRATIONS].sort(), "a .sql file in supabase/ is neither schema.sql nor numbered");
  assert.ok(MIGRATIONS.includes("002_billing.sql"));
  const nums = MIGRATIONS.map((f) => parseInt(f, 10));
  assert.deepEqual(nums, [...nums].sort((a, b) => a - b));
});

test("members can't read or write Stripe events", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("se1@example.com", { business: "Events Co" });
  await db.query("insert into stripe_events (id, type) values ('evt_rls_1', 'invoice.paid')");
  await as(o, async (q) => {
    await assert.rejects(q("select * from stripe_events"), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("insert into stripe_events (id, type) values ('evt_fake', 'invoice.paid')"), /permission denied/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from stripe_events"), /permission denied/);
  });
  // Even with table rights back, RLS with no policies still shows nothing.
  await db.query("grant select on stripe_events to authenticated");
  await as(o, async (q) => {
    assert.equal((await q("select * from stripe_events")).rowCount, 0);
  });
  await db.query("revoke select on stripe_events from authenticated");
  // The server's secret key (service_role) sees every event, and a repeated id is refused.
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    assert.equal((await db.query("select * from stripe_events where id = 'evt_rls_1'")).rowCount, 1);
    await assert.rejects(db.query("insert into stripe_events (id, type) values ('evt_rls_1', 'invoice.paid')"), /duplicate key/);
  } finally {
    await db.query("rollback");
  }
});

// The billing states the issue names, for effective_plan() and effectivePlan().
const CASES: { name: string; plan: string; status: string; days: number; want: string }[] = [
  { name: "trial", plan: "trial", status: "trialing", days: 10, want: "trial" },
  { name: "trial ended", plan: "trial", status: "trialing", days: -1, want: "expired" },
  { name: "active, the smallest size", plan: "base", status: "active", days: -30, want: "base" },
  { name: "active, the biggest size", plan: "max", status: "active", days: -30, want: "max" },
  { name: "active during the trial", plan: "pro", status: "active", days: 5, want: "pro" },
  { name: "past due keeps the plan", plan: "pro", status: "past_due", days: -30, want: "pro" },
  { name: "canceled after the trial", plan: "pro", status: "canceled", days: -30, want: "expired" },
  { name: "canceled during the trial", plan: "base", status: "canceled", days: 3, want: "trial" },
  { name: "unpaid", plan: "base", status: "unpaid", days: -30, want: "expired" },
  { name: "first payment still going through", plan: "pro", status: "incomplete", days: -1, want: "expired" },
  { name: "internal, long after the trial", plan: "internal", status: "active", days: -90, want: "internal" },
  { name: "internal, even when canceled", plan: "internal", status: "canceled", days: -90, want: "internal" },
];

test("effective_plan() for trial, active, past due, canceled and trial ended, and it matches effectivePlan()", async (t) => {
  if (!db) return t.skip("no test database");
  for (const c of CASES) {
    const ws = (
      await db.query("insert into workspaces (name, plan, status, trial_ends_at) values ($1, $2, $3, now() + make_interval(days => $4)) returning id, trial_ends_at", [c.name, c.plan, c.status, c.days])
    ).rows[0];
    const sql = (await db.query("select effective_plan($1::uuid) p", [ws.id])).rows[0].p;
    assert.equal(sql, c.want, `SQL: ${c.name}`);
    const ts = effectivePlan({ plan: c.plan, status: c.status, trial_ends_at: (ws.trial_ends_at as Date).toISOString() }).plan;
    assert.equal(ts, c.want, `TypeScript: ${c.name}`);
  }
});

test("a new workspace starts on the trial", async (t) => {
  if (!db) return t.skip("no test database");
  const n = await signUp("new1@example.com", { business: "New Co" });
  const ws = await wsOf(n);
  await as(n, async (q) => {
    assert.equal((await q("select effective_plan($1::uuid) p", [ws])).rows[0].p, "trial");
  });
});

test("members only get effective_plan() for their own workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await signUp("ep1@example.com", { business: "EP A" });
  const b = await signUp("ep2@example.com", { business: "EP B" });
  const aws = await wsOf(a);
  const bws = await wsOf(b);
  await as(a, async (q) => {
    assert.equal((await q("select effective_plan($1::uuid) p", [aws])).rows[0].p, "trial");
    assert.equal((await q("select effective_plan($1::uuid) p", [bws])).rows[0].p, null);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select effective_plan($1::uuid) p", [aws]), /permission denied/);
  });
});

test("plan and status only take known values", async (t) => {
  if (!db) return t.skip("no test database");
  await assert.rejects(db.query("insert into workspaces (name, plan) values ('Bad plan', 'enterprise')"), /workspaces_plan_check/);
  await assert.rejects(db.query("insert into workspaces (name, status) values ('Bad status', 'whatever')"), /workspaces_status_check/);
});

// ─────────────── P2.1: services and sealed brand keys ───────────────

test("services: members see each product's status, never the brand id or key; other workspaces see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("svc1@example.com", { business: "Svc Co" });
  const x = await signUp("svc2@example.com", { business: "Other Co" });
  const ws = await wsOf(o);
  // The workspace's pending rows from 006_jobs.sql, replaced with a ready one and a pending one.
  await db.query("delete from services where workspace_id = $1", [ws]);
  await db.query(
    "insert into services (workspace_id, product, brand_id, sealed_key, key_prefix, status) values ($1, 'arrowsterr', 'b1', 'v2.a.iv.tag.body', 'aw_brand_ab', 'ready'), ($1, 'capybaroar', null, null, null, 'pending')",
    [ws],
  );
  await as(o, async (q) => {
    await assert.rejects(q("select * from services"), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("select sealed_key from services where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("update services set status = 'ready' where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    const rows = (await q("select * from service_status($1)", [ws])).rows;
    assert.deepEqual(rows.map((r) => [r.product, r.status]), [["arrowsterr", "ready"], ["capybaroar", "pending"]]);
    assert.deepEqual(Object.keys(rows[0]).sort(), ["product", "status", "updated_at"]);
  });
  await as(x, async (q) => {
    assert.equal((await q("select * from service_status($1)", [ws])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from service_status($1)", [ws]), /permission denied/);
  });
});

test("services: one row per product, known products and statuses only, gone with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("svc3@example.com", { business: "Svc3 Co" });
  const ws = await wsOf(o);
  await db.query("delete from services where workspace_id = $1", [ws]);
  await db.query("insert into services (workspace_id, product) values ($1, 'arrowsterr')", [ws]);
  await assert.rejects(db.query("insert into services (workspace_id, product) values ($1, 'arrowsterr')", [ws]), /duplicate key/);
  await assert.rejects(db.query("insert into services (workspace_id, product) values ($1, 'zapier')", [ws]), /services_product_check/);
  await assert.rejects(db.query("insert into services (workspace_id, product, status) values ($1, 'capybaroar', 'great')", [ws]), /services_status_check/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from services where workspace_id = $1", [ws])).rows[0].n, 0);
});

// ─────────────── P2.2: the job queue and the provision job ───────────────

test("a new workspace queues exactly one provision job and two pending services", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("prov1@example.com", { business: "Prov Co", website: "prov.example" });
  const ws = await wsOf(o);
  const jobs = (await db.query("select kind, payload, attempts, max_attempts, done_at, run_at <= now() as due from jobs where workspace_id = $1 and kind = 'provision'", [ws])).rows;
  assert.deepEqual(jobs, [{ kind: "provision", payload: {}, attempts: 0, max_attempts: 5, done_at: null, due: true }]);
  // Its website is read too (012_knowledge.sql), as its own job.
  assert.deepEqual((await db.query("select kind from jobs where workspace_id = $1 and kind <> 'provision'", [ws])).rows, [{ kind: "scan_website" }]);
  const svc = (await db.query("select product, status, brand_id, sealed_key from services where workspace_id = $1 order by product", [ws])).rows;
  assert.deepEqual(svc, [
    { product: "arrowsterr", status: "pending", brand_id: null, sealed_key: null },
    { product: "capybaroar", status: "pending", brand_id: null, sealed_key: null },
  ]);
  // The same for a workspace made in the app (create_workspace), and the owner sees it as pending.
  const second = await asCommit(o, async (q) => (await q("select create_workspace('Prov Two') id")).rows[0].id as string);
  assert.equal((await db.query("select count(*)::int n from jobs where workspace_id = $1 and kind = 'provision'", [second])).rows[0].n, 1);
  await as(o, async (q) => {
    assert.deepEqual((await q("select product, status from service_status($1)", [second])).rows, [
      { product: "arrowsterr", status: "pending" },
      { product: "capybaroar", status: "pending" },
    ]);
  });
  // A sign-up from an invite makes no workspace, so no job.
  const before = (await db.query("select count(*)::int n from jobs")).rows[0].n;
  await signUp("prov-invited@example.com");
  assert.equal((await db.query("select count(*)::int n from jobs")).rows[0].n, before);
  // A deleted workspace's jobs stay, with no workspace (008_cancel.sql), so its brands can still be removed.
  await db.query("delete from workspaces where id = $1", [second]);
  assert.equal((await db.query("select count(*)::int n from jobs where workspace_id = $1", [second])).rows[0].n, 0);
});

test("jobs: members and visitors can't read or write jobs, or call claim_jobs", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("jobs1@example.com", { business: "Jobs Co" });
  const ws = await wsOf(o);
  for (const u of [o, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select * from jobs"), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select * from jobs where workspace_id = $1", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into jobs (kind, workspace_id) values ('provision', $1)", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("update jobs set attempts = 0 where workspace_id = $1", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("delete from jobs where workspace_id = $1", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select * from claim_jobs(10)"), /permission denied for function claim_jobs/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select queue_provision()"), /permission denied|trigger functions can only be called as triggers/);
    });
  }
  // Even with table rights back, RLS with no policies still shows nothing.
  await db.query("grant select on jobs to authenticated");
  try {
    await as(o, async (q) => {
      assert.equal((await q("select * from jobs")).rowCount, 0);
    });
  } finally {
    await db.query("revoke select on jobs from authenticated");
  }
});

test("claim_jobs: two callers at once never get the same job; leases and max_attempts hold", async (t) => {
  if (!db) return t.skip("no test database");
  // Park every other test's jobs so only this test's jobs are due.
  await db.query("update jobs set run_at = run_at + interval '100 years' where kind <> 'claim_test'");
  const c1 = await connect(dbUrl);
  const c2 = await connect(dbUrl);
  const claim = async (c: pg.Client, n: number) => {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await c.query("select id, attempts from claim_jobs($1, interval '5 minutes')", [n]);
    return r.rows as { id: string; attempts: number }[];
  };
  try {
    const one = (await db.query("insert into jobs (kind) values ('claim_test') returning id")).rows[0].id as string;
    // c1 holds the job in an open transaction. c2 doesn't wait for it and doesn't get it.
    const a = await claim(c1, 5);
    const b = await claim(c2, 5);
    assert.deepEqual(a, [{ id: one, attempts: 1 }]);
    assert.deepEqual(b, []);
    await c1.query("commit");
    await c2.query("commit");
    // Leased now: a third caller doesn't get it either.
    assert.deepEqual(await claim(c2, 5), []);
    await c2.query("commit");
    // When the lease runs out (the worker died) it comes back, as a second attempt.
    await db.query("update jobs set locked_until = now() - interval '1 second' where id = $1", [one]);
    assert.deepEqual(await claim(c1, 5), [{ id: one, attempts: 2 }]);
    await c1.query("commit");
    // A job that used up its attempts, a finished one and a later one are never taken.
    await db.query("update jobs set locked_until = null, attempts = max_attempts where id = $1", [one]);
    await db.query("insert into jobs (kind, done_at) values ('claim_test', now())");
    await db.query("insert into jobs (kind, run_at) values ('claim_test', now() + interval '1 hour')");
    assert.deepEqual(await claim(c1, 5), []);
    await c1.query("commit");

    // 30 due jobs, two workers racing: every job claimed once, none twice.
    await db.query("insert into jobs (kind) select 'claim_test' from generate_series(1, 30)");
    const race = async (c: pg.Client) => {
      const got: string[] = [];
      for (let i = 0; i < 10; i++) {
        got.push(...(await claim(c, 4)).map((r) => r.id));
        await c.query("commit");
      }
      return got;
    };
    const [x, y] = await Promise.all([race(c1), race(c2)]);
    const all = [...x, ...y];
    assert.equal(all.length, 30);
    assert.equal(new Set(all).size, 30);
  } finally {
    await c1.query("rollback").catch(() => {});
    await c2.query("rollback").catch(() => {});
    await c1.end();
    await c2.end();
    await db.query("delete from jobs where kind = 'claim_test'");
    await db.query("update jobs set run_at = run_at - interval '100 years' where run_at > now() + interval '50 years'");
  }
});

test("jobs only take known shapes", async (t) => {
  if (!db) return t.skip("no test database");
  await assert.rejects(db.query("insert into jobs (kind) values ('')"), /jobs_kind_check/);
  await assert.rejects(db.query("insert into jobs (kind, max_attempts) values ('x', 0)"), /jobs_max_attempts_check/);
  await assert.rejects(db.query("insert into jobs (kind, last_error) values ('x', repeat('a', 1001))"), /jobs_last_error_check/);
});

// ─────────────── P2.3: social channels and webhook events ───────────────

test("social_channels: members read their own workspace's channels, never another's, and can't write them", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("soc1@example.com", { business: "Soc Co" });
  const x = await signUp("soc2@example.com", { business: "Soc Other" });
  const ws = await wsOf(o);
  const xws = await wsOf(x);
  // A viewer in the same workspace reads too.
  const v = await signUp("soc-viewer@example.com");
  await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'viewer')", [ws, v.id]);
  await db.query("set role service_role");
  try {
    assert.equal((await db.query("select save_social_channel($1, 'ch1', 'instagram', '@soc', 'connected', now()) ok", [ws])).rows[0].ok, true);
    await db.query("select save_social_channel($1, 'chx', 'facebook', 'Other', 'connected', now())", [xws]);
  } finally {
    await db.query("reset role");
  }
  for (const u of [o, v]) {
    await as(u, async (q) => {
      const rows = (await q("select workspace_id, channel_id, network, name, status from social_channels")).rows;
      assert.deepEqual(rows, [{ workspace_id: ws, channel_id: "ch1", network: "instagram", name: "@soc", status: "connected" }]);
    });
  }
  await as(o, async (q) => {
    await assert.rejects(q("insert into social_channels (workspace_id, channel_id, network, status) values ($1, 'ch2', 'x', 'connected')", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("update social_channels set status = 'lost' where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("delete from social_channels where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(o, async (q) => {
    await assert.rejects(q("select save_social_channel($1, 'ch3', 'x', 'X', 'connected', now())", [ws]), /permission denied for function save_social_channel/);
  });
  await as(x, async (q) => {
    assert.deepEqual((await q("select channel_id from social_channels")).rows, [{ channel_id: "chx" }]);
    assert.equal((await q("select * from social_channels where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from social_channels"), /permission denied/);
  });
  // Channels go with their workspace.
  await db.query("delete from workspaces where id = $1", [xws]);
  assert.equal((await db.query("select count(*)::int n from social_channels where workspace_id = $1", [xws])).rows[0].n, 0);
});

test("leads: members read, editors and up change, viewers and strangers can't; known values only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("leads");
  const other = await team("leads-other");
  await db.query("insert into leads (workspace_id, name, email, value) values ($1, 'Maria Lopez', 'maria@lopez.com', 4800)", [ws]);
  for (const u of [owner, editor]) {
    await as(u, async (q) => {
      await q("insert into leads (workspace_id, name) values ($1, 'Dan Price')", [ws]);
      assert.equal((await q("update leads set stage = 'won' where workspace_id = $1 and name = 'Maria Lopez'", [ws])).rowCount, 1);
      assert.equal((await q("delete from leads where workspace_id = $1 and name = 'Maria Lopez'", [ws])).rowCount, 1);
    });
  }
  await as(viewer, async (q) => {
    assert.equal((await q("select name from leads where workspace_id = $1", [ws])).rowCount, 1);
    assert.equal((await q("update leads set stage = 'lost' where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("delete from leads where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(viewer, async (q) => {
    await assert.rejects(q("insert into leads (workspace_id, name) values ($1, 'Nope')", [ws]), /row-level security/);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from leads where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("update leads set stage = 'lost' where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from leads"), /permission denied/);
  });
  await assert.rejects(db.query("insert into leads (workspace_id, name, stage) values ($1, 'X', 'maybe')", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into leads (workspace_id, name, email) values ($1, 'X', 'not an email')", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into leads (workspace_id, name, email) values ($1, 'Twin', 'MARIA@lopez.com'), ($1, 'Twin2', 'maria@LOPEZ.com')", [ws]), /leads_ws_email_idx/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from leads where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("sites: members read the site and its pages, only the server writes, and one workspace never sees another's", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("sites");
  const other = await team("sites-other");
  const site = (await db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'Lopez Plumbing', '{}', '{}', '{}') returning id", [ws])).rows[0].id as string;
  await db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/', 'Home', '[{}]')", [site, ws]);
  for (const u of [owner, editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q("select name from sites where workspace_id = $1", [ws])).rowCount, 1);
      assert.equal((await q("select path from site_pages where workspace_id = $1", [ws])).rowCount, 1);
    });
    await as(u, async (q) => {
      await assert.rejects(q("update sites set name = 'Hacked' where id = $1", [site]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("delete from site_pages where site_id = $1", [site]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/x', 'X', '[{}]')", [site, ws]), /permission denied/);
    });
  }
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from sites where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("select * from site_pages where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from sites"), /permission denied/);
  });
  // A page always belongs to its site's workspace, and paths are safe and unique.
  const otherWs = other.ws;
  await assert.rejects(db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/x', 'X', '[{}]')", [site, otherWs]), /foreign key/);
  await assert.rejects(db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/About Us', 'X', '[{}]')", [site, ws]), /check constraint/);
  await assert.rejects(db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/', 'Again', '[{}]')", [site, ws]), /site_pages_site_id_path_key/);
  await assert.rejects(db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/empty', 'X', '[]')", [site, ws]), /check constraint/);
  await assert.rejects(db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'Second', '{}', '{}', '{}')", [ws]), /sites_workspace_id_key/);
  await db.query("insert into site_pages (site_id, workspace_id, path, title, sections) select $1, $2, '/p' || g, 'P', '[{}]' from generate_series(1, 19) g", [site, ws]);
  await assert.rejects(db.query("insert into site_pages (site_id, workspace_id, path, title, sections) values ($1, $2, '/one-more', 'X', '[{}]')", [site, ws]), /20 pages/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from site_pages where site_id = $1", [site])).rows[0].n, 0);
});

test("published sites: members read versions, only the server publishes, takes forms and keeps the spam log", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("pub");
  const other = await team("pub-other");
  const site = (await db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'Lopez Plumbing', '{}', '{}', '{}') returning id", [ws])).rows[0].id as string;
  // As the server: publishing makes version 1 live and keeps the first slug.
  const asServer = async <T>(fn: () => Promise<T>): Promise<T> => {
    await db!.query("begin");
    try {
      await db!.query("set local role service_role");
      const r = await fn();
      await db!.query("commit");
      return r;
    } catch (e) {
      await db!.query("rollback");
      throw e;
    }
  };
  const v1 = await asServer(async () => (await db!.query("select public.site_publish($1, $2, 'lopez') v", [ws, { name: "Lopez" }])).rows[0].v);
  const v2 = await asServer(async () => (await db!.query("select public.site_publish($1, $2, 'other-slug') v", [ws, { name: "Lopez 2" }])).rows[0].v);
  assert.deepEqual([v1, v2], [1, 2]);
  assert.deepEqual((await db.query("select slug, live_version from sites where id = $1", [site])).rows[0], { slug: "lopez", live_version: 2 });
  await as(owner, async (q) => assert.equal((await q("select version from site_versions where workspace_id = $1", [ws])).rowCount, 2));
  await as(viewer, async (q) => assert.equal((await q("select version from site_versions where workspace_id = $1", [ws])).rowCount, 2));
  await as(editor, async (q) => {
    await assert.rejects(q("insert into site_versions (site_id, workspace_id, version, doc) values ($1, $2, 9, '{}')", [site, ws]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("select public.site_publish($1, '{}', 'x')", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("select public.site_form_lead($1, 'A', 'a@b.co', '', 'hi')", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("select * from site_form_log"), /permission denied/);
  });
  await as(other.owner, async (q) => assert.equal((await q("select * from site_versions where workspace_id = $1", [ws])).rowCount, 0));
  await as(null, async (q) => {
    await assert.rejects(q("select public.site_form_allow($1, 'h', 3, 30)", [ws]), /permission denied/);
  });
  // A version always belongs to its site's workspace, and slugs are safe and unique.
  await assert.rejects(db.query("insert into site_versions (site_id, workspace_id, version, doc) values ($1, $2, 5, '{}')", [site, other.ws]), /foreign key/);
  await assert.rejects(db.query("update sites set slug = 'Bad Slug' where id = $1", [site]), /check constraint/);
  const otherSite = (await db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'B', '{}', '{}', '{}') returning id", [other.ws])).rows[0].id as string;
  await assert.rejects(db.query("update sites set slug = 'lopez' where id = $1", [otherSite]), /sites_slug_key/);

  // The form: three per sender, then no; a lead, then a note on the same lead.
  const allow = () => asServer(async () => (await db!.query("select public.site_form_allow($1, 'who1', 3, 30) ok", [ws])).rows[0].ok as boolean);
  assert.deepEqual([await allow(), await allow(), await allow(), await allow()], [true, true, true, false]);
  const siteCap = await asServer(async () => (await db!.query("select public.site_form_allow($1, 'who2', 3, 3) ok", [ws])).rows[0].ok as boolean);
  assert.equal(siteCap, false, "the whole site already sent 3");
  await asServer(() => db!.query("select public.site_form_lead($1, 'Ana', 'Ana@Example.com', '512', 'First')", [ws]));
  await asServer(() => db!.query("select public.site_form_lead($1, 'Ana B', 'ana@example.com', '', 'Second')", [ws]));
  assert.deepEqual((await db.query("select name, email, phone, notes, source from leads where workspace_id = $1", [ws])).rows, [{ name: "Ana", email: "ana@example.com", phone: "512", notes: "Second\n\nFirst", source: "site" }]);

  // Old versions are trimmed to 30, but the live one stays.
  await db.query("update sites set live_version = 1 where id = $1", [site]);
  await db.query("insert into site_versions (site_id, workspace_id, version, doc) select $1, $2, g, '{}' from generate_series(3, 40) g", [site, ws]);
  const kept = (await db.query("select min(version) lo, count(*)::int n, bool_or(version = 1) live from site_versions where site_id = $1", [site])).rows[0];
  assert.deepEqual(kept, { lo: 1, n: 31, live: true });
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from site_versions where site_id = $1", [site])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from site_form_log where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("site domains: members read their own, only the server writes, and a domain belongs to one site", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("dom");
  const other = await team("dom-other");
  const site = (await db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'Lopez', '{}', '{}', '{}') returning id", [ws])).rows[0].id as string;
  const otherSite = (await db.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'B', '{}', '{}', '{}') returning id", [other.ws])).rows[0].id as string;
  await db.query("insert into site_domains (workspace_id, site_id, hostname, cf_id) values ($1, $2, 'www.lopez.com', 'cf1')", [ws, site]);
  await as(owner, async (q) => assert.equal((await q("select hostname from site_domains where workspace_id = $1", [ws])).rowCount, 1));
  await as(viewer, async (q) => assert.equal((await q("select hostname from site_domains where workspace_id = $1", [ws])).rowCount, 1));
  await as(owner, async (q) => {
    await assert.rejects(q("update site_domains set state = 'live' where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into site_domains (workspace_id, site_id, hostname) values ($1, $2, 'x.com')", [ws, site]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("delete from site_domains where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(other.owner, async (q) => assert.equal((await q("select * from site_domains")).rowCount, 0));
  await as(null, async (q) => {
    await assert.rejects(q("select * from site_domains"), /permission denied/);
  });
  // One domain a site, one site a domain, the site in the same workspace, and only real domain names.
  await assert.rejects(db.query("insert into site_domains (workspace_id, site_id, hostname) values ($1, $2, 'www.lopez.com')", [other.ws, otherSite]), /site_domains_hostname_key/);
  await assert.rejects(db.query("insert into site_domains (workspace_id, site_id, hostname) values ($1, $2, 'www.second.com')", [ws, site]), /site_domains_workspace_id_key/);
  await assert.rejects(db.query("insert into site_domains (workspace_id, site_id, hostname) values ($1, $2, 'www.b.com')", [other.ws, site]), /foreign key/);
  await assert.rejects(db.query("insert into site_domains (workspace_id, site_id, hostname) values ($1, $2, 'Not A Domain')", [other.ws, otherSite]), /check constraint/);
  await assert.rejects(db.query("insert into site_domains (workspace_id, site_id, hostname, state) values ($1, $2, 'www.b.com', 'done')", [other.ws, otherSite]), /check constraint/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from site_domains where hostname = 'www.lopez.com'")).rows[0].n, 0);
});

test("site bookings: members read their own, only the server writes, and a time is asked for once", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("book");
  const other = await team("book-other");
  const at = "2027-03-15T14:00:00Z";
  const add = (w: string, email = "ana@example.com") => db!.query("insert into site_bookings (workspace_id, starts_at, minutes, name, email) values ($1, $2, 30, 'Ana', $3) returning id", [w, at, email]);
  const id = (await add(ws)).rows[0].id as string;
  await as(owner, async (q) => assert.equal((await q("select id from site_bookings where workspace_id = $1", [ws])).rowCount, 1));
  await as(viewer, async (q) => assert.equal((await q("select id from site_bookings where workspace_id = $1", [ws])).rowCount, 1));
  await as(owner, async (q) => {
    await assert.rejects(q("update site_bookings set status = 'confirmed' where id = $1", [id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into site_bookings (workspace_id, starts_at, minutes, name, email) values ($1, now(), 30, 'B', 'b@example.com')", [ws]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("delete from site_bookings where id = $1", [id]), /permission denied/);
  });
  await as(other.owner, async (q) => assert.equal((await q("select * from site_bookings")).rowCount, 0));
  await as(null, async (q) => {
    await assert.rejects(q("select * from site_bookings"), /permission denied/);
  });
  // The same time can't be asked for twice, until it's declined. Another workspace has its own times.
  await assert.rejects(add(ws, "b@example.com"), /site_bookings_time_idx/);
  await add(other.ws);
  await db.query("update site_bookings set status = 'declined' where id = $1", [id]);
  await add(ws, "b@example.com");
  await assert.rejects(db.query("insert into site_bookings (workspace_id, starts_at, minutes, name, email) values ($1, now(), 30, 'B', 'not an email')", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into site_bookings (workspace_id, starts_at, minutes, name, email, status) values ($1, now(), 30, 'B', 'b@example.com', 'maybe')", [ws]), /check constraint/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from site_bookings where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("site photos: members read their own, only the server writes, and the bucket is public", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("pho");
  const other = await team("pho-other");
  const add = (w: string, extra = "") => db!.query(`insert into site_photos (workspace_id, src, alt, width, height${extra ? ", source" : ""}) values ($1, 'https://db.example.com/a/1600.webp', 'A sink', 1600, 1200${extra ? `, '${extra}'` : ""}) returning id`, [w]);
  const id = (await add(ws)).rows[0].id as string;
  await as(owner, async (q) => assert.equal((await q("select id from site_photos where workspace_id = $1", [ws])).rowCount, 1));
  await as(viewer, async (q) => assert.equal((await q("select id from site_photos where workspace_id = $1", [ws])).rowCount, 1));
  await as(editor, async (q) => {
    await assert.rejects(q("insert into site_photos (workspace_id, src, alt, width, height) values ($1, 'https://x.com/a.webp', 'A', 1, 1)", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("update site_photos set alt = 'B' where id = $1", [id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("delete from site_photos where id = $1", [id]), /permission denied/);
  });
  await as(other.owner, async (q) => assert.equal((await q("select * from site_photos")).rowCount, 0));
  await as(null, async (q) => {
    await assert.rejects(q("select * from site_photos"), /permission denied/);
  });
  await add(ws, "ai");
  await assert.rejects(add(ws, "stock"), /check constraint/);
  await assert.rejects(db.query("insert into site_photos (workspace_id, src, alt, width, height) values ($1, 'http://x.com/a.webp', 'A', 1, 1)", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into site_photos (workspace_id, src, alt, width, height) values ($1, 'https://x.com/a.webp', ' ', 1, 1)", [ws]), /check constraint/);
  const bucket = (await db.query("select public, allowed_mime_types from storage.buckets where id = 'site-photos'")).rows[0];
  assert.deepEqual(bucket, { public: true, allowed_mime_types: ["image/webp", "image/avif"] });
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from site_photos where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("a live site becomes the website only when there's none, and the owner's own domain replaces ours", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("claim");
  const claim = async (host: string, replace: string | null = null) => (await db!.query("select public.site_claim_website($1, $2, $3) ok", [ws, host, replace])).rows[0].ok as boolean;
  const website = async () => (await db!.query("select website from workspaces where id = $1", [ws])).rows[0].website as string | null;
  await db.query("update workspaces set website = null where id = $1", [ws]);
  assert.equal(await claim("lopez.mtsites.com"), true);
  assert.equal(await website(), "lopez.mtsites.com");
  assert.equal(await claim("other.mtsites.com"), false);
  assert.equal(await claim("www.lopez.com", "lopez.mtsites.com"), true);
  assert.equal(await website(), "www.lopez.com");
  assert.equal(await claim("www.lopez.com", "lopez.mtsites.com"), false);
  await db.query("update workspaces set website = 'lopezplumbing.com' where id = $1", [ws]);
  assert.equal(await claim("www.lopez.com", "lopez.mtsites.com"), false);
  assert.equal(await website(), "lopezplumbing.com");
  await as(owner, async (q) => {
    await assert.rejects(q("select public.site_claim_website($1, 'x.com')", [ws]), /permission denied/);
  });
});

test("contacts and campaigns: members read, editors write drafts, only the server schedules and sends", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor, viewer } = await team("mail");
  const other = await team("mail-other");
  const c1 = (await db.query("insert into contacts (workspace_id, email, name, list) values ($1, 'maria@lopez.com', 'Maria', 'VIP') returning id, token", [ws])).rows[0];
  const k1 = (await db.query("insert into campaigns (workspace_id, subject, body) values ($1, 'News', 'Hi') returning id", [ws])).rows[0].id;
  await as(editor, async (q) => {
    await q("insert into contacts (workspace_id, email) values ($1, 'dan@price.com')", [ws]);
    assert.equal((await q("update contacts set list = 'Leads' where workspace_id = $1 and email = 'maria@lopez.com'", [ws])).rowCount, 1);
    await q("insert into campaigns (workspace_id, subject, body, list) values ($1, 'Sale', 'Hi', 'VIP')", [ws]);
    assert.equal((await q("update campaigns set subject = 'Big news' where id = $1", [k1])).rowCount, 1);
    assert.equal((await q("update campaigns set status = 'canceled' where id = $1", [k1])).rowCount, 1);
  });
  // A person can't schedule, mark sent or change counts and tokens: only the server does.
  for (const sql of [
    "update campaigns set status = 'scheduled' where id = $1",
    "update campaigns set status = 'sent' where id = $1",
    "update campaigns set sent_count = 99 where id = $1",
    "update campaigns set send_at = now() where id = $1",
  ]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, [k1]), /row-level security|permission denied/, sql);
    });
  }
  for (const sql of ["update contacts set token = 'x' where id = $1", "update contacts set unsubscribed_at = null where id = $1"]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, [c1.id]), /permission denied/, sql);
    });
  }
  await as(viewer, async (q) => {
    assert.equal((await q("select * from contacts where workspace_id = $1", [ws])).rowCount, 1);
    assert.equal((await q("select * from campaigns where workspace_id = $1", [ws])).rowCount, 1);
    assert.equal((await q("update campaigns set subject = 'x' where id = $1", [k1])).rowCount, 0);
    assert.equal((await q("delete from contacts where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from contacts where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("select * from campaigns where workspace_id = $1", [ws])).rowCount, 0);
  });
  for (const sql of ["select * from campaign_sends", "select next_campaign_contacts($1, 10)", "select unsubscribe_contact($1)"]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [sql.includes("next") ? k1 : c1.token] : []), /permission denied/, sql);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from contacts"), /permission denied/);
  });
  // Emails are stored lowercase, once a workspace.
  await assert.rejects(db.query("insert into contacts (workspace_id, email) values ($1, 'Upper@Case.com')", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into contacts (workspace_id, email) values ($1, 'maria@lopez.com')", [ws]), /duplicate key/);
});

test("next_campaign_contacts and unsubscribe_contact: the list, minus who got it and who left", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("mail2");
  const add = async (email: string, list: string) => (await db!.query("insert into contacts (workspace_id, email, list) values ($1, $2, $3) returning id, token", [ws, email, list])).rows[0];
  const a = await add("a@x.com", "VIP"), b = await add("b@x.com", "VIP"), c = await add("c@x.com", "Leads");
  const vip = (await db.query("insert into campaigns (workspace_id, subject, body, list) values ($1, 'S', 'B', 'VIP') returning id", [ws])).rows[0].id;
  const all = (await db.query("insert into campaigns (workspace_id, subject, body) values ($1, 'S', 'B') returning id", [ws])).rows[0].id;
  const next = async (id: string, n = 10) => (await db!.query("select email from next_campaign_contacts($1, $2)", [id, n])).rows.map((r) => r.email);
  assert.deepEqual(await next(vip), ["a@x.com", "b@x.com"]);
  assert.deepEqual(await next(all), ["a@x.com", "b@x.com", "c@x.com"]);
  assert.deepEqual(await next(all, 1), ["a@x.com"]);
  await db.query("insert into campaign_sends (campaign_id, contact_id, workspace_id, status) values ($1, $2, $3, 'sent')", [vip, a.id, ws]);
  assert.deepEqual(await next(vip), ["b@x.com"]);
  assert.equal((await db.query("select unsubscribe_contact($1) ok", [b.token])).rows[0].ok, true);
  assert.deepEqual(await next(vip), []);
  assert.equal((await db.query("select unsubscribe_contact('nope') ok")).rows[0].ok, false);
  assert.equal((await db.query("select unsubscribe_contact($1) ok", ["0".repeat(32)])).rows[0].ok, false);
  void c;
  // A person who already got it is never sent it twice.
  await assert.rejects(db.query("insert into campaign_sends (campaign_id, contact_id, workspace_id, status) values ($1, $2, $3, 'sent')", [vip, a.id, ws]), /duplicate key/);
});

test("campaign sending: one mark per person, a count that matches, and a stop that editors can press", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor, viewer } = await team("mail3");
  const other = await team("mail3-other");
  const contact = async (email: string) => (await db!.query("insert into contacts (workspace_id, email) values ($1, $2) returning id", [ws, email])).rows[0].id;
  const a = await contact("a@x.com"), b = await contact("b@x.com"), c = await contact("c@x.com");
  const k = (await db.query("insert into campaigns (workspace_id, subject, body, status, send_at) values ($1, 'S', 'B', 'scheduled', now()) returning id", [ws])).rows[0].id;
  const claim = async (who: string) => (await db!.query("select claim_campaign_send($1, $2) ok", [k, who])).rows[0].ok;
  const counts = async () => (await db!.query("select status, sent_count, failed_count from campaigns where id = $1", [k])).rows[0];

  assert.equal(await claim(a), false, "not sending yet");
  await db.query("update campaigns set status = 'sending' where id = $1", [k]);
  // Two connections at once: one gets the person.
  const [c1, c2] = await Promise.all([connect(dbUrl), connect(dbUrl)]);
  try {
    const got = await Promise.all([c1, c2].map((x) => x.query("select claim_campaign_send($1, $2) ok", [k, a]).then((r) => r.rows[0].ok)));
    assert.deepEqual(got.sort(), [false, true]);
  } finally {
    await Promise.all([c1.end(), c2.end()]);
  }
  for (let i = 0; i < 2; i++) await db.query("select settle_campaign_send($1, $2, 'sent')", [k, a]);
  assert.deepEqual(await counts(), { status: "sending", sent_count: 1, failed_count: 0 }, "counted once");
  assert.equal(await claim(b), true);
  await db.query("select settle_campaign_send($1, $2, 'failed', 'Invalid address')", [k, b]);
  assert.deepEqual(await counts(), { status: "sending", sent_count: 1, failed_count: 1 });

  // Members see who it went to, without the error. Another workspace sees nothing.
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select status from campaign_sends where campaign_id = $1 order by status", [k])).rows, [{ status: "failed" }, { status: "sent" }]);
    assert.equal((await q("update campaigns set status = 'canceled' where id = $1", [k])).rowCount, 0);
    await assert.rejects(q("select error from campaign_sends"), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("update campaign_sends set status = 'sent'"), /permission denied/);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select status from campaign_sends where campaign_id = $1", [k])).rowCount, 0);
    assert.equal((await q("update campaigns set status = 'canceled' where id = $1", [k])).rowCount, 0);
  });
  await asCommit(editor, async (q) => assert.equal((await q("update campaigns set status = 'canceled' where id = $1", [k])).rowCount, 1));
  assert.equal(await claim(c), false, "a stopped campaign sends nothing more");
  for (const sql of ["select due_campaigns(10)", "select claim_campaign_send($1, $1)", "select settle_campaign_send($1, $1, 'sent')"]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [k] : []), /permission denied/, sql);
    });
  }
});

test("due_campaigns: workspaces take turns, and one with an email on its way waits", async (t) => {
  if (!db) return t.skip("no test database");
  const busy = (await team("turns-a")).ws, calm = (await team("turns-b")).ws;
  const add = async (ws: string, subject: string) => (await db!.query("insert into campaigns (workspace_id, subject, body, status, send_at) values ($1, $2, 'B', 'scheduled', now() - interval '1 minute') returning id", [ws, subject])).rows[0].id;
  const a1 = await add(busy, "a1");
  await add(busy, "a2");
  await add(calm, "b1");
  const due = async (n = 100) => (await db!.query("select subject from due_campaigns($1) where workspace_id in ($2, $3)", [n, busy, calm])).rows.map((r) => r.subject);
  assert.deepEqual((await due()).slice(0, 2).sort(), ["a1", "b1"], "one from each before anyone's second");
  await db.query("update campaigns set checked_at = now() where id = $1", [a1]);
  assert.equal((await due())[2], "a1", "the one just checked goes last");
  await db.query("update campaigns set status = 'sending' where id = $1", [a1]);
  const who = (await db.query("insert into contacts (workspace_id, email) values ($1, 'z@x.com') returning id", [busy])).rows[0].id;
  await db.query("select claim_campaign_send($1, $2)", [a1, who]);
  assert.deepEqual(await due(), ["b1"]);
  await db.query("update campaign_sends set at = now() - interval '11 minutes' where contact_id = $1", [who]);
  assert.equal((await due()).length, 3);
});

test("contact_lists counts everyone who can get email, past 1,000 people, for the caller's own workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, viewer } = await team("lists");
  const other = await team("lists-other");
  await db.query("insert into contacts (workspace_id, email, list, unsubscribed_at) select $1, 'p' || i || '@x.com', case when i <= 1100 then 'Customers' else 'VIP' end, case when i = 1 then now() end from generate_series(1, 1200) i", [ws]);
  const sql = "select list, people from contact_lists($1)";
  const want = [{ list: "Customers", people: 1099 }, { list: "VIP", people: 100 }];
  await as(viewer, async (q) => assert.deepEqual((await q(sql, [ws])).rows, want));
  await as(other.owner, async (q) => assert.deepEqual((await q(sql, [ws])).rows, []));
  await as(null, async (q) => {
    await assert.rejects(q(sql, [ws]), /permission denied/);
  });
});

test("stripe_events: a finished event has a time, and nobody signed in can read it", async (t) => {
  if (!db) return t.skip("no test database");
  const { owner } = await team("events");
  await db.query("insert into stripe_events (id, type) values ('evt_rls', 'invoice.paid')");
  assert.equal((await db.query("select done_at from stripe_events where id = 'evt_rls'")).rows[0].done_at, null);
  await as(owner, async (q) => {
    await assert.rejects(q("select done_at from stripe_events"), /permission denied/);
  });
});

test("work_cache: server only, gone with its workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("cache1@example.com", { business: "Cache Co" });
  const ws = await wsOf(o);
  await db.query("insert into work_cache (workspace_id, agent, data) values ($1, 'seo', '{\"questions\":[]}')", [ws]);
  // One statement per session: a refused one ends its transaction.
  for (const sql of ["select * from work_cache", "insert into work_cache (workspace_id, agent) values ($1, 'social')", "delete from work_cache where workspace_id = $1"]) {
    await as(o, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [ws] : []), /permission denied/);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from work_cache"), /permission denied/);
  });
  await assert.rejects(db.query("insert into work_cache (workspace_id, agent) values ($1, 'nobody')", [ws]), /check constraint/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from work_cache where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("save_social_channel: a lost event for an account we removed doesn't bring it back", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("soc4@example.com", { business: "Soc4 Co" });
  const ws = await wsOf(o);
  const save = async (ch: string, status: string, at: string) => (await db!.query("select save_social_channel($1, $2, 'linkedin', 'Soc4', $3, $4::timestamptz) ok", [ws, ch, status, at])).rows[0].ok as boolean;
  const rows = async () => (await db!.query("select channel_id, status from social_channels where workspace_id = $1 order by channel_id", [ws])).rows;
  // Disconnected from Settings: the row is gone, and Capybaroar's channel.lost that follows is skipped.
  assert.equal(await save("gone", "lost", "2027-02-01T08:00:00Z"), false);
  assert.deepEqual(await rows(), []);
  // A known channel still turns lost, and a new one still connects.
  assert.equal(await save("ch1", "connected", "2027-02-01T08:00:00Z"), true);
  assert.equal(await save("ch1", "lost", "2027-02-02T08:00:00Z"), true);
  assert.equal(await save("gone", "connected", "2027-02-03T08:00:00Z"), true);
  assert.deepEqual(await rows(), [{ channel_id: "ch1", status: "lost" }, { channel_id: "gone", status: "connected" }]);
});

test("save_social_channel: an older event never replaces a newer one, and only known values are saved", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("soc3@example.com", { business: "Soc3 Co" });
  const ws = await wsOf(o);
  const save = async (status: string, at: string) => (await db!.query("select save_social_channel($1, 'ch1', 'linkedin', 'Soc3', $2, $3::timestamptz) ok", [ws, status, at])).rows[0].ok as boolean;
  assert.equal(await save("connected", "2027-01-15T08:00:00Z"), true);
  assert.equal(await save("lost", "2027-01-16T08:00:00Z"), true);
  assert.equal(await save("connected", "2027-01-15T09:00:00Z"), false, "a late retry of an older event");
  assert.equal((await db.query("select status from social_channels where workspace_id = $1", [ws])).rows[0].status, "lost");
  assert.equal(await save("connected", "2027-01-17T08:00:00Z"), true);
  await assert.rejects(save("great", "2027-01-18T08:00:00Z"), /social_channels_status_check/);
  await assert.rejects(db.query("select save_social_channel($1, 'ch2', 'Bad Network!', '', 'connected', now())", [ws]), /social_channels_network_check/);
});

test("webhook_events: server only, and each source and id once", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("whe1@example.com", { business: "Whe Co" });
  await db.query("insert into webhook_events (source, id, type) values ('capybaroar', 'msg_rls_1', 'channel.connected')");
  await assert.rejects(db.query("insert into webhook_events (source, id, type) values ('capybaroar', 'msg_rls_1', 'channel.lost')"), /duplicate key/);
  await assert.rejects(db.query("insert into webhook_events (source, id, type) values ('stripe', 'msg_rls_2', 'x')"), /webhook_events_source_check/);
  for (const u of [o, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select * from webhook_events"), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into webhook_events (source, id, type) values ('capybaroar', 'msg_fake', 'channel.connected')"), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("delete from webhook_events"), /permission denied/);
    });
  }
});

// ─────────────── P2.4: cancel and delete ───────────────

test("brand jobs outlive a deleted workspace: workspace_id becomes null and the payload stays", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("close1@example.com", { business: "Close Co" });
  const ws = await wsOf(o);
  const payload = { product: "capybaroar", brand_id: "cb-9", workspace_id: ws };
  const id = (await db.query("insert into jobs (kind, workspace_id, payload, run_at, max_attempts) values ('remove_brand', $1, $2, now() + interval '30 days', 12) returning id", [ws, payload])).rows[0].id;
  await db.query("delete from workspaces where id = $1", [ws]);
  const row = (await db.query("select kind, workspace_id, payload, done_at from jobs where id = $1", [id])).rows[0];
  assert.deepEqual(row, { kind: "remove_brand", workspace_id: null, payload, done_at: null });
  // Every other job goes with the workspace (067_delete_files.sql).
  assert.equal((await db.query("select count(*)::int n from jobs where kind = 'provision' and workspace_id is null")).rows[0].n, 0);
  // Running 008 again keeps one foreign key, still on delete set null.
  await db.query(readFileSync(new URL("008_cancel.sql", SQL_DIR), "utf8"));
  const fks = (await db.query("select confdeltype from pg_constraint where conrelid = 'public.jobs'::regclass and contype = 'f'")).rows;
  assert.deepEqual(fks, [{ confdeltype: "n" }]);
});

// ─────────────── website gate: Arrowsterr waits for the website ───────────────

test("services take 'waiting', and members see it through service_status()", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("wait1@example.com", { business: "Wait Co" });
  const ws = await wsOf(o);
  await db.query("update services set status = 'waiting' where workspace_id = $1 and product = 'arrowsterr'", [ws]);
  await db.query("update services set status = 'ready' where workspace_id = $1 and product = 'capybaroar'", [ws]);
  await as(o, async (q) => {
    assert.deepEqual((await q("select product, status from service_status($1)", [ws])).rows, [
      { product: "arrowsterr", status: "waiting" },
      { product: "capybaroar", status: "ready" },
    ]);
  });
  await assert.rejects(db.query("update services set status = 'sleeping' where workspace_id = $1", [ws]), /services_status_check/);
});

test("adding the website sets a waiting Arrowsterr service pending and queues provision once", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("wait2@example.com", { business: "Wait Two" });
  const ws = await wsOf(o);
  // The sign-up provision job ran and found no website.
  await db.query("update jobs set done_at = now() where workspace_id = $1", [ws]);
  await db.query("update services set status = 'waiting' where workspace_id = $1 and product = 'arrowsterr'", [ws]);
  await db.query("update services set status = 'ready' where workspace_id = $1 and product = 'capybaroar'", [ws]);
  const open = async () => (await db!.query("select count(*)::int n from jobs where workspace_id = $1 and kind = 'provision' and done_at is null", [ws])).rows[0].n as number;

  // Changing the name, or clearing the website, starts nothing.
  await asCommit(o, (q) => q("update workspaces set name = 'Wait Two Co' where id = $1", [ws]));
  await asCommit(o, (q) => q("update workspaces set website = '' where id = $1", [ws]));
  assert.equal(await open(), 0);

  // The owner adds the website in Settings (as themselves, through row level security).
  await asCommit(o, (q) => q("update workspaces set website = 'waittwo.example' where id = $1", [ws]));
  assert.equal(await open(), 1);
  const svc = (await db.query("select product, status, last_error from services where workspace_id = $1 order by product", [ws])).rows;
  assert.deepEqual(svc, [
    { product: "arrowsterr", status: "pending", last_error: null },
    { product: "capybaroar", status: "ready", last_error: null },
  ]);
  // Changing it again while the job waits doesn't queue a second one. A ready service starts nothing either.
  await db.query("update services set status = 'waiting' where workspace_id = $1 and product = 'arrowsterr'", [ws]);
  await asCommit(o, (q) => q("update workspaces set website = 'waittwo.example/home' where id = $1", [ws]));
  assert.equal(await open(), 1);
  await db.query("update jobs set done_at = now() where workspace_id = $1", [ws]);
  await db.query("update services set status = 'ready' where workspace_id = $1", [ws]);
  await asCommit(o, (q) => q("update workspaces set website = 'other.example' where id = $1", [ws]));
  assert.equal(await open(), 0);
  // A setup that failed on a mistyped website starts again once it's corrected, even when its job gave up.
  await db.query("insert into jobs (kind, workspace_id, attempts, max_attempts) values ('provision', $1, 5, 5)", [ws]);
  await db.query("update services set status = 'failed', last_error = 'Arrowsterr turned down the request (422)' where workspace_id = $1 and product = 'arrowsterr'", [ws]);
  await asCommit(o, (q) => q("update workspaces set website = 'others.example' where id = $1", [ws]));
  assert.deepEqual((await db.query("select status, last_error from services where workspace_id = $1 and product = 'arrowsterr'", [ws])).rows, [{ status: "pending", last_error: null }]);
  assert.equal(await open(), 2, "the one that gave up, and a new one");
  // Members still can't call the trigger function.
  await as(o, async (q) => {
    await assert.rejects(q("select website_added()"), /permission denied|trigger functions can only be called as triggers/);
  });
});

// ─────────────── trials that end without a plan ───────────────

test("queue_daily_jobs: one expire_trials job per UTC day, even from many calls at once", async (t) => {
  if (!db) return t.skip("no test database");
  const asServer = async (c: pg.Client) => {
    await c.query("begin");
    await c.query("set local role service_role");
    const n = (await c.query("select queue_daily_jobs() n")).rows[0].n as number;
    await c.query("commit");
    return n;
  };
  const conns = await Promise.all([connect(dbUrl), connect(dbUrl), connect(dbUrl)]);
  try {
    // Three worker ticks at the same moment, then five more one after another.
    const made = await Promise.all(conns.map(asServer));
    for (let i = 0; i < 5; i++) made.push(await asServer(conns[0]));
    assert.equal(made.reduce((a, b) => a + b, 0), 1);
  } finally {
    await Promise.all(conns.map((c) => c.end()));
  }
  const today = (await db.query("select to_char(now() at time zone 'utc', 'YYYY-MM-DD') d")).rows[0].d;
  const rows = (await db.query("select workspace_id, payload, max_attempts, done_at, run_at <= now() due from jobs where kind = 'expire_trials'")).rows;
  assert.deepEqual(rows, [{ workspace_id: null, payload: { day: today }, max_attempts: 20, done_at: null, due: true }]);
  // Done or not, today's job is never queued twice; another day's is.
  await db.query("update jobs set done_at = now() where kind = 'expire_trials'");
  assert.equal((await db.query("select queue_daily_jobs() n")).rows[0].n, 0);
  await assert.rejects(db.query("insert into jobs (kind, payload) values ('expire_trials', $1)", [{ day: today }]), /jobs_daily_idx/);
  await db.query("update jobs set payload = '{\"day\": \"2000-01-01\"}' where kind = 'expire_trials'");
  assert.equal((await db.query("select queue_daily_jobs() n")).rows[0].n, 1);
  // Other jobs (no day in the payload) are never limited by it.
  const ws = (await db.query("insert into workspaces (name) values ('Daily Co') returning id")).rows[0].id;
  await db.query("insert into jobs (kind, workspace_id) values ('provision', $1), ('provision', $1)", [ws]);
  await db.query("delete from jobs where kind = 'expire_trials'");
});

test("expired_workspaces: trials over with open services, never running trials, paid plans or closed ones; matches trialOver()", async (t) => {
  if (!db) return t.skip("no test database");
  const { trialOver } = await import("../src/lib/closeout.ts");
  const cases: { name: string; plan: string; status: string; days: number; services: string[]; want: boolean }[] = [
    { name: "trial over, brands ready", plan: "trial", status: "trialing", days: -1, services: ["ready", "ready"], want: true },
    { name: "trial over, pending and waiting", plan: "trial", status: "trialing", days: -3, services: ["pending", "waiting"], want: true },
    { name: "trial over, one failed", plan: "trial", status: "trialing", days: -3, services: ["failed", "removed"], want: true },
    { name: "trial still running", plan: "trial", status: "trialing", days: 2, services: ["ready", "ready"], want: false },
    { name: "active", plan: "pro", status: "active", days: -30, services: ["ready", "ready"], want: false },
    { name: "past due", plan: "base", status: "past_due", days: -30, services: ["ready", "ready"], want: false },
    { name: "first payment going through", plan: "pro", status: "incomplete", days: -1, services: ["ready", "ready"], want: false },
    { name: "canceled but the webhook's close was missed", plan: "pro", status: "canceled", days: -30, services: ["ready", "ready"], want: true },
    { name: "already removing", plan: "trial", status: "trialing", days: -20, services: ["removing", "removing"], want: false },
    { name: "already removed", plan: "trial", status: "trialing", days: -40, services: ["removed", "removed"], want: false },
  ];
  // Close every other test's workspaces so only these are expired with open services.
  await db.query("update services set status = 'removed'");
  const ids = new Map<string, string>();
  for (const c of cases) {
    const w = (await db.query("insert into workspaces (name, plan, status, trial_ends_at) values ($1, $2, $3, now() + make_interval(days => $4)) returning id, trial_ends_at", [c.name, c.plan, c.status, c.days])).rows[0];
    await db.query("update services set status = $2 where workspace_id = $1 and product = 'arrowsterr'", [w.id, c.services[0]]);
    await db.query("update services set status = $2 where workspace_id = $1 and product = 'capybaroar'", [w.id, c.services[1]]);
    ids.set(w.id, c.name);
    const ts = trialOver({ plan: c.plan, status: c.status, trial_ends_at: (w.trial_ends_at as Date).toISOString() });
    // trialOver() is the plan rule only; the SQL adds "still has an open service".
    if (c.services.some((s) => !["removing", "removed"].includes(s))) assert.equal(ts, c.want, `TypeScript: ${c.name}`);
  }
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    const found = (await db.query("select * from expired_workspaces(50) id")).rows.map((r) => ids.get(r.id));
    assert.deepEqual([...found].sort(), cases.filter((c) => c.want).map((c) => c.name).sort());
    assert.equal((await db.query("select * from expired_workspaces(2)")).rowCount, 2);
    assert.equal((await db.query("select * from expired_workspaces(0)")).rowCount, 0);
  } finally {
    await db.query("rollback");
  }
});

test("members and visitors can't call queue_daily_jobs or expired_workspaces", async (t) => {
  if (!db) return t.skip("no test database");
  const o = await signUp("daily1@example.com", { business: "Daily Owner" });
  for (const u of [o, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select queue_daily_jobs()"), /permission denied for function queue_daily_jobs/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select * from expired_workspaces(10)"), /permission denied for function expired_workspaces/);
    });
  }
});

// ─────────────── the AI team (011_ai_team.sql) ───────────────

/** A thread with one message of each role, written as the server. */
async function chatIn(ws: string, by: User) {
  const t = (await db!.query("insert into threads (workspace_id, title, created_by) values ($1, 'Plan my week', $2) returning id", [ws, by.id])).rows[0].id as string;
  await db!.query(
    "insert into messages (thread_id, workspace_id, role, agent, content, meta) values ($1, $2, 'user', null, 'Plan my week', '{}'), ($1, $2, 'agent', 'chief', 'Here it is.', '{}'), ($1, $2, 'note', 'chief', 'Alexander handed this to Theseus: check', '{\"to\":\"seo\"}')",
    [t, ws],
  );
  return t;
}

test("threads and messages: every member reads their own workspace's chats, never another's; visitors see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("chat-read");
  const other = await team("chat-other");
  const mine = await chatIn(ws, owner);
  const theirs = await chatIn(other.ws, other.owner);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select id from threads")).rows, [{ id: mine }]);
      const msgs = (await q("select role, agent, content from messages order by id")).rows;
      assert.deepEqual(msgs.map((m) => m.role), ["user", "agent", "note"]);
      assert.equal((await q("select * from messages where thread_id = $1", [theirs])).rowCount, 0);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from threads"), /permission denied/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from messages"), /permission denied/);
  });
});

test("threads: editors and up start, rename and delete chats; viewers can't; nobody writes another workspace's", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("chat-write");
  const other = await team("chat-write-other");
  for (const u of [owner, admin, editor]) {
    await as(u, async (q) => {
      const id = (await q("insert into threads (workspace_id, title, created_by) values ($1, 'Mine', $2) returning id", [ws, u.id])).rows[0].id;
      assert.equal((await q("update threads set title = 'Renamed' where id = $1", [id])).rowCount, 1);
      assert.equal((await q("delete from threads where id = $1", [id])).rowCount, 1);
    });
    // Started in someone else's name, or in another workspace.
    await as(u, async (q) => {
      await assert.rejects(q("insert into threads (workspace_id, title, created_by) values ($1, 'x', $2)", [ws, other.owner.id]), /row-level security/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into threads (workspace_id, title, created_by) values ($1, 'x', $2)", [other.ws, u.id]), /row-level security/);
    });
  }
  const id = await chatIn(ws, owner);
  await as(viewer, async (q) => {
    await assert.rejects(q("insert into threads (workspace_id, title, created_by) values ($1, 'x', $2)", [ws, viewer.id]), /row-level security/);
  });
  await as(viewer, async (q) => {
    assert.equal((await q("update threads set title = 'x' where id = $1", [id])).rowCount, 0);
    assert.equal((await q("delete from threads where id = $1", [id])).rowCount, 0);
  });
  // Only the title can be changed by people. updated_at is the server's.
  await as(editor, async (q) => {
    await assert.rejects(q("update threads set updated_at = now() where id = $1", [id]), /permission denied/);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("delete from threads where id = $1", [id])).rowCount, 0);
  });
  // Deleting a chat deletes its messages.
  await as(editor, async (q) => {
    assert.equal((await q("delete from threads where id = $1", [id])).rowCount, 1);
    assert.equal((await q("select count(*)::int n from messages where thread_id = $1", [id])).rows[0].n, 0);
  });
});

test("messages: editors write only their own words, in their own workspace's threads; viewers write nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("msg-write");
  const other = await team("msg-write-other");
  const id = await chatIn(ws, owner);
  const theirs = await chatIn(other.ws, other.owner);
  await as(editor, async (q) => {
    assert.equal((await q("insert into messages (thread_id, workspace_id, role, content) values ($1, $2, 'user', 'More please')", [id, ws])).rowCount, 1);
  });
  // A reply that looks like it came from an agent, or a handoff note: only the server writes those.
  for (const [role, agent] of [
    ["agent", "chief"],
    ["note", "chief"],
  ]) {
    await as(editor, async (q) => {
      await assert.rejects(q("insert into messages (thread_id, workspace_id, role, agent, content) values ($1, $2, $3, $4, 'fake')", [id, ws, role, agent]), /row-level security/);
    });
  }
  await as(viewer, async (q) => {
    await assert.rejects(q("insert into messages (thread_id, workspace_id, role, content) values ($1, $2, 'user', 'hi')", [id, ws]), /row-level security/);
  });
  // Another workspace's thread, named as this workspace or as its own.
  await as(editor, async (q) => {
    await assert.rejects(q("insert into messages (thread_id, workspace_id, role, content) values ($1, $2, 'user', 'x')", [theirs, ws]), /foreign key/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into messages (thread_id, workspace_id, role, content) values ($1, $2, 'user', 'x')", [theirs, other.ws]), /row-level security/);
  });
  // Nobody edits or deletes a message: the history stays as it was.
  await as(owner, async (q) => {
    await assert.rejects(q("update messages set content = 'changed' where thread_id = $1", [id]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("delete from messages where thread_id = $1", [id]), /permission denied/);
  });
});

test("messages only take known roles, agents and shapes", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("msg-shape");
  const id = await chatIn(ws, owner);
  const bad = [
    ["robot", "chief", "role"],
    ["agent", "zeus", "agent"],
    ["agent", null, "check"],
    ["user", "chief", "check"],
  ];
  for (const [role, agent] of bad) {
    await assert.rejects(db.query("insert into messages (thread_id, workspace_id, role, agent, content) values ($1, $2, $3, $4, 'x')", [id, ws, role, agent]), /violates check constraint/);
  }
  await assert.rejects(db.query("insert into messages (thread_id, workspace_id, role, content, meta) values ($1, $2, 'user', 'x', '[]')", [id, ws]), /violates check constraint/);
  await assert.rejects(db.query("insert into messages (thread_id, workspace_id, role, content) values ($1, $2, 'user', $3)", [id, ws, "x".repeat(40001)]), /violates check constraint/);
});

test("agent_prefs.settings: Cleo's booking rules, set by admins and the owner, read by members, objects only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, admin, editor, viewer } = await team("booking");
  const rules = JSON.stringify({ booking: { days: [1, 2, 3], start: "09:00", end: "15:00", length: 30, gap: 10 } });
  // Each session is rolled back at its end, so the saved row is put in first and each role is tried on it.
  await as(admin, async (q) => {
    await q("insert into agent_prefs (workspace_id, agent, settings) values ($1, 'email', $2::jsonb)", [ws, rules]);
    assert.equal((await q("update agent_prefs set settings = $2::jsonb where workspace_id = $1 and agent = 'email'", [ws, rules])).rowCount, 1);
  });
  await db!.query("insert into agent_prefs (workspace_id, agent, settings) values ($1, 'forms', $2::jsonb)", [ws, rules]);
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select settings from agent_prefs where workspace_id = $1 and agent = 'forms'", [ws])).rows[0].settings.booking.days, [1, 2, 3]);
  });
  await as(editor, async (q) => {
    assert.equal((await q("update agent_prefs set settings = '{}' where workspace_id = $1", [ws])).rowCount, 0);
  });
  await assert.rejects(db!.query("update agent_prefs set settings = '[1]' where workspace_id = $1", [ws]), /agent_prefs_settings_check/);
  // Older rows get an empty object.
  await db!.query("insert into agent_prefs (workspace_id, agent) values ($1, 'seo')", [ws]);
  assert.deepEqual((await db!.query("select settings from agent_prefs where workspace_id = $1 and agent = 'seo'", [ws])).rows[0].settings, {});
});

test("agent_prefs: members read, admins and the owner change, others can't; known values only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("prefs");
  const other = await team("prefs-other");
  for (const u of [owner, admin]) {
    await as(u, async (q) => {
      await q("insert into agent_prefs (workspace_id, agent, enabled, trust, model) values ($1, 'seo', false, 2, 'sonnet')", [ws]);
      assert.equal((await q("update agent_prefs set enabled = true where workspace_id = $1 and agent = 'seo'", [ws])).rowCount, 1);
      assert.equal((await q("delete from agent_prefs where workspace_id = $1 and agent = 'seo'", [ws])).rowCount, 1);
    });
  }
  await db.query("insert into agent_prefs (workspace_id, agent, enabled) values ($1, 'social', false), ($2, 'social', true)", [ws, other.ws]);
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select workspace_id, agent, enabled, trust, model from agent_prefs")).rows, [{ workspace_id: ws, agent: "social", enabled: false, trust: 0, model: "auto" }]);
      assert.equal((await q("update agent_prefs set enabled = true where workspace_id = $1", [ws])).rowCount, 0);
      assert.equal((await q("delete from agent_prefs where workspace_id = $1", [ws])).rowCount, 0);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into agent_prefs (workspace_id, agent) values ($1, 'web')", [ws]), /row-level security/);
    });
  }
  await as(owner, async (q) => {
    assert.equal((await q("update agent_prefs set enabled = false where workspace_id = $1", [other.ws])).rowCount, 0);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("insert into agent_prefs (workspace_id, agent) values ($1, 'web')", [other.ws]), /row-level security/);
  });
  for (const [col, val] of [
    ["trust", 3],
    ["model", "gpt"],
    ["agent", "zeus"],
  ] as const) {
    await assert.rejects(db.query(`insert into agent_prefs (workspace_id, agent, ${col === "agent" ? "enabled" : col}) values ($1, $2, $3)`, [ws, col === "agent" ? val : "web", col === "agent" ? true : val]), /violates check constraint/);
  }
});

test("ai_usage, ai_spend and cost_by_workspace: server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, viewer } = await team("usage");
  await db.query("insert into ai_usage (workspace_id, agent, model, input_tokens, output_tokens, cost_usd) values ($1, 'chief', 'claude-opus-5-5', 10, 10, 0.5)", [ws]);
  for (const u of [owner, viewer, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select * from ai_usage"), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("insert into ai_usage (workspace_id, model, cost_usd) values ($1, 'x', 0)", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select * from cost_by_workspace"), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("select ai_spend($1, now() - interval '1 day')", [ws]), /permission denied for function ai_spend/);
    });
  }
});

test("ai_spend sums a workspace's AI cost since a time; cost_by_workspace adds it up per month", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("spend");
  const other = await team("spend-other");
  await db.query(
    `insert into ai_usage (workspace_id, agent, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, created_at) values
       ($1, 'chief', 'claude-opus-5-5', 100, 10, 1000, 50, 1.25, now() - interval '2 days'),
       ($1, 'seo', 'claude-opus-5-5', 100, 10, 0, 0, 0.75, now() - interval '1 hour'),
       ($1, 'seo', 'claude-opus-5-5', 1, 1, 0, 0, 9, now() - interval '40 days'),
       ($2, 'chief', 'claude-opus-5-5', 1, 1, 0, 0, 100, now())`,
    [ws, other.ws],
  );
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    const spend = async (since: string) => Number((await db!.query(`select ai_spend($1, now() - interval '${since}') usd`, [ws])).rows[0].usd);
    assert.equal(await spend("3 days"), 2);
    assert.equal(await spend("1 day"), 0.75);
    assert.equal(await spend("1 minute"), 0);
    assert.equal(Number((await db.query("select ai_spend(gen_random_uuid(), now() - interval '1 year') usd")).rows[0].usd), 0);
    const rows = (await db.query("select name, plan, month, cost_usd, calls, input_tokens, cache_read_tokens from cost_by_workspace where workspace_id = $1 order by month", [ws])).rows;
    const thisMonth = rows.filter((r) => Number(r.cost_usd) !== 9);
    assert.ok(thisMonth.length >= 1);
    assert.equal(rows.reduce((s, r) => s + Number(r.cost_usd), 0), 11);
    assert.equal(rows.reduce((s, r) => s + Number(r.calls), 0), 3);
    assert.ok(rows.every((r) => r.name === "spend Co" && r.plan === "trial"));
  } finally {
    await db.query("rollback");
  }
});

// ─────────────── AI credits and top-ups (053_ai_credits.sql) ───────────────

/** Runs fn as the server (service_role) in a transaction, then rolls it back unless `keep`. */
async function asServer<T>(fn: (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>, keep = false): Promise<T> {
  await db!.query("begin");
  try {
    await db!.query("set local role service_role");
    const out = await fn((sql, args) => db!.query(sql, args));
    await db!.query(keep ? "commit" : "rollback");
    return out;
  } catch (e) {
    await db!.query("rollback");
    throw e;
  }
}
const usageRow = (ws: string, cost: number, o: Record<string, unknown> = {}) => JSON.stringify({ workspace_id: ws, thread_id: null, agent: "chief", model: "claude-sonnet-5-5", input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: cost, ...o });

test("AI credits: balances, the ledger and the four functions are server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, viewer } = await team("credits-rls");
  await db.query("select ai_credit_topup($1, 5, 1000, 'cs_rls_1')", [ws]);
  // Every member, and someone signed out, is refused each of these. Run one at a time: `as` shares one connection.
  const refused: [string, unknown[], RegExp][] = [
    ["select * from ai_credit_balances", [], /permission denied/],
    ["select * from ai_credit_ledger", [], /permission denied/],
    ["insert into ai_credit_balances (workspace_id, usd) values ($1, 100)", [ws], /permission denied/],
    ["insert into ai_credit_ledger (workspace_id, kind, usd, ref) values ($1, 'topup', 100, 'cs_fake')", [ws], /permission denied/],
    ["select ai_topup_balance($1)", [ws], /permission denied for function ai_topup_balance/],
    ["select ai_credit_topup($1, 100, 20000, 'cs_free')", [ws], /permission denied for function ai_credit_topup/],
    ["select ai_record_usage($1::jsonb, now(), 1000)", [usageRow(ws, 0)], /permission denied for function ai_record_usage/],
  ];
  const checks = [owner, admin, viewer, null].flatMap((u) => refused.map(([sql, args, err]) => ({ u, sql, args, err })));
  await checks.reduce(
    (prev, c) => prev.then(() => as(c.u, async (q) => assert.rejects(q(c.sql, c.args), c.err))),
    Promise.resolve(),
  );
  assert.equal(Number((await db.query("select usd from ai_credit_balances where workspace_id = $1", [ws])).rows[0].usd), 5);
});

test("ai_credit_topup adds a pack once per Checkout session, and nothing for a workspace that is gone", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("credits-topup");
  await asServer(async (q) => {
    const add = async (usd: number, ref: string, w = ws) => (await q("select ai_credit_topup($1, $2, $3, $4) ok", [w, usd, usd * 200, ref])).rows[0].ok;
    const balance = async () => Number((await q("select ai_topup_balance($1) usd", [ws])).rows[0].usd);
    assert.equal(await balance(), 0);
    assert.equal(await add(5, "cs_a"), true);
    assert.equal(await add(5, "cs_a"), false);
    assert.equal(await add(25, "cs_b"), true);
    assert.equal(await balance(), 30);
    assert.equal(await add(5, "cs_c", randomUUID()), false);
    const ledger = (await q("select kind, usd, credits, ref from ai_credit_ledger where workspace_id = $1 order by id", [ws])).rows;
    assert.deepEqual(ledger, [
      { kind: "topup", usd: "5.000000", credits: 1000, ref: "cs_a" },
      { kind: "topup", usd: "25.000000", credits: 5000, ref: "cs_b" },
    ]);
    await assert.rejects(q("select ai_credit_topup($1, 0, 0, 'cs_zero')", [ws]), /needs an amount/);
  });
});

test("ai_record_usage pays from the month's credits first, then top-ups; ai_spend counts only the month's part", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("credits-meter");
  await asServer(async (q) => {
    await q("select ai_credit_topup($1, 1, 200, 'cs_meter')", [ws]);
    const since = new Date(Date.now() - 864e5).toISOString();
    const record = async (cost: number) => Number((await q("select ai_record_usage($1::jsonb, $2, 2) usd", [usageRow(ws, cost), since])).rows[0].usd);
    const spend = async () => Number((await q("select ai_spend($1, $2) usd", [ws, since])).rows[0].usd);
    const balance = async () => Number((await q("select ai_topup_balance($1) usd", [ws])).rows[0].usd);
    // $1.50 of the month's $2: all from the month.
    assert.equal(await record(1.5), 0);
    assert.equal(await spend(), 1.5);
    assert.equal(await balance(), 1);
    // $0.80 more: $0.50 left on the month, $0.30 from top-ups.
    assert.equal(await record(0.8), 0.3);
    assert.equal(await spend(), 2);
    assert.equal(await balance(), 0.7);
    // $1 more: $0.70 from top-ups, the rest stays on the month (now over, so the next turn stops).
    assert.equal(await record(1), 0.7);
    assert.equal(await balance(), 0);
    assert.equal(await spend(), 2.3);
    // The whole cost is still on each row, for the Anthropic bill and cost_by_workspace.
    const rows = (await q("select cost_usd, topup_usd from ai_usage where workspace_id = $1 order by id", [ws])).rows;
    assert.deepEqual(rows, [
      { cost_usd: "1.500000", topup_usd: "0.000000" },
      { cost_usd: "0.800000", topup_usd: "0.300000" },
      { cost_usd: "1.000000", topup_usd: "0.700000" },
    ]);
    const spent = (await q("select usd, usage_id is not null linked from ai_credit_ledger where workspace_id = $1 and kind = 'spend' order by id", [ws])).rows;
    assert.deepEqual(spent, [
      { usd: "-0.300000", linked: true },
      { usd: "-0.700000", linked: true },
    ]);
    // Calls before the window don't use up this month's credits.
    await q("insert into ai_usage (workspace_id, model, cost_usd, created_at) values ($1, 'x', 50, now() - interval '40 days')", [ws]);
    assert.equal(await spend(), 2.3);
    // A row with no workspace (a deleted one) is saved and takes nothing.
    assert.equal(Number((await q("select ai_record_usage($1::jsonb, $2, 2) usd", [usageRow("", 0.1, { workspace_id: null }), since])).rows[0].usd), 0);
  });
});

test("ai_record_usage: two calls finishing at once can't both spend the same credits", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("credits-race");
  await db.query("select ai_credit_topup($1, 1, 200, 'cs_race')", [ws]);
  await db.query("insert into ai_usage (workspace_id, model, cost_usd) values ($1, 'x', 0.8)", [ws]);
  const since = new Date(Date.now() - 864e5).toISOString();
  const c1 = await connect(dbUrl);
  const c2 = await connect(dbUrl);
  try {
    await Promise.all([c1, c2].map((c) => c.query("begin; set local role service_role")));
    // The month has $0.20 left of $1. The first call holds the meter until it commits.
    const first = Number((await c1.query("select ai_record_usage($1::jsonb, $2, 1) usd", [usageRow(ws, 0.3), since])).rows[0].usd);
    const secondP = c2.query("select ai_record_usage($1::jsonb, $2, 1) usd", [usageRow(ws, 0.3), since]);
    await new Promise((r) => setTimeout(r, 200));
    await c1.query("commit");
    const second = Number((await secondP).rows[0].usd);
    await c2.query("commit");
    // The first used the month's $0.20 and $0.10 of top-ups; the second saw the month was used up.
    assert.equal(first, 0.1);
    assert.equal(second, 0.3);
    const spend = Number((await db.query("select ai_spend($1, $2) usd", [ws, since])).rows[0].usd);
    assert.equal(spend, 1);
    assert.equal(Number((await db.query("select usd from ai_credit_balances where workspace_id = $1", [ws])).rows[0].usd), 0.6);
  } finally {
    await c1.end();
    await c2.end();
  }
});

test("deleting a workspace deletes its chats and settings, and keeps its AI usage without a workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("chat-gone");
  const id = await chatIn(ws, owner);
  await db.query("insert into agent_prefs (workspace_id, agent) values ($1, 'seo')", [ws]);
  const u = (await db.query("insert into ai_usage (workspace_id, thread_id, agent, model, cost_usd) values ($1, $2, 'chief', 'claude-opus-5-5', 0.1) returning id", [ws, id])).rows[0].id;
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from threads where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from messages where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from agent_prefs where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.deepEqual((await db.query("select workspace_id, thread_id, cost_usd from ai_usage where id = $1", [u])).rows, [{ workspace_id: null, thread_id: null, cost_usd: "0.100000" }]);
});

// ─────────────── P3.2: Knowledge, search and the website scan (012_knowledge.sql) ───────────────

/** A workspace with an owner, an editor and a viewer, and a stranger from another workspace. */
async function knowledgeTeam(tag: string, website: string | null = null) {
  const owner = await signUp(`kn-own-${tag}@example.com`, { business: `Kn ${tag}`, ...(website ? { website } : {}) });
  const ws = await wsOf(owner);
  const editor = await signUp(`kn-ed-${tag}@example.com`);
  const viewer = await signUp(`kn-vw-${tag}@example.com`);
  await db!.query("insert into workspace_members (workspace_id, user_id, email, role) values ($1, $2, $3, 'editor'), ($1, $4, $5, 'viewer')", [ws, editor.id, editor.email, viewer.id, viewer.email]);
  const stranger = await signUp(`kn-str-${tag}@example.com`, { business: `Other ${tag}` });
  return { owner, editor, viewer, stranger, ws, otherWs: await wsOf(stranger) };
}

const asService = async <T,>(fn: (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>) => Promise<T>): Promise<T> => {
  await db!.query("begin");
  try {
    await db!.query("set local role service_role");
    const r = await fn((sql, args) => db!.query(sql, args));
    await db!.query("commit");
    return r;
  } catch (e) {
    await db!.query("rollback");
    throw e;
  }
};

test("knowledge_docs: members read, editors and up write, viewers only read, other workspaces and visitors see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const { owner, editor, viewer, stranger, ws, otherWs } = await knowledgeTeam("rls");
  const id = await asCommit(editor, async (q) =>
    (await q("insert into knowledge_docs (workspace_id, title, body, agent) values ($1, 'Prices', 'Loaf $8', 'social') returning id, created_by, source", [ws])).rows[0]);
  assert.equal(id.created_by, editor.id);
  assert.equal(id.source, "manual");

  for (const u of [owner, editor, viewer]) {
    await as(u, async (q) => assert.equal((await q("select * from knowledge_docs where workspace_id = $1", [ws])).rowCount, 1));
  }
  // A viewer can't add, change or delete.
  await as(viewer, async (q) => {
    await assert.rejects(q("insert into knowledge_docs (workspace_id, title) values ($1, 'Mine')", [ws]), /row-level security/);
  });
  await as(viewer, async (q) => {
    assert.equal((await q("update knowledge_docs set title = 'Changed' where id = $1", [id.id])).rowCount, 0);
    assert.equal((await q("delete from knowledge_docs where id = $1", [id.id])).rowCount, 0);
  });
  // Editors change and delete; updated_at follows the change.
  await as(editor, async (q) => {
    const before = (await q("select updated_at from knowledge_docs where id = $1", [id.id])).rows[0].updated_at as Date;
    await q("select pg_sleep(0.01)");
    await q("update knowledge_docs set title = 'Our prices', body = 'Loaf $9', agent = null where id = $1", [id.id]);
    const after = (await q("select title, updated_at from knowledge_docs where id = $1", [id.id])).rows[0];
    assert.equal(after.title, "Our prices");
    assert.ok(after.updated_at >= before);
    assert.equal((await q("delete from knowledge_docs where id = $1", [id.id])).rowCount, 1);
  });
  // Someone from another workspace, and a signed-out visitor, see and change nothing.
  await as(stranger, async (q) => {
    assert.equal((await q("select * from knowledge_docs where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("update knowledge_docs set title = 'hacked' where id = $1", [id.id])).rowCount, 0);
    assert.equal((await q("delete from knowledge_docs where id = $1", [id.id])).rowCount, 0);
  });
  await as(stranger, async (q) => {
    await assert.rejects(q("insert into knowledge_docs (workspace_id, title) values ($1, 'Planted')", [ws]), /row-level security/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from knowledge_docs"), /permission denied/);
  });
  // Editors can't fake who wrote a doc, claim it came from the website, or move it to another workspace.
  await as(editor, async (q) => {
    await assert.rejects(q("insert into knowledge_docs (workspace_id, title, created_by) values ($1, 'X', $2)", [ws, owner.id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into knowledge_docs (workspace_id, title, source) values ($1, 'X', 'website')", [ws]), /row-level security/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("update knowledge_docs set source = 'website' where id = $1", [id.id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("update knowledge_docs set workspace_id = $2 where id = $1", [id.id, otherWs]), /permission denied/);
  });
  // Only the server saves the website doc.
  await as(owner, async (q) => {
    await assert.rejects(q("select save_website_doc($1, 'About', 'x', 'https://x.example/')", [ws]), /permission denied for function save_website_doc/);
  });
});

test("knowledge_docs: known values only, 200 docs at most (the website doc aside), one website doc replaced each scan, gone with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { editor, ws } = await knowledgeTeam("limits");
  for (const [sql, err] of [
    ["insert into knowledge_docs (workspace_id, title) values ($1, ' ')", /knowledge_docs_title_check/],
    ["insert into knowledge_docs (workspace_id, title, agent) values ($1, 'X', 'Bad Agent')", /knowledge_docs_agent_check/],
    ["insert into knowledge_docs (workspace_id, title, source) values ($1, 'X', 'email')", /knowledge_docs_source_check/],
    ["insert into knowledge_docs (workspace_id, title, body) values ($1, 'X', repeat('a', 50001))", /knowledge_docs_body_check/],
  ] as const) {
    await assert.rejects(db.query(sql, [ws]), err);
  }

  const first = await asService(async (q) => (await q("select save_website_doc($1, 'Website notes', 'From the site', 'https://kn.example/') id", [ws])).rows[0].id);
  const again = await asService(async (q) => (await q("select save_website_doc($1, 'About Kn limits', 'What we sell: bread', 'https://kn.example/') id", [ws])).rows[0].id);
  assert.equal(again, first, "a new scan replaces the website doc");
  assert.deepEqual((await db.query("select title, body, source, created_by from knowledge_docs where workspace_id = $1", [ws])).rows, [
    { title: "About Kn limits", body: "What we sell: bread", source: "website", created_by: null },
  ]);

  await db.query("insert into knowledge_docs (workspace_id, title) select $1, 'Doc ' || g from generate_series(1, 200) g", [ws]);
  await as(editor, async (q) => {
    await assert.rejects(q("insert into knowledge_docs (workspace_id, title) values ($1, 'One more')", [ws]), /You can have up to 200 docs/);
  });
  await asService(async (q) => q("select save_website_doc($1, 'About Kn limits', 'Still saves', 'https://kn.example/')", [ws]));
  assert.equal((await db.query("select body from knowledge_docs where workspace_id = $1 and source = 'website'", [ws])).rows[0].body, "Still saves");

  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from knowledge_docs where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("search_knowledge: word matches first, title before body, a plain text fallback, plain snippets, only the caller's workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { owner, viewer, stranger, ws, otherWs } = await knowledgeTeam("search");
  const add = (w: string, title: string, body: string) => db!.query("insert into knowledge_docs (workspace_id, title, body) values ($1, $2, $3)", [w, title, body]);
  await add(ws, "Prices", "A sourdough loaf costs $8 and a rye loaf costs $9.");
  await add(ws, "Menu", "Breads, cakes and pastries. Ask about our prices for weddings.");
  await add(ws, "Wedding cakes", "We bake custom cakes for weddings and birthdays. Order two weeks ahead.");
  await add(ws, "Hours", "Open Tuesday to Sunday, 7 to 3. 50% off bread after 2.");
  await add(otherWs, "Prices", "Secret prices of another business.");

  const search = (u: User, w: string, text: string, n = 8) => as(u, async (q) => (await q("select id, title, snippet, rank from search_knowledge($1, $2, $3)", [w, text, n])).rows);

  const prices = await search(viewer, ws, "prices");
  assert.deepEqual(prices.map((r) => r.title), ["Prices", "Menu"], "a title match ranks above a body match");
  assert.ok(prices.every((r) => r.rank >= 1));
  assert.ok(prices[0].rank > prices[1].rank);
  assert.match(prices[1].snippet, /Ask about our prices for weddings/);
  assert.doesNotMatch(prices[1].snippet, /<b>|<\/b>/, "snippets are plain text");

  // Stemming: "baking" finds "bake"; two words both count.
  assert.deepEqual((await search(viewer, ws, "baking birthdays")).map((r) => r.title), ["Wedding cakes"]);
  // Part of a word isn't a word match, so the plain text match finds it, titles first.
  const part = await search(viewer, ws, "wedd");
  assert.deepEqual(part.map((r) => [r.title, r.rank]), [["Wedding cakes", 0.5], ["Menu", 0.25]]);
  const sour = await search(viewer, ws, "sourd");
  assert.deepEqual(sour.map((r) => r.title), ["Prices"]);
  assert.match(sour[0].snippet, /sourdough loaf costs \$8/);
  // A % or _ is a plain character, not a wildcard.
  assert.deepEqual((await search(viewer, ws, "50%")).map((r) => r.title), ["Hours"]);
  assert.deepEqual(await search(viewer, ws, "_"), []);
  assert.deepEqual(await search(viewer, ws, "   "), []);
  assert.equal((await search(viewer, ws, "cakes", 1)).length, 1);

  // Another workspace's docs never come back, even when asked for by id.
  assert.deepEqual(await search(stranger, ws, "prices"), []);
  assert.deepEqual((await search(owner, otherWs, "prices")), []);
  assert.match((await search(stranger, otherWs, "prices"))[0].snippet, /^Secret prices of another business/);
  // The server (service role, no row level security) still gets only the workspace it names.
  const server = await asService(async (q) => (await q("select title from search_knowledge($1, 'prices', 8)", [ws])).rows);
  assert.deepEqual(server.map((r) => r.title), ["Prices", "Menu"]);
  await as(null, async (q) => {
    await assert.rejects(q("select * from search_knowledge($1, 'prices', 8)", [ws]), /permission denied/);
  });
});

test("website scan: queued for a new workspace with a website and when it changes, once at a time", async (t) => {
  if (!db) return t.skip("no test database");
  const scans = async (w: string, open = true) =>
    (await db!.query(`select count(*)::int n from jobs where workspace_id = $1 and kind = 'scan_website'${open ? " and done_at is null" : ""}`, [w])).rows[0].n as number;
  const { owner, ws } = await knowledgeTeam("scan", "scan.example");
  assert.equal(await scans(ws), 1);
  assert.equal((await db.query("select max_attempts from jobs where workspace_id = $1 and kind = 'scan_website'", [ws])).rows[0].max_attempts, 3);
  // No website, no scan. create_workspace in the app works the same.
  const none = await signUp("kn-none@example.com", { business: "No Site" });
  assert.equal(await scans(await wsOf(none), false), 0);
  const made = await asCommit(owner, async (q) => (await q("select create_workspace('Made Here', 'made.example') id")).rows[0].id as string);
  assert.equal(await scans(made), 1);

  // Changing the website while a scan waits adds nothing. After it ran, a change queues a new one.
  await asCommit(owner, (q) => q("update workspaces set website = 'scan.example/home' where id = $1", [ws]));
  assert.equal(await scans(ws), 1);
  await db.query("update jobs set done_at = now() where workspace_id = $1 and kind = 'scan_website'", [ws]);
  await asCommit(owner, (q) => q("update workspaces set name = 'Renamed' where id = $1", [ws]));
  await asCommit(owner, (q) => q("update workspaces set website = '' where id = $1", [ws]));
  assert.equal(await scans(ws), 0, "renaming or clearing the website reads nothing");
  await asCommit(owner, (q) => q("update workspaces set website = 'new-scan.example' where id = $1", [ws]));
  assert.equal(await scans(ws), 1);
  // A scan running right now may have read the old address, so a change queues another.
  await db.query("update jobs set locked_until = now() + interval '5 minutes', attempts = 1 where workspace_id = $1 and kind = 'scan_website' and done_at is null", [ws]);
  await asCommit(owner, (q) => q("update workspaces set website = 'newer-scan.example' where id = $1", [ws]));
  assert.equal(await scans(ws), 2);
  await as(owner, async (q) => {
    await assert.rejects(q("select queue_website_scan()"), /permission denied|trigger functions can only be called as triggers/);
  });
});

test("rescan_website: editors and up start a scan, once at a time; website_scan_status shows members where it is", async (t) => {
  if (!db) return t.skip("no test database");
  const { owner, editor, viewer, stranger, ws } = await knowledgeTeam("rescan", "rescan.example");
  const status = (u: User) => as(u, async (q) => (await q("select status from website_scan_status($1)", [ws])).rows.map((r) => r.status));
  assert.deepEqual(await status(viewer), ["queued"]);
  assert.deepEqual(await status(stranger), []);

  await as(viewer, async (q) => {
    await assert.rejects(q("select rescan_website($1)", [ws]), /You need editor access/);
  });
  await as(stranger, async (q) => {
    await assert.rejects(q("select rescan_website($1)", [ws]), /You need editor access/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select rescan_website($1)", [ws]), /permission denied/);
  });
  // One is already waiting.
  assert.equal(await asCommit(editor, async (q) => (await q("select rescan_website($1) ok", [ws])).rows[0].ok), false);

  await db.query("update jobs set locked_until = now() + interval '5 minutes', attempts = 1 where workspace_id = $1 and kind = 'scan_website'", [ws]);
  assert.deepEqual(await status(viewer), ["running"]);
  await db.query("update jobs set locked_until = null, attempts = max_attempts where workspace_id = $1 and kind = 'scan_website'", [ws]);
  assert.deepEqual(await status(viewer), ["failed"]);
  // Just started (in the last 2 minutes): no second scan yet.
  assert.equal(await asCommit(editor, async (q) => (await q("select rescan_website($1) ok", [ws])).rows[0].ok), false);
  await db.query("update jobs set created_at = now() - interval '10 minutes' where workspace_id = $1 and kind = 'scan_website'", [ws]);
  assert.equal(await asCommit(editor, async (q) => (await q("select rescan_website($1) ok", [ws])).rows[0].ok), true);
  assert.deepEqual(await status(owner), ["queued"]);
  await db.query("update jobs set done_at = now() where workspace_id = $1 and kind = 'scan_website'", [ws]);
  assert.deepEqual(await status(viewer), ["done"]);

  await asCommit(owner, (q) => q("update workspaces set website = null where id = $1", [ws]));
  await as(editor, async (q) => {
    await assert.rejects(q("select rescan_website($1)", [ws]), /Add your website in Settings first/);
  });
});

// ─────────────── P3.3: approvals and activity (013_approvals.sql) ───────────────

/** A pending approval in a workspace, saved the way the server saves it. */
async function approvalIn(ws: string, thread: string | null, o: { status?: string; decidedAgo?: string } = {}) {
  return (
    await db!.query(
      `insert into approvals (workspace_id, thread_id, agent, product, tool, input, title, why, status, decided_at, finished_at)
       values ($1, $2, 'social', 'capybaroar', 'create_posts', '{"posts":[{"text":"Hi"}]}', 'Create posts (Social media)', 'This changes your social media.', $3,
               case when $3 = 'pending' then null else now() - $4::interval end, case when $3 in ('done', 'failed') then now() end) returning id`,
      [ws, thread, o.status ?? "pending", o.decidedAgo ?? "0 seconds"],
    )
  ).rows[0].id as string;
}

test("approvals and activity: every member reads their own workspace's, never another's; visitors see nothing; nobody writes them from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("ap-read");
  const other = await team("ap-other");
  const thread = await chatIn(ws, owner);
  const mine = await approvalIn(ws, thread);
  const theirs = await approvalIn(other.ws, null);
  await db.query("insert into activity (workspace_id, agent, thread_id, approval_id, text) values ($1, 'social', $2, $3, 'prepared it'), ($4, 'social', null, $5, 'theirs')", [ws, thread, mine, other.ws, theirs]);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select id, status from approvals")).rows, [{ id: mine, status: "pending" }]);
      assert.deepEqual((await q("select text from activity")).rows, [{ text: "prepared it" }]);
    });
    for (const sql of [
      ["update approvals set status = 'done' where id = $1", [mine]],
      ["update approvals set input = '{}' where id = $1", [mine]],
      ["delete from approvals where id = $1", [mine]],
      ["insert into approvals (workspace_id, agent, product, tool, title) values ($1, 'social', 'capybaroar', 'create_posts', 'x')", [ws]],
      ["insert into activity (workspace_id, text) values ($1, 'x')", [ws]],
      ["update activity set text = 'x' where workspace_id = $1", [ws]],
      ["delete from activity where workspace_id = $1", [ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied/, sql[0]);
      });
    }
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from approvals"), /permission denied/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from activity"), /permission denied/);
  });
  assert.equal((await db.query("select status from approvals where id = $1", [mine])).rows[0].status, "pending");
});

test("decide_approval, finish_approval and fail_stale_approvals: server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("ap-fn");
  const id = await approvalIn(ws, null);
  for (const u of [owner, editor, viewer, null]) {
    for (const sql of [
      ["select * from decide_approval($1, $2, $3, 'approve')", [id, ws, owner.id]],
      ["select finish_approval($1, $2, 'done', 'ok')", [id, ws]],
      ["select fail_stale_approvals('1 minute')", []],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied for function/, sql[0]);
      });
    }
  }
  assert.equal((await db.query("select status from approvals where id = $1", [id])).rows[0].status, "pending");
});

test("decide_approval: editors and up decide once; viewers, strangers and other workspaces get nothing; edited details replace the saved ones", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("ap-decide");
  const other = await team("ap-decide-other");
  const decideAs = (id: string, wsId: string, by: User, action: string, input: unknown = null) =>
    asService(async (q) => (await q("select id, status, input, decided_by from decide_approval($1, $2, $3, $4, $5)", [id, wsId, by.id, action, input === null ? null : JSON.stringify(input)])).rows);

  const a = await approvalIn(ws, null);
  assert.deepEqual(await decideAs(a, ws, viewer, "approve"), [], "a viewer");
  assert.deepEqual(await decideAs(a, ws, other.owner, "approve"), [], "the owner of another workspace");
  assert.deepEqual(await decideAs(a, other.ws, other.owner, "approve"), [], "named under the wrong workspace");
  const [row] = await decideAs(a, ws, editor, "approve", { posts: [{ text: "Edited" }] });
  assert.deepEqual({ ...row, id: String(row.id) }, { id: String(a), status: "running", input: { posts: [{ text: "Edited" }] }, decided_by: editor.id });
  assert.deepEqual(await decideAs(a, ws, owner, "approve"), [], "a second approve");
  assert.deepEqual(await decideAs(a, ws, owner, "deny"), [], "a deny after it was approved");

  for (const u of [owner, admin]) {
    const d = await approvalIn(ws, null);
    const [denied] = await decideAs(d, ws, u, "deny", { ignored: true });
    assert.deepEqual([denied.status, denied.input], ["denied", { posts: [{ text: "Hi" }] }]);
  }
  await assert.rejects(decideAs(a, ws, owner, "run"), /Pick approve or deny/);
  const b = await approvalIn(ws, null);
  await assert.rejects(decideAs(b, ws, owner, "approve", [1]), /must be an object/);

  // Edited details never change what the owner saw: it stays on the approval.
  await db.query("update approvals set seen = 'abc' where id = $1", [b]);
  const [kept] = await asService(async (q) => (await q("select seen from decide_approval($1, $2, $3, 'approve', '{}')", [b, ws, owner.id])).rows);
  assert.equal(kept.seen, "abc");
});

test("finish_approval only finishes a decided call, as done or failed; fail_stale_approvals fails calls that never finished", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("ap-finish");
  const other = await team("ap-finish-other");
  const finish = (id: string, wsId: string, status: string) => asService(async (q) => (await q("select finish_approval($1, $2, $3, 'result') ok", [id, wsId, status])).rows[0].ok);

  const pendingId = await approvalIn(ws, null);
  assert.equal(await finish(pendingId, ws, "done"), false, "a pending one never becomes done");
  const running = await approvalIn(ws, null, { status: "running" });
  assert.equal(await finish(running, other.ws, "done"), false, "another workspace");
  await assert.rejects(finish(running, ws, "pending"), /done or failed/);
  assert.equal(await finish(running, ws, "done"), true);
  assert.equal(await finish(running, ws, "failed"), false, "only once");
  const r = (await db.query("select status, result, finished_at is not null finished from approvals where id = $1", [running])).rows[0];
  assert.deepEqual(r, { status: "done", result: "result", finished: true });

  const stale = await approvalIn(ws, null, { status: "running", decidedAgo: "11 minutes" });
  const staleApproved = await approvalIn(other.ws, null, { status: "approved", decidedAgo: "1 hour" });
  const fresh = await approvalIn(ws, null, { status: "running", decidedAgo: "1 minute" });
  const oldPending = await approvalIn(ws, null);
  await db.query("update approvals set created_at = now() - interval '2 days' where id = $1", [oldPending]);
  const n = await asService(async (q) => (await q("select fail_stale_approvals('10 minutes') n")).rows[0].n);
  assert.ok(n >= 2);
  const statusOf = async (id: string) => (await db!.query("select status, result from approvals where id = $1", [id])).rows[0];
  assert.deepEqual(await statusOf(stale), { status: "failed", result: "This stopped before it finished, so we don't know if it ran. Check before you try again." });
  assert.equal((await statusOf(staleApproved)).status, "failed");
  assert.equal((await statusOf(fresh)).status, "running");
  assert.equal((await statusOf(oldPending)).status, "pending", "waiting for a person is never stale");
});

test("approvals: known values only, the chat must be in the same workspace, a deleted chat keeps the approval, a deleted workspace removes both tables' rows", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("ap-shape");
  const other = await team("ap-shape-other");
  const thread = await chatIn(ws, owner);
  const theirThread = await chatIn(other.ws, other.owner);
  const base = "insert into approvals (workspace_id, thread_id, agent, product, tool, input, title, status) values ($1, $2, $3, $4, 'create_posts', $5, 'T', $6)";
  for (const [agent, product, input, status] of [
    ["zeus", "capybaroar", "{}", "pending"],
    ["social", "Capy Baroar", "{}", "pending"],
    ["social", "capybaroar", "[]", "pending"],
    ["social", "capybaroar", "{}", "skipped"],
  ]) {
    await assert.rejects(db.query(base, [ws, null, agent, product, input, status]), /violates check constraint/, `${agent} ${product} ${input} ${status}`);
  }
  // A decided approval needs decided_at, a finished one finished_at.
  await assert.rejects(db.query(base, [ws, null, "social", "capybaroar", "{}", "running"]), /violates check constraint/);
  await assert.rejects(db.query(base, [ws, theirThread, "social", "capybaroar", "{}", "pending"]), /violates foreign key constraint/, "another workspace's chat");
  const id = await approvalIn(ws, thread);
  await db.query("insert into activity (workspace_id, agent, thread_id, approval_id, text) values ($1, 'social', $2, $3, 'prepared it')", [ws, thread, id]);
  await asCommit(owner, (q) => q("delete from threads where id = $1", [thread]));
  assert.deepEqual((await db.query("select workspace_id, thread_id from approvals where id = $1", [id])).rows, [{ workspace_id: ws, thread_id: null }]);
  assert.deepEqual((await db.query("select workspace_id, thread_id from activity where approval_id = $1", [id])).rows, [{ workspace_id: ws, thread_id: null }]);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from approvals where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from activity where workspace_id = $1", [ws])).rows[0].n, 0);
});

// ─────────────── P3.4: routines, skills and memory (014_routines_skills_memory.sql) ───────────────

test("routines: members read, editors and up add, change, pause and delete; viewers, strangers and visitors can't", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("rt-rls");
  const other = await team("rt-other");
  const add = (u: User, title = "Plan posts") =>
    asCommit(u, async (q) => (await q("insert into routines (workspace_id, agent, title, instruction, days, at_time) values ($1, 'social', $2, 'Draft 5 posts', '{1,3}', '09:15') returning id, created_by, enabled, last_run_at", [ws, title])).rows[0]);
  const r = await add(editor);
  assert.equal(r.created_by, editor.id);
  assert.equal(r.enabled, true);
  assert.equal(r.last_run_at, null);
  await add(owner, "Weekly report");
  await add(admin, "Keywords");
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => assert.equal((await q("select * from routines where workspace_id = $1", [ws])).rowCount, 3));
  }
  await as(viewer, async (q) => {
    await assert.rejects(q("insert into routines (workspace_id, agent, title, instruction) values ($1, 'seo', 'Mine', 'x')", [ws]), /row-level security/);
  });
  await as(viewer, async (q) => {
    assert.equal((await q("update routines set enabled = false where id = $1", [r.id])).rowCount, 0);
    assert.equal((await q("delete from routines where id = $1", [r.id])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from routines where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("update routines set title = 'hacked' where id = $1", [r.id])).rowCount, 0);
    assert.equal((await q("delete from routines where id = $1", [r.id])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    await assert.rejects(q("insert into routines (workspace_id, agent, title, instruction) values ($1, 'seo', 'Planted', 'x')", [ws]), /row-level security/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from routines"), /permission denied/);
  });
  // Editors pause, change and delete. They can't fake a run, its note, who made it, or move it to another workspace.
  await as(editor, async (q) => {
    assert.equal((await q("update routines set enabled = false, title = 'Plan the week', days = '{0,6}', at_time = '07:00' where id = $1", [r.id])).rowCount, 1);
    assert.equal((await q("delete from routines where id = $1", [r.id])).rowCount, 1);
  });
  for (const sql of [
    "update routines set last_run_at = now() where id = $1",
    "update routines set last_note = 'x' where id = $1",
    "update routines set missed_at = now() where id = $1",
    "update routines set created_by = null where id = $1",
    "update routines set workspace_id = workspace_id where id = $1",
  ]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, [r.id]), /permission denied/, sql);
    });
  }
  await as(editor, async (q) => {
    await assert.rejects(q("insert into routines (workspace_id, agent, title, instruction, created_by) values ($1, 'seo', 'X', 'x', $2)", [ws, owner.id]), /permission denied/);
  });
  // Only the server finds and queues due routines.
  for (const fn of ["select * from due_routines(now())", "select * from open_routine_slots(now())", "select queue_routine_runs(now())", "select clear_old_jobs()"]) {
    await as(owner, async (q) => {
      await assert.rejects(q(fn), /permission denied for function/, fn);
    });
  }
});

test("routines: known values only, 25 at most per workspace, gone with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor } = await team("rt-limits");
  for (const [sql, err] of [
    ["insert into routines (workspace_id, agent, title, instruction) values ($1, 'zeus', 'X', 'x')", /routines_agent_check/],
    ["insert into routines (workspace_id, agent, title, instruction) values ($1, 'seo', ' ', 'x')", /routines_title_check/],
    ["insert into routines (workspace_id, agent, title, instruction) values ($1, 'seo', 'X', repeat('a', 4001))", /routines_instruction_check/],
    ["insert into routines (workspace_id, agent, title, instruction, days) values ($1, 'seo', 'X', 'x', '{}')", /routines_days_check/],
    ["insert into routines (workspace_id, agent, title, instruction, days) values ($1, 'seo', 'X', 'x', '{1,7}')", /routines_days_check/],
    ["insert into routines (workspace_id, agent, title, instruction, at_time) values ($1, 'seo', 'X', 'x', '8:00')", /routines_at_time_check/],
    ["insert into routines (workspace_id, agent, title, instruction, at_time) values ($1, 'seo', 'X', 'x', '24:00')", /routines_at_time_check/],
  ] as const) {
    await assert.rejects(db.query(sql, [ws]), err, sql);
  }
  await db.query("insert into routines (workspace_id, agent, title, instruction) select $1, 'seo', 'R ' || g, 'x' from generate_series(1, 25) g", [ws]);
  await as(editor, async (q) => {
    await assert.rejects(q("insert into routines (workspace_id, agent, title, instruction) values ($1, 'seo', 'One more', 'x')", [ws]), /You can have up to 25 routines/);
  });
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from routines where workspace_id = $1", [ws])).rows[0].n, 0);
});

/** A workspace in a time zone with one routine, made long ago so its schedule counts. */
async function routineIn(tag: string, tz: string, r: { at: string; days?: number[]; enabled?: boolean; agent?: string }) {
  const owner = await signUp(`rt-${tag}@example.com`, { business: `Rt ${tag}`, timezone: tz });
  const ws = await wsOf(owner);
  await db!.query("update workspaces set timezone = $2 where id = $1", [ws, tz]);
  const id = (
    await db!.query("insert into routines (workspace_id, agent, title, instruction, days, at_time, enabled, created_at, updated_at) values ($1, $2, 'R', 'Do it', $3, $4, $5, '2026-01-01', '2026-01-01') returning id", [
      ws,
      r.agent ?? "seo",
      r.days ?? [0, 1, 2, 3, 4, 5, 6],
      r.at,
      r.enabled ?? true,
    ])
  ).rows[0].id as string;
  return { ws, id, owner };
}

const dueAt = async (id: string, at: string) => (await asService(async (q) => (await q("select slot from due_routines($1) where routine_id = $2", [at, id])).rows)).map((r) => (r.slot as Date).toISOString());
const queueAt = (at: string) => asService(async (q) => (await q("select queue_routine_runs($1) n", [at])).rows[0].n as number);
const runsOf = async (id: string) => (await db!.query("select payload ->> 'slot' slot, max_attempts from jobs where kind = 'run_routine' and payload ->> 'routine' = $1 order by id", [id])).rows;

test("due_routines: the routine's local minute in its workspace's time zone, on its days, for 3 hours", async (t) => {
  if (!db) return t.skip("no test database");
  // 8:00 on Mondays in Ho Chi Minh City (UTC+7) is 01:00 UTC. 2026-11-16 is a Monday.
  const hcm = await routineIn("hcm", "Asia/Ho_Chi_Minh", { at: "08:00", days: [1] });
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T01:00:00Z"), ["2026-11-16T01:00:00.000Z"]);
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T01:09:59Z"), ["2026-11-16T01:00:00.000Z"], "a late tick still runs it");
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T00:59:59Z"), [], "not before");
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T03:59:59Z"), ["2026-11-16T01:00:00.000Z"], "so does one after a long outage");
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T04:00:00Z"), [], "not after 3 hours");
  assert.deepEqual(await dueAt(hcm.id, "2026-11-15T01:00:00Z"), [], "Sunday isn't one of its days");
  // The same local time in Los Angeles is a different instant: 16:00 UTC in winter.
  const la = await routineIn("la", "America/Los_Angeles", { at: "08:00", days: [1] });
  assert.deepEqual(await dueAt(la.id, "2026-11-16T16:05:00Z"), ["2026-11-16T16:00:00.000Z"]);
  assert.deepEqual(await dueAt(la.id, "2026-11-16T01:00:00Z"), []);
  // The day is the local day: 23:55 Sunday in Los Angeles is Monday in UTC, and runs on Sunday's schedule.
  const late = await routineIn("late", "America/Los_Angeles", { at: "23:55", days: [0] });
  assert.deepEqual(await dueAt(late.id, "2026-11-16T08:02:00Z"), ["2026-11-16T07:55:00.000Z"], "yesterday's slot, just after local midnight");
  assert.deepEqual(await dueAt(late.id, "2026-11-17T08:00:00Z"), [], "Monday isn't one of its days");
  // Paused routines aren't due. Neither is one changed after the slot: turning it on at 8:05 doesn't run 8:00.
  const off = await routineIn("off", "UTC", { at: "08:00", enabled: false });
  assert.deepEqual(await dueAt(off.id, "2026-11-16T08:00:00Z"), []);
  await db.query("update routines set updated_at = '2026-11-16T08:05:00Z' where id = $1", [hcm.id]);
  assert.deepEqual(await dueAt(hcm.id, "2026-11-16T01:05:00Z"), [], "changed after the slot");
  // A time zone Postgres doesn't know counts as America/Chicago, and the other routines still come back.
  const bad = await routineIn("badtz", "Mars/Base", { at: "08:00" });
  assert.deepEqual(await dueAt(bad.id, "2026-11-16T14:00:00Z"), ["2026-11-16T14:00:00.000Z"]);
  assert.deepEqual(await dueAt(la.id, "2026-11-16T16:00:00Z"), ["2026-11-16T16:00:00.000Z"]);
});

test("due_routines across daylight saving time: the local time moves in UTC, a skipped time runs once, a repeated time runs once", async (t) => {
  if (!db) return t.skip("no test database");
  // New York: 8:00 is 12:00 UTC in summer time and 13:00 UTC in standard time. Clocks went back on 2026-11-01.
  const ny = await routineIn("ny", "America/New_York", { at: "08:00" });
  assert.deepEqual(await dueAt(ny.id, "2026-10-30T12:00:00Z"), ["2026-10-30T12:00:00.000Z"]);
  assert.deepEqual(await dueAt(ny.id, "2026-11-02T12:00:00Z"), []);
  assert.deepEqual(await dueAt(ny.id, "2026-11-02T13:00:00Z"), ["2026-11-02T13:00:00.000Z"]);
  // 2:30 doesn't exist on 2026-03-08 (2:00 jumps to 3:00). It still runs that day, exactly once.
  const spring = await routineIn("spring", "America/New_York", { at: "02:30" });
  for (let m = 5 * 60; m <= 9 * 60; m++) await queueAt(new Date(Date.UTC(2026, 2, 8, 0, m)).toISOString());
  assert.deepEqual(await runsOf(spring.id), [{ slot: "2026-03-08T07:30:00Z", max_attempts: 1 }], "at 3:30 summer time");
  // 1:30 happens twice on 2026-11-01. It runs once.
  const fall = await routineIn("fall", "America/New_York", { at: "01:30" });
  for (let m = 4 * 60; m <= 8 * 60; m++) await queueAt(new Date(Date.UTC(2026, 10, 1, 0, m)).toISOString());
  assert.equal((await runsOf(fall.id)).length, 1);
});

test("queue_routine_runs: one job per routine and scheduled minute, even when two worker ticks run at once", async (t) => {
  if (!db) return t.skip("no test database");
  const r = await routineIn("once", "Europe/London", { at: "09:00", days: [1, 2] });
  const at = "2026-11-16T09:00:30Z";
  // Two connections queue at the same moment.
  const second = new pg.Client({ connectionString: dbUrl });
  await second.connect();
  try {
    await db.query("begin; set local role service_role");
    await second.query("begin; set local role service_role");
    const a = (await db.query("select queue_routine_runs($1) n", [at])).rows[0].n;
    const pending = second.query("select queue_routine_runs($1) n", [at]);
    await db.query("commit");
    const b = (await pending).rows[0].n;
    await second.query("commit");
    assert.equal(Math.min(a, b), 0, "only one of them queues it");
  } finally {
    await second.end();
  }
  assert.equal(await queueAt("2026-11-16T09:01:00Z"), 0, "the next tick queues nothing");
  assert.equal(await queueAt("2026-11-16T09:09:00Z"), 0);
  const runs = await runsOf(r.id);
  assert.deepEqual(runs, [{ slot: "2026-11-16T09:00:00Z", max_attempts: 1 }]);
  const row = (await db.query("select last_run_at from routines where id = $1", [r.id])).rows[0];
  assert.equal((row.last_run_at as Date).toISOString(), "2026-11-16T09:00:00.000Z");
  const job = (await db.query("select workspace_id from jobs where kind = 'run_routine' and payload ->> 'routine' = $1", [r.id])).rows[0];
  assert.equal(job.workspace_id, r.ws);
  // The next day it runs again.
  assert.equal(await queueAt("2026-11-17T09:00:00Z") >= 1, true);
  assert.deepEqual(
    (await runsOf(r.id)).map((x) => x.slot),
    ["2026-11-16T09:00:00Z", "2026-11-17T09:00:00Z"],
  );
  // Run now at 8:59 doesn't stop the 9:00 run, but a run at 9:00:20 means the 9:00 slot already ran.
  await db.query("update routines set last_run_at = '2026-11-18T08:59:00Z' where id = $1", [r.id]);
  assert.deepEqual(await dueAt(r.id, "2026-11-18T09:00:00Z"), [], "Wednesday isn't one of its days");
  await db.query("update routines set days = '{3}' where id = $1", [r.id]);
  // The change above counts from now, so set it back to long ago to test the slot.
  await db.query("update routines set updated_at = '2026-01-01' where id = $1", [r.id]);
  assert.deepEqual(await dueAt(r.id, "2026-11-18T09:00:00Z"), ["2026-11-18T09:00:00.000Z"]);
  await db.query("update routines set last_run_at = '2026-11-18T09:00:20Z' where id = $1", [r.id]);
  assert.deepEqual(await dueAt(r.id, "2026-11-18T09:01:00Z"), []);
});

const noteOf = async (id: string) => (await db!.query("select last_note from routines where id = $1", [id])).rows[0].last_note as string | null;

test("071 a routine that missed its time in an outage runs once within 3 hours, and after that leaves one note with its local day and time", async (t) => {
  if (!db) return t.skip("no test database");
  // Monday 2026-11-16, 8:00 in New York is 13:00 UTC. The worker was down from before then.
  const late = await routineIn("outage-short", "America/New_York", { at: "08:00", days: [1] });
  await queueAt("2026-11-16T14:30:00Z");
  await queueAt("2026-11-16T14:31:00Z");
  assert.deepEqual(await runsOf(late.id), [{ slot: "2026-11-16T13:00:00Z", max_attempts: 1 }]);
  assert.equal(await noteOf(late.id), null);

  const gone = await routineIn("outage-long", "America/New_York", { at: "08:00", days: [1] });
  const off = await routineIn("outage-off", "America/New_York", { at: "08:00", days: [1], enabled: false });
  await queueAt("2026-11-16T16:00:00Z");
  assert.deepEqual(await runsOf(gone.id), []);
  const note = "Skipped on Monday at 8:00 AM: we were running behind, and couldn't start it within 3 hours. It runs again at its next time. Press Run it now if you still need this one.";
  assert.equal(await noteOf(gone.id), note);
  assert.equal(await noteOf(off.id), null, "a paused routine missed nothing");
  // One note for each missed time: a tick later the same one isn't written again.
  await db.query("update routines set last_note = null where id = $1", [gone.id]);
  await queueAt("2026-11-16T16:01:00Z");
  assert.equal(await noteOf(gone.id), null);
  // The next Monday it runs as usual.
  await queueAt("2026-11-23T13:00:00Z");
  assert.deepEqual((await runsOf(gone.id)).map((r) => r.slot), ["2026-11-23T13:00:00Z"]);

  // A time the person already covered with Run now gets no note.
  const byHand = await routineIn("outage-hand", "America/New_York", { at: "08:00", days: [1] });
  await db.query("update routines set last_run_at = '2026-11-16T15:00:00Z' where id = $1", [byHand.id]);
  await queueAt("2026-11-16T17:00:00Z");
  assert.equal(await noteOf(byHand.id), null);

  // After clocks go back on 2026-11-01, 3 hours are still 3 hours: Sunday 00:30 in New York is 04:30 UTC.
  const fall = await routineIn("outage-fall", "America/New_York", { at: "00:30", days: [0] });
  assert.deepEqual(await dueAt(fall.id, "2026-11-01T07:29:00Z"), ["2026-11-01T04:30:00.000Z"]);
  assert.deepEqual(await dueAt(fall.id, "2026-11-01T07:30:00Z"), []);
});

test("071 a run that waited in the queue for 3 hours is skipped with a note, and one staff started again isn't", async (t) => {
  if (!db) return t.skip("no test database");
  const r = await routineIn("waited", "UTC", { at: "08:00", days: [1] });
  const again = await routineIn("waited-staff", "UTC", { at: "08:00", days: [1] });
  const running = await routineIn("waited-running", "UTC", { at: "08:00", days: [1] });
  await queueAt("2026-11-16T08:00:10Z");
  const job = async (id: string) => (await db!.query("select done_at is not null done, last_error from jobs where kind = 'run_routine' and payload ->> 'routine' = $1", [id])).rows[0];
  await db.query("update jobs set run_at = '2026-11-16T11:30:00Z' where payload ->> 'routine' = $1", [again.id]);
  await db.query("update jobs set attempts = 1, locked_until = '2026-11-16T11:05:00Z' where payload ->> 'routine' = $1", [running.id]);
  await queueAt("2026-11-16T10:59:00Z");
  assert.deepEqual(await job(r.id), { done: false, last_error: null });
  await queueAt("2026-11-16T11:00:00Z");
  assert.deepEqual(await job(r.id), { done: true, last_error: "Skipped: it waited too long to start." });
  assert.match((await noteOf(r.id))!, /^Skipped on Monday at 8:00 AM: /);
  for (const x of [again, running]) {
    assert.equal((await job(x.id)).done, false);
    assert.equal(await noteOf(x.id), null);
  }
});

test("071 clear_old_jobs: finished jobs go after 30 days, a few at a time, and nothing it clears runs again", async (t) => {
  if (!db) return t.skip("no test database");
  await db.query("begin");
  try {
    const { rows } = await db.query("select id from workspaces limit 1");
    const ws = rows[0].id as string;
    await db.query("delete from jobs");
    const add = async (kind: string, o: { done?: string; run?: string; attempts?: number; payload?: object }) =>
      (await db!.query("insert into jobs (kind, workspace_id, done_at, run_at, attempts, max_attempts, payload) values ($1, $2, now() - $3::interval, now() - $4::interval, $5, 1, $6) returning id", [kind, ws, o.done ?? null, o.run ?? o.done ?? "0", o.attempts ?? 1, o.payload ?? {}])).rows[0].id as string;
    await add("sms_in", { done: "31 days" });
    await add("run_routine", { done: "40 days" });
    await add("remove_brand", { done: "31 days" });
    await add("sms_in", { run: "31 days" });
    await add("meeting_sync", { run: "32 days" });
    const kept = [
      await add("sms_in", { done: "29 days" }),
      await add("sms_in", { run: "29 days" }),
      // Old, and still due to run.
      await add("sms_in", { run: "31 days", attempts: 0 }),
      // The setup steps look for these, and Knowledge shows the last scan.
      await add("provision", { done: "90 days" }),
      await add("scan_website", { done: "90 days" }),
      await add("learn_brand", { done: "90 days" }),
    ];
    // Gave up, and someone still has to finish it.
    for (const kind of ["provision", "revoke_keys", "remove_brand", "delete_files", "mailbox_drop"]) kept.push(await add(kind, { run: "90 days" }));
    const clear = async (n: number) => (await db!.query("select clear_old_jobs($1) n", [n])).rows[0].n;
    assert.equal(await clear(4), 4);
    assert.equal(await clear(4), 1);
    assert.equal(await clear(4), 0);
    assert.deepEqual((await db.query("select id from jobs order by id")).rows.map((r) => r.id), [...kept].sort((a, b) => Number(a) - Number(b)));
    // Running every file's "once for each older workspace" step again adds no job for this workspace.
    const jobs = async () => (await db!.query("select kind, count(*)::int n from jobs where workspace_id = $1 and kind in ('provision', 'scan_website', 'learn_brand') group by 1 order by 1", [ws])).rows;
    const before = await jobs();
    for (const f of ["006_jobs.sql", "012_knowledge.sql", "021_brand.sql"]) await db.query(readFileSync(new URL(f, SQL_DIR), "utf8"));
    assert.deepEqual(await jobs(), before);
  } finally {
    await db.query("rollback");
  }
});

test("071 a routine doesn't run again for a time whose job was cleared", async (t) => {
  if (!db) return t.skip("no test database");
  const r = await routineIn("cleared", "UTC", { at: "08:00", days: [1] });
  await queueAt("2026-11-16T08:00:00Z");
  await db.query("update jobs set done_at = '2026-11-16T08:05:00Z' where payload ->> 'routine' = $1", [r.id]);
  await asService(async (q) => void (await q("select clear_old_jobs(100000, '2026-12-16T09:00:00Z')")));
  assert.deepEqual(await runsOf(r.id), []);
  await queueAt("2026-11-16T08:06:00Z");
  assert.deepEqual(await runsOf(r.id), []);
});

test("071 everything that points at a chat, an approval, a contact or an AI call has an index, so deleting one stays quick", async (t) => {
  if (!db) return t.skip("no test database");
  // A few rows for each person or workspace at most, so reading the whole table is quick.
  const small = ["routines", "sms_phones", "telegram_chats", "oauth_tokens", "thread_pins", "slack_people"];
  const { rows } = await db.query(
    `select c.conrelid::regclass::text || '(' || a.attname || ')' as at
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey) and a.attname <> 'workspace_id'
      where c.contype = 'f' and c.confrelid = any (array['threads', 'approvals', 'contacts', 'ai_usage']::regclass[])
        and c.conrelid::regclass::text <> all ($1)
        and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = a.attnum)
      order by 1`,
    [small],
  );
  assert.deepEqual(rows.map((r) => r.at), []);
});

test("skills: members read, owners and admins write, editors and viewers only read, names unique per teammate", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("sk-rls");
  const other = await team("sk-other");
  const add = (u: User, name: string, agent: string | null = null) =>
    asCommit(u, async (q) => (await q("insert into skills (workspace_id, agent, name, description, body) values ($1, $2, $3, 'Use it when x.', '# Steps') returning id, created_by", [ws, agent, name])).rows[0]);
  const s = await add(admin, "welcome", "social");
  assert.equal(s.created_by, admin.id);
  await add(owner, "welcome");
  await add(owner, "welcome", "seo");
  await assert.rejects(add(owner, "welcome", "social"), /skills_name_idx/);
  await assert.rejects(add(owner, "welcome"), /skills_name_idx/);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => assert.equal((await q("select * from skills where workspace_id = $1", [ws])).rowCount, 3));
  }
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      await assert.rejects(q("insert into skills (workspace_id, name, description, body) values ($1, 'mine', 'd', 'b')", [ws]), /row-level security/);
    });
    await as(u, async (q) => {
      assert.equal((await q("update skills set body = 'changed' where id = $1", [s.id])).rowCount, 0);
      assert.equal((await q("delete from skills where id = $1", [s.id])).rowCount, 0);
    });
  }
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from skills where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("update skills set body = 'hacked' where id = $1", [s.id])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    await assert.rejects(q("insert into skills (workspace_id, name, description, body) values ($1, 'planted', 'd', 'b')", [ws]), /row-level security/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from skills"), /permission denied/);
  });
  await as(admin, async (q) => {
    await assert.rejects(q("update skills set workspace_id = $2 where id = $1", [s.id, other.ws]), /permission denied/);
  });
  await as(admin, async (q) => {
    const before = (await q("select updated_at from skills where id = $1", [s.id])).rows[0].updated_at as Date;
    await q("select pg_sleep(0.01)");
    assert.equal((await q("update skills set body = '# New steps', description = 'Use it when y.' where id = $1", [s.id])).rowCount, 1);
    assert.ok(((await q("select updated_at from skills where id = $1", [s.id])).rows[0].updated_at as Date) > before);
    assert.equal((await q("delete from skills where id = $1", [s.id])).rowCount, 1);
  });
  for (const [sql, err] of [
    ["insert into skills (workspace_id, name, description, body) values ($1, 'Bad Name', 'd', 'b')", /skills_name_check/],
    ["insert into skills (workspace_id, agent, name, description, body) values ($1, 'zeus', 'x', 'd', 'b')", /skills_agent_check/],
    ["insert into skills (workspace_id, name, description, body) values ($1, 'x', ' ', 'b')", /skills_description_check/],
    ["insert into skills (workspace_id, name, description, body) values ($1, 'x', 'd', repeat('a', 20001))", /skills_body_check/],
  ] as const) {
    await assert.rejects(db.query(sql, [ws]), err, sql);
  }
  await db.query("insert into skills (workspace_id, name, description, body) select $1, 's' || g, 'd', 'b' from generate_series(1, 97) g", [ws]);
  await as(admin, async (q) => {
    await assert.rejects(q("insert into skills (workspace_id, name, description, body) values ($1, 'one-more', 'd', 'b')", [ws]), /up to 100 skills/);
  });
});

test("memories: facts in any alphabet are kept apart, and the saved ones survive the change (070)", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("mem-words");
  const add = (fact: string) => db!.query("insert into memories (workspace_id, fact) values ($1, $2) returning fact_key", [ws, fact]);
  await db.query("begin");
  try {
    // The table as 014 made it, with facts already in it.
    await db.query("alter table memories drop column fact_key");
    await db.query("alter table memories add column fact_key text generated always as (btrim(regexp_replace(lower(fact), '[^a-z0-9]+', ' ', 'g'))) stored");
    await db.query("create unique index memories_fact_idx on memories (workspace_id, fact_key)");
    for (const f of ["Открыты с 9 до 18", "Our café closes at 5", "Closed on Mondays"]) await add(f);
    const file = readFileSync(new URL("070_memory_keys.sql", SQL_DIR), "utf8");
    await db.query(file);
    await db.query(file);
    assert.equal((await db.query("select 1 from memories where workspace_id = $1", [ws])).rowCount, 3, "no saved fact is lost");
    await add("Доставка стоит 9 евро, до 18 кг");
    await add("Мы закрыты по понедельникам");
    await add("Мы работаем без выходных");
    assert.equal((await add("月曜日は、定休日です。")).rows[0].fact_key, "月曜日は 定休日です");
    await assert.rejects(add("Открыты: с 9 до 18!"), /memories_fact_idx/, "the same fact is still saved once");
  } finally {
    await db.query("rollback");
  }
});

test("memories: members read and delete, only the server writes, the same fact once, 200 at most", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("mem-rls");
  const other = await team("mem-other");
  const thread = await chatIn(ws, owner);
  const save = (fact: string, agent: string | null = null) =>
    asService(async (q) => (await q("insert into memories (workspace_id, agent, fact, thread_id) values ($1, $2, $3, $4) returning id, fact_key", [ws, agent, fact, thread])).rows[0]);
  const a = await save("Closed on Mondays.");
  assert.equal(a.fact_key, "closed on mondays");
  await save("Posts sound warm.", "social");
  await assert.rejects(save("  closed ON mondays!! "), /memories_fact_idx/, "the same fact in other words' case and punctuation");
  for (const u of [owner, editor, viewer]) {
    await as(u, async (q) => assert.equal((await q("select * from memories where workspace_id = $1", [ws])).rowCount, 2));
  }
  // Nobody writes memories by hand, not even the owner.
  for (const u of [owner, editor]) {
    await as(u, async (q) => {
      await assert.rejects(q("insert into memories (workspace_id, fact) values ($1, 'Planted')", [ws]), /permission denied/);
    });
    await as(u, async (q) => {
      await assert.rejects(q("update memories set fact = 'Changed' where id = $1", [a.id]), /permission denied/);
    });
  }
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from memories where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("delete from memories where id = $1", [a.id])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from memories"), /permission denied/);
  });
  // A viewer can delete a wrong fact.
  await asCommit(viewer, async (q) => assert.equal((await q("delete from memories where id = $1", [a.id])).rowCount, 1));
  for (const [sql, err] of [
    ["insert into memories (workspace_id, fact) values ($1, ' ')", /memories_fact_check/],
    ["insert into memories (workspace_id, fact) values ($1, repeat('a', 501))", /memories_fact_check/],
    ["insert into memories (workspace_id, agent, fact) values ($1, 'zeus', 'x')", /memories_agent_check/],
  ] as const) {
    await assert.rejects(db.query(sql, [ws]), err, sql);
  }
  await db.query("insert into memories (workspace_id, fact) select $1, 'Fact ' || g from generate_series(1, 199) g", [ws]);
  await assert.rejects(save("One more"), /Memory is full/);
  // Deleting the chat keeps the fact; deleting the workspace removes it.
  await db.query("delete from threads where id = $1", [thread]);
  assert.equal((await db.query("select thread_id from memories where workspace_id = $1 and agent = 'social'", [ws])).rows[0].thread_id, null);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from memories where workspace_id = $1", [ws])).rows[0].n, 0);
});

// ─────────────── P4.1: the customer's own apps (016_app_connections.sql) ───────────────

test("app_connections: members read which apps are connected and their labels, never the Composio account; nobody writes from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("apps-rls");
  const other = await team("apps-other");
  const saved = await asService(async (q) =>
    (await q("insert into app_connections (workspace_id, toolkit, composio_account, account_label, connected_by) values ($1, 'gmail', 'ca_mine1', 'ana@ana.test', $2), ($3, 'gmail', 'ca_theirs', 'bo@bo.test', $4) returning id", [ws, owner.id, other.ws, other.owner.id])).rows,
  );
  const mine = saved[0].id as string;
  const theirs = saved[1].id as string;
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select id, toolkit, status, account_label, connected_by from app_connections")).rows, [{ id: mine, toolkit: "gmail", status: "active", account_label: "ana@ana.test", connected_by: owner.id }]);
    });
    for (const sql of [
      ["select composio_account from app_connections", []],
      ["select last_error from app_connections", []],
      ["select * from app_connections", []],
      ["insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'slack', 'ca_planted')", [ws]],
      ["update app_connections set account_label = 'x' where id = $1", [mine]],
      ["update app_connections set composio_account = 'ca_theirs' where id = $1", [mine]],
      ["delete from app_connections where id = $1", [mine]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied/, sql[0]);
      });
    }
  }
  await as(other.owner, async (q) => {
    assert.deepEqual((await q("select id from app_connections")).rows, [{ id: theirs }]);
    assert.equal((await q("select id from app_connections where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select id from app_connections"), /permission denied/);
  });
  assert.equal((await db.query("select composio_account from app_connections where id = $1", [mine])).rows[0].composio_account, "ca_mine1");
});

test("app_connections: app ids only, one connection per app in a workspace, gone with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("apps-shape");
  const add = (toolkit: string, account = `ca_${toolkit}1`, extra = "") => db!.query(`insert into app_connections (workspace_id, toolkit, composio_account${extra ? ", status" : ""}) values ($1, $2, $3${extra ? ", $4" : ""})`, extra ? [ws, toolkit, account, extra] : [ws, toolkit, account]);
  // The website builders came in 019_website_builders.sql.
  for (const k of ["gmail", "outlook", "googlecalendar", "calendly", "hubspot", "pipedrive", "salesforce", "slack", "zendesk", "help_scout", "framer", "webflow", "wordpress_com"]) await add(k);
  await assert.rejects(add("gmail", "ca_again"), /app_connections_ws_toolkit_idx/);
  await assert.rejects(add("framer", "ca_again"), /app_connections_ws_toolkit_idx/);
  await assert.rejects(add("Not an app", "ca_other1"), /app_connections_toolkit_check/);
  const fresh = await team("apps-shape2");
  await assert.rejects(db.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'gmail', 'bad id!')", [fresh.ws]), /app_connections_composio_account_check/);
  await assert.rejects(db.query("insert into app_connections (workspace_id, toolkit, composio_account, status) values ($1, 'gmail', 'ca_ok1', 'broken')", [fresh.ws]), /app_connections_status_check/);
  await assert.rejects(db.query("insert into app_connections (workspace_id, toolkit, composio_account, account_label) values ($1, 'gmail', 'ca_ok1', repeat('a', 201))", [fresh.ws]), /app_connections_account_label_check/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from app_connections where workspace_id = $1", [ws])).rows[0].n, 0);
});

// ─────────────── the owner's own WordPress site (020_wordpress.sql) ───────────────

const SEALED = "v2.t1.aXY=.dGFn.Ym9keQ==";

test("wordpress_sites: members read their own workspace's site and login name; the sealed password stays server only; nobody writes from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("wp-rls");
  const other = await team("wp-other");
  await asService(async (q) => {
    await q("select save_wordpress($1, 'https://ana.example', 'ana', 'https://ana.example/wp-json/', $2, $3)", [ws, SEALED, owner.id]);
    await q("select save_wordpress($1, 'https://bo.example', 'bo', 'https://bo.example/wp-json/', $2, $3)", [other.ws, SEALED, other.owner.id]);
  });
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select workspace_id, site_url, user_login, status, connected_by from wordpress_sites")).rows, [{ workspace_id: ws, site_url: "https://ana.example", user_login: "ana", status: "active", connected_by: owner.id }]);
    });
    for (const [sql, args] of [
      ["select * from wordpress_logins", []],
      ["select sealed_password from wordpress_logins where workspace_id = $1", [ws]],
      ["insert into wordpress_sites (workspace_id, site_url, user_login) values ($1, 'https://evil.example', 'x')", [ws]],
      ["update wordpress_sites set site_url = 'https://evil.example' where workspace_id = $1", [ws]],
      ["update wordpress_sites set status = 'active' where workspace_id = $1", [ws]],
      ["delete from wordpress_sites where workspace_id = $1", [ws]],
      ["insert into wordpress_logins (workspace_id, api_root, sealed_password) values ($1, 'https://evil.example/wp-json/', 'v2.t1.x')", [ws]],
      ["update wordpress_logins set api_root = 'https://evil.example/wp-json/' where workspace_id = $1", [ws]],
      ["select save_wordpress($1, 'https://evil.example', 'x', 'https://evil.example/wp-json/', 'v2.t1.x', $2)", [ws, owner.id]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [...args]), /permission denied/, sql);
      });
    }
  }
  await as(other.owner, async (q) => {
    assert.deepEqual((await q("select workspace_id from wordpress_sites")).rows, [{ workspace_id: other.ws }]);
    assert.equal((await q("select 1 from wordpress_sites where workspace_id = $1", [ws])).rowCount, 0);
  });
  for (const sql of ["select * from wordpress_sites", "select * from wordpress_logins"]) {
    await as(null, async (q) => {
      await assert.rejects(q(sql), /permission denied/, sql);
    });
  }
  assert.equal((await db.query("select sealed_password from wordpress_logins where workspace_id = $1", [ws])).rows[0].sealed_password, SEALED);
});

test("wordpress_sites and wordpress_logins: https only, one site per workspace replaced on reconnect, the login goes with its site and its workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("wp-shape");
  const save = (site: string, api = "https://ana.example/wp-json/", sealed = SEALED) => asService((q) => q("select save_wordpress($1, $2, 'ana', $3, $4, $5)", [ws, site, api, sealed, owner.id]));
  await assert.rejects(save("http://ana.example"), /wordpress_sites_site_url_check/);
  await assert.rejects(save("https://ana.example", "http://ana.example/wp-json/"), /wordpress_logins_api_root_check/);
  await assert.rejects(save("https://ana.example", "https://ana.example/api/"), /wordpress_logins_api_root_check/);
  await assert.rejects(save("https://ana.example", undefined, "plain password"), /wordpress_logins_sealed_password_check/);
  await save("https://ana.example");
  await db.query("update wordpress_sites set status = 'reconnect' where workspace_id = $1", [ws]);
  await db.query("update wordpress_logins set last_error = 'gone' where workspace_id = $1", [ws]);
  // Connecting again replaces both rows and makes it work again.
  await save("https://ana.example/blog", "https://ana.example/blog/wp-json/");
  assert.deepEqual((await db.query("select site_url, status from wordpress_sites where workspace_id = $1", [ws])).rows, [{ site_url: "https://ana.example/blog", status: "active" }]);
  assert.deepEqual((await db.query("select api_root, last_error from wordpress_logins where workspace_id = $1", [ws])).rows, [{ api_root: "https://ana.example/blog/wp-json/", last_error: null }]);
  await assert.rejects(db.query("update wordpress_sites set status = 'broken' where workspace_id = $1", [ws]), /wordpress_sites_status_check/);
  // A login can't exist without its site; a disconnect (deleting the site) removes it.
  const lone = await team("wp-lone");
  await assert.rejects(db.query("insert into wordpress_logins (workspace_id, api_root, sealed_password) values ($1, 'https://x.example/wp-json/', $2)", [lone.ws, SEALED]), /foreign key/);
  await db.query("delete from wordpress_sites where workspace_id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from wordpress_logins where workspace_id = $1", [ws])).rows[0].n, 0);
  await save("https://ana.example");
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from wordpress_sites where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from wordpress_logins where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("app_connections takes Shopify (020_wordpress.sql)", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("apps-shopify");
  await db.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'shopify', 'ca_shop1')", [ws]);
  await assert.rejects(db.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'shopify', 'ca_shop2')", [ws]), /app_connections_ws_toolkit_idx/);
  await assert.rejects(db.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'Word Press', 'ca_wp1')", [ws]), /app_connections_toolkit_check/);
});

test("app_connections takes any app's id (073_all_apps.sql), and nothing that isn't one", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("apps-more");
  const conn = db;
  const add = (toolkit: string) => conn.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, $2, $3)", [ws, toolkit, `ca_${toolkit}`]);
  const apps = ["notion", "googledrive", "googlesheets", "asana", "trello", "linear", "quickbooks", "metaads", "googleads", "facebook", "jira", "share_point", "dynamics365", "7shifts", "_21risk", "x".repeat(80)];
  await Promise.all(apps.map(add));
  assert.equal((await db.query("select count(*)::int n from app_connections where workspace_id = $1", [ws])).rows[0].n, apps.length);
  for (const bad of ["Xero", "a b", "a-b", "", "x".repeat(81)]) await assert.rejects(conn.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, $2, 'ca_bad1')", [ws, bad]), /app_connections_toolkit_check/, bad);
});

test("073_all_apps.sql: a change in any app can wait for approval, and only old website builder connections are asked to sign in again", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("apps-all");
  const conn = db;
  const ask = (product: string) => conn.query("insert into approvals (workspace_id, agent, product, tool, title) values ($1, 'chief', $2, 'use_app', 'x')", [ws, product]);
  for (const app of ["7shifts", "_21risk", "agile_crm"]) await ask(app);
  await assert.rejects(ask("Bad App"), /approvals_product_check/);
  const add = (toolkit: string, at: string) => conn.query("insert into app_connections (workspace_id, toolkit, composio_account, updated_at) values ($1, $2, $3, $4)", [ws, toolkit, `ca_${toolkit}`, at]);
  await add("framer", "2026-11-01");
  await add("shopify", "2027-02-01");
  await add("notion", "2026-11-01");
  await conn.query(readFileSync(new URL("../supabase/073_all_apps.sql", import.meta.url), "utf8"));
  const { rows } = await conn.query("select toolkit, status from app_connections where workspace_id = $1 order by toolkit", [ws]);
  assert.deepEqual(rows, [{ toolkit: "framer", status: "reconnect" }, { toolkit: "notion", status: "active" }, { toolkit: "shopify", status: "active" }]);
});

// ─────────────── lifecycle emails (018_email_log.sql) ───────────────

test("email_log: server only, and each email once per person, kind and period", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, viewer } = await team("maillog");
  await db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'trial_day7', '2026-11-30')", [ws, owner.id]);
  // The claim: a second insert of the same email fails, so two worker runs never send it twice.
  await assert.rejects(db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'trial_day7', '2026-11-30')", [ws, owner.id]), /duplicate key/);
  await db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'trial_day7', '2026-12-31')", [ws, owner.id]);
  await db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'trial_day7', '2026-11-30')", [ws, admin.id]);
  await assert.rejects(db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'Bad Kind', 'x')", [ws, owner.id]), /email_log_kind_check/);
  await assert.rejects(db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'x', '')", [ws, owner.id]), /email_log_period_key_check/);
  for (const u of [owner, viewer, null]) {
    for (const sql of [
      ["select * from email_log", []],
      ["insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'ai_80', 'p')", [ws, owner.id]],
      ["delete from email_log", []],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied/, sql[0]);
      });
    }
  }
  // The worker's role can claim and take back a claim.
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    await db.query("insert into email_log (workspace_id, user_id, kind, period_key) values ($1, $2, 'ai_80', 'trial:2026-11-16')", [ws, owner.id]);
    assert.equal((await db.query("delete from email_log where workspace_id = $1 and kind = 'ai_80'", [ws])).rowCount, 1);
  } finally {
    await db.query("rollback");
  }
  // Gone with the workspace.
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from email_log where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("email_prefs: each person reads and changes only their own, through set_email_digest", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, viewer } = await team("mailprefs");
  const other = await team("mailprefs2");
  // No row means on.
  await as(owner, async (q) => assert.equal((await q("select * from email_prefs")).rowCount, 0));
  await asCommit(owner, (q) => q("select set_email_digest($1, false)", [ws]));
  await asCommit(viewer, (q) => q("select set_email_digest($1, false)", [ws]));
  await asCommit(viewer, (q) => q("select set_email_digest($1, true)", [ws]));
  await as(owner, async (q) => {
    assert.deepEqual((await q("select workspace_id, user_id, digest from email_prefs")).rows, [{ workspace_id: ws, user_id: owner.id, digest: false }]);
  });
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select user_id, digest from email_prefs")).rows, [{ user_id: viewer.id, digest: true }]);
  });
  // Another workspace's owner sees none of it and can't set prefs in a workspace they're not in.
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from email_prefs")).rowCount, 0);
    await assert.rejects(q("select set_email_digest($1, false)", [ws]), /You are not in that workspace/);
  });
  // No direct writes: not even to one's own row, so nobody turns off someone else's emails.
  for (const sql of [
    ["insert into email_prefs (workspace_id, user_id, digest) values ($1, $2, false)", [ws, owner.id]],
    ["update email_prefs set digest = true", []],
    ["delete from email_prefs", []],
  ] as const) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql[0], [...sql[1]]), /permission denied/, sql[0]);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from email_prefs"), /permission denied/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select set_email_digest($1, false)", [ws]), /permission denied for function set_email_digest/);
  });
  // The unsubscribe route writes with the server key.
  await db.query("begin");
  try {
    await db.query("set local role service_role");
    await db.query("insert into email_prefs (workspace_id, user_id, digest) values ($1, $2, true) on conflict (workspace_id, user_id) do update set digest = excluded.digest", [ws, owner.id]);
    assert.equal((await db.query("select digest from email_prefs where workspace_id = $1 and user_id = $2", [ws, owner.id])).rows[0].digest, true);
  } finally {
    await db.query("rollback");
  }
});

test("queue_hourly_jobs: one lifecycle_emails job per UTC hour, even from many calls at once", async (t) => {
  if (!db) return t.skip("no test database");
  const asServer = async (c: pg.Client) => {
    await c.query("begin");
    await c.query("set local role service_role");
    const n = (await c.query("select queue_hourly_jobs() n")).rows[0].n as number;
    await c.query("commit");
    return n;
  };
  const conns = await Promise.all([connect(dbUrl), connect(dbUrl), connect(dbUrl)]);
  try {
    const made = await Promise.all(conns.map(asServer));
    for (let i = 0; i < 3; i++) made.push(await asServer(conns[0]));
    assert.equal(made.reduce((a, b) => a + b, 0), 1);
  } finally {
    await Promise.all(conns.map((c) => c.end()));
  }
  const hour = (await db.query(`select to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24') h`)).rows[0].h;
  const rows = (await db.query("select workspace_id, payload, max_attempts from jobs where kind = 'lifecycle_emails'")).rows;
  assert.deepEqual(rows, [{ workspace_id: null, payload: { hour }, max_attempts: 3 }]);
  await assert.rejects(db.query("insert into jobs (kind, payload) values ('lifecycle_emails', $1)", [{ hour }]), /jobs_hourly_idx/);
  await db.query("update jobs set payload = '{\"hour\": \"2000-01-01T00\"}' where kind = 'lifecycle_emails'");
  assert.equal((await db.query("select queue_hourly_jobs() n")).rows[0].n, 1);
  await db.query("delete from jobs where kind = 'lifecycle_emails'");
  for (const u of [(await team("hourly")).owner, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select queue_hourly_jobs()"), /permission denied for function queue_hourly_jobs/);
    });
  }
});

// ─────────────── staff console (017_staff.sql) ───────────────

// asService (above) runs as the server, the way the staff routes call Supabase.

test("staff_actions and the staff functions: server only; members and visitors can't read, write or call them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, viewer } = await team("staff-rls");
  const staffId = randomUUID();
  await db.query("insert into staff_actions (staff_user_id, staff_email, workspace_id, action, details) values ($1, 'vin@morningtelos.com', $2, 'extend_trial', '{\"days\": 3}')", [staffId, ws]);
  const id = (await db.query("select id from staff_actions where workspace_id = $1", [ws])).rows[0].id;
  for (const u of [owner, admin, viewer, null]) {
    for (const [sql, args] of [
      ["select * from staff_actions", []],
      ["select * from staff_actions where workspace_id = $1", [ws]],
      ["insert into staff_actions (staff_user_id, workspace_id, action) values ($1, $2, 'set_plan')", [u?.id ?? staffId, ws]],
      ["update staff_actions set details = '{}' where id = $1", [id]],
      ["delete from staff_actions where id = $1", [id]],
      ["select * from staff_workspaces(now() - interval '30 days')", []],
      ["select * from staff_workspaces(now() - interval '30 days', $1)", [ws]],
      ["select staff_ai_total(now() - interval '30 days')", []],
      ["select staff_set_plan($1, 'x@y.z', $2, 'internal', 'active')", [u?.id ?? staffId, ws]],
      ["select staff_extend_trial($1, 'x@y.z', $2, 90)", [u?.id ?? staffId, ws]],
      ["select staff_retry_job($1, 'x@y.z', $2, 1)", [u?.id ?? staffId, ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [...args]), /permission denied/, `${u?.email ?? "visitor"}: ${sql}`);
      });
    }
  }
  // The owner's plan and trial are what they were, and the log has only the row the server wrote.
  assert.deepEqual((await db.query("select plan, status from workspaces where id = $1", [ws])).rows[0], { plan: "trial", status: "trialing" });
  assert.equal((await db.query("select count(*)::int n from staff_actions where workspace_id = $1", [ws])).rows[0].n, 1);
  // Even with table rights back, RLS with no policies still shows nothing.
  await db.query("grant select, insert on staff_actions to authenticated");
  try {
    await as(owner, async (q) => {
      assert.equal((await q("select * from staff_actions")).rowCount, 0);
      await assert.rejects(q("insert into staff_actions (staff_user_id, workspace_id, action) values ($1, $2, 'set_plan')", [owner.id, ws]), /row-level security/);
    });
  } finally {
    await db.query("revoke select, insert on staff_actions from authenticated");
  }
});

test("staff_workspaces: every workspace with its owner's email, member count and AI spend since a time; or just one", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("staff-list");
  const other = await team("staff-list2");
  await db.query("update workspace_members set email = null where workspace_id = $1 and role = 'owner'", [other.ws]);
  await db.query(
    "insert into ai_usage (workspace_id, model, cost_usd, created_at) values ($1, 'm', 1.25, now()), ($1, 'm', 0.5, now() - interval '1 hour'), ($1, 'm', 9, now() - interval '60 days'), ($2, 'm', 2, now())",
    [ws, other.ws],
  );
  const rows = await asService(async (q) => (await q("select * from staff_workspaces(now() - interval '30 days')")).rows);
  const mine = rows.find((r) => r.id === ws);
  assert.ok(mine);
  assert.equal(mine.owner_email, owner.email);
  assert.equal(mine.members, 4);
  assert.equal(Number(mine.ai_usd), 1.75);
  assert.equal(mine.plan, "trial");
  // No email saved on the member row: the sign-in account's email.
  assert.equal(rows.find((r) => r.id === other.ws)?.owner_email, other.owner.email);
  const one = await asService(async (q) => (await q("select * from staff_workspaces(now() - interval '30 days', $1)", [ws])).rows);
  assert.deepEqual(one.map((r) => r.id), [ws]);
  // The total counts every workspace's spend since then, deleted workspaces too.
  await db.query("insert into ai_usage (workspace_id, model, cost_usd) values (null, 'm', 0.25)");
  const total = await asService(async (q) => Number((await q("select staff_ai_total(now() - interval '30 days') n")).rows[0].n));
  const expect = Number((await db.query("select round(sum(cost_usd), 2) n from ai_usage where created_at >= now() - interval '30 days'")).rows[0].n);
  assert.equal(total, expect);
  assert.ok(total >= 4);
});

test("staff_set_plan and staff_extend_trial change the workspace and log who did it, in one go", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("staff-plan");
  const staffId = randomUUID();
  const d = await asService(async (q) => (await q("select staff_set_plan($1, 'vin@morningtelos.com', $2, 'internal', 'active') d", [staffId, ws])).rows[0].d);
  assert.deepEqual(d, { from: { plan: "trial", status: "trialing" }, to: { plan: "internal", status: "active" } });
  assert.deepEqual((await db.query("select plan, status, public.effective_plan(plan, status, trial_ends_at) e from workspaces where id = $1", [ws])).rows[0], { plan: "internal", status: "active", e: "internal" });
  // An unknown plan is refused by the plan check, and nothing is logged for it.
  await assert.rejects(asService((q) => q("select staff_set_plan($1, 'vin@morningtelos.com', $2, 'enterprise', 'active')", [staffId, ws])), /workspaces_plan_check/);
  // No such workspace: null, and no log row.
  assert.equal(await asService(async (q) => (await q("select staff_set_plan($1, null, $2, 'pro', 'active') d", [staffId, randomUUID()])).rows[0].d), null);

  // A trial still running: 7 days after its end.
  await db.query("update workspaces set plan = 'trial', status = 'trialing', trial_ends_at = now() + interval '2 days' where id = $1", [ws]);
  const before = (await db.query("select trial_ends_at from workspaces where id = $1", [ws])).rows[0].trial_ends_at as Date;
  await asService((q) => q("select staff_extend_trial($1, 'vin@morningtelos.com', $2, 7)", [staffId, ws]));
  const after = (await db.query("select trial_ends_at from workspaces where id = $1", [ws])).rows[0].trial_ends_at as Date;
  assert.equal(after.getTime() - before.getTime(), 7 * 864e5);
  // A trial that already ended: 3 days from now.
  await db.query("update workspaces set trial_ends_at = now() - interval '10 days' where id = $1", [ws]);
  await asService((q) => q("select staff_extend_trial($1, 'vin@morningtelos.com', $2, 3)", [staffId, ws]));
  const left = Number((await db.query("select extract(epoch from trial_ends_at - now()) s from workspaces where id = $1", [ws])).rows[0].s);
  assert.ok(Math.abs(left - 3 * 86400) < 60, `trial ends in ${left}s`);
  assert.equal((await db.query("select public.effective_plan(plan, status, trial_ends_at) e from workspaces where id = $1", [ws])).rows[0].e, "trial");
  for (const days of [0, 91, -5]) {
    await assert.rejects(asService((q) => q("select staff_extend_trial($1, null, $2, $3)", [staffId, ws, days])), /1 to 90 days/);
  }

  const log = (await db.query("select staff_user_id, staff_email, action, details from staff_actions where workspace_id = $1 order by id", [ws])).rows;
  assert.deepEqual(log.map((r) => r.action), ["set_plan", "extend_trial", "extend_trial"]);
  assert.ok(log.every((r) => r.staff_user_id === staffId && r.staff_email === "vin@morningtelos.com"));
  assert.equal(log[1].details.days, 7);
  // The log outlives the workspace.
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from staff_actions where staff_user_id = $1 and workspace_id is null", [staffId])).rows[0].n, 3);
});

test("staff_retry_job: only a failed job in that workspace runs again, and it's logged", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("staff-retry");
  const other = await team("staff-retry2");
  const add = async (w: string, attempts: number, done = false) =>
    (await db!.query(`insert into jobs (kind, workspace_id, attempts, max_attempts, last_error, run_at, done_at) values ('provision', $1, $2, 5, 'Arrowsterr did not answer in time.', now() - interval '1 hour', ${done ? "now()" : "null"}) returning id`, [w, attempts])).rows[0].id as string;
  const failed = await add(ws, 5);
  const trying = await add(ws, 2);
  const finished = await add(ws, 5, true);
  const theirs = await add(other.ws, 5);
  const staffId = randomUUID();
  const retry = (w: string, job: string) => asService(async (q) => (await q("select staff_retry_job($1, 'vin@morningtelos.com', $2, $3) d", [staffId, w, job])).rows[0].d);
  assert.equal(await retry(ws, trying), null, "still trying");
  assert.equal(await retry(ws, finished), null, "done");
  assert.equal(await retry(ws, theirs), null, "another workspace's job");
  assert.equal((await db.query("select attempts from jobs where id = $1", [theirs])).rows[0].attempts, 5);
  const d = await retry(ws, failed);
  assert.equal(d.kind, "provision");
  assert.equal(d.last_error, "Arrowsterr did not answer in time.");
  const row = (await db.query("select attempts, locked_until, run_at <= now() due from jobs where id = $1", [failed])).rows[0];
  assert.deepEqual(row, { attempts: 0, locked_until: null, due: true });
  // claim_jobs takes it again: not done, due, not held, attempts left.
  const claimable = (await db.query("select count(*)::int n from jobs where id = $1 and done_at is null and run_at <= now() and locked_until is null and attempts < max_attempts", [failed])).rows[0].n;
  assert.equal(claimable, 1);
  const log = (await db.query("select action, details from staff_actions where workspace_id = $1", [ws])).rows;
  assert.equal(log.length, 1);
  assert.equal(log[0].action, "retry_job");
  assert.equal(String(log[0].details.job), String(failed));
});

test("staff_actions only takes known actions and object details", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("staff-shape");
  await assert.rejects(db.query("insert into staff_actions (staff_user_id, workspace_id, action) values ($1, $2, 'delete_everything')", [randomUUID(), ws]), /staff_actions_action_check/);
  await assert.rejects(db.query("insert into staff_actions (staff_user_id, workspace_id, action, details) values ($1, $2, 'set_plan', '[1]')", [randomUUID(), ws]), /staff_actions_details_check/);
  await assert.rejects(db.query("insert into staff_actions (workspace_id, action) values ($1, 'set_plan')", [ws]), /null value/);
});

// ─────────────── the brand (021_brand.sql) ───────────────

const BRAND_SQL = () => readFileSync(new URL("021_brand.sql", SQL_DIR), "utf8");
const brandOf = async (ws: string) => (await db!.query("select primary_color, heading_font, tone, source, use_brand, updated_by from brand_kits where workspace_id = $1", [ws])).rows[0] ?? null;

test("brand_kits: members read, owners and admins add, change and delete; editors, viewers, other workspaces and visitors can't", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("brand");
  const other = await team("brand-other");
  for (const u of [owner, admin]) {
    await as(u, async (q) => {
      await q("insert into brand_kits (workspace_id, primary_color, heading_font, tone) values ($1, '#1d4ed8', 'Lora', 'warm')", [ws]);
      assert.equal((await q("update brand_kits set use_brand = false where workspace_id = $1", [ws])).rowCount, 1);
      assert.equal((await q("delete from brand_kits where workspace_id = $1", [ws])).rowCount, 1);
    });
  }
  await db.query("insert into brand_kits (workspace_id, primary_color, source) values ($1, '#1d4ed8', 'website'), ($2, '#dc2626', 'website')", [ws, other.ws]);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select workspace_id, primary_color from brand_kits")).rows, [{ workspace_id: ws, primary_color: "#1d4ed8" }], "only their own brand");
    });
  }
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q("update brand_kits set tone = 'loud' where workspace_id = $1", [ws])).rowCount, 0);
      assert.equal((await q("delete from brand_kits where workspace_id = $1", [ws])).rowCount, 0);
    });
    await as(u, async (q) => {
      await q("delete from brand_kits where workspace_id = $1", [ws]);
      await assert.rejects(q("insert into brand_kits (workspace_id, tone) values ($1, 'x')", [ws]), /row-level security/);
    });
  }
  await as(owner, async (q) => {
    assert.equal((await q("update brand_kits set tone = 'mine now' where workspace_id = $1", [other.ws])).rowCount, 0);
    assert.equal((await q("delete from brand_kits where workspace_id = $1", [other.ws])).rowCount, 0);
  });
  await as(owner, async (q) => {
    await q("delete from brand_kits where workspace_id = $1", [other.ws]);
    await assert.rejects(q("insert into brand_kits (workspace_id, tone) values ($1, 'x')", [other.ws]), /row-level security|duplicate key/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from brand_kits"), /permission denied/);
  });
  assert.equal((await db.query("select tone from brand_kits where workspace_id = $1", [other.ws])).rows[0].tone, null);
});

test("brand_kits: a person's change makes it theirs (manual); the switch alone doesn't; source and workspace can't be set by people", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin } = await team("brand-src");
  await db.query("insert into brand_kits (workspace_id, primary_color, source) values ($1, '#1d4ed8', 'website')", [ws]);
  await asCommit(admin, (q) => q("update brand_kits set use_brand = false where workspace_id = $1", [ws]));
  assert.deepEqual(await brandOf(ws), { primary_color: "#1d4ed8", heading_font: null, tone: null, source: "website", use_brand: false, updated_by: admin.id });
  await asCommit(owner, (q) => q("update brand_kits set heading_font = 'Lora' where workspace_id = $1", [ws]));
  assert.equal((await brandOf(ws)).source, "manual");
  assert.equal((await brandOf(ws)).updated_by, owner.id);
  await as(owner, async (q) => {
    await assert.rejects(q("update brand_kits set source = 'website' where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("update brand_kits set workspace_id = workspace_id where workspace_id = $1", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("insert into brand_kits (workspace_id, source) values ($1, 'website')", [ws]), /permission denied/);
  });
});

test("brand_kits: known values only, one per workspace, gone with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("brand-shape");
  for (const [col, val] of [
    ["primary_color", "red"],
    ["primary_color", "#ABCDEF"],
    ["accent_color", "#12345"],
    ["heading_font", "Lora; } body {"],
    ["body_font", "x"],
    ["logo_url", "http://a.example/l.png"],
    ["logo_url", "javascript:alert(1)"],
    ["tone", "two\nlines"],
    ["tone", "x".repeat(81)],
    ["tone", "  "],
    ["source", "scraped"],
  ] as const) {
    await assert.rejects(db.query(`insert into brand_kits (workspace_id, ${col}) values ($1, $2)`, [ws, val]), /violates check constraint/, `${col}=${val}`);
  }
  await db.query("insert into brand_kits (workspace_id, logo_url) values ($1, 'https://a.example/l.png')", [ws]);
  await assert.rejects(db.query("insert into brand_kits (workspace_id) values ($1)", [ws]), /duplicate key/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal(await brandOf(ws), null);
});

test("save_site_brand: server only; saves the website's brand, keeps a manual one, removes a stale website one, keeps the switch", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin } = await team("brand-save");
  for (const u of [owner, admin]) {
    await as(u, async (q) => {
      await assert.rejects(q("select save_site_brand($1, '{}'::jsonb)", [ws]), /permission denied/);
    });
  }
  const save = (b: unknown) => asService(async (q) => (await q("select save_site_brand($1, $2::jsonb) r", [ws, b === null ? null : JSON.stringify(b)])).rows[0].r);
  const found = { primary: "#b5462b", accent: "#2f7d6d", headingFont: "Playfair Display", bodyFont: "Work Sans", logoUrl: "https://anas.example/logo.png", tone: "warm and simple" };
  assert.equal(await save(found), "saved");
  const row = (await db.query("select primary_color, accent_color, heading_font, body_font, logo_url, tone, source, use_brand, updated_by from brand_kits where workspace_id = $1", [ws])).rows[0];
  assert.deepEqual(row, { primary_color: "#b5462b", accent_color: "#2f7d6d", heading_font: "Playfair Display", body_font: "Work Sans", logo_url: "https://anas.example/logo.png", tone: "warm and simple", source: "website", use_brand: true, updated_by: null });
  // The owner turned it off: a new scan updates the values and keeps the switch.
  await asCommit(owner, (q) => q("update brand_kits set use_brand = false where workspace_id = $1", [ws]));
  assert.equal(await save({ ...found, primary: "#1d4ed8", tone: null }), "saved");
  assert.deepEqual(await brandOf(ws), { primary_color: "#1d4ed8", heading_font: "Playfair Display", tone: null, source: "website", use_brand: false, updated_by: owner.id });
  // Nothing usable on the site any more: the website's brand goes.
  assert.equal(await save(null), "removed");
  assert.equal(await brandOf(ws), null);
  // A brand people made is never replaced or removed by a scan.
  await asCommit(admin, (q) => q("insert into brand_kits (workspace_id, primary_color) values ($1, '#7c3aed')", [ws]));
  assert.equal(await save(found), "kept");
  assert.equal(await save(null), "kept");
  assert.equal((await brandOf(ws)).primary_color, "#7c3aed");
  // Bad values from a scan are refused by the table's checks.
  await db.query("delete from brand_kits where workspace_id = $1", [ws]);
  await assert.rejects(save({ ...found, primary: "red" }), /violates check constraint/);
});

test("rescan_brand: owners and admins hand the brand back to the website and queue a scan; others can't", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("brand-rescan");
  for (const u of [editor, viewer]) {
    await as(u, async (q) => {
      await assert.rejects(q("select rescan_brand($1)", [ws]), /You need admin access/);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select rescan_brand($1)", [ws]), /permission denied/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("select rescan_brand($1)", [ws]), /Add your website in Settings first/);
  });
  await db.query("update workspaces set website = 'brand-rescan.example' where id = $1", [ws]);
  await db.query("update jobs set done_at = now(), created_at = now() - interval '10 minutes' where workspace_id = $1 and kind = 'scan_website'", [ws]);
  await asCommit(admin, (q) => q("insert into brand_kits (workspace_id, primary_color) values ($1, '#7c3aed')", [ws]));
  assert.equal((await brandOf(ws)).source, "manual");
  assert.equal(await asCommit(admin, async (q) => (await q("select rescan_brand($1) ok", [ws])).rows[0].ok), true);
  assert.equal((await brandOf(ws)).source, "website");
  assert.equal((await brandOf(ws)).primary_color, "#7c3aed", "the values stay until the scan replaces them");
  assert.equal((await db.query("select count(*)::int n from jobs where workspace_id = $1 and kind = 'scan_website' and done_at is null", [ws])).rows[0].n, 1);
  // One waiting already: no second scan.
  assert.equal(await asCommit(owner, async (q) => (await q("select rescan_brand($1) ok", [ws])).rows[0].ok), false);
});

test("021_brand.sql queues one learn_brand job for each older workspace with a website and no brand, once", async (t) => {
  if (!db) return t.skip("no test database");
  const site = await team("brand-old");
  const branded = await team("brand-old2");
  const plain = await team("brand-old3");
  await db.query("update workspaces set website = 'old.example' where id = any($1)", [[site.ws, branded.ws]]);
  await db.query("insert into brand_kits (workspace_id, source) values ($1, 'website')", [branded.ws]);
  await db.query(BRAND_SQL());
  await db.query(BRAND_SQL());
  const jobs = (await db.query("select workspace_id, max_attempts from jobs where kind = 'learn_brand' and workspace_id = any($1)", [[site.ws, branded.ws, plain.ws]])).rows;
  assert.deepEqual(jobs, [{ workspace_id: site.ws, max_attempts: 1 }]);
});

// ─────────────── the email door (023_team_email.sql) ───────────────

const addressOfWs = async (ws: string) => (await db!.query("select slug, enabled, slug_changed_at from team_email where workspace_id = $1", [ws])).rows[0] ?? null;
const confirm = (u: User) => db!.query("update auth.users set email_confirmed_at = now() where id = $1", [u.id]);

test("team_email: every new workspace gets an address from its name; the same name gets -2, -3; it goes with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await team("Door Name");
  const b = await signUp("door-name-2@example.com", { business: "door name co" });
  const c = await signUp("door-name-3@example.com", { business: "Door  Name Co!" });
  assert.equal((await addressOfWs(a.ws)).slug, "door-name-co");
  assert.equal((await addressOfWs(await wsOf(b))).slug, "door-name-co-2");
  assert.equal((await addressOfWs(await wsOf(c))).slug, "door-name-co-3");
  assert.equal((await addressOfWs(a.ws)).enabled, true);
  const s = await signUp("door-support@example.com", { business: "Support" });
  assert.equal((await addressOfWs(await wsOf(s))).slug, "support-team", "reserved names are moved aside");
  // give_team_email() does nothing for a workspace that has one (the migration's backfill runs it again safely).
  assert.equal((await db.query("select give_team_email($1, 'Something Else') s", [a.ws])).rows[0].s, "door-name-co");
  await db.query("delete from workspaces where id = $1", [a.ws]);
  assert.equal(await addressOfWs(a.ws), null);
});

test("team_email_slug_base() and the reserved names match slugFromName() and RESERVED_SLUGS in src/lib/teamEmail.ts", async (t) => {
  if (!db) return t.skip("no test database");
  const { slugFromName, RESERVED_SLUGS } = await import("../src/lib/teamEmail.ts");
  for (const name of ["Acme", "Ana's Bakery & Café", "  --Hello   World--  ", "!!!", "", "Support", "A".repeat(50), "abcdefghij abcdefghij abcdefgh-ij", "Dr. Who 2", "ÆØÅ Ltd"]) {
    assert.equal((await db.query("select team_email_slug_base($1) s", [name])).rows[0].s, slugFromName(name), name);
  }
  for (const r of RESERVED_SLUGS) assert.equal((await db.query("select team_email_reserved($1) r", [r])).rows[0].r, true, r);
  assert.equal((await db.query("select team_email_reserved('acme') r")).rows[0].r, false);
});

test("team_email: members read their own address, never another's; visitors see nothing; nobody writes it directly", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("door-read");
  const other = await team("door-read-other");
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select workspace_id, slug from team_email")).rows, [{ workspace_id: ws, slug: "door-read-co" }]);
    });
    for (const sql of [
      ["update team_email set slug = 'hacked' where workspace_id = $1", [ws]],
      ["update team_email set enabled = false where workspace_id = $1", [ws]],
      ["insert into team_email (workspace_id, slug) values ($1, 'mine')", [other.ws]],
      ["delete from team_email where workspace_id = $1", [ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied/, sql[0]);
      });
    }
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from team_email"), /permission denied/);
  });
});

test("set_team_email_slug: only the owner, once, a good format, not reserved and not taken", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("door-slug");
  const other = await team("door-slug-other");
  for (const u of [admin, editor, viewer, other.owner]) {
    await as(u, async (q) => {
      await assert.rejects(q("select set_team_email_slug($1, 'new-name')", [ws]), /Only the owner can change the team email/);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select set_team_email_slug($1, 'new-name')", [ws]), /permission denied/);
  });
  for (const bad of ["a", "-x", "x-", "a--b", "a b", "a@b", "x".repeat(41)]) {
    await as(owner, async (q) => {
      await assert.rejects(q("select set_team_email_slug($1, $2)", [ws, bad]), /Use 2 to 40 letters/, bad);
    });
  }
  await as(owner, async (q) => {
    await assert.rejects(q("select set_team_email_slug($1, 'postmaster')", [ws]), /saved for email systems/);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("select set_team_email_slug($1, 'door-slug-other-co')", [ws]), /That address is taken/);
  });
  // The same address as now is fine and doesn't use up the one change.
  assert.equal(await asCommit(owner, async (q) => (await q("select set_team_email_slug($1, 'Door-Slug-Co') s", [ws])).rows[0].s), "door-slug-co");
  assert.equal((await addressOfWs(ws)).slug_changed_at, null);
  assert.equal(await asCommit(owner, async (q) => (await q("select set_team_email_slug($1, ' Bakery-Ana ') s", [ws])).rows[0].s), "bakery-ana");
  assert.ok((await addressOfWs(ws)).slug_changed_at);
  await as(owner, async (q) => {
    await assert.rejects(q("select set_team_email_slug($1, 'third-try')", [ws]), /already changed this address once/);
  });
  assert.equal((await addressOfWs(ws)).slug, "bakery-ana");
});

test("set_team_email_enabled: only the owner turns the address on and off", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("door-onoff");
  for (const u of [admin, editor, viewer]) {
    await as(u, async (q) => {
      await assert.rejects(q("select set_team_email_enabled($1, false)", [ws]), /Only the owner/);
    });
  }
  await asCommit(owner, (q) => q("select set_team_email_enabled($1, false)", [ws]));
  assert.equal((await addressOfWs(ws)).enabled, false);
  await asCommit(owner, (q) => q("select set_team_email_enabled($1, true)", [ws]));
  assert.equal((await addressOfWs(ws)).enabled, true);
});

test("team_email_senders: members read; only the owner adds and removes, 20 at most, real addresses only; other workspaces see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("door-senders");
  const other = await team("door-senders-other");
  await asCommit(owner, (q) => q("insert into team_email_senders (workspace_id, email, added_by) values ($1, 'bo@partner.io', $2)", [ws, owner.id]));
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select email from team_email_senders")).rows, [{ email: "bo@partner.io" }]);
    });
  }
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from team_email_senders")).rowCount, 0);
    assert.equal((await q("delete from team_email_senders where workspace_id = $1", [ws])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    await assert.rejects(q("insert into team_email_senders (workspace_id, email, added_by) values ($1, 'x@y.com', $2)", [ws, other.owner.id]), /row-level security/);
  });
  for (const u of [admin, editor, viewer]) {
    await as(u, async (q) => {
      await assert.rejects(q("insert into team_email_senders (workspace_id, email, added_by) values ($1, 'x@y.com', $2)", [ws, u.id]), /row-level security/);
    });
    await as(u, async (q) => {
      assert.equal((await q("delete from team_email_senders where workspace_id = $1", [ws])).rowCount, 0);
    });
  }
  for (const bad of ["Bo@Partner.io", "no-at-sign", "a@b", "a b@c.com"]) {
    await as(owner, async (q) => {
      await assert.rejects(q("insert into team_email_senders (workspace_id, email, added_by) values ($1, $2, $3)", [ws, bad, owner.id]), /violates check constraint/, bad);
    });
  }
  await as(owner, async (q) => {
    await assert.rejects(q("insert into team_email_senders (workspace_id, email, added_by) values ($1, 'z@y.com', $2)", [ws, admin.id]), /row-level security/, "added_by is the owner");
  });
  await asCommit(owner, async (q) => {
    for (let i = 1; i < 20; i++) await q("insert into team_email_senders (workspace_id, email, added_by) values ($1, $2, $3)", [ws, `p${i}@partner.io`, owner.id]);
  });
  await as(owner, async (q) => {
    await assert.rejects(q("insert into team_email_senders (workspace_id, email, added_by) values ($1, 'p21@partner.io', $2)", [ws, owner.id]), /row-level security/, "21st");
  });
  assert.equal(await asCommit(owner, async (q) => (await q("delete from team_email_senders where workspace_id = $1 and email = 'bo@partner.io'", [ws])).rowCount), 1);
  await as(null, async (q) => {
    await assert.rejects(q("select * from team_email_senders"), /permission denied/);
  });
});

test("team_email_sender(): a member by their confirmed sign-in email with their role, else an extra sender, else nobody; server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("door-who");
  const other = await team("door-who-other");
  await confirm(owner);
  await confirm(viewer);
  await db.query("insert into team_email_senders (workspace_id, email) values ($1, 'bo@partner.io'), ($1, 'ed-door-who@example.com')", [ws]);
  const who = async (email: string, w = ws) => (await asService(async (q) => (await q("select kind, user_id, role from team_email_sender($1, $2)", [w, email])).rows))[0] ?? null;
  assert.deepEqual(await who(" OWN-door-who@Example.com "), { kind: "member", user_id: owner.id, role: "owner" });
  assert.deepEqual(await who("vw-door-who@example.com"), { kind: "member", user_id: viewer.id, role: "viewer" });
  assert.equal(await who("adm-door-who@example.com"), null, "an unconfirmed member is nobody");
  assert.deepEqual(await who("ed-door-who@example.com"), { kind: "extra", user_id: null, role: null }, "unconfirmed, but the owner added the address");
  assert.deepEqual(await who("BO@partner.io"), { kind: "extra", user_id: null, role: null });
  assert.equal(await who("stranger@x.com"), null);
  assert.equal(await who("own-door-who@example.com", other.ws), null, "a member of one workspace is nobody in another");
  await confirm(editor);
  assert.deepEqual(await who("ed-door-who@example.com"), { kind: "member", user_id: editor.id, role: "editor" }, "a member wins over the list");
  for (const u of [owner, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select * from team_email_sender($1, 'bo@partner.io')", [ws]), /permission denied for function/);
    });
  }
});

test("email door server tables: members and visitors can't read or write them, or call their functions", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("door-server");
  const thread = await chatIn(ws, owner);
  const ap = await approvalIn(ws, thread);
  await db.query("insert into team_email_threads (thread_id, workspace_id, token) values ($1, $2, 'abcdefgh12345678')", [thread, ws]);
  await db.query("insert into team_email_messages (workspace_id, thread_id, message_id, direction) values ($1, $2, '<a@b>', 'in')", [ws, thread]);
  await db.query("insert into approval_links (nonce, approval_id, workspace_id, user_id, expires_at) values ('nonce-door-server-123', $1, $2, $3, now() + interval '72 hours')", [ap, ws, owner.id]);
  for (const u of [owner, editor, null]) {
    for (const table of ["team_email_threads", "team_email_messages", "team_email_inbound", "team_email_drops", "approval_links"]) {
      await as(u, async (q) => {
        await assert.rejects(q(`select * from ${table}`), /permission denied/, table);
      });
    }
    for (const sql of [
      ["select queue_team_email('e-x', $1)", [ws]],
      ["select count_team_email_drop('unknown_sender')", []],
      ["select use_approval_link('nonce-door-server-123', $1, $2)", [ap, owner.id]],
      ["select give_team_email($1, 'x')", [ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql[0], [...sql[1]]), /permission denied for function/, sql[0]);
      });
    }
  }
  // The rows go with the chat and the workspace.
  await db.query("delete from threads where id = $1", [thread]);
  assert.equal((await db.query("select count(*)::int n from team_email_threads where workspace_id = $1", [ws])).rows[0].n, 0);
  assert.equal((await db.query("select count(*)::int n from team_email_messages where workspace_id = $1", [ws])).rows[0].n, 0);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from approval_links where workspace_id = $1", [ws])).rows[0].n, 0);
});

test("queue_team_email queues one job per received email; count_team_email_drop counts per day and reason", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("door-queue");
  const q1 = await asService(async (q) => (await q("select queue_team_email('em-door-1', $1) ok", [ws])).rows[0].ok);
  const q2 = await asService(async (q) => (await q("select queue_team_email('em-door-1', $1) ok", [ws])).rows[0].ok);
  assert.deepEqual([q1, q2], [true, false]);
  const jobs = (await db.query("select kind, payload, max_attempts from jobs where workspace_id = $1 and kind = 'team_email'", [ws])).rows;
  assert.deepEqual(jobs, [{ kind: "team_email", payload: { email_id: "em-door-1" }, max_attempts: 3 }]);
  const before = Number((await db.query("select coalesce(sum(count), 0) n from team_email_drops where reason = 'viewer'")).rows[0].n);
  await asService((q) => q("select count_team_email_drop('viewer')"));
  await asService((q) => q("select count_team_email_drop('viewer')"));
  const after = Number((await db.query("select coalesce(sum(count), 0) n from team_email_drops where reason = 'viewer'")).rows[0].n);
  assert.equal(after - before, 2);
  await assert.rejects(asService((q) => q("select count_team_email_drop('Bad Reason!')")), /violates check constraint/);
});

test("use_approval_link: once, for the member and approval it was made for, before it expires", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("door-link");
  const ap = await approvalIn(ws, null);
  const ap2 = await approvalIn(ws, null);
  await db.query(
    "insert into approval_links (nonce, approval_id, workspace_id, user_id, expires_at) values ('nonce-door-link-ok-1', $1, $2, $3, now() + interval '72 hours'), ('nonce-door-link-old-1', $1, $2, $3, now() - interval '1 second')",
    [ap, ws, owner.id],
  );
  const use = (nonce: string, a: string, u: User) => asService(async (q) => (await q("select use_approval_link($1, $2, $3) s", [nonce, a, u.id])).rows[0].s);
  assert.equal(await use("nonce-door-link-ok-1", ap, editor), "missing", "wrong member");
  assert.equal(await use("nonce-door-link-ok-1", ap2, owner), "missing", "wrong approval");
  assert.equal(await use("nonce-door-link-none", ap, owner), "missing");
  assert.equal(await use("nonce-door-link-old-1", ap, owner), "expired");
  assert.equal(await use("nonce-door-link-ok-1", ap, owner), "ok");
  assert.equal(await use("nonce-door-link-ok-1", ap, owner), "used");
});

// ─────────────── chat files (022_chat_files.sql) ───────────────

test("chat-files: a private bucket with the app's size and type limits", async (t) => {
  if (!db) return t.skip("no test database");
  const b = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'chat-files'")).rows[0];
  assert.equal(b.public, false);
  assert.equal(Number(b.file_size_limit), 10 * 1024 * 1024);
  assert.deepEqual([...b.allowed_mime_types].sort(), ["application/pdf", "image/gif", "image/jpeg", "image/png", "image/webp", "text/csv", "text/markdown", "text/plain"]);
});

test("chat-files: members read their own workspace's files, nobody else does, and nobody writes through the API", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await team("files-a");
  const b = await team("files-b");
  const stranger = await signUp("files-stranger@example.com");
  const mine = `${a.ws}/${randomUUID()}/menu.pdf`;
  const theirs = `${b.ws}/${randomUUID()}/secret.png`;
  // The server writes with the service key, which skips row level security.
  await db.query("insert into storage.objects (bucket_id, name) values ('chat-files', $1), ('chat-files', $2), ('chat-files', 'not-a-workspace/x/y.txt')", [mine, theirs]);
  // A message that lists a file, the way POST /api/chat saves it.
  const thread = (await db.query("insert into threads (workspace_id, title, created_by) values ($1, 'Files', $2) returning id", [a.ws, a.owner.id])).rows[0].id;
  await db.query("insert into messages (thread_id, workspace_id, role, agent, content, meta) values ($1, $2, 'user', null, 'Look', $3)", [thread, a.ws, { files: [{ path: mine, size: 10 }] }]);

  for (const u of [a.owner, a.admin, a.editor, a.viewer]) {
    await as(u, async (q) => {
      const names = (await q("select name from storage.objects where bucket_id = 'chat-files' order by name")).rows.map((r) => r.name);
      assert.deepEqual(names, [mine], u.email);
      assert.equal((await q("select meta from messages where thread_id = $1", [thread])).rows[0].meta.files[0].path, mine);
    });
  }
  for (const u of [b.owner, stranger, null]) {
    await as(u, async (q) => {
      assert.equal((await q("select name from storage.objects where name = $1", [mine])).rowCount, 0, u?.email ?? "signed out");
      // Signed-out visitors have no rights on messages at all.
      if (u) assert.equal((await q("select meta from messages where thread_id = $1", [thread])).rowCount, 0);
    });
  }
  // Uploads, renames and deletes only come from the server.
  for (const u of [a.owner, a.editor]) {
    await as(u, async (q) => {
      await assert.rejects(q("insert into storage.objects (bucket_id, name) values ('chat-files', $1)", [`${a.ws}/${randomUUID()}/x.png`]), /row-level security/);
    });
    await as(u, async (q) => {
      assert.equal((await q("update storage.objects set name = $1 where name = $2", [`${a.ws}/x/moved.pdf`, mine])).rowCount, 0);
      assert.equal((await q("delete from storage.objects where name = $1", [mine])).rowCount, 0);
    });
  }
  assert.equal((await db.query("select count(*)::int n from storage.objects where name = $1", [mine])).rows[0].n, 1);
});

// ─────────────── a deleted workspace's files and jobs (067_delete_files.sql) ───────────────

const filesOf = (ws: string) => asService(async (q) => (await q("select bucket_id, name from deleted_workspace_files($1, 10)", [ws])).rows);

test("deleting a workspace deletes its job text and queues its files, and leaves others alone", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await team("gone-a");
  const b = await team("gone-b");
  await db.query("insert into jobs (kind, workspace_id, payload, done_at) values ('sms_in', $1, '{\"body\": \"my secret\"}', now()), ('sms_in', $2, '{\"body\": \"still here\"}', now())", [a.ws, b.ws]);
  await db.query("insert into jobs (kind, workspace_id, payload) values ('remove_brand', $1, '{\"brand_id\": \"gone-a-brand\"}')", [a.ws]);
  const file = (ws: string) => `${ws}/${randomUUID()}/menu.pdf`;
  const [mine, theirs] = [file(a.ws), file(b.ws)];
  await db.query("insert into storage.objects (bucket_id, name) values ('chat-files', $1), ('chat-files', $2), ('site-photos', $3)", [mine, theirs, `${a.ws}/p1/800.webp`]);
  assert.deepEqual(await filesOf(a.ws), [], "a live workspace's files are never listed");

  await db.query("delete from workspaces where id = $1", [a.ws]);
  assert.equal((await db.query("select 1 from jobs where payload ->> 'body' = 'my secret'")).rowCount, 0);
  assert.equal((await db.query("select 1 from jobs where payload ->> 'body' = 'still here'")).rowCount, 1);
  assert.equal((await db.query("select 1 from jobs where payload ->> 'brand_id' = 'gone-a-brand'")).rowCount, 1, "the brand removal still runs in 30 days");
  const queued = (await db.query("select run_at > now() as later, max_attempts from jobs where kind = 'delete_files' and payload ->> 'workspace_id' = $1", [a.ws])).rows;
  assert.deepEqual(queued, [{ later: true, max_attempts: 50 }]);
  assert.deepEqual(await filesOf(a.ws), [{ bucket_id: "chat-files", name: mine }, { bucket_id: "site-photos", name: `${a.ws}/p1/800.webp` }]);
  assert.deepEqual(await filesOf(b.ws), []);
  await as(b.owner, async (q) => {
    await assert.rejects(q("select * from deleted_workspace_files($1)", [a.ws]), /permission denied/);
  });
});

test("067 cleans up once after workspaces deleted before it", async (t) => {
  if (!db) return t.skip("no test database");
  const live = await team("still-here");
  const gone = randomUUID();
  await db.query("insert into storage.objects (bucket_id, name) values ('chat-files', $1), ('chat-files', $2), ('chat-files', 'no-workspace/x.txt')", [`${gone}/a/x.txt`, `${live.ws}/a/x.txt`]);
  await db.query("insert into jobs (kind, payload) values ('telegram_in', '{\"body\": \"old words\"}'), ('mailbox_drop', '{\"account\": \"ca_keep\"}')");
  const sql = readFileSync(new URL("067_delete_files.sql", SQL_DIR), "utf8");
  await db.query(sql);
  await db.query(sql);
  assert.equal((await db.query("select 1 from jobs where payload ->> 'body' = 'old words'")).rowCount, 0);
  assert.equal((await db.query("select 1 from jobs where payload ->> 'account' = 'ca_keep'")).rowCount, 1);
  const queued = async (ws: string) => (await db!.query("select 1 from jobs where kind = 'delete_files' and payload ->> 'workspace_id' = $1", [ws])).rowCount;
  assert.equal(await queued(gone), 1);
  assert.equal(await queued(live.ws), 0);
});

test("chat_file_workspace: the first folder when it is a workspace id, else null", async (t) => {
  if (!db) return t.skip("no test database");
  const ws = randomUUID();
  const r = (await db.query("select chat_file_workspace($1) a, chat_file_workspace('x/y/z.png') b, chat_file_workspace('') c, chat_file_workspace($2) d", [`${ws}/${randomUUID()}/a.png`, `${ws.toUpperCase()}/a/b.png`])).rows[0];
  assert.deepEqual(r, { a: ws, b: null, c: null, d: ws });
});

// ─────────────── goals, plan steps and the Monday check-in (024_goals.sql) ───────────────

const threadIn = async (ws: string, by: User) => (await db!.query("insert into threads (workspace_id, title, created_by) values ($1, 'Grow on LinkedIn', $2) returning id", [ws, by.id])).rows[0].id as string;
const GOAL_INSERT = "insert into goals (workspace_id, thread_id, card_id, agent, metric, title, target, unit, due_date) values ($1, $2, $3, 'social', 'followers', 'Grow LinkedIn by', 150, 'followers', '2027-01-31') returning id, created_by, status, current";

test("goals: members read, editors and up start and change them, viewers, strangers and visitors can't; the number is the server's", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("goal-rls");
  const other = await team("goal-other");
  const thread = await threadIn(ws, owner);
  const g = await asCommit(editor, async (q) => (await q(GOAL_INSERT, [ws, thread, "c_goalrls00001"])).rows[0]);
  assert.equal(g.created_by, editor.id);
  assert.equal(g.status, "active");
  assert.equal(Number(g.current), 0);
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => assert.equal((await q("select * from goals where workspace_id = $1", [ws])).rowCount, 1));
  }
  await as(viewer, async (q) => {
    await assert.rejects(q(GOAL_INSERT, [ws, thread, "c_goalrls00002"]), /row-level security/);
  });
  await as(viewer, async (q) => {
    assert.equal((await q("update goals set target = 10 where id = $1", [g.id])).rowCount, 0);
    assert.equal((await q("delete from goals where id = $1", [g.id])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from goals where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("update goals set status = 'stopped' where id = $1", [g.id])).rowCount, 0);
    assert.equal((await q("delete from goals where id = $1", [g.id])).rowCount, 0);
  });
  // Nobody starts a goal in another workspace, or in another workspace's chat.
  await as(other.owner, async (q) => {
    await assert.rejects(q(GOAL_INSERT, [ws, thread, "c_goalrls00003"]), /row-level security/);
  });
  const otherThread = await threadIn(other.ws, other.owner);
  await as(owner, async (q) => {
    await assert.rejects(q(GOAL_INSERT, [ws, otherThread, "c_goalrls00004"]), /foreign key/);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from goals"), /permission denied/);
  });
  // Editors change the words, the number, the date and the status. The number reached is the server's alone.
  await as(editor, async (q) => {
    assert.equal((await q("update goals set target = 200, due_date = '2027-02-28', title = 'Grow by', unit = 'followers', status = 'done' where id = $1", [g.id])).rowCount, 1);
  });
  for (const sql of [
    "update goals set current = 150 where id = $1",
    "update goals set baseline = 1 where id = $1",
    "update goals set history = '[]' where id = $1",
    "update goals set checked_at = now() where id = $1",
    "update goals set created_by = null where id = $1",
    "update goals set workspace_id = workspace_id where id = $1",
    "update goals set thread_id = thread_id where id = $1",
  ]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql, [g.id]), /permission denied/, sql);
    });
  }
  await as(editor, async (q) => {
    await assert.rejects(q("insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date, created_by) values ($1, $2, 'c_goalrls00005', 'social', 'x', 1, 'x', '2027-01-31', $3)", [ws, thread, owner.id]), /permission denied/);
    // a fake number can't come in with a new goal either
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date, current) values ($1, $2, 'c_goalrls00006', 'social', 'x', 1, 'x', '2027-01-31', 99)", [ws, thread]), /permission denied/);
  });
  // The server writes the number.
  await asService(async (q) => assert.equal((await q("update goals set current = 12, baseline = 1000, history = '[{\"at\":\"2026-11-20\",\"value\":12}]', checked_at = now() where id = $1", [g.id])).rowCount, 1));
  assert.equal(Number((await db.query("select current from goals where id = $1", [g.id])).rows[0].current), 12);
  // A goal card starts one goal, once.
  await as(owner, async (q) => {
    await assert.rejects(q(GOAL_INSERT, [ws, thread, "c_goalrls00001"]), /duplicate key/);
  });
  await as(editor, async (q) => assert.equal((await q("delete from goals where id = $1", [g.id])).rowCount, 1));
});

test("goals: known values only, and they go with their chat and their workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("goal-limits");
  const thread = await threadIn(ws, owner);
  for (const [sql, err] of [
    ["insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'bad id', 'social', 'x', 1, 'x', '2027-01-31')", /goals_card_id_check/],
    ["insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'c_limits000001', 'zeus', 'x', 1, 'x', '2027-01-31')", /goals_agent_check/],
    ["insert into goals (workspace_id, thread_id, card_id, agent, metric, title, target, unit, due_date) values ($1, $2, 'c_limits000002', 'social', 'revenue', 'x', 1, 'x', '2027-01-31')", /goals_metric_check/],
    ["insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'c_limits000003', 'social', 'x', 0, 'x', '2027-01-31')", /goals_target_check/],
    ["insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'c_limits000004', 'social', ' ', 1, 'x', '2027-01-31')", /goals_title_check/],
  ] as const) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, [ws, thread]), err, sql);
    });
  }
  await asCommit(owner, (q) => q(GOAL_INSERT, [ws, thread, "c_limits000010"]));
  await db.query("delete from threads where id = $1", [thread]);
  assert.equal((await db.query("select count(*)::int n from goals where workspace_id = $1", [ws])).rows[0].n, 0, "a deleted chat takes its goal");
});

// The rows the goal and plan cards send (src/lib/goals.ts), so the screen never sends a column the person can't write.
test("goals: the goal card's and the plan card's own rows go in as an editor (no created_by from the screen)", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("goal-card-rows");
  const thread = await threadIn(ws, owner);
  const insert = async (q: (sql: string, args?: unknown[]) => Promise<pg.QueryResult>, table: string, row: Record<string, unknown>) => {
    const cols = Object.keys(row);
    const marks = cols.map((_, i) => "$" + (i + 1)).join(", ");
    return (await q("insert into " + table + " (" + cols.join(", ") + ") values (" + marks + ") returning *", Object.values(row))).rows[0];
  };
  const goal = await asCommit(editor, (q) => insert(q, "goals", goalInsert({ workspaceId: ws, threadId: thread, card: { id: "c_cardrows0001", agent: "social", metric: "followers", lead: "Grow LinkedIn by", unit: "followers" }, target: 150, due: "2027-01-31" })));
  assert.equal(goal.created_by, editor.id);
  const steps = stepInserts({ workspaceId: ws, threadId: thread, goalId: goal.id, planId: "c_cardplan0001", steps: [{ title: "Learn your brand", agent: "social" }, { title: "Find topics", agent: "seo" }] });
  for (const row of steps) assert.equal((await asCommit(editor, (q) => insert(q, "goal_steps", row))).created_by, editor.id);
  assert.equal((await db.query("select count(*)::int n from goal_steps where goal_id = $1", [goal.id])).rows[0].n, 2);
});

test("goal_steps: members read, editors and up add and remove them, only the server moves them; other workspaces see nothing", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("steps-rls");
  const other = await team("steps-other");
  const thread = await threadIn(ws, owner);
  const g = await asCommit(owner, async (q) => (await q(GOAL_INSERT, [ws, thread, "c_stepsgoal001"])).rows[0]);
  const STEP = "insert into goal_steps (workspace_id, thread_id, goal_id, plan_id, position, title, agent) values ($1, $2, $3, 'c_stepsplan001', $4, $5, 'social') returning id, status, created_by";
  const s1 = await asCommit(editor, async (q) => (await q(STEP, [ws, thread, g.id, 1, "Learn your brand"])).rows[0]);
  assert.equal(s1.status, "todo");
  assert.equal(s1.created_by, editor.id);
  await asCommit(editor, (q) => q(STEP, [ws, thread, null, 2, "Write 3 posts"]));
  await as(viewer, async (q) => assert.equal((await q("select * from goal_steps where workspace_id = $1", [ws])).rowCount, 2));
  await as(viewer, async (q) => {
    await assert.rejects(q(STEP, [ws, thread, g.id, 3, "Mine"]), /row-level security/);
  });
  await as(viewer, async (q) => assert.equal((await q("delete from goal_steps where id = $1", [s1.id])).rowCount, 0));
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from goal_steps where workspace_id = $1", [ws])).rowCount, 0);
    assert.equal((await q("delete from goal_steps where id = $1", [s1.id])).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    await assert.rejects(q(STEP, [ws, thread, g.id, 4, "Planted"]), /row-level security/);
  });
  // A step can't point at another workspace's goal.
  const otherThread = await threadIn(other.ws, other.owner);
  await as(other.owner, async (q) => {
    await assert.rejects(q(STEP, [other.ws, otherThread, g.id, 1, "Sneaky"]), /foreign key/);
  });
  // Steps move only through the server (update_step).
  await as(editor, async (q) => {
    await assert.rejects(q("update goal_steps set status = 'done' where id = $1", [s1.id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into goal_steps (workspace_id, thread_id, plan_id, position, title, agent, status) values ($1, $2, 'c_stepsplan002', 1, 'x', 'social', 'done')", [ws, thread]), /permission denied/);
  });
  await asService(async (q) => assert.equal((await q("update goal_steps set status = 'running' where id = $1", [s1.id])).rowCount, 1));
  await as(null, async (q) => {
    await assert.rejects(q("select * from goal_steps"), /permission denied/);
  });
  // Go twice on the same plan doesn't make the steps twice.
  await as(editor, async (q) => {
    await assert.rejects(q(STEP, [ws, thread, g.id, 1, "Again"]), /duplicate key/);
  });
  await as(editor, async (q) => assert.equal((await q("delete from goal_steps where id = $1", [s1.id])).rowCount, 1));
  // A deleted goal takes its steps.
  await asCommit(editor, (q) => q(STEP, [ws, thread, g.id, 3, "Schedule"]));
  await db.query("delete from goals where id = $1", [g.id]);
  assert.equal((await db.query("select count(*)::int n from goal_steps where goal_id = $1", [g.id])).rows[0].n, 0);
});

test("queue_goal_checkins: one job per active goal each Monday from 9:00 in the workspace's time zone, once; server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("checkin");
  await db.query("update workspaces set timezone = 'America/Chicago' where id = $1", [ws]);
  const thread = await threadIn(ws, owner);
  const mk = async (card: string, extra = "") => {
    const id = (await db!.query(`insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date${extra ? ", status" : ""}) values ($1, $2, $3, 'social', 'Grow by', 150, 'followers', '2027-01-31'${extra ? ", $4" : ""}) returning id`, extra ? [ws, thread, card, extra] : [ws, thread, card])).rows[0].id as string;
    await db!.query("update goals set created_at = '2026-11-01T00:00:00Z' where id = $1", [id]);
    return id;
  };
  const active = await mk("c_checkin00001");
  await mk("c_checkin00002", "done");
  await mk("c_checkin00003", "stopped");
  const fresh = (await db.query("insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'c_checkin00004', 'social', 'x', 1, 'x', '2027-01-31') returning id", [ws, thread])).rows[0].id as string;
  await db.query("update goals set created_at = '2026-11-23T14:00:00Z' where id = $1", [fresh]);
  const old = await mk("c_checkin00005");
  await db.query("update goals set due_date = '2026-11-01' where id = $1", [old]);
  const jobs = async () => (await db!.query("select payload, max_attempts from jobs where kind = 'goal_checkin' and workspace_id = $1 order by id", [ws])).rows;
  const queue = async (at: string) => asService(async (q) => (await q("select queue_goal_checkins($1::timestamptz) n", [at])).rows[0].n as number);
  // Monday Nov 23, 2026: 8:30 in Chicago is too early; Tuesday is the wrong day.
  await queue("2026-11-23T14:30:00Z");
  await queue("2026-11-24T15:30:00Z");
  assert.deepEqual(await jobs(), []);
  // 9:30 on Monday in Chicago: the active goal only (not done, stopped, made today, or long past due).
  await queue("2026-11-23T15:30:00Z");
  assert.deepEqual(await jobs(), [{ payload: { goal: active, week: "2026-11-23" }, max_attempts: 1 }]);
  // Later the same Monday, and many calls at once: still one.
  await Promise.all([queue("2026-11-23T20:00:00Z"), queue("2026-11-23T21:00:00Z")]);
  assert.equal((await jobs()).length, 1);
  // The next Monday gets its own, and the goal made last Monday joins in.
  await queue("2026-11-30T15:30:00Z");
  assert.deepEqual((await jobs()).map((j) => [j.payload.goal, j.payload.week]), [[active, "2026-11-23"], [active, "2026-11-30"], [fresh, "2026-11-30"]]);
  for (const fn of ["select * from due_goal_checkins(now())", "select queue_goal_checkins(now())"]) {
    await as(owner, async (q) => {
      await assert.rejects(q(fn), /permission denied for function/, fn);
    });
  }
});

// ─────────────── 031: tools back on for workspaces with a plan in force ───────────────

test("031_reopen_live_workspaces: a live workspace's closed services come back with one provision job; expired ones stay closed", async (t) => {
  if (!db) return t.skip("no test database");
  const live = await wsOf(await signUp("reopen1@example.com", { business: "Reopen Live" }));
  const dead = await wsOf(await signUp("reopen2@example.com", { business: "Reopen Dead" }));
  const fine = await wsOf(await signUp("reopen3@example.com", { business: "Reopen Fine" }));
  await db.query("update workspaces set plan = 'internal', status = 'active', trial_ends_at = now() - interval '40 days' where id = $1", [live]);
  await db.query("update workspaces set plan = 'trial', status = 'trialing', trial_ends_at = now() - interval '40 days' where id = $1", [dead]);
  await db.query("update workspaces set plan = 'pro', status = 'active' where id = $1", [fine]);
  for (const ws of [live, dead, fine]) {
    await db.query("delete from services where workspace_id = $1", [ws]);
    await db.query("delete from jobs where workspace_id = $1", [ws]);
  }
  for (const ws of [live, dead]) {
    await db.query(
      "insert into services (workspace_id, product, brand_id, status, last_error) values ($1, 'arrowsterr', 'b1', 'removed', 'gone'), ($1, 'capybaroar', 'b2', 'removing', 'closing')",
      [ws],
    );
    await db.query("insert into jobs (kind, workspace_id, payload, run_at) values ('remove_brand', $1, '{}', now() + interval '10 days'), ('revoke_keys', $1, '{}', now())", [ws]);
  }
  await db.query("insert into services (workspace_id, product, status) values ($1, 'arrowsterr', 'ready'), ($1, 'capybaroar', 'ready')", [fine]);
  // A removal that already ran stays as it was.
  await db.query("insert into jobs (kind, workspace_id, payload, done_at) values ('remove_brand', $1, '{}', now() - interval '1 day')", [live]);

  await db.query(readFileSync(new URL("031_reopen_live_workspaces.sql", SQL_DIR), "utf8"));

  const services = async (ws: string) => (await db!.query("select product, status, last_error, brand_id from services where workspace_id = $1 order by product", [ws])).rows;
  const jobs = async (ws: string) =>
    (await db!.query("select kind, done_at is not null done, last_error from jobs where workspace_id = $1 order by id", [ws])).rows.map((j) => `${j.kind}:${j.done ? "done" : "open"}${j.last_error ? `:${j.last_error}` : ""}`);
  assert.deepEqual(await services(live), [
    { product: "arrowsterr", status: "pending", last_error: null, brand_id: "b1" },
    { product: "capybaroar", status: "pending", last_error: null, brand_id: "b2" },
  ]);
  assert.deepEqual(await jobs(live), [
    "remove_brand:done:Canceled: the plan came back.",
    "revoke_keys:done:Canceled: the plan came back.",
    "remove_brand:done",
    "provision:open",
  ]);
  assert.deepEqual((await services(dead)).map((s) => s.status), ["removed", "removing"]);
  assert.deepEqual(await jobs(dead), ["remove_brand:open", "revoke_keys:open"]);
  assert.deepEqual((await services(fine)).map((s) => s.status), ["ready", "ready"]);
  assert.deepEqual(await jobs(fine), []);

  // Running it again finds nothing closed, so it queues nothing more.
  await db.query(readFileSync(new URL("031_reopen_live_workspaces.sql", SQL_DIR), "utf8"));
  assert.equal((await jobs(live)).filter((j) => j.startsWith("provision")).length, 1);
});

test("032_retry_failed_setup: one more setup run for a live workspace with a failed service, none for others or twice", async (t) => {
  if (!db) return t.skip("no test database");
  const live = await wsOf(await signUp("retry1@example.com", { business: "Retry Live" }));
  const dead = await wsOf(await signUp("retry2@example.com", { business: "Retry Dead" }));
  const fine = await wsOf(await signUp("retry3@example.com", { business: "Retry Fine" }));
  await db.query("update workspaces set plan = 'internal', status = 'active' where id = $1", [live]);
  await db.query("update workspaces set plan = 'trial', status = 'trialing', trial_ends_at = now() - interval '40 days' where id = $1", [dead]);
  await db.query("update workspaces set plan = 'pro', status = 'active' where id = $1", [fine]);
  for (const ws of [live, dead, fine]) {
    await db.query("delete from services where workspace_id = $1", [ws]);
    await db.query("delete from jobs where workspace_id = $1", [ws]);
  }
  for (const ws of [live, dead]) await db.query("insert into services (workspace_id, product, status) values ($1, 'arrowsterr', 'failed'), ($1, 'capybaroar', 'ready')", [ws]);
  await db.query("insert into services (workspace_id, product, status) values ($1, 'arrowsterr', 'ready')", [fine]);
  // A run that gave up keeps done_at empty with its attempts used up. It doesn't count as waiting.
  await db.query("insert into jobs (kind, workspace_id, payload, attempts, max_attempts) values ('provision', $1, '{}', 5, 5)", [live]);
  const open = async (ws: string) =>
    Number((await db!.query("select count(*) from jobs where workspace_id = $1 and kind = 'provision' and done_at is null and attempts < max_attempts", [ws])).rows[0].count);
  const sql = readFileSync(new URL("032_retry_failed_setup.sql", SQL_DIR), "utf8");
  await db.query(sql);
  assert.equal(await open(live), 1);
  assert.equal(await open(dead), 0);
  assert.equal(await open(fine), 0);
  await db.query(sql);
  assert.equal(await open(live), 1);
});

test("033_retry_gave_up_setup: a live workspace's setup run that gave up starts again; expired and healthy ones don't", async (t) => {
  if (!db) return t.skip("no test database");
  const live = await wsOf(await signUp("gaveup1@example.com", { business: "Gave Up Live" }));
  const dead = await wsOf(await signUp("gaveup2@example.com", { business: "Gave Up Dead" }));
  const fine = await wsOf(await signUp("gaveup3@example.com", { business: "Gave Up Fine" }));
  await db.query("update workspaces set plan = 'internal', status = 'active' where id = $1", [live]);
  await db.query("update workspaces set plan = 'trial', status = 'trialing', trial_ends_at = now() - interval '40 days' where id = $1", [dead]);
  await db.query("update workspaces set plan = 'pro', status = 'active' where id = $1", [fine]);
  for (const ws of [live, dead, fine]) {
    await db.query("delete from services where workspace_id = $1", [ws]);
    await db.query("delete from jobs where workspace_id = $1", [ws]);
    await db.query("insert into jobs (kind, workspace_id, payload, attempts, max_attempts, run_at, last_error) values ('provision', $1, '{}', 5, 5, now() - interval '1 hour', 'domain taken')", [ws]);
  }
  for (const ws of [live, dead]) await db.query("insert into services (workspace_id, product, status) values ($1, 'arrowsterr', 'failed')", [ws]);
  await db.query("insert into services (workspace_id, product, status) values ($1, 'arrowsterr', 'ready')", [fine]);
  // Another kind of job that gave up is left alone.
  await db.query("insert into jobs (kind, workspace_id, payload, attempts, max_attempts) values ('scan_website', $1, '{}', 5, 5)", [live]);
  await db.query(readFileSync(new URL("033_retry_gave_up_setup.sql", SQL_DIR), "utf8"));
  const tries = async (ws: string) => (await db!.query("select kind, attempts from jobs where workspace_id = $1 order by id", [ws])).rows.map((r) => `${r.kind}:${r.attempts}`);
  assert.deepEqual(await tries(live), ["provision:0", "scan_website:5"]);
  assert.deepEqual(await tries(dead), ["provision:5"]);
  assert.deepEqual(await tries(fine), ["provision:5"]);
  // It is due now, so the worker picks it up on its next run.
  assert.equal((await db.query("select run_at <= now() due from jobs where workspace_id = $1 and kind = 'provision'", [live])).rows[0].due, true);
});

test("034_remove_orphan_brand: one removal job for the deleted workspace's Capybaroar brand, never twice", async (t) => {
  if (!db) return t.skip("no test database");
  const count = async () =>
    Number((await db!.query("select count(*) from jobs where kind = 'remove_brand' and workspace_id is null and payload ->> 'brand_id' = '3ae8f1bc-7ca4-4be9-b7c4-7b115e3b92d5' and done_at is null")).rows[0].count);
  // Loading every migration ran it once.
  assert.equal(await count(), 1);
  const job = (await db.query("select payload, max_attempts, run_at <= now() due from jobs where kind = 'remove_brand' and payload ->> 'brand_id' = '3ae8f1bc-7ca4-4be9-b7c4-7b115e3b92d5'")).rows[0];
  assert.deepEqual(job.payload, { product: "capybaroar", brand_id: "3ae8f1bc-7ca4-4be9-b7c4-7b115e3b92d5", workspace_id: "0369730c-5f58-4fb1-a05d-af408ac10578" });
  assert.equal(job.max_attempts, 12);
  assert.equal(job.due, true);
  await db.query(readFileSync(new URL("034_remove_orphan_brand.sql", SQL_DIR), "utf8"));
  assert.equal(await count(), 1);
});

// ─────────────── 041: the website keeps growing, and stays safe to host ───────────────

const newSite = (ws: string) => db!.query("insert into sites (workspace_id, name, theme, header, footer) values ($1, 'Lopez Plumbing', '{}', '{}', '{}')", [ws]);

test("site_visits: members read their own counts; only the server adds them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, viewer } = await team("visits");
  const other = await team("visits-other");
  const count = (w: string, n: number) => asService((q) => q("select site_count_visits($1, '2026-12-01', $2)", [w, n]));
  await count(ws, 5);
  await count(ws, 7);
  await count(ws, -3);
  await count(other.ws, 2);
  for (const u of [owner, viewer]) {
    await as(u, async (q) => assert.deepEqual((await q("select workspace_id, views from site_visits")).rows, [{ workspace_id: ws, views: 12 }]));
  }
  await as(other.owner, async (q) => assert.equal((await q("select * from site_visits where workspace_id = $1", [ws])).rowCount, 0));
  for (const sql of [
    "insert into site_visits (workspace_id, day, views) values ($1, '2026-12-02', 1)",
    "update site_visits set views = 999 where workspace_id = $1",
    "delete from site_visits where workspace_id = $1",
    "select site_count_visits($1, '2026-12-02', 1)",
  ]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, [ws]), /permission denied/, sql);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select * from site_visits"), /permission denied/);
  });
});

test("site_reports: server only, and site_report_add holds to the per-sender and per-site limits", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin } = await team("reports");
  const other = await team("reports-other");
  const add = (w: string, who: string, perWho = 3, perSite = 50) =>
    asService(async (q) => (await q("select site_report_add($1, 'lopez.com', 'scam', 'Asks for money', '', $2, $3, $4) ok", [w, who, perWho, perSite])).rows[0].ok as boolean);
  assert.equal(await add(ws, "a"), true);
  assert.equal(await add(ws, "a"), true);
  assert.equal(await add(ws, "a"), true);
  assert.equal(await add(ws, "a"), false, "4th from one sender in an hour");
  assert.equal(await add(other.ws, "a"), false, "the sender limit counts every site");
  assert.equal(await add(ws, "b", 3, 4), true);
  assert.equal(await add(ws, "c", 3, 4), false, "the site had 4 today");
  assert.equal(await add(other.ws, "c", 3, 4), true);
  assert.equal((await db.query("select count(*)::int n from site_reports where workspace_id = $1", [ws])).rows[0].n, 4);
  await assert.rejects(db.query("insert into site_reports (workspace_id, host, reason, who) values ($1, 'x.com', 'bad', 'e')", [ws]), /site_reports_reason_check/);
  for (const u of [owner, admin, null]) {
    for (const sql of [
      "select * from site_reports where workspace_id = $1",
      "insert into site_reports (workspace_id, host, reason, who) values ($1, 'x.com', 'spam', 'me')",
      "update site_reports set status = 'closed' where workspace_id = $1",
      "select site_report_add($1, 'x.com', 'spam', '', '', 'me', 9, 9)",
    ]) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [ws]), /permission denied/, `${u?.email ?? "visitor"}: ${sql}`);
      });
    }
  }
  // Even with table rights back, RLS with no policies still shows nothing.
  await db.query("grant select on site_reports to authenticated");
  try {
    await as(owner, async (q) => assert.equal((await q("select * from site_reports")).rowCount, 0));
  } finally {
    await db.query("revoke select on site_reports from authenticated");
  }
});

test("site_weekly_routine: added once for Theseus, owned by the owner; never again, even after it's deleted", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("weekly");
  const noSite = await team("weekly-none");
  const add = (w: string) =>
    asService(async (q) => (await q("select site_weekly_routine($1, 'Weekly website page', 'Pick a page.', 1, '09:00') ok", [w])).rows[0].ok as boolean);
  assert.equal(await add(noSite.ws), false, "no site");
  await newSite(ws);
  assert.equal(await add(ws), true);
  const rows = (await db.query("select agent, title, days, at_time, created_by, kind from routines where workspace_id = $1", [ws])).rows;
  assert.deepEqual(rows, [{ agent: "seo", title: "Weekly website page", days: [1], at_time: "09:00", created_by: owner.id, kind: "site_weekly" }]);
  assert.equal(await add(ws), false);
  await db.query("delete from routines where workspace_id = $1", [ws]);
  assert.equal(await add(ws), false, "the owner deleted it");
  assert.equal((await db.query("select count(*)::int n from routines where workspace_id = $1", [ws])).rows[0].n, 0);
  // One of each kind a workspace.
  await db.query("insert into routines (workspace_id, agent, title, instruction, kind) values ($1, 'seo', 'A', 'B', 'site_weekly')", [ws]);
  await assert.rejects(db.query("insert into routines (workspace_id, agent, title, instruction, kind) values ($1, 'seo', 'A', 'B', 'site_weekly')", [ws]), /routines_kind_idx/);
  await assert.rejects(db.query("insert into routines (workspace_id, agent, title, instruction, kind) values ($1, 'seo', 'A', 'B', 'other')", [ws]), /routines_kind_check/);
  await as(owner, async (q) => {
    await assert.rejects(q("select site_weekly_routine($1, 'T', 'I', 1, '09:00')", [ws]), /permission denied/);
  });
});

test("staff site takedown, restore and report close: logged, null when nothing matches, and server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin } = await team("takedown");
  const other = await team("takedown-other");
  const staffId = randomUUID();
  const call = (sql: string, args: unknown[]) => asService(async (q) => (await q(sql, args)).rows[0].d);
  const down = (w: string, reason: string) => call("select staff_take_down_site($1, 'vin@morningtelos.com', $2, $3) d", [staffId, w, reason]);
  const restore = (w: string) => call("select staff_restore_site($1, 'vin@morningtelos.com', $2) d", [staffId, w]);
  const close = (w: string, id: number) => call("select staff_close_report($1, 'vin@morningtelos.com', $2, $3) d", [staffId, w, id]);
  const report = async (w: string) => {
    await asService((q) => q("select site_report_add($1, 'lopez.com', 'scam', '', '', $2, 9, 99)", [w, randomUUID()]));
    return Number((await db!.query("select max(id) id from site_reports where workspace_id = $1", [w])).rows[0].id);
  };
  assert.equal(await down(ws, "Scam"), null, "no site");
  await newSite(ws);
  await newSite(other.ws);
  const first = await report(ws);
  const second = await report(ws);
  const theirs = await report(other.ws);

  assert.equal(await close(ws, theirs), null, "another workspace's report");
  assert.deepEqual(await close(ws, first), { report: first, reason: "scam", host: "lopez.com" });
  assert.equal(await close(ws, first), null, "already closed");

  assert.equal(await restore(ws), null, "not down");
  assert.deepEqual(await down(ws, "  Asks for card numbers.  "), { reason: "Asks for card numbers.", reports_closed: 1 });
  assert.equal(await down(ws, "Again"), null, "already down");
  const site = (await db.query("select taken_down_at is not null down, taken_down_reason from sites where workspace_id = $1", [ws])).rows[0];
  assert.deepEqual(site, { down: true, taken_down_reason: "Asks for card numbers." });
  assert.equal((await db.query("select status from site_reports where id = $1", [second])).rows[0].status, "closed");
  assert.equal((await db.query("select status from site_reports where id = $1", [theirs])).rows[0].status, "open");
  // Members see the takedown on their own site.
  await as(owner, async (q) => assert.equal((await q("select taken_down_reason from sites where workspace_id = $1", [ws])).rows[0].taken_down_reason, "Asks for card numbers."));

  assert.deepEqual(await restore(ws), { reason: "Asks for card numbers." });
  assert.deepEqual((await db.query("select taken_down_at, taken_down_reason from sites where workspace_id = $1", [ws])).rows[0], { taken_down_at: null, taken_down_reason: null });
  const log = (await db.query("select action, staff_user_id from staff_actions where workspace_id = $1 order by id", [ws])).rows;
  assert.deepEqual(log.map((r) => r.action), ["close_report", "take_down_site", "restore_site"]);
  assert.ok(log.every((r) => r.staff_user_id === staffId));

  for (const u of [owner, admin, null]) {
    for (const [sql, args] of [
      ["select staff_take_down_site($1, 'x@y.z', $2, 'r')", [staffId, ws]],
      ["select staff_restore_site($1, 'x@y.z', $2)", [staffId, ws]],
      ["select staff_close_report($1, 'x@y.z', $2, 1)", [staffId, ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [...args]), /permission denied/, `${u?.email ?? "visitor"}: ${sql}`);
      });
    }
  }
  // Members can't take their own site down or bring it back.
  await as(owner, async (q) => {
    await assert.rejects(q("update sites set taken_down_at = null where workspace_id = $1", [ws]), /permission denied/);
  });
});

test("site_photos: photos from the old website and their size", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("pho-site");
  await db.query("insert into site_photos (workspace_id, src, alt, width, height, source, bytes, prompt) values ($1, 'https://db.example.com/a/1600.webp', 'A van', 1600, 1200, 'site', 250000, 'https://lopez.com/van.jpg')", [ws]);
  assert.equal((await db.query("select sum(bytes)::int n from site_photos where workspace_id = $1", [ws])).rows[0].n, 250000);
  await assert.rejects(db.query("insert into site_photos (workspace_id, src, alt, width, height, bytes) values ($1, 'https://db.example.com/a/1.webp', 'A', 1, 1, -1)", [ws]), /check constraint/);
});

test("042 lead_searches: server only, and lead_search_take holds each workspace's daily cap", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("lead-search");
  const other = await team("lead-search-other");
  const take = (w: string, day: string, max: number) => asService(async (q) => (await q("select lead_search_take($1, $2, $3) ok", [w, day, max])).rows[0].ok as boolean);
  assert.equal(await take(ws, "2026-12-17", 2), true);
  assert.equal(await take(ws, "2026-12-17", 2), true);
  assert.equal(await take(ws, "2026-12-17", 2), false, "the third search that day");
  assert.equal(await take(ws, "2026-12-18", 2), true, "a new day starts again");
  assert.equal(await take(other.ws, "2026-12-17", 2), true, "each workspace has its own count");
  assert.equal(await take(ws, "2026-12-19", 0), false, "an ended plan can't search");
  assert.equal((await db.query("select searches from lead_searches where workspace_id = $1 and day = '2026-12-17'", [ws])).rows[0].searches, 2);
  for (const sql of ["select * from lead_searches", "insert into lead_searches (workspace_id, day) values ($1, '2026-12-20')", "select lead_search_take($1, '2026-12-20', 9)"]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [ws] : []), /permission denied/, sql);
    });
  }
});

// ─────────────── 048: meeting notes ───────────────

test("048 meetings: members read their own workspace's notes, editors delete them, nobody writes from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("mtg");
  const other = await team("mtg-other");
  const mine = (await db.query("insert into meetings (workspace_id, title, source, external_id, summary, todos) values ($1, 'Pricing call', 'zoom', 'u1', 'Bo wants prices.', '[{\"text\":\"Send prices\",\"who\":\"Ana\",\"due\":null}]') returning id", [ws])).rows[0].id as string;
  const theirs = (await db.query("insert into meetings (workspace_id, title, source) values ($1, 'Their call', 'upload') returning id", [other.ws])).rows[0].id as string;
  for (const u of [owner, admin, editor, viewer]) {
    await as(u, async (q) => {
      assert.deepEqual((await q("select id, title from meetings")).rows, [{ id: mine, title: "Pricing call" }], u.email);
    });
  }
  await as(other.viewer, async (q) => {
    assert.deepEqual((await q("select id from meetings")).rows, [{ id: theirs }]);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select id from meetings"), /permission denied/);
  });
  // Only the server writes notes.
  for (const u of [owner, editor]) {
    for (const [sql, arg] of [
      ["insert into meetings (workspace_id, title, source) values ($1, 'Mine', 'upload')", ws],
      ["update meetings set summary = 'x' where id = $1", mine],
    ]) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [arg]), /permission denied/, sql);
      });
    }
  }
  // A viewer can't delete; an editor can't delete another workspace's; an editor deletes their own.
  await as(viewer, async (q) => {
    assert.equal((await q("delete from meetings where id = $1", [mine])).rowCount, 0);
  });
  await as(editor, async (q) => {
    assert.equal((await q("delete from meetings where id = $1", [theirs])).rowCount, 0);
    assert.equal((await q("delete from meetings where id = $1", [mine])).rowCount, 1);
  });
  // The same transcript is saved once per workspace.
  await db.query("insert into meetings (workspace_id, title, source, external_id) values ($1, 'A', 'meet', 'conferenceRecords/x')", [ws]);
  await assert.rejects(db.query("insert into meetings (workspace_id, title, source, external_id) values ($1, 'B', 'meet', 'conferenceRecords/x')", [ws]), /duplicate key/);
  await db.query("insert into meetings (workspace_id, title, source, external_id) values ($1, 'B', 'meet', 'conferenceRecords/x')", [other.ws]);
  await assert.rejects(db.query("insert into meetings (workspace_id, title, source) values ($1, 'X', 'bot')", [ws]), /check constraint/);
  await assert.rejects(db.query("insert into meetings (workspace_id, title, source, notes) values ($1, 'X', 'upload', $2)", [ws, "x".repeat(8001)]), /check constraint/);
});

test("048 meeting_checks and meeting_note_counts: server only; meeting_notes_take holds each workspace's monthly cap", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("mtg-cap");
  const other = await team("mtg-cap-other");
  const take = (w: string, month: string, max: number) => asService(async (q) => (await q("select meeting_notes_take($1, $2, $3) ok", [w, month, max])).rows[0].ok as boolean);
  assert.equal(await take(ws, "2026-12-01", 2), true);
  assert.equal(await take(ws, "2026-12-01", 2), true);
  assert.equal(await take(ws, "2026-12-01", 2), false, "the third note that month");
  assert.equal(await take(ws, "2027-01-01", 2), true, "a new month starts again");
  assert.equal(await take(other.ws, "2026-12-01", 2), true, "each workspace has its own count");
  assert.equal(await take(ws, "2027-02-01", 0), false, "an ended plan can't write notes");
  assert.equal((await db.query("select notes from meeting_note_counts where workspace_id = $1 and month = '2026-12-01'", [ws])).rows[0].notes, 2);
  await asService(async (q) => {
    await q("insert into meeting_checks (workspace_id, source, external_id, attempts) values ($1, 'zoom', 'u1', 1)", [ws]);
  });
  for (const sql of [
    "select * from meeting_checks",
    "insert into meeting_checks (workspace_id, source, external_id) values ($1, 'zoom', 'u2')",
    "select * from meeting_note_counts",
    "update meeting_note_counts set notes = 0 where workspace_id = $1",
    "select meeting_notes_take($1, '2026-12-01', 99)",
    "select queue_meeting_checks()",
  ]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [ws] : []), /permission denied/, sql);
    });
  }
});

test("048 queue_meeting_checks: one meeting_sync job per workspace with Meet or Zoom connected, each half hour, once", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("mtg-q");
  const none = await team("mtg-q-none");
  const ended = await team("mtg-q-ended");
  await db.query("insert into app_connections (workspace_id, toolkit, composio_account, connected_by) values ($1, 'zoom', 'ca_z1', $2), ($1, 'googlemeet', 'ca_m1', $2)", [ws, owner.id]);
  await db.query("insert into app_connections (workspace_id, toolkit, composio_account, connected_by) values ($1, 'gmail', 'ca_g1', $2)", [none.ws, none.owner.id]);
  await db.query("insert into app_connections (workspace_id, toolkit, composio_account, connected_by) values ($1, 'zoom', 'ca_z2', $2)", [ended.ws, ended.owner.id]);
  await db.query("update workspaces set plan = 'trial', status = 'trialing', trial_ends_at = now() - interval '1 day' where id = $1", [ended.ws]);
  const queue = (at: string) => asService(async (q) => (await q("select queue_meeting_checks($1::timestamptz) n", [at])).rows[0].n as number);
  const jobs = async (w: string) => (await db!.query("select payload, max_attempts from jobs where kind = 'meeting_sync' and workspace_id = $1 order by id", [w])).rows;
  await Promise.all([queue("2026-12-18T15:05:00Z"), queue("2026-12-18T15:20:00Z")]);
  assert.deepEqual(await jobs(ws), [{ payload: { slot: "2026-12-18T15:00" }, max_attempts: 1 }]);
  await queue("2026-12-18T15:40:00Z");
  assert.deepEqual((await jobs(ws)).map((j) => j.payload.slot), ["2026-12-18T15:00", "2026-12-18T15:30"]);
  assert.deepEqual(await jobs(none.ws), [], "no meeting app");
  assert.deepEqual(await jobs(ended.ws), [], "the plan ended");
  // A connection that needs signing in again is skipped.
  await db.query("update app_connections set status = 'reconnect' where workspace_id = $1", [ws]);
  await queue("2026-12-18T16:10:00Z");
  assert.equal((await jobs(ws)).length, 2);
});

// ─────────────── 049: texting the team ───────────────

const PHONE_A = "+14155550123";
const PHONE_B = "+14155550124";
const PHONE_C = "+14155550150";
const PHONE_D = "+14155550151";
const hashOf = (c: string) => c.repeat(64).slice(0, 64);

test("049 sms_phones: a member reads only their own row; nobody writes it from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("sms-own");
  const other = await team("sms-own-other");
  await db.query("insert into sms_phones (user_id, workspace_id, phone) values ($1, $2, $3), ($4, $2, $5)", [owner.id, ws, PHONE_A, editor.id, PHONE_B]);
  await db.query("insert into sms_phones (user_id, workspace_id, phone) values ($1, $2, '+14155550125')", [other.owner.id, other.ws]);
  await as(owner, async (q) => {
    assert.deepEqual((await q("select user_id, phone from sms_phones")).rows, [{ user_id: owner.id, phone: PHONE_A }]);
  });
  await as(editor, async (q) => {
    assert.deepEqual((await q("select phone from sms_phones")).rows, [{ phone: PHONE_B }], "not the owner's number");
  });
  await as(viewer, async (q) => {
    assert.equal((await q("select * from sms_phones")).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from sms_phones"), /permission denied/);
  });
  for (const sql of [
    "update sms_phones set alert_approvals = true where user_id = $1",
    "delete from sms_phones where user_id = $1",
    "insert into sms_phones (user_id, workspace_id, phone) values ($1, (select workspace_id from workspace_members where user_id = $1 limit 1), '+14155550199')",
  ]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, [owner.id]), /permission denied/, sql);
    });
  }
  // One member per number; only E.164 numbers.
  await assert.rejects(db.query("insert into sms_phones (user_id, workspace_id, phone) values ($1, $2, $3)", [viewer.id, ws, PHONE_A]), /duplicate key/);
  await assert.rejects(db.query("insert into sms_phones (user_id, workspace_id, phone) values ($1, $2, '4155550123')", [viewer.id, ws]), /check constraint/);
});

test("049 sms codes: editors start one; 10 minutes, limited tries, a number linked once; codes per hour and day are capped", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("sms-code");
  const other = await team("sms-code-other");
  const start = (u: string, w: string, phone: string, h: string, perHour = 5, perDay = 5) =>
    asService(async (q) => (await q("select sms_code_start($1, $2, $3, $4, 'America/New_York', 10, $5, $6) r", [u, w, phone, h, perHour, perDay])).rows[0].r as string);
  const check = (u: string, h: string, tries = 3) => asService(async (q) => (await q("select sms_code_check($1, $2, $3) r", [u, h, tries])).rows[0].r as string);

  assert.equal(await start(viewer.id, ws, PHONE_C, hashOf("a")), "not_member", "viewers can't text the team");
  assert.equal(await start(owner.id, other.ws, PHONE_C, hashOf("a")), "not_member", "not their workspace");
  assert.equal(await start(owner.id, ws, PHONE_C, hashOf("a")), "ok");
  assert.equal(await check(owner.id, hashOf("b")), "wrong");
  assert.equal(await check(owner.id, hashOf("c")), "wrong");
  assert.equal(await check(owner.id, hashOf("d")), "locked", "the third wrong try locks it");
  assert.equal(await check(owner.id, hashOf("a")), "locked", "even the right code, once locked");
  assert.equal(await start(owner.id, ws, PHONE_C, hashOf("e")), "ok", "a new code starts over");
  assert.equal(await check(owner.id, hashOf("e")), "ok");
  const row = (await db.query("select workspace_id, phone, time_zone, alert_approvals, welcomed_at from sms_phones where user_id = $1", [owner.id])).rows[0];
  assert.deepEqual(row, { workspace_id: ws, phone: PHONE_C, time_zone: "America/New_York", alert_approvals: false, welcomed_at: null });
  assert.equal((await db.query("select count(*)::int n from sms_codes where user_id = $1", [owner.id])).rows[0].n, 0, "the code is gone once used");
  assert.equal(await check(owner.id, hashOf("e")), "missing");

  // Someone else's number.
  assert.equal(await start(editor.id, ws, PHONE_C, hashOf("f")), "taken");
  // Expired.
  assert.equal(await start(editor.id, ws, PHONE_D, hashOf("1")), "ok");
  await db.query("update sms_codes set expires_at = now() - interval '1 second' where user_id = $1", [editor.id]);
  assert.equal(await check(editor.id, hashOf("1")), "expired");
  // Per member an hour, and per number a day.
  assert.equal(await start(editor.id, ws, PHONE_D, hashOf("2"), 1), "too_many", "a code this hour already, with a limit of one");
  assert.equal(await start(other.owner.id, other.ws, PHONE_D, hashOf("3"), TWO_CODES, 1), "too_many", "this number had one today, with a limit of one");
  // A stopped number gets no code.
  await asService(async (q) => {
    await q("select sms_stop($1)", ["+14155550126"]);
  });
  assert.equal(await start(other.owner.id, other.ws, "+14155550126", hashOf("4")), "stopped");
  // Two at once: only one links the number.
  const a = await team("sms-race-a");
  const b = await team("sms-race-b");
  assert.equal(await start(a.owner.id, a.ws, "+14155550127", hashOf("5")), "ok");
  assert.equal(await start(b.owner.id, b.ws, "+14155550127", hashOf("6")), "ok");
  assert.equal(await check(a.owner.id, hashOf("5")), "ok");
  assert.equal(await check(b.owner.id, hashOf("6")), "taken");
});

const TWO_CODES = 2;

test("049 sms server tables and functions: members and visitors can't read, write or call them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("sms-server");
  for (const sql of [
    "select * from sms_codes",
    "select * from sms_code_sends",
    "select * from sms_stops",
    "insert into sms_stops (phone) values ('+14155550123')",
    "select * from sms_inbound",
    "select * from sms_drops",
    "select * from sms_usage",
    "select sms_code_start($1, $1, '+14155550123', 'x', 'UTC', 10, 5, 5)",
    "select sms_code_check($1, 'x', 5)",
    "select sms_stop('+14155550123')",
    "select sms_start('+14155550123')",
    "select queue_sms('SM0123456789abcdef0123456789abcdef', $1, $1, 'hi')",
    "select count_sms_drop('x')",
    "select sms_take($1, $1, '2026-12-18', 1, 9, 9)",
    "select sms_claim_approvals_alert($1, '1 hour')",
    "select queue_sms_alerts()",
  ]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, sql.includes("$1") ? [sql.includes("sms_take") || sql.includes("queue_sms(") ? ws : owner.id] : []), /permission denied/, sql);
    });
  }
});

test("049 queue_sms once per text; count_sms_drop per day and reason; STOP and START", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("sms-queue");
  const sid = "SM0123456789abcdef0123456789abcd01";
  const queue = () => asService(async (q) => (await q("select queue_sms($1, $2, $3, 'How many leads?') ok", [sid, ws, owner.id])).rows[0].ok as boolean);
  assert.equal(await queue(), true);
  assert.equal(await queue(), false, "sent twice");
  const jobs = (await db.query("select payload, max_attempts from jobs where kind = 'sms_in' and workspace_id = $1", [ws])).rows;
  assert.deepEqual(jobs, [{ payload: { message_sid: sid, user_id: owner.id, body: "How many leads?" }, max_attempts: 3 }]);
  await assert.rejects(asService(async (q) => q("select queue_sms('../x', $1, $2, 'x')", [ws, owner.id])), /check constraint/);
  await asService(async (q) => {
    await q("select count_sms_drop('unknown_number')");
    await q("select count_sms_drop('unknown_number')");
  });
  assert.ok((await db.query("select count from sms_drops where reason = 'unknown_number'")).rows[0].count >= TWO_CODES);
  await asService(async (q) => {
    await q("select sms_stop('+14155550130')");
    await q("select sms_stop('+14155550130')");
  });
  assert.equal((await db.query("select count(*)::int n from sms_stops where phone = '+14155550130'")).rows[0].n, 1);
  await asService(async (q) => {
    await q("select sms_start('+14155550130')");
  });
  assert.equal((await db.query("select count(*)::int n from sms_stops where phone = '+14155550130'")).rows[0].n, 0);
});

test("050 queue_sms takes Telnyx's message ids (UUIDs), once each, and still refuses anything else", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("sms-telnyx");
  const id = "84cca175-9755-4859-b67f-4730d7f58aa3";
  const queue = (sid: string) => asService(async (q) => (await q("select queue_sms($1, $2, $3, 'Hi') ok", [sid, ws, owner.id])).rows[0].ok as boolean);
  assert.equal(await queue(id), true);
  assert.equal(await queue(id), false, "Telnyx sent it twice");
  for (const bad of ["84CCA175-9755-4859-B67F-4730D7F58AA3", "84cca175", "../x"]) {
    await assert.rejects(queue(bad), /check constraint/, bad);
  }
});

test("049 sms_take: each member's and each workspace's daily cap holds; a new day starts again", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("sms-cap");
  const other = await team("sms-cap-other");
  const take = (w: string, u: string, day: string, units: number, memberMax: number, wsMax: number) =>
    asService(async (q) => (await q("select sms_take($1, $2, $3, $4, $5, $6) ok", [w, u, day, units, memberMax, wsMax])).rows[0].ok as boolean);
  assert.equal(await take(ws, owner.id, "2026-12-18", 2, 3, 4), true);
  assert.equal(await take(ws, owner.id, "2026-12-18", 2, 3, 4), false, "the member would pass 3");
  assert.equal(await take(ws, owner.id, "2026-12-18", 1, 3, 4), true);
  assert.equal(await take(ws, editor.id, "2026-12-18", 1, 3, 4), true);
  assert.equal(await take(ws, editor.id, "2026-12-18", 1, 3, 4), false, "the workspace would pass 4");
  assert.equal(await take(other.ws, other.owner.id, "2026-12-18", 2, 3, 4), true, "each workspace has its own count");
  assert.equal(await take(ws, owner.id, "2026-12-19", 3, 3, 4), true, "a new day starts again");
  assert.equal(await take(ws, editor.id, "2026-12-20", 1, 3, 0), false, "an ended plan can't text");
  assert.equal(await take(ws, editor.id, "2026-12-20", 0, 3, 4), false, "nothing to count");
});

test("049 alerts: the hourly approvals text is claimed once; queue_sms_alerts makes one job per 5 minutes while an alert is on", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("sms-alert");
  await db.query("delete from jobs where kind = 'sms_alerts'");
  await db.query("update sms_phones set alert_approvals = false, alert_notes = false, alert_morning = false");
  await db.query("insert into sms_phones (user_id, workspace_id, phone) values ($1, $2, '+14155550140')", [owner.id, ws]);
  const claim = () => asService(async (q) => (await q("select sms_claim_approvals_alert($1, '1 hour') ok", [owner.id])).rows[0].ok as boolean);
  assert.equal(await claim(), true);
  assert.equal(await claim(), false, "one an hour");
  await db.query("update sms_phones set approvals_texted_at = now() - interval '61 minutes' where user_id = $1", [owner.id]);
  assert.equal(await claim(), true);
  const queue = (at: string) => asService(async (q) => (await q("select queue_sms_alerts($1::timestamptz) n", [at])).rows[0].n as number);
  assert.equal(await queue("2026-12-18T15:01:00Z"), 0, "no alerts on");
  await db.query("update sms_phones set alert_notes = true where user_id = $1", [owner.id]);
  await Promise.all([queue("2026-12-18T15:01:00Z"), queue("2026-12-18T15:04:00Z")]);
  await queue("2026-12-18T15:05:00Z");
  const slots = (await db.query("select payload ->> 'slot' s from jobs where kind = 'sms_alerts' order by id")).rows.map((r) => r.s);
  assert.deepEqual(slots, ["2026-12-18T15:00", "2026-12-18T15:05"]);
});

// ─────────────── 051: messaging the team on Telegram ───────────────

const TG_CHAT_A = 5_550_101;
const TG_CHAT_B = 5_550_102;
const TG_CHAT_C = 5_550_103;
const TG_UPDATE = 9_000_001;

test("051 telegram_chats: a member reads only their own row, only while in the workspace; nobody writes it from the browser", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("tg-own");
  const other = await team("tg-own-other");
  await db.query("insert into telegram_chats (user_id, workspace_id, chat_id) values ($1, $2, $3), ($4, $2, $5)", [owner.id, ws, TG_CHAT_A, editor.id, TG_CHAT_B]);
  await db.query("insert into telegram_chats (user_id, workspace_id, chat_id) values ($1, $2, $3)", [other.owner.id, other.ws, TG_CHAT_C]);
  await as(owner, async (q) => {
    assert.deepEqual((await q("select user_id, chat_id::int c from telegram_chats")).rows, [{ user_id: owner.id, c: TG_CHAT_A }]);
  });
  await as(editor, async (q) => {
    assert.deepEqual((await q("select chat_id::int c from telegram_chats")).rows, [{ c: TG_CHAT_B }], "not the owner's chat");
  });
  await as(viewer, async (q) => {
    assert.equal((await q("select * from telegram_chats")).rowCount, 0);
  });
  await as(other.owner, async (q) => {
    assert.deepEqual((await q("select workspace_id from telegram_chats")).rows, [{ workspace_id: other.ws }], "another customer sees only their own");
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from telegram_chats"), /permission denied/);
  });
  for (const sql of [
    "update telegram_chats set alert_approvals = true where user_id = $1",
    "delete from telegram_chats where user_id = $1",
    "insert into telegram_chats (user_id, workspace_id, chat_id) values ($1, (select workspace_id from workspace_members where user_id = $1 limit 1), 1)",
  ]) {
    await as(owner, async (q) => {
      await assert.rejects(q(sql, [owner.id]), /permission denied/, sql);
    });
  }
  // The editor left the workspace: their row no longer shows.
  await db.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, editor.id]);
  await as(editor, async (q) => {
    assert.equal((await q("select * from telegram_chats")).rowCount, 0);
  });
  // One member per chat; only the three choices for where alerts go.
  await assert.rejects(db.query("insert into telegram_chats (user_id, workspace_id, chat_id) values ($1, $2, $3)", [viewer.id, ws, TG_CHAT_A]), /duplicate key/);
  await assert.rejects(db.query("insert into telegram_chats (user_id, workspace_id, chat_id, alerts_via) values ($1, $2, 7, 'fax')", [viewer.id, ws]), /check constraint/);
});

test("051 telegram link codes: editors start one; it links once, expires, and moves a chat from another member", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("tg-code");
  const other = await team("tg-code-other");
  const start = (u: string, w: string, h: string, minutes = LINK_TTL) =>
    asService(async (q) => (await q("select telegram_code_start($1, $2, $3, 'America/New_York', $4) r", [u, w, h, minutes])).rows[0].r as string);
  const link = (h: string, chat: number, username: string | null = "ana_b") =>
    asService(async (q) => (await q("select telegram_link($1, $2, $3) r", [h, chat, username])).rows[0].r as { status: string; user_id?: string; workspace_id?: string });

  assert.equal(await start(viewer.id, ws, hashOf("a")), "not_member", "viewers can't message the team");
  assert.equal(await start(owner.id, other.ws, hashOf("a")), "not_member", "not their workspace");
  assert.equal(await start(owner.id, ws, hashOf("a")), "ok");
  assert.equal(await start(owner.id, ws, hashOf("b")), "ok", "a new code replaces the old one");
  assert.equal((await link(hashOf("a"), TG_CHAT_A)).status, "missing", "the old code is gone");
  assert.deepEqual(await link(hashOf("b"), TG_CHAT_A), { status: "ok", user_id: owner.id, workspace_id: ws });
  const row = (await db.query("select workspace_id, chat_id::int c, username, time_zone, alerts_via, alert_approvals from telegram_chats where user_id = $1", [owner.id])).rows[0];
  assert.deepEqual(row, { workspace_id: ws, c: TG_CHAT_A, username: "ana_b", time_zone: "America/New_York", alerts_via: "both", alert_approvals: false });
  assert.equal((await link(hashOf("b"), TG_CHAT_B)).status, "missing", "single use");

  // Expired.
  assert.equal(await start(editor.id, ws, hashOf("c")), "ok");
  await db.query("update telegram_link_codes set expires_at = now() - interval '1 second' where user_id = $1", [editor.id]);
  assert.equal((await link(hashOf("c"), TG_CHAT_B)).status, "expired");
  assert.equal((await db.query("select count(*)::int n from telegram_link_codes where user_id = $1", [editor.id])).rows[0].n, 0, "an expired code is used up too");
  // Lost editor access before tapping Start.
  assert.equal(await start(editor.id, ws, hashOf("d")), "ok");
  await db.query("update workspace_members set role = 'viewer' where workspace_id = $1 and user_id = $2", [ws, editor.id]);
  assert.equal((await link(hashOf("d"), TG_CHAT_B)).status, "not_member");
  // The same Telegram chat linked by another member moves to them; the first member is unlinked.
  assert.equal(await start(other.owner.id, other.ws, hashOf("e")), "ok");
  assert.equal((await link(hashOf("e"), TG_CHAT_A)).status, "ok");
  const owners = (await db.query("select user_id from telegram_chats where chat_id = $1", [TG_CHAT_A])).rows;
  assert.deepEqual(owners, [{ user_id: other.owner.id }]);
});

const LINK_TTL = 15;

test("051 telegram server tables and functions: members and visitors can't read, write or call them", async (t) => {
  if (!db) return t.skip("no test database");
  const { owner } = await team("tg-server");
  for (const sql of [
    "select * from telegram_link_codes",
    "select * from telegram_updates",
    "insert into telegram_updates (update_id) values (1)",
    "select telegram_code_start($1, $1, 'x', 'UTC', 15)",
    "select telegram_link('x', 1, null)",
    "select telegram_seen(1)",
    "select queue_telegram(1, $1, $1, 1, 'hi')",
    "select telegram_claim_approvals_alert($1, '1 hour')",
    "select queue_telegram_alerts()",
  ]) {
    for (const who of [owner, null]) {
      await as(who, async (q) => {
        await assert.rejects(q(sql, sql.includes("$1") ? [owner.id] : []), /permission denied/, sql);
      });
    }
  }
});

test("051 queue_telegram and telegram_seen: each update once; alerts claimed once an hour; one alerts job per 5 minutes", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("tg-queue");
  const queue = () => asService(async (q) => (await q("select queue_telegram($1, $2, $3, $4, 'How many leads?') ok", [TG_UPDATE, ws, owner.id, TG_CHAT_A])).rows[0].ok as boolean);
  assert.equal(await queue(), true);
  assert.equal(await queue(), false, "Telegram sent it twice");
  const jobs = (await db.query("select payload, max_attempts from jobs where kind = 'telegram_in' and workspace_id = $1", [ws])).rows;
  assert.deepEqual(jobs, [{ payload: { update_id: TG_UPDATE, user_id: owner.id, chat_id: TG_CHAT_A, body: "How many leads?" }, max_attempts: 3 }]);
  const seen = (id: number) => asService(async (q) => (await q("select telegram_seen($1) ok", [id])).rows[0].ok as boolean);
  assert.equal(await seen(TG_UPDATE), false, "already queued");
  assert.equal(await seen(TG_UPDATE + 1), true);
  assert.equal(await seen(TG_UPDATE + 1), false);

  await db.query("delete from jobs where kind = 'telegram_alerts'");
  await db.query("update telegram_chats set alert_approvals = false, alert_notes = false, alert_morning = false");
  await db.query("insert into telegram_chats (user_id, workspace_id, chat_id) values ($1, $2, $3)", [owner.id, ws, TG_CHAT_A + TG_UPDATE]);
  const claim = () => asService(async (q) => (await q("select telegram_claim_approvals_alert($1, '1 hour') ok", [owner.id])).rows[0].ok as boolean);
  assert.equal(await claim(), true);
  assert.equal(await claim(), false, "one an hour");
  const tick = (at: string) => asService(async (q) => (await q("select queue_telegram_alerts($1::timestamptz) n", [at])).rows[0].n as number);
  assert.equal(await tick("2026-12-18T15:01:00Z"), 0, "no alerts on");
  await db.query("update telegram_chats set alert_notes = true, alerts_via = 'sms' where user_id = $1", [owner.id]);
  assert.equal(await tick("2026-12-18T15:01:00Z"), 0, "alerts go by text only");
  await db.query("update telegram_chats set alerts_via = 'telegram' where user_id = $1", [owner.id]);
  await Promise.all([tick("2026-12-18T15:01:00Z"), tick("2026-12-18T15:04:00Z")]);
  await tick("2026-12-18T15:05:00Z");
  const slots = (await db.query("select payload ->> 'slot' s from jobs where kind = 'telegram_alerts' order by id")).rows.map((r) => r.s);
  assert.deepEqual(slots, ["2026-12-18T15:00", "2026-12-18T15:05"]);
});

// ─────────────── 052 the MCP server's OAuth tables ───────────────

const MCP_CLIENT = "mtc_abcdefghijklmnopqrstuvwx";
const MCP_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("052 oauth tables are server only: members and visitors can't read, write or count them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("mcp-server");
  await asService(async (q) => {
    await q("insert into oauth_clients (id, name, redirect_uris) values ($1, 'Claude', array['https://claude.ai/cb'])", [MCP_CLIENT]);
    await q("insert into oauth_codes (hash, client_id, redirect_uri, code_challenge, workspace_id, user_id, expires_at) values ($1, $2, 'https://claude.ai/cb', $3, $4, $5, now() + interval '10 minutes')", [hashOf("a"), MCP_CLIENT, MCP_CHALLENGE, ws, owner.id]);
    await q("insert into oauth_tokens (workspace_id, user_id, client_id, client_name, access_hash, refresh_hash, expires_at, refresh_expires_at) values ($1, $2, $3, 'Claude', $4, $5, now() + interval '1 hour', now() + interval '30 days')", [ws, owner.id, MCP_CLIENT, hashOf("b"), hashOf("c")]);
  });
  const reads = ["select * from oauth_clients", "select * from oauth_codes", "select * from oauth_tokens"];
  const writes = [
    "update oauth_tokens set revoked_at = now()",
    "delete from oauth_tokens",
    "insert into oauth_clients (id, name, redirect_uris) values ('mtc_zzzzzzzzzzzzzzzzzzzzzzzz', 'x', array['https://x.test'])",
    "update oauth_codes set used_at = null",
  ];
  for (const who of [owner, editor, null]) {
    for (const sql of [...reads, ...writes]) {
      await as(who, async (q) => {
        await assert.rejects(q(sql), /permission denied/, sql);
      });
    }
  }
  const n = (await db.query("select count(*)::int n from oauth_tokens where workspace_id = $1", [ws])).rows[0].n;
  assert.equal(n, 1, "the server still has the row");
});

test("052 oauth rows: hashes only, one app per id, a token's chat must be in its own workspace, and they go with the workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("mcp-rows");
  const other = await team("mcp-rows-other");
  const client = "mtc_rowsrowsrowsrowsrowsrows";
  await db.query("insert into oauth_clients (id, name, redirect_uris) values ($1, 'Claude', array['https://claude.ai/cb'])", [client]);
  await assert.rejects(db.query("insert into oauth_clients (id, name, redirect_uris) values ($1, 'Again', array['https://claude.ai/cb'])", [client]), /duplicate key/);
  await assert.rejects(db.query("insert into oauth_clients (id, name, redirect_uris) values ('bad id', 'x', array['https://x.test'])"), /check constraint/);
  await assert.rejects(db.query("insert into oauth_clients (id, name, redirect_uris) values ('mtc_nourisnourisnourisnouris', 'x', array[]::text[])"), /check constraint/);
  const token = (access: string, threadWs: string | null, thread: string | null) =>
    db!.query(
      "insert into oauth_tokens (workspace_id, user_id, client_id, client_name, access_hash, expires_at, refresh_expires_at, thread_id) values ($1, $2, $3, 'Claude', $4, now(), now(), $5) returning id",
      [threadWs ?? ws, owner.id, client, access, thread],
    );
  await assert.rejects(token("mta_plain_token_not_a_hash", null, null), /check constraint/, "the token itself is never stored");
  const theirThread = randomUUID();
  await db.query("insert into threads (id, workspace_id, title) values ($1, $2, 'Theirs')", [theirThread, other.ws]);
  await assert.rejects(token(hashOf("d"), ws, theirThread), /foreign key/, "a chat from another workspace");
  const mine = randomUUID();
  await db.query("insert into threads (id, workspace_id, title) values ($1, $2, 'Mine')", [mine, ws]);
  const id = (await token(hashOf("e"), ws, mine)).rows[0].id;
  await assert.rejects(token(hashOf("e"), ws, null), /duplicate key/, "one row per access token");
  // Deleting the chat keeps the connection; deleting the workspace removes it.
  await db.query("delete from threads where id = $1", [mine]);
  assert.equal((await db.query("select thread_id, workspace_id from oauth_tokens where id = $1", [id])).rows[0].thread_id, null);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from oauth_tokens where id = $1", [id])).rows[0].n, 0);
});

// ─────────────── chat names, pins and a chat's AI use (054_chat_threads.sql) ───────────────

test("chat names: a person's rename marks the name as theirs; the server's smart name doesn't; people can't set the marks", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("chat-names");
  const id = await chatIn(ws, owner);
  const marks = async () => (await db!.query("select title, title_set_by_user, title_smart_at is not null smart from threads where id = $1", [id])).rows[0];
  assert.deepEqual(await marks(), { title: "Plan my week", title_set_by_user: false, smart: false });
  // The server names it.
  await asServer((q) => q("update threads set title = 'Weekly plan', title_smart_at = now() where id = $1", [id]), true);
  assert.deepEqual(await marks(), { title: "Weekly plan", title_set_by_user: false, smart: true });
  // A person renames it.
  await asCommit(editor, (q) => q("update threads set title = 'My week' where id = $1", [id]));
  assert.deepEqual(await marks(), { title: "My week", title_set_by_user: true, smart: true });
  // The marks aren't theirs to change.
  await as(editor, async (q) => {
    await assert.rejects(q("update threads set title_set_by_user = false where id = $1", [id]), /permission denied/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("update threads set title_smart_at = null where id = $1", [id]), /permission denied/);
  });
  // The server's guarded update leaves a renamed chat alone.
  const r = await asServer((q) => q("update threads set title = 'Smart' where id = $1 and title_set_by_user = false", [id]));
  assert.equal(r.rowCount, 0);
});

test("thread pins: each member pins chats in their own workspace and sees only their own pins", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor, viewer } = await team("chat-pins");
  const other = await team("chat-pins-other");
  const id = await chatIn(ws, owner);
  const theirs = await chatIn(other.ws, other.owner);
  for (const u of [owner, viewer]) {
    await asCommit(u, (q) => q("insert into thread_pins (user_id, thread_id, workspace_id) values ($1, $2, $3)", [u.id, id, ws]));
  }
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select user_id from thread_pins")).rows, [{ user_id: viewer.id }]);
  });
  await as(editor, async (q) => {
    assert.equal((await q("select * from thread_pins")).rowCount, 0);
    // Not for someone else, and not another workspace's chat.
    await assert.rejects(q("insert into thread_pins (user_id, thread_id, workspace_id) values ($1, $2, $3)", [viewer.id, id, ws]), /row-level security/);
  });
  await as(editor, async (q) => {
    await assert.rejects(q("insert into thread_pins (user_id, thread_id, workspace_id) values ($1, $2, $3)", [editor.id, theirs, other.ws]), /row-level security/);
  });
  await as(editor, async (q) => {
    // A chat id with the wrong workspace doesn't fit the key.
    await assert.rejects(q("insert into thread_pins (user_id, thread_id, workspace_id) values ($1, $2, $3)", [editor.id, theirs, ws]), /foreign key|row-level security/);
  });
  await as(editor, async (q) => {
    assert.equal((await q("delete from thread_pins where thread_id = $1", [id])).rowCount, 0, "can't unpin someone else's");
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select * from thread_pins")).rowCount, 0);
  });
  await as(null, async (q) => {
    await assert.rejects(q("select * from thread_pins"), /permission denied/);
  });
  await as(viewer, async (q) => {
    assert.equal((await q("delete from thread_pins where thread_id = $1", [id])).rowCount, 1);
  });
  // Deleting the chat removes the pins.
  await db.query("delete from threads where id = $1", [id]);
  assert.equal((await db.query("select count(*)::int n from thread_pins where thread_id = $1", [id])).rows[0].n, 0);
});

test("ai_thread_usage sums one chat's AI use by teammate, for the server only", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, viewer } = await team("chat-usage");
  const id = await chatIn(ws, owner);
  const other = await chatIn(ws, owner);
  await asServer(async (q) => {
    const since = new Date(Date.now() - 864e5).toISOString();
    for (const [thread, agent, cost] of [
      [id, "chief", 0.05],
      [id, "chief", 0.01],
      [id, null, 0.0004],
      [other, "seo", 1],
    ] as const) {
      await q("select ai_record_usage($1::jsonb, $2, 100)", [usageRow(ws, cost, { thread_id: thread, agent }), since]);
    }
  }, true);
  const rows = (await asServer((q) => q("select agent, usd from ai_thread_usage($1, $2) order by agent nulls last", [ws, id]))).rows;
  assert.deepEqual(rows.map((r) => [r.agent, Number(r.usd)]), [
    ["chief", 0.06],
    [null, 0.0004],
  ]);
  assert.equal((await asServer((q) => q("select * from ai_thread_usage($1, $2)", [randomUUID(), id]))).rowCount, 0, "another workspace's id finds nothing");
  for (const u of [owner, viewer, null]) {
    await as(u, async (q) => {
      await assert.rejects(q("select * from ai_thread_usage($1, $2)", [ws, id]), /permission denied for function ai_thread_usage/);
    });
  }
});

// ─────────────── Archon's automations (056_automations.sql) ───────────────

const AP_SEALED = "v2.t1.aXY=.dGFn.Ym9keQ==";

test("automation_accounts: server only; no member, other workspace or visitor reads or writes it; the server does", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("ap-rls");
  const other = await team("ap-other");
  await asService(async (q) => {
    await q("insert into automation_accounts (workspace_id, sealed_login, ap_user_id, ap_project_id) values ($1, $2, 'user_aaaaaaaa', 'proj_aaaaaaaa')", [ws, AP_SEALED]);
    await q("insert into automation_accounts (workspace_id, sealed_login, ap_user_id, ap_project_id) values ($1, $2, 'user_bbbbbbbb', 'proj_bbbbbbbb')", [other.ws, AP_SEALED]);
  });
  for (const u of [owner, admin, editor, viewer, other.owner, null]) {
    for (const [sql, args] of [
      ["select * from automation_accounts", []],
      ["select sealed_login from automation_accounts where workspace_id = $1", [ws]],
      ["insert into automation_accounts (workspace_id, sealed_login, ap_user_id, ap_project_id) values ($1, 'v2.t1.x', 'user_cccccccc', 'proj_cccccccc')", [ws]],
      ["update automation_accounts set ap_project_id = 'proj_bbbbbbbb' where workspace_id = $1", [ws]],
      ["delete from automation_accounts where workspace_id = $1", [ws]],
    ] as const) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [...args]), /permission denied/, sql);
      });
    }
  }
  assert.deepEqual((await db.query("select ap_user_id, ap_project_id from automation_accounts where workspace_id = $1", [ws])).rows, [{ ap_user_id: "user_aaaaaaaa", ap_project_id: "proj_aaaaaaaa" }]);
});

test("automation_triggers and automation_events: server only, one row per automation, and they go with their workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("ap-start");
  const other = await team("ap-start2");
  const save = (flow: string, toolkit = "gmail") => asService((q) => q("insert into automation_triggers (flow_id, workspace_id, toolkit, trigger_id) values ($1, $2, $3, 'ti_1')", [flow, ws, toolkit]));
  const seen = () => asService((q) => q("insert into automation_events (flow_id, event_id) values ('flw_aaaaaaaa', 'msg_1')"));
  await save("flw_aaaaaaaa");
  await seen();
  for (const u of [owner, admin, editor, viewer, other.owner, null]) {
    for (const sql of [
      "select * from automation_triggers",
      "select * from automation_events",
      "insert into automation_events (flow_id, event_id) values ('flw_aaaaaaaa', 'msg_2')",
      "update automation_triggers set trigger_id = 'ti_2'",
      "delete from automation_triggers",
      "delete from automation_events",
    ]) {
      await as(u, async (q) => {
        await assert.rejects(q(sql), /permission denied/, sql);
      });
    }
  }
  await assert.rejects(save("flw_aaaaaaaa"), /automation_triggers_pkey/);
  await assert.rejects(save("../flow/x"), /automation_triggers_flow_id_check/);
  await assert.rejects(save("flw_bbbbbbbb", "Bad Kit"), /automation_triggers_toolkit_check/);
  await assert.rejects(seen(), /automation_events_pkey/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select (select count(*) from automation_triggers where workspace_id = $1)::int + (select count(*) from automation_events where flow_id = 'flw_aaaaaaaa')::int n", [ws])).rows[0].n, 0);
});

test("automation_accounts: a sealed login only, safe ids, one workspace per project, and it goes with its workspace", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws } = await team("ap-shape");
  const other = await team("ap-shape2");
  const save = (w: string, sealed: string, user: string, project: string) =>
    asService((q) => q("insert into automation_accounts (workspace_id, sealed_login, ap_user_id, ap_project_id) values ($1, $2, $3, $4)", [w, sealed, user, project]));
  await assert.rejects(save(ws, '{"email":"a@b.c","password":"plain"}', "user_aaaaaaaa", "proj_aaaaaaaa"), /automation_accounts_sealed_login_check/);
  await assert.rejects(save(ws, AP_SEALED, "bad id!", "proj_aaaaaaaa"), /automation_accounts_ap_user_id_check/);
  await assert.rejects(save(ws, AP_SEALED, "user_aaaaaaaa", "../proj"), /automation_accounts_ap_project_id_check/);
  await save(ws, AP_SEALED, "user_dddddddd", "proj_dddddddd");
  // One row per workspace, and a project belongs to one workspace only.
  await assert.rejects(save(ws, AP_SEALED, "user_eeeeeeee", "proj_eeeeeeee"), /automation_accounts_pkey/);
  await assert.rejects(save(other.ws, AP_SEALED, "user_ffffffff", "proj_dddddddd"), /automation_accounts_ap_project_id_key/);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.equal((await db.query("select count(*)::int n from automation_accounts where workspace_id = $1", [ws])).rows[0].n, 0);
});

// ─────────────── 058: each person's own inbox ───────────────

test("058 mailboxes and mail_threads: only the person sees their own, not even the workspace's owner", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor, viewer } = await team("mbx");
  const box = (await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account, address) values ($1, $2, 'gmail', 'ca_mine', 'ed@x.test') returning id", [ws, editor.id])).rows[0].id as string;
  await db.query("insert into mail_threads (mailbox_id, workspace_id, user_id, external_id, message_id, subject, label, last_at) values ($1, $2, $3, 't1', 'm1', 'Private', 'reply', now())", [box, ws, editor.id]);
  await as(editor, async (q) => {
    assert.equal((await q("select id, address from mailboxes")).rows.length, 1);
    assert.deepEqual((await q("select subject from mail_threads")).rows, [{ subject: "Private" }]);
    assert.equal((await q("update mailboxes set drafts = false where id = $1", [box])).rowCount, 1);
  });
  for (const u of [owner, admin, viewer]) {
    await as(u, async (q) => {
      assert.equal((await q("select id from mailboxes")).rows.length, 0, u.email);
      assert.equal((await q("select id from mail_threads")).rows.length, 0, u.email);
      assert.equal((await q("update mailboxes set drafts = false where id = $1", [box])).rowCount, 0);
      assert.equal((await q("delete from mailboxes where id = $1", [box])).rowCount, 0);
    });
  }
  // The sign-in stays on the server, and nothing but the two switches changes from the browser.
  for (const sql of [
    "select composio_account from mailboxes",
    "update mailboxes set composio_account = 'ca_other'",
    "update mailboxes set user_id = gen_random_uuid()",
    `insert into mailboxes (workspace_id, user_id, toolkit, composio_account) values ('${ws}', '${editor.id}', 'gmail', 'ca_x')`,
    "update mail_threads set subject = 'x'",
    "delete from mail_threads",
    "select queue_mailbox_syncs()",
  ]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql), /permission denied/, sql);
    });
  }
  await as(null, async (q) => {
    await assert.rejects(q("select id from mailboxes"), /permission denied/);
  });
  // A thread can't be filed under someone else than its mailbox's person.
  await assert.rejects(db.query("insert into mail_threads (mailbox_id, workspace_id, user_id, external_id, message_id, label, last_at) values ($1, $2, $3, 't2', 'm2', 'reply', now())", [box, ws, owner.id]), /foreign key/);
});

test("058 leaving the workspace, disconnecting or deleting the workspace signs the inbox out at Composio", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, admin, editor } = await team("mbx-drop");
  for (const [u, account] of [[owner, "ca_owner"], [admin, "ca_admin"], [editor, "ca_editor"]] as const) await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account) values ($1, $2, 'gmail', $3)", [ws, u.id, account]);
  const drops = async () => (await db!.query("select payload ->> 'account' a, workspace_id from jobs where kind = 'mailbox_drop' and payload ->> 'account' in ('ca_owner', 'ca_admin', 'ca_editor') order by id")).rows;
  await asCommit(editor, (q) => q("delete from mailboxes"));
  await db.query("delete from workspace_members where workspace_id = $1 and user_id = $2", [ws, admin.id]);
  await db.query("delete from workspaces where id = $1", [ws]);
  assert.deepEqual(await drops(), [{ a: "ca_editor", workspace_id: null }, { a: "ca_admin", workspace_id: null }, { a: "ca_owner", workspace_id: null }]);
});

test("074 deletes every saved inbox and its mail, queues each sign-out, and leaves the workspace's own connection", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor } = await team("mbx-wipe");
  const box = (await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account) values ($1, $2, 'gmail', 'ca_wipe') returning id", [ws, editor.id])).rows[0].id as string;
  await db.query("insert into mail_threads (mailbox_id, workspace_id, user_id, external_id, message_id, label, last_at) values ($1, $2, $3, 't1', 'm1', 'reply', now())", [box, ws, editor.id]);
  await db.query("insert into app_connections (workspace_id, toolkit, composio_account) values ($1, 'gmail', 'ca_team_gmail')", [ws]);
  await db.query("insert into jobs (kind, workspace_id, payload) values ('mailbox_sync', $1, jsonb_build_object('mailbox', $2::text))", [ws, box]);
  const sql = readFileSync(new URL("../supabase/074_delete_inbox_data.sql", import.meta.url), "utf8");
  await db.query(sql);
  await db.query(sql);
  for (const from of ["mailboxes", "mail_threads", "jobs where kind = 'mailbox_sync'"]) assert.equal((await db.query(`select count(*)::int n from ${from}`)).rows[0].n, 0, from);
  assert.equal((await db.query("select 1 from jobs where kind = 'mailbox_drop' and payload ->> 'account' = 'ca_wipe'")).rows.length, 1);
  assert.equal((await db.query("select 1 from app_connections where workspace_id = $1 and composio_account = 'ca_team_gmail'", [ws])).rows.length, 1);
});

test("058 queue_mailbox_syncs: each due inbox once, a few at a time, and none on an ended plan", async (t) => {
  if (!db) return t.skip("no test database");
  await db.query("delete from mailboxes");
  await db.query("delete from jobs where kind = 'mailbox_sync'");
  const { ws, owner, admin, editor, viewer } = await team("mbx-q");
  const ended = await team("mbx-ended");
  await db.query("update workspaces set status = 'canceled', plan = 'pro', trial_ends_at = '2026-01-01' where id = $1", [ended.ws]);
  const add = (w: string, u: User, more = "") => db!.query(`insert into mailboxes (workspace_id, user_id, toolkit, composio_account, next_sync_at${more ? ", status" : ""}) values ($1, $2, 'gmail', 'ca_test', '2026-12-26T09:00:00Z'${more ? `, '${more}'` : ""})`, [w, u.id]);
  await add(ws, owner);
  await add(ws, admin);
  await add(ws, editor);
  await add(ws, viewer, "reconnect");
  await add(ended.ws, ended.owner);
  await db.query("update workspaces set trial_ends_at = '2027-06-01' where id = $1", [ws]);
  const queue = (max: number, at: string) => asService(async (q) => Number((await q("select queue_mailbox_syncs($1, $2) n", [max, at])).rows[0].n));
  assert.equal(await queue(2, "2026-12-26T10:00:00Z"), 2);
  assert.equal(await queue(5, "2026-12-26T10:00:00Z"), 1, "the third, and never the same one twice");
  assert.equal(await queue(5, "2026-12-26T10:04:00Z"), 0);
  await db.query("update jobs set done_at = now() where kind = 'mailbox_sync'");
  assert.equal(await queue(5, "2026-12-26T10:05:00Z"), 3, "again after five minutes");
  assert.equal((await db.query("select count(distinct payload ->> 'mailbox')::int n from jobs where kind = 'mailbox_sync' and workspace_id = $1", [ws])).rows[0].n, 3);
});

test("066 threads labeled before it keep their label, once, and the browser can't read where the sync is", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor } = await team("mbx-066");
  const box = (await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account) values ($1, $2, 'gmail', 'ca_test') returning id", [ws, editor.id])).rows[0].id as string;
  const sql = readFileSync(new URL("../supabase/066_mail_sync.sql", import.meta.url), "utf8");
  const thread = async () => (await db!.query("select inbox_label, inbox_message, retry_label, retry_draft, tries from mail_threads where mailbox_id = $1", [box])).rows;
  await db.query("insert into mail_threads (mailbox_id, workspace_id, user_id, external_id, message_id, label, last_at) values ($1, $2, $3, 't1', 'm1', 'reply', now())", [box, ws, editor.id]);
  await db.query(sql);
  assert.equal((await thread())[0].inbox_label, null, "a second run fills in nothing");
  await db.query("begin");
  try {
    await db.query("alter table mail_threads drop column inbox_label, drop column inbox_message");
    await db.query(sql);
    assert.deepEqual(await thread(), [{ inbox_label: "reply", inbox_message: "m1", retry_label: false, retry_draft: false, tries: 0 }]);
  } finally {
    await db.query("rollback");
  }
  await as(editor, async (q) => {
    await assert.rejects(q("select gap_from, gap_to, trash_checked_at from mailboxes"), /permission denied/);
  });
});

test("066 queue_mailbox_syncs: an inbox whose last read hasn't finished isn't queued again, until that read is given up", async (t) => {
  if (!db) return t.skip("no test database");
  await db.query("delete from mailboxes");
  await db.query("delete from jobs where kind = 'mailbox_sync'");
  const { ws, editor } = await team("mbx-again");
  await db.query("update workspaces set trial_ends_at = '2027-06-01' where id = $1", [ws]);
  await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account, next_sync_at) values ($1, $2, 'gmail', 'ca_test', '2026-12-26T09:00:00Z')", [ws, editor.id]);
  const queue = (at: string) => asService(async (q) => Number((await q("select queue_mailbox_syncs(40, $1) n", [at])).rows[0].n));
  assert.equal(await queue("2026-12-26T10:00:00Z"), 1);
  assert.equal(await queue("2026-12-26T10:06:00Z"), 0, "still waiting in the queue");
  await db.query("update jobs set attempts = 1, locked_until = '2026-12-26T10:12:00Z' where kind = 'mailbox_sync'");
  assert.equal(await queue("2026-12-26T10:11:00Z"), 0, "being read");
  assert.equal(await queue("2026-12-26T10:13:00Z"), 1, "the server stopped in the middle of it");
});

// ─────────────── 059: Spaces ───────────────

test("059 spaces: members read, editors change, and nothing crosses workspaces", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, editor, viewer } = await team("spc");
  const other = await team("spc-other");
  const id = await asCommit(editor, async (q) => (await q("insert into spaces (workspace_id, name, domain, emails) values ($1, 'Acme', 'acme.com', '{bo@gmail.com}') returning id", [ws])).rows[0].id as string);
  await asCommit(editor, (q) => q("insert into space_items (workspace_id, space_id, kind, body) values ($1, $2, 'note', 'Likes lemon.')", [ws, id]));
  assert.equal((await db.query("select created_by from space_items where space_id = $1", [id])).rows[0].created_by, editor.id);
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select name from spaces")).rows, [{ name: "Acme" }]);
    assert.equal((await q("select id from space_items")).rows.length, 1);
    assert.equal((await q("update spaces set name = 'x'")).rowCount, 0);
    assert.equal((await q("delete from space_items")).rowCount, 0);
  });
  for (const sql of ["insert into spaces (workspace_id, name) values ($1, 'X')", `insert into space_items (workspace_id, space_id, kind, body) values ($1, '${id}', 'note', 'x')`]) {
    for (const u of [viewer, other.owner]) {
      await as(u, async (q) => {
        await assert.rejects(q(sql, [ws]), /row-level security/, sql);
      });
    }
  }
  await as(other.owner, async (q) => {
    assert.equal((await q("select id from spaces")).rows.length, 0);
    assert.equal((await q("select id from space_items")).rows.length, 0);
    // Their own workspace's id with this Space's id doesn't work either.
    await assert.rejects(q("insert into space_items (workspace_id, space_id, kind, body) values ($1, $2, 'note', 'x')", [other.ws, id]), /foreign key/);
  });
  // Nobody signs a note as someone else or moves a Space to another workspace.
  for (const sql of [`insert into space_items (workspace_id, space_id, kind, body, created_by) values ('${ws}', '${id}', 'note', 'x', '${viewer.id}')`, `update spaces set workspace_id = '${other.ws}'`]) {
    await as(editor, async (q) => {
      await assert.rejects(q(sql), /permission denied/, sql);
    });
  }
});

test("059 space_meetings and space_leads: matched by address or domain, inside the workspace, for people who may see them", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, viewer } = await team("spm");
  const other = await team("spm-other");
  const id = (await db.query("insert into spaces (workspace_id, name, domain, emails) values ($1, 'Acme', 'acme.com', '{bo@gmail.com}') returning id", [ws])).rows[0].id as string;
  const meet = (w: string, title: string, email: string | null) => db!.query("insert into meetings (workspace_id, title, source, attendees) values ($1, $2, 'upload', $3)", [w, title, JSON.stringify([{ name: "A", email }])]);
  await meet(ws, "By domain", "Al@Acme.com");
  await meet(ws, "By address", "bo@gmail.com");
  await meet(ws, "Stranger", "zoe@gmail.com");
  await meet(ws, "No email", null);
  await meet(other.ws, "Theirs", "al@acme.com");
  await db.query("insert into leads (workspace_id, name, email) values ($1, 'Al', 'al@acme.com'), ($1, 'Zoe', 'zoe@gmail.com'), ($1, 'Nobody', null)", [ws]);
  await as(viewer, async (q) => {
    assert.deepEqual((await q("select title from space_meetings($1) order by title", [id])).rows.map((r) => r.title), ["By address", "By domain"]);
    assert.deepEqual((await q("select name from space_leads($1)", [id])).rows, [{ name: "Al" }]);
  });
  await as(other.owner, async (q) => {
    assert.equal((await q("select title from space_meetings($1)", [id])).rows.length, 0);
    assert.equal((await q("select name from space_leads($1)", [id])).rows.length, 0);
  });
});

// ─────────────── 060: messaging the team in Slack ───────────────

const SL = { t1: "T0AAA", t2: "T0BBB", bot: "U0BOT", app: "A0APP", sealed: "v2.t1.a.b.c" };
const slackCode = (kind: string, u: string, w: string, h: string, minutes = LINK_TTL) =>
  asService(async (q) => (await q("select slack_code_start($1, $2, $3, $4, $5) r", [kind, u, w, h, minutes])).rows[0].r as string);
const slackInstall = (h: string, slackTeam: string, slackUser = "U0ANA") =>
  asService(async (q) => (await q("select slack_install($1, $2, 'Bakery', $3, $4, $5, $6) r", [h, slackTeam, SL.bot, SL.app, SL.sealed, slackUser])).rows[0].r as string);
let slackEvent = 0;
const slackLink = (h: string, slackTeam: string, slackUser: string, event = `EvLink${++slackEvent}`) =>
  asService(async (q) => (await q("select slack_link($1, $2, $3, $4) r", [event, h, slackTeam, slackUser])).rows[0].r as string);

test("060 slack: an admin installs once with a fresh code, and another customer can't take that Slack", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await team("sl-inst");
  const b = await team("sl-inst-other");
  assert.equal(await slackCode("install", a.editor.id, a.ws, hashOf("a")), "not_allowed", "editors can't install");
  assert.equal(await slackCode("install", b.owner.id, a.ws, hashOf("a")), "not_allowed", "not their workspace");
  assert.equal(await slackCode("link", a.editor.id, a.ws, hashOf("a")), "not_allowed", "no Slack to link to yet");
  assert.equal(await slackCode("install", a.admin.id, a.ws, hashOf("a")), "ok");
  assert.equal(await slackLink(hashOf("a"), SL.t1, "U0EVE"), "missing", "an install code can't link a person");
  assert.equal(await slackInstall(hashOf("a"), SL.t1), "ok");
  assert.equal(await slackInstall(hashOf("a"), SL.t1), "missing", "single use");
  assert.deepEqual((await db.query("select workspace_id, team_id, installed_by from slack_teams where workspace_id = $1", [a.ws])).rows, [{ workspace_id: a.ws, team_id: SL.t1, installed_by: a.admin.id }]);
  assert.deepEqual((await db.query("select user_id, workspace_id from slack_people where team_id = $1", [SL.t1])).rows, [{ user_id: a.admin.id, workspace_id: a.ws }], "the installer is linked");

  assert.equal(await slackCode("install", b.owner.id, b.ws, hashOf("b")), "ok");
  assert.equal(await slackInstall(hashOf("b"), SL.t1), "taken");
  assert.equal((await db.query("select workspace_id from slack_teams where team_id = $1", [SL.t1])).rows[0].workspace_id, a.ws, "still theirs");

  assert.equal(await slackCode("install", b.owner.id, b.ws, hashOf("c")), "ok");
  await db.query("update slack_codes set expires_at = now() - interval '1 second' where user_id = $1", [b.owner.id]);
  assert.equal(await slackInstall(hashOf("c"), SL.t2), "expired");
  assert.equal(await slackCode("install", a.admin.id, a.ws, hashOf("d")), "ok");
  await db.query("update workspace_members set role = 'editor' where workspace_id = $1 and user_id = $2", [a.ws, a.admin.id]);
  assert.equal(await slackInstall(hashOf("d"), SL.t1), "not_allowed", "no longer an admin");
  await assert.rejects(db.query("update slack_teams set token_sealed = 'xoxb-1' where workspace_id = $1", [a.ws]), /check constraint/, "never the token itself");
  await db.query("delete from slack_teams");
});

test("060 slack: a link code links one person in their own workspace's Slack only", async (t) => {
  if (!db) return t.skip("no test database");
  const a = await team("sl-link");
  const b = await team("sl-link-other");
  await slackCode("install", a.owner.id, a.ws, hashOf("a"));
  await slackInstall(hashOf("a"), SL.t1);
  await slackCode("install", b.owner.id, b.ws, hashOf("b"));
  await slackInstall(hashOf("b"), SL.t2);

  assert.equal(await slackCode("link", a.viewer.id, a.ws, hashOf("c")), "not_allowed", "viewers can't message the team");
  assert.equal(await slackCode("link", a.editor.id, a.ws, hashOf("c")), "ok");
  assert.equal(await slackLink(hashOf("c"), SL.t2, "U0ED"), "not_allowed", "a code for one customer sent in another's Slack");
  assert.equal((await db.query("select 1 from slack_people where user_id = $1", [a.editor.id])).rowCount, 0);
  assert.equal(await slackCode("link", a.editor.id, a.ws, hashOf("d")), "ok");
  assert.equal(await slackLink(hashOf("d"), SL.t1, "U0ED", "EvTwice"), "ok");
  assert.equal(await slackLink(hashOf("d"), SL.t1, "U0ED", "EvTwice"), "seen", "Slack sent it twice");
  assert.equal(await slackLink(hashOf("d"), SL.t1, "U0EVE"), "missing", "single use");
  // The same Slack account linked by another member moves to them.
  assert.equal(await slackCode("link", a.admin.id, a.ws, hashOf("e")), "ok");
  assert.equal(await slackLink(hashOf("e"), SL.t1, "U0ED"), "ok");
  assert.deepEqual((await db.query("select user_id from slack_people where team_id = $1 and slack_user = 'U0ED'", [SL.t1])).rows, [{ user_id: a.admin.id }]);

  // The database itself refuses a row that mixes two customers.
  await assert.rejects(db.query("insert into slack_people (team_id, workspace_id, slack_user, user_id) values ($1, $2, 'U0MIX', $3)", [SL.t1, b.ws, b.editor.id]), /foreign key/);
  const chat = (await db.query("insert into threads (workspace_id, title, created_by) values ($1, 'Theirs', $2) returning id", [b.ws, b.owner.id])).rows[0].id;
  await assert.rejects(db.query("insert into slack_threads (team_id, workspace_id, channel, root_ts, thread_id) values ($1, $2, 'C1AAA', '1.1', $3)", [SL.t1, a.ws, chat]), /foreign key/);
  await assert.rejects(db.query("update slack_people set thread_id = $1 where team_id = $2", [chat, SL.t1]), /foreign key/);
  // A deleted chat leaves the person linked, and disconnecting takes the people and threads along.
  const own = (await db.query("insert into threads (workspace_id, title, created_by) values ($1, 'Ours', $2) returning id", [a.ws, a.owner.id])).rows[0].id;
  await db.query("update slack_people set thread_id = $1 where team_id = $2 and user_id = $3", [own, SL.t1, a.owner.id]);
  await db.query("delete from threads where id = $1", [own]);
  assert.deepEqual((await db.query("select thread_id, workspace_id from slack_people where user_id = $1", [a.owner.id])).rows, [{ thread_id: null, workspace_id: a.ws }]);
  await db.query("delete from slack_teams where workspace_id = $1", [a.ws]);
  assert.deepEqual((await db.query("select distinct team_id from slack_people")).rows, [{ team_id: SL.t2 }], "the other customer's stay");
  await db.query("delete from slack_teams");
});

test("060 slack: members and visitors can't read, write or call any of it; each event is queued once", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("sl-server");
  for (const sql of [
    "select * from slack_teams",
    "select * from slack_people",
    "select * from slack_threads",
    "select * from slack_codes",
    "select * from slack_events",
    "delete from slack_teams",
    "insert into slack_events (event_id) values ('Ev111')",
    "select slack_code_start('install', $1, $1, 'x', 15)",
    "select slack_install('x', 'x', 'x', 'x', 'x', 'x', 'x')",
    "select slack_link('x', 'x', 'x', 'x')",
    "select slack_waits(1)",
    "select slack_seen('Ev111')",
    "select queue_slack('Ev111', 'T0AAA', $1, $1, 'U0A', 'D1', '1.1', null, true, 'hi')",
  ]) {
    for (const who of [owner, null]) {
      await as(who, async (q) => {
        await assert.rejects(q(sql, sql.includes("$1") ? [owner.id] : []), /permission denied/, sql);
      });
    }
  }
  const queue = (event: string, ts: string, channel = "D1AAA", thread: string | null = null, person = "U0ANA") =>
    asService(async (q) => (await q("select queue_slack($1, $2, $3, $4, $5, $6, $7, $8, $9, 'How many leads?') id", [event, SL.t1, ws, owner.id, person, channel, ts, thread, thread === null])).rows[0].id as string | null);
  const first = await queue("Ev222", "1.1");
  assert.ok(first);
  assert.equal(await queue("Ev222", "1.1"), null, "Slack sent it twice");
  assert.equal(await queue("Ev223", "1.1"), null, "the same message as a new event, after an edit");
  const jobs = (await db.query("select payload, max_attempts from jobs where kind = 'slack_in' and workspace_id = $1", [ws])).rows;
  assert.deepEqual(jobs, [{ payload: { event_id: "Ev222", team_id: SL.t1, user_id: owner.id, slack_user: "U0ANA", channel: "D1AAA", thread_ts: null, dm: true, body: "How many leads?" }, max_attempts: 3 }]);
  // One at a time in each conversation: the same person's direct messages, or one channel thread.
  const waits = (id: string | null) => asService(async (q) => (await q("select slack_waits($1) w", [id])).rows[0].w as boolean);
  const second = await queue("Ev224", "2.1");
  const someoneElse = await queue("Ev225", "3.1", "D2BBB", null, "U0BO");
  const inChannel = await queue("Ev226", "4.1", "C1AAA", "4.1");
  const sameThread = await queue("Ev227", "5.1", "C1AAA", "4.1", "U0BO");
  const otherThread = await queue("Ev228", "6.1", "C1AAA", "6.1");
  assert.deepEqual([await waits(first), await waits(second), await waits(someoneElse), await waits(inChannel), await waits(sameThread), await waits(otherThread)], [false, true, false, false, true, false]);
  await db.query("update jobs set attempts = max_attempts, locked_until = now() + interval '1 minute' where id = $1", [first]);
  assert.equal(await waits(second), true, "still running its last try");
  await db.query("update jobs set locked_until = null where id = $1", [first]);
  assert.equal(await waits(second), false, "it gave up");
  // Safe to run again.
  await db.query(readFileSync(new URL("060_slack.sql", SQL_DIR), "utf8"));
});

test("065 phones: each person sees and removes only their own, and a phone follows whoever signs in on it", async (t) => {
  if (!db) return t.skip("no test database");
  const pho = await signUp("pho@example.com", { business: "Pho Co" });
  const bun = await signUp("bun@example.com", { business: "Bun Co" });
  const one = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
  await asCommit(pho, (q) => q("select push_register($1)", [one]));
  await as(bun, async (q) => {
    assert.equal((await q("select token from phones")).rows.length, 0);
    assert.equal((await q("delete from phones where token = $1", [one])).rowCount, 0);
  });
  for (const sql of ["insert into phones (user_id, token) values ($1, 'ExponentPushToken[bbbbbbbbbbbb]')", "update phones set user_id = $1"]) await as(bun, async (q) => void (await assert.rejects(q(sql, [pho.id]), /permission denied/)));
  await as(null, async (q) => void (await assert.rejects(q("select push_register($1)", [one]), /permission denied/)));
  await as(pho, async (q) => void (await assert.rejects(q("select push_register('https://evil.test')"), /check constraint/)));
  await asCommit(bun, (q) => q("select push_register($1)", [one]));
  assert.deepEqual((await db.query("select user_id from phones where token = $1", [one])).rows, [{ user_id: bun.id }]);
  for (let i = 0; i < 11; i++) await asCommit(pho, (q) => q("select push_register($1)", [`ExponentPushToken[phone-number-${i}]`]));
  const kept = (await db.query("select token from phones where user_id = $1", [pho.id])).rows.map((r) => r.token as string);
  assert.equal(kept.length, 10);
  assert.ok(!kept.includes("ExponentPushToken[phone-number-0]"));
  // Safe to run again.
  await db.query(readFileSync(new URL("065_phones.sql", SQL_DIR), "utf8"));
});

test("deleting a member's sign-in takes their memberships, inbox and phones, and queues the inbox's sign-out", async (t) => {
  if (!db) return t.skip("no test database");
  const boss = await signUp("boss65@example.com", { business: "Boss Co" });
  const ws = await wsOf(boss);
  const left = await signUp("left65@example.com");
  await db.query("insert into workspace_members (workspace_id, user_id, role) values ($1, $2, 'editor')", [ws, left.id]);
  await db.query("insert into mailboxes (workspace_id, user_id, toolkit, composio_account) values ($1, $2, 'gmail', 'ca_left65')", [ws, left.id]);
  await asCommit(left, (q) => q("select push_register('ExponentPushToken[left-phone-65]')"));
  await db.query("delete from auth.users where id = $1", [left.id]);
  for (const table of ["workspace_members", "mailboxes", "phones"]) assert.equal((await db.query(`select 1 from ${table} where user_id = $1`, [left.id])).rows.length, 0, table);
  assert.equal((await db.query("select 1 from jobs where kind = 'mailbox_drop' and payload->>'account' = 'ca_left65'")).rows.length, 1);
  assert.equal((await db.query("select 1 from workspaces where id = $1", [ws])).rows.length, 1);
});

test("068 jobs: each claim is its own run, and a job whose last try stopped with the server ends as failed, once, with a note its owner sees", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner } = await team("lost-jobs");
  await db.query("update jobs set run_at = run_at + interval '100 years', locked_until = null where done_at is null");
  const claim = () => asService(async (q) => (await q("select * from claim_jobs(10)")).rows);
  const lost = () => asService(async (q) => (await q("select id, kind, attempts, last_error from fail_lost_jobs()")).rows);
  const chat = (await db.query("insert into threads (workspace_id, title, created_by) values ($1, 'Goal', $2) returning id", [ws, owner.id])).rows[0].id as string;
  const routine = (await db.query("insert into routines (workspace_id, agent, title, instruction, last_run_at) values ($1, 'chief', 'Weekly plan', 'Plan it', '2026-12-18T14:00:00Z') returning id", [ws])).rows[0].id as string;
  const goal = (await db.query("insert into goals (workspace_id, thread_id, card_id, agent, title, target, unit, due_date) values ($1, $2, 'c_lostjobs1', 'chief', 'Ten clients', 10, 'clients', '2027-03-01') returning id", [ws, chat])).rows[0].id as string;
  const add = async (kind: string, payload: Record<string, unknown>, max = 1) => (await db!.query("insert into jobs (kind, workspace_id, payload, max_attempts) values ($1, $2, $3, $4) returning id", [kind, ws, payload, max])).rows[0].id as string;
  const ids = [await add("run_routine", { routine, slot: "2026-12-18T14:00:00Z" }), await add("goal_checkin", { goal, week: "2026-12-14" }), await add("sms_in", {}, 3), await add("run_routine", { routine: "junk" })];

  const first = await claim();
  assert.deepEqual(first.map((j) => j.id).sort(), [...ids].sort());
  assert.equal(new Set(first.map((j) => j.run_id)).size, 4, "each run has its own id");
  assert.deepEqual(await lost(), [], "still held");

  // The server stops: nobody saves these, and the time they were held for runs out.
  await db.query("update jobs set locked_until = now() - interval '1 second' where workspace_id = $1 and done_at is null and locked_until is not null", [ws]);
  const why = "The server stopped while this was running.";
  assert.deepEqual((await lost()).sort((a, b) => Number(a.id) - Number(b.id)), [ids[0], ids[1], ids[3]].map((id, i) => ({ id, kind: i === 1 ? "goal_checkin" : "run_routine", attempts: 1, last_error: why })));
  assert.deepEqual(await lost(), [], "told once");
  assert.match((await db.query("select last_note from routines where id = $1", [routine])).rows[0].last_note, /^Stopped partway: .*Run now/);
  const said = (await db.query("select role, agent, content from messages where thread_id = $1", [chat])).rows;
  assert.equal(said.length, 1);
  assert.match(said[0].content, /check-in/);

  // The one with tries left runs again, as a new run. The others don't.
  const again = await claim();
  assert.deepEqual(again.map((j) => [j.id, j.attempts]), [[ids[2], 2]]);
  assert.notEqual(again[0].run_id, first.find((j) => j.id === ids[2])!.run_id);
  const late = await db.query("update jobs set done_at = now() where id = $1 and run_id = $2", [ids[2], first.find((j) => j.id === ids[2])!.run_id]);
  assert.equal(late.rowCount, 0, "a late result changes nothing");

  // A routine someone ran again since keeps its own state.
  await db.query("update routines set last_note = null, last_run_at = '2026-12-18T15:00:00Z' where id = $1", [routine]);
  await db.query("update jobs set locked_until = now() - interval '1 second' where id = $1", [ids[0]]);
  assert.equal((await lost()).length, 1);
  assert.equal((await db.query("select last_note from routines where id = $1", [routine])).rows[0].last_note, null);
  await db.query("update jobs set done_at = now() where workspace_id = $1", [ws]);
});

test("068 messages: members and visitors can't call or read any of it; a person's texts are answered one at a time; one email reaches two workspaces", async (t) => {
  if (!db) return t.skip("no test database");
  const { ws, owner, editor } = await team("msg-order");
  const other = await team("msg-order-2");
  for (const who of [owner, null]) {
    for (const sql of ["select message_waits(1)", "select * from fail_lost_jobs()", "select reply from sms_inbound", "select reply from telegram_updates", "select reply from team_email_inbound", "select answer from slack_events"]) {
      await as(who, async (q) => void (await assert.rejects(q(sql), /permission denied/, sql)));
    }
  }
  const job = async (kind: string, user: string, w = ws) => (await db!.query("insert into jobs (kind, workspace_id, payload, max_attempts) values ($1, $2, $3, 3) returning id", [kind, w, { user_id: user }])).rows[0].id as string;
  const waits = (id: string) => asService(async (q) => (await q("select message_waits($1) w", [id])).rows[0].w as boolean);
  for (const kind of ["sms_in", "telegram_in"]) {
    const first = await job(kind, owner.id);
    const second = await job(kind, owner.id);
    const someoneElse = await job(kind, editor.id);
    const elsewhere = await job(kind, owner.id, other.ws);
    assert.deepEqual([await waits(first), await waits(second), await waits(someoneElse), await waits(elsewhere)], [false, true, false, false], kind);
    await db.query("update jobs set attempts = max_attempts, locked_until = now() + interval '1 minute' where id = $1", [first]);
    assert.equal(await waits(second), true, "still running its last try");
    await db.query("update jobs set locked_until = now() - interval '1 second' where id = $1", [first]);
    assert.equal(await waits(second), false, "it was lost");
  }
  const queue = (w: string) => asService(async (q) => (await q("select queue_team_email('em-two-teams', $1) ok", [w])).rows[0].ok as boolean);
  assert.deepEqual([await queue(ws), await queue(other.ws), await queue(ws), await queue(other.ws)], [true, true, false, false]);
  // The server may move the marks along.
  await asService((q) => q("update team_email_inbound set started_at = now(), reply = '[{}]' where email_id = 'em-two-teams' and workspace_id = $1", [ws]));
  await db.query("update jobs set done_at = now() where workspace_id in ($1, $2)", [ws, other.ws]);
  // Safe to run again.
  await db.query(readFileSync(new URL("068_jobs_and_messages.sql", SQL_DIR), "utf8"));
});
