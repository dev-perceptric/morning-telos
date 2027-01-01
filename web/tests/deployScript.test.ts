// Runs deploy/deploy-web.sh and deploy/watchdog.sh for real, with stand-ins for docker, curl and sleep first on the
// PATH. Nothing reaches a server.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

const repo = (p: string) => new URL(`../../${p}`, import.meta.url).pathname;
const SCRIPT = repo("deploy/deploy-web.sh");
let dir = "";
let app = "";

/** A command first on the PATH. It adds its arguments to the log, then runs `body`. */
function fake(name: string, body: string) {
  const file = path.join(dir, "bin", name);
  writeFileSync(file, `#!/bin/bash\necho "${name} $*" >> "$LOG"\n${body}\n`);
  chmodSync(file, 0o755);
}
const log = () => (existsSync(path.join(dir, "log")) ? readFileSync(path.join(dir, "log"), "utf8") : "");

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "mt-deploy-"));
  app = path.join(dir, "app");
  for (const d of ["bin", "app", "home"]) mkdirSync(path.join(dir, d));
  writeFileSync(path.join(app, "web-compose.yml"), readFileSync(repo("deploy/web-compose.yml")));
  writeFileSync(path.join(app, ".env"), "SUPABASE_URL=https://db.test\n");
  // The server: the app runs image "old", a new one was pulled, and its database is one Supabase container.
  fake("docker", `
case "$*" in
  "compose"*" config -q") exit "\${CONFIG_EXIT:-0}" ;;
  "compose"*" ps -q web-new"|"compose"*" ps -aq web-new") echo appc ;;
  "inspect -f {{.Image}} appc") echo "\${RUNNING:-sha256:old}" ;;
  "image inspect -f {{.Id}} "*:latest) echo sha256:new ;;
  "image inspect -f {{.Id}} "*:previous) [ -n "$HAS_PREVIOUS" ] && echo sha256:old || exit 1 ;;
  "image inspect"*:previous) echo GIT_COMMIT=0ldc0mmit ;;
  "network inspect -f"*) [ "$DB" = none ] || echo "sb-db \${DB2:-}" ;;
  "inspect -f {{.Config.Image}} sb-db"*) echo supabase/postgres:17 ;;
  "inspect -f {{range .Config.Env}}"*sb-db) [ "$DB" = nopassword ] || echo POSTGRES_PASSWORD=not-a-real-password ;;
  *migrate.mjs*) exit "\${MIGRATE_EXIT:-0}" ;;
  *"label=traefik"*) echo sitec ;;
  *"label=com.docker.compose.service=watchdog"*) echo watchdogc ;;
  *"compose.project\\"}} sitec") echo site ;;
esac
exit 0`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const deploy = (env: Record<string, string> = {}, args: string[] = []) => {
  const r = spawnSync("bash", [SCRIPT, ...args], {
    env: { PATH: `${dir}/bin:${process.env.PATH}`, HOME: path.join(dir, "home"), LOG: path.join(dir, "log"), DEPLOY_DIR: app, DEPLOY_TMP: path.join(dir, "handed-over"), ...env } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    input: "",
  });
  return { status: r.status, out: r.stdout + r.stderr };
};
/** The app's restart: "up -d" over every service, not the website's. */
const restarted = () => /override\.yml up -d$/m.test(log());

test("a normal deploy updates the database, keeps the running version, then restarts the app and the watchdog", () => {
  const r = deploy();
  assert.equal(r.status, 0, r.out);
  const order = ["migrate.mjs", "docker tag sha256:old ghcr.io/dev-perceptric/morningtelos-web:previous", "override.yml up -d\n", "docker restart watchdogc", "docker image prune -f"].map((s) => log().indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), `${order}\n${log()}`);
  assert.match(log(), /-e PGUSER=supabase_admin /);
  assert.ok(!r.out.includes("not-a-real-password") && !log().includes("not-a-real-password"));
});

test("an older copy on the server hands over to this one, and the deploy goes through", () => {
  // The copy on the server's disk is the version before this one: it pulls, takes the new script out of the image, runs it.
  const disk = path.join(app, "deploy-web.sh");
  writeFileSync(disk, readFileSync(SCRIPT, "utf8").replace("# Runs on the OVH server", "# An older copy"));
  const docker = path.join(dir, "bin", "docker");
  writeFileSync(docker, readFileSync(docker, "utf8").replace('case "$*" in', `case "$*" in\n  *"--entrypoint cat"*) cat ${SCRIPT} ;;`));
  const r = spawnSync("bash", [disk], { env: { PATH: `${dir}/bin:${process.env.PATH}`, HOME: path.join(dir, "home"), LOG: path.join(dir, "log") } as unknown as NodeJS.ProcessEnv, encoding: "utf8", input: "" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /running the newest deploy script/);
  assert.equal(log().match(/ pull$/gm)?.length, 1);
  assert.ok(restarted());
});

test("the deploy stops before the app restarts when the database can't be updated, and says why", () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ DB: "none" }, /Couldn't find the app's database/],
    [{ DB2: "sb-db2" }, /Found more than one database/],
    [{ DB: "nopassword" }, /not its password/],
    [{ MIGRATE_EXIT: "1" }, /The database update failed/],
    [{ MIGRATE_EXIT: "1", MIGRATE_DB_USER: "mig" }, /The database update failed as mig/],
    [{ MIGRATE_EXIT: "1", MIGRATE_DATABASE_URL: "postgres://x" }, /The database update failed/],
  ];
  for (const [env, why] of cases) {
    rmSync(path.join(dir, "log"), { force: true });
    const r = deploy(env);
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.out, why);
    assert.match(r.out, /The one that was running still is/);
    assert.ok(!restarted(), JSON.stringify(env));
  }
});

test("the keys file gives the app time to finish and the backup its settings, and steps back for an older compose file", () => {
  const file = path.join(dir, "home/.morningtelos/keys-override.yml");
  assert.equal(deploy().status, 0);
  const full = readFileSync(file, "utf8");
  assert.match(full, /\n {2}web-new:\n {4}stop_grace_period: 30s\n/);
  assert.match(full, /\n {2}backup:\n {4}networks: \[automations\]\n/);
  assert.match(full, /\n {6}SUPABASE_SECRET_KEY: \$\{SUPABASE_SECRET_KEY:-\}\n/);
  const old = deploy({ CONFIG_EXIT: "1" });
  assert.equal(old.status, 0, old.out);
  assert.match(old.out, /web-compose\.yml is too old/);
  assert.doesNotMatch(readFileSync(file, "utf8"), /backup:/);
});

test("the app gets memory and log limits on top of an older compose file, unless that file has its own", () => {
  const file = path.join(dir, "home/.morningtelos/keys-override.yml");
  const keys = () => readFileSync(file, "utf8");
  assert.equal(deploy().status, 0);
  assert.doesNotMatch(keys(), /mem_limit|logging/, "web-compose.yml has them already");
  const yml = path.join(app, "web-compose.yml");
  writeFileSync(yml, readFileSync(yml, "utf8").replace(/^ {4}(mem_limit|logging): .*\n/gm, ""));
  assert.equal(deploy().status, 0);
  assert.match(keys(), /\n {4}mem_limit: 4g\n {4}logging: \{ driver: json-file, options: \{ max-size: "10m", max-file: "5" \} \}\n/);
  // Limits set another way in that file: Docker takes only one of the two, so the deploy goes on with the file's own.
  const r = deploy({ CONFIG_EXIT: "1" });
  assert.equal(r.status, 0, r.out);
  assert.doesNotMatch(keys(), /mem_limit|logging/);
  assert.match(keys(), /\n {2}web-new:\n {4}stop_grace_period: 30s\n {4}environment:\n/);
  assert.ok(restarted());
});

test("rollback dry-run names the version before this one and changes nothing", () => {
  const r = deploy({ HAS_PREVIOUS: "1", RUNNING: "sha256:new" }, ["rollback", "dry-run"]);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /would start 0ldc0mmit/);
  assert.doesNotMatch(log(), / up | pull|migrate|docker tag|restart/);
});

test("rollback starts the version before this one and nothing else, by hand or over SSH", () => {
  for (const [env, args] of [[{}, ["rollback"]], [{ SSH_ORIGINAL_COMMAND: "deploy-web.sh rollback" }, []]] as [Record<string, string>, string[]][]) {
    rmSync(path.join(dir, "log"), { force: true });
    const r = deploy({ HAS_PREVIOUS: "1", RUNNING: "sha256:new", ...env }, args);
    assert.equal(r.status, 0, r.out);
    assert.match(log(), /-rollback\.yml up -d --no-deps web-new\n/);
    assert.doesNotMatch(log(), / pull|migrate|docker tag|restart/);
  }
  const none = deploy({}, ["rollback"]);
  assert.equal(none.status, 1);
  assert.match(none.out, /no earlier version on this server yet/);
  assert.match(deploy({ HAS_PREVIOUS: "1" }, ["rollback"]).out, /already runs the earlier version/);
});

// ─────────────── the watchdog ───────────────

/** Runs the watchdog for as many looks as there are steps. Each step is what one look finds. Returns the subjects sent. */
function watch(steps: { app?: string; site?: string; disk?: number; mail?: string }[], shell = "sh") {
  writeFileSync(path.join(dir, "look"), "0");
  steps.forEach((s, i) => writeFileSync(path.join(dir, `step${i + 1}`), `APP=${s.app ?? "ok"} SITE=${s.site ?? "up"} DISK=${s.disk ?? 40} MAIL=${s.mail ?? "up"}\n`));
  fake("apk", "");
  // Sleeping starts the next look. After the last one it stops the watchdog.
  fake("sleep", `n=$(($(cat ${dir}/look) + 1)); echo $n > ${dir}/look; [ -f ${dir}/step$n ] || kill $PPID`);
  fake("df", `. ${dir}/step$(cat ${dir}/look); printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\noverlay 100 1 1 %s%% /\\n' $DISK`);
  fake("curl", `. ${dir}/step$(cat ${dir}/look)
case "$*" in
  *api.resend.com*) [ $MAIL = up ] || exit 22; sed 's/.*"subject":"\\([^"]*\\)".*/\\1/' >> ${dir}/mails; echo >> ${dir}/mails ;;
  *https://chat.morningtelos.com/api/health) [ $APP = old ] && echo '<html>' || echo "{\\"worker\\":\\"$APP\\"}" ;;
  *https://chat.morningtelos.com/api/version) [ $APP != down ] ;;
  *http://web/) [ $SITE = up ] ;;
  *) exit 6 ;;
esac`);
  rmSync(path.join(dir, "mails"), { force: true });
  spawnSync(shell, [repo("deploy/watchdog.sh")], { env: { PATH: `${dir}/bin:${process.env.PATH}`, LOG: path.join(dir, "log"), RESEND_API_KEY: "fake", ALERT_EMAIL: "team@example.com" } as unknown as NodeJS.ProcessEnv, timeout: 30_000 });
  return existsSync(path.join(dir, "mails")) ? readFileSync(path.join(dir, "mails"), "utf8").split("\n").filter(Boolean).map((l) => l.replace("[Morning Telos alert] ", "")) : [];
}
const times = <T,>(n: number, x: T) => Array.from({ length: n }, () => x);

test("the watchdog says once that the live app is down, and once that it's back", () => {
  assert.deepEqual(watch([{}, { app: "down" }, { app: "down" }, {}]), [], "two misses are not an outage");
  assert.deepEqual(watch([...times(6, { app: "down" }), {}, {}]), ["chat.morningtelos.com is down", "The app is back up"]);
});

test("the watchdog says when the website is down, the job worker stopped or the disk is filling up", () => {
  assert.deepEqual(watch([...times(4, { site: "down" }), {}]), ["morningtelos.com is down", "The website is back up"]);
  assert.deepEqual(watch([...times(3, { app: "stopped" }), {}]), ["The job worker stopped, so scheduled work and messages are waiting", "The job worker is running again"]);
  assert.deepEqual(watch([{ disk: 85 }, { disk: 86 }, { disk: 84 }, { disk: 87 }, { disk: 80 }]), ["The server's disk is 86% full", "The server's disk has room again"]);
  assert.deepEqual(watch(times(4, { app: "old" })), [], "a version that can't tell about its worker is not an alert");
});

test("an alert that couldn't be emailed is tried again", () => {
  assert.deepEqual(watch([{ disk: 90, mail: "down" }, { disk: 90 }, { disk: 90 }]), ["The server's disk is 90% full"]);
});
