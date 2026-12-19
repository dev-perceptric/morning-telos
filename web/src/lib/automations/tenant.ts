// One Activepieces user per workspace (supabase/056_automations.sql). In Activepieces Community Edition each user who
// signs up gets a personal project, and Activepieces refuses one user's calls to another user's project (tested on
// 0.95.0: {"code":"AUTHORIZATION","params":{"message":"No role found for the user"}}).
//
// sessionFor(workspace) is the only way the server reaches Activepieces for a customer:
//   - it reads that workspace's own row, opens its sealed login (the AAD binds it to the workspace id, so a login
//     copied to another workspace's row won't open), signs in as that user and keeps the token for that workspace only,
//   - the first time a workspace needs automations it signs up a new user with a random address and password,
//   - the first user to sign up to a fresh Activepieces becomes its platform admin, who can see every project. So
//     before any customer signs up, our own admin (ACTIVEPIECES_ADMIN_EMAIL) takes that place, and a customer sign-up
//     that comes back as anything but a plain member is never saved or used. The admin login never makes a customer call.
// Pure: the database, the sealing key and the network come in as deps, so tests use fakes. Not "server-only".

import { apCall, ApError, obj, str, type ApNet, type ApRequest } from "./client.ts";

export type AccountRow = { workspace_id: string; sealed_login: string; ap_user_id: string; ap_project_id: string };
type Login = { email: string; password: string };

export type TenantDeps = {
  /** ACTIVEPIECES_URL, on the private network. */
  base: string;
  /** Our own platform admin. Without it no new workspace is set up. */
  admin: Login | null;
  /** The workspace's own row, or null. */
  load: (workspaceId: string) => Promise<AccountRow | null>;
  /** Saves a new row unless the workspace has one already. Returns the row that is saved now. */
  save: (row: AccountRow) => Promise<AccountRow>;
  seal: (plain: string, aad: string) => string;
  open: (sealed: string, aad: string) => string;
  /** Random letters for the new user's address and password. */
  random: (bytes: number) => string;
  net?: ApNet;
  /** Tokens kept between calls, by workspace. One per process on the server. */
  tokens?: TokenCache;
  now?: () => number;
};

/** A token for one workspace's own Activepieces user. */
export type TokenCache = Map<string, { token: string; userId: string; until: number }>;
export const tokenCache = (): TokenCache => new Map();

/** Calls to Activepieces as one workspace's own user, in its own project. */
export type Session = {
  workspaceId: string;
  projectId: string;
  call: (req: Omit<ApRequest, "token">) => Promise<unknown>;
};

/** The AAD a workspace's login is sealed with. */
export const loginAad = (workspaceId: string) => `${workspaceId}:activepieces`;
/** Activepieces tokens last 7 days. We keep one for a day. */
const DAY_MS = 86_400_000;
const TOKEN_TTL_MS = DAY_MS;
/** Letters of the workspace id in the user's last name, so the admin can tell users apart. */
const NAME_LETTERS = 8;
const ADDRESS_BYTES = 9;
const PASSWORD_BYTES = 24;
const UNAUTHORIZED = 401;
const CONFLICT = 409;

export const AUTOMATION_MESSAGES = {
  off: "Automations aren't set up on this server yet.",
  notReady: "Automations aren't ready yet. Morning Telos needs to finish setting them up.",
  failed: "We couldn't reach the automations service right now. Try again in a few minutes.",
} as const;

/** Our admin holds the platform admin seat, so no customer ever gets it. Once per process. */
const adminReady = new Map<string, Promise<void>>();
async function ensureAdmin(deps: TenantDeps): Promise<void> {
  const admin = deps.admin;
  if (!admin) throw new ApError(0, "NO_ADMIN", AUTOMATION_MESSAGES.notReady);
  const key = `${deps.base}|${admin.email}`;
  const done = adminReady.get(key);
  if (done) return done;
  const run = (async () => {
    try {
      await apCall(deps.base, { method: "POST", path: "/v1/authentication/sign-in", json: admin }, deps.net);
      return;
    } catch (e) {
      if (!(e instanceof ApError && e.status === UNAUTHORIZED)) throw e;
    }
    const made = obj(await apCall(deps.base, { method: "POST", path: "/v1/authentication/sign-up", json: { ...admin, firstName: "Morning", lastName: "Telos", trackEvents: false, newsLetter: false } }, deps.net));
    if (str(made.platformRole) !== "ADMIN") throw new ApError(0, "ADMIN_TAKEN", "Another user is already the Activepieces admin. Check the automations server.");
  })();
  adminReady.set(key, run);
  try {
    await run;
  } catch (e) {
    adminReady.delete(key);
    throw e;
  }
}

/** Signs up a new Activepieces user for the workspace and saves its sealed login. */
async function createAccount(ws: string, deps: TenantDeps): Promise<AccountRow> {
  await ensureAdmin(deps);
  const login: Login = { email: `ws-${ws}-${deps.random(ADDRESS_BYTES).toLowerCase()}@automations.internal`, password: `${deps.random(PASSWORD_BYTES)}aA1!` };
  const made = obj(await apCall(deps.base, { method: "POST", path: "/v1/authentication/sign-up", json: { ...login, firstName: "Workspace", lastName: ws.slice(0, NAME_LETTERS), trackEvents: false, newsLetter: false } }, deps.net));
  // A plain member sees only its own project. Anything else is never saved.
  if (str(made.platformRole) !== "MEMBER") throw new ApError(0, "NOT_MEMBER", AUTOMATION_MESSAGES.notReady);
  const userId = str(made.id);
  const projectId = str(made.projectId);
  if (!userId || !projectId) throw new ApError(0, "BAD_SIGN_UP", AUTOMATION_MESSAGES.failed);
  const saved = await deps.save({ workspace_id: ws, sealed_login: deps.seal(JSON.stringify(login), loginAad(ws)), ap_user_id: userId, ap_project_id: projectId });
  if (saved.workspace_id !== ws) throw new Error("The saved automations account is for another workspace.");
  if (made.token && saved.ap_user_id === userId) deps.tokens?.set(ws, { token: str(made.token), userId, until: (deps.now ?? Date.now)() + TOKEN_TTL_MS });
  return saved;
}

/** Opens the workspace's own login. Throws when it was sealed for another workspace. */
function loginOf(row: AccountRow, ws: string, deps: TenantDeps): Login {
  const l = obj(JSON.parse(deps.open(row.sealed_login, loginAad(ws))));
  return { email: str(l.email), password: str(l.password) };
}

async function signIn(row: AccountRow, ws: string, deps: TenantDeps): Promise<string> {
  const out = obj(await apCall(deps.base, { method: "POST", path: "/v1/authentication/sign-in", json: loginOf(row, ws, deps) }, deps.net));
  // The login must still be the user and project we saved for this workspace.
  if (str(out.id) !== row.ap_user_id || str(out.projectId) !== row.ap_project_id) throw new ApError(0, "WRONG_USER", "The automations login doesn't match this workspace.");
  const token = str(out.token);
  deps.tokens?.set(ws, { token, userId: row.ap_user_id, until: (deps.now ?? Date.now)() + TOKEN_TTL_MS });
  return token;
}

/**
 * Calls as the workspace's own Activepieces user. With create, the workspace gets its user the first time; without
 * it, null means the workspace has no automations yet.
 */
export async function sessionFor(ws: string, deps: TenantDeps, o: { create: boolean }): Promise<Session | null> {
  let row = await deps.load(ws);
  if (row && row.workspace_id !== ws) throw new Error("The automations account is for another workspace.");
  if (!row) {
    if (!o.create) return null;
    try {
      row = await createAccount(ws, deps);
    } catch (e) {
      // Two first calls at once: the other one saved its row first.
      if (!(e instanceof ApError && e.status === CONFLICT)) throw e;
      row = await deps.load(ws);
      if (!row || row.workspace_id !== ws) throw e;
    }
  }
  const account = row;
  const tokenNow = async (fresh: boolean) => {
    const kept = deps.tokens?.get(ws);
    if (!fresh && kept && kept.userId === account.ap_user_id && kept.until > (deps.now ?? Date.now)()) return kept.token;
    return signIn(account, ws, deps);
  };
  return {
    workspaceId: ws,
    projectId: account.ap_project_id,
    async call(req) {
      try {
        return await apCall(deps.base, { ...req, token: await tokenNow(false) }, deps.net);
      } catch (e) {
        if (!(e instanceof ApError && e.status === UNAUTHORIZED)) throw e;
        deps.tokens?.delete(ws);
        return apCall(deps.base, { ...req, token: await tokenNow(true) }, deps.net);
      }
    },
  };
}

/** For tests: forget that the admin was set up. */
export const resetAdminForTests = () => adminReady.clear();
