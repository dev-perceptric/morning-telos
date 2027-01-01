// Runs pg_dump, psql and pg_restore for the backup scripts. Children get only PATH, HOME, the locale and the
// libpq settings passed in, so nothing else from this process's environment reaches them.
import { spawn } from "node:child_process";

export type RunResult = { code: number; stdout: Buffer; stderr: string };

function childEnv(pg: Record<string, string>): NodeJS.ProcessEnv {
  const env: Record<string, string> = { PGCONNECT_TIMEOUT: "30", ...pg };
  for (const k of ["PATH", "HOME", "LANG", "LC_ALL", "TZ"]) if (process.env[k]) env[k] = process.env[k]!;
  return env as unknown as NodeJS.ProcessEnv;
}

export function run(cmd: string, args: string[], pg: Record<string, string> = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: childEnv(pg), stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    p.stdout.on("data", (d: Buffer) => out.push(d));
    p.stderr.on("data", (d: Buffer) => err.push(d));
    p.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new Error(`${cmd} is not installed`) : e));
    p.on("close", (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString() }));
  });
}

/** Runs a command and fails with the start of its error output when it exits non-zero. */
export async function mustRun(cmd: string, args: string[], pg: Record<string, string> = {}): Promise<Buffer> {
  const r = await run(cmd, args, pg);
  if (r.code !== 0) throw new Error(`${cmd} failed (exit ${r.code}): ${r.stderr.trim().slice(0, 400)}`);
  return r.stdout;
}

/** Runs one SQL query and returns its rows as lines, with columns split by a space. */
export const psql = async (sql: string, pg: Record<string, string>) => (await mustRun("psql", ["-X", "-q", "-At", "-F", " ", "-v", "ON_ERROR_STOP=1", "-c", sql], pg)).toString();

/**
 * Holds one view of the database open while `work` runs. `id` is for pg_dump --snapshot and `query` reads in the same
 * view, so the counts match the dump even while people keep working.
 */
export async function withSnapshot<T>(pg: Record<string, string>, work: (id: string, query: (sql: string) => Promise<string>) => Promise<T>): Promise<T> {
  const p = spawn("psql", ["-X", "-q", "-At", "-F", " ", "-v", "ON_ERROR_STOP=1"], { env: childEnv(pg), stdio: ["pipe", "pipe", "pipe"] });
  const DONE = "--done--\n";
  let out = "";
  let err = "";
  let wake = () => {};
  let closed = false;
  p.stdout.setEncoding("utf8").on("data", (d: string) => ((out += d), wake()));
  p.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
  p.stdin.on("error", () => {});
  p.on("error", (e) => ((err += e.message), (closed = true), wake()));
  p.on("close", () => ((closed = true), wake()));
  const query = async (sql: string) => {
    p.stdin.write(`${sql};\n\\echo ${DONE}`);
    while (!out.endsWith(DONE)) {
      if (closed) throw new Error(`psql failed: ${err.trim().slice(0, 400)}`);
      await new Promise<void>((r) => (wake = r));
    }
    const answer = out.slice(0, -DONE.length);
    out = "";
    return answer;
  };
  try {
    await query("begin isolation level repeatable read read only; set local idle_in_transaction_session_timeout = 0");
    return await work((await query("select pg_export_snapshot()")).trim(), query);
  } finally {
    p.stdin.end();
  }
}

export const log = (tag: string, msg: string) => console.error(`${new Date().toISOString()} ${tag}: ${msg}`);
