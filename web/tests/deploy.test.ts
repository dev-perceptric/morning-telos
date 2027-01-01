import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const envExample = read("../.env.example");
const compose = read("../../deploy/web-compose.yml");
const workflow = read("../../.github/workflows/build-images.yml");
const restoreWorkflow = read("../../.github/workflows/restore-test.yml");
const backupDockerfile = read("../Dockerfile.backup");

/** One service's block in web-compose.yml: its name line and everything indented under it. */
function service(name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `no ${name} service in deploy/web-compose.yml`);
  const lines = compose.slice(start + 1).split("\n");
  const end = lines.findIndex((l, i) => i > 0 && l.trim() !== "" && !l.startsWith("    "));
  return lines.slice(0, end < 0 ? undefined : end).join("\n");
}
const envKeys = (block: string) => [...block.matchAll(/^ {6}([A-Z][A-Z0-9_]*): /gm)].map((m) => m[1]);

const exampleKeys = [...envExample.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]);

test(".env.example lists each key once", () => {
  const seen = new Set<string>();
  for (const k of exampleKeys) {
    assert.ok(!seen.has(k), `${k} is listed twice in .env.example`);
    seen.add(k);
  }
});

test(".env.example lists keys with empty values only", () => {
  assert.ok(exampleKeys.length > 0);
  for (const line of envExample.split("\n")) {
    if (/^[A-Z][A-Z0-9_]*=/.test(line)) assert.match(line, /^[A-Z][A-Z0-9_]*=$/, `${line} must have an empty value`);
  }
});

// Keys for the nightly backup job (web/scripts/backup.ts), which runs in its own backup service.
// The web app must never hold the database superuser URL, so these stay out of the web-new service on purpose.
const BACKUP_ONLY = new Set(["BACKUP_DATABASE_URL", "BACKUP_PUBLIC_KEY", "BACKUP_PING_URL", "BACKUP_PREFIX"]);
const R2_KEYS = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"];
// The storage keys can read and delete backups, and the web app never uses them, so only the backup service gets them.
const BACKUP_SERVICE_ONLY = new Set([...BACKUP_ONLY, ...R2_KEYS]);
// Only deploy-web.sh uses it, to run scripts/migrate.mjs. The running app never gets the database password.
const DEPLOY_ONLY = new Set(["MIGRATE_DATABASE_URL"]);
// Keys for our own Activepieces (the activepieces services). The web app talks to it as each workspace's own user, so
// it never gets Activepieces' encryption key, its token secret or its database password.
const AUTOMATIONS_ONLY = new Set(["ACTIVEPIECES_HOST", "AP_FRONTEND_URL", "AP_ENCRYPTION_KEY", "AP_JWT_SECRET", "AP_POSTGRES_PASSWORD"]);
// Fixed settings written in the compose file. None is a secret.
const FIXED: Record<string, string> = {
  NODE_ENV: "production",
  PORT: '"3000"',
  AP_EDITION: "ce",
  AP_ENVIRONMENT: "prod",
  AP_DB_TYPE: "POSTGRES",
  AP_ALLOW_OPEN_SIGN_UP: '"true"',
  AP_EXECUTION_MODE: "SANDBOX_CODE_ONLY",
  AP_TELEMETRY_ENABLED: '"false"',
  AP_POSTGRES_HOST: "activepieces-db",
  AP_POSTGRES_PORT: '"5432"',
  AP_POSTGRES_DATABASE: "activepieces",
  AP_POSTGRES_USERNAME: "activepieces",
  AP_REDIS_HOST: "activepieces-redis",
  AP_REDIS_PORT: '"6379"',
  AUTOMATIONS_STEP_URL: "http://web-new:3000",
  POSTGRES_DB: "activepieces",
  POSTGRES_USER: "activepieces",
};
// The Postgres image reads its password under its own name.
const RENAMED: Record<string, string> = { POSTGRES_PASSWORD: "AP_POSTGRES_PASSWORD" };

test("web-compose.yml passes every key in .env.example from the server environment", () => {
  const web = service("web-new");
  for (const key of exampleKeys) {
    if (BACKUP_SERVICE_ONLY.has(key) || DEPLOY_ONLY.has(key) || AUTOMATIONS_ONLY.has(key) || key in FIXED) continue;
    assert.ok(web.includes(`${key}: \${${key}:-}`), `the web-new service is missing ${key}: \${${key}:-}`);
  }
});

test("web-compose.yml has no key values written in it", () => {
  const values = [...compose.matchAll(/^\s+([A-Z][A-Z0-9_]*):\s*(.+)$/gm)];
  for (const [, key, value] of values) {
    if (key in FIXED) {
      assert.equal(value.trim(), FIXED[key], `${key} has an unexpected fixed value`);
      continue;
    }
    assert.equal(value.trim(), `\${${RENAMED[key] ?? key}:-}`, `${key} must come from the server environment`);
  }
});

test("build workflow reads browser keys from repo variables, not literal values", () => {
  assert.doesNotMatch(workflow, /phc_[A-Za-z0-9]+/);
  assert.doesNotMatch(workflow, /https:\/\/[a-z0-9]+@[a-z0-9.]*sentry\.io/);
  for (const line of workflow.split("\n").filter((l) => /NEXT_PUBLIC_\w+=/.test(l))) {
    assert.match(line, /NEXT_PUBLIC_(\w+)=\$\{\{ vars\.NEXT_PUBLIC_\1 \}\}\s*$/, `${line.trim()} must use a repo variable`);
  }
});

test("web-compose.yml never gives the web app or the cron the backup job's keys", () => {
  for (const name of ["web-new", "cron"]) {
    for (const key of BACKUP_SERVICE_ONLY) assert.ok(!service(name).includes(key), `${key} must not be in the ${name} service`);
  }
});

test("Activepieces runs only with the automations profile, with no published port, and only its webhooks are public", () => {
  for (const name of ["activepieces", "activepieces-db", "activepieces-redis"]) {
    const block = service(name);
    assert.match(block, /profiles: \[automations\]/, name);
    assert.doesNotMatch(block, /ports:/, `${name} publishes no port`);
  }
  const ap = service("activepieces");
  assert.match(ap, /image: activepieces\/activepieces:0\.95\.0\n/);
  assert.match(ap, /AP_EDITION: ce\n/);
  assert.match(ap, /routers\.morningtelos-automations\.rule=Host\(`\$\{ACTIVEPIECES_HOST:-automations\.invalid\}`\) && PathPrefix\(`\/api\/v1\/webhooks\/`\)\n/);
  // The database and the queue are only on the internal network.
  for (const name of ["activepieces-db", "activepieces-redis"]) assert.match(service(name), /networks: \[automations\]\n/, name);
  assert.match(compose, /\n  automations:\n    internal: true\n/);
});

test("the web app and the cron never get Activepieces' own keys, and Activepieces never gets the app's", () => {
  for (const name of ["web-new", "cron"]) for (const key of AUTOMATIONS_ONLY) assert.ok(!envKeys(service(name)).includes(key), `${key} must not be in the ${name} service`);
  for (const key of AUTOMATIONS_ONLY) assert.ok(exampleKeys.includes(key), `${key} is missing from .env.example`);
  for (const key of envKeys(service("activepieces"))) assert.match(key, /^AP_/, `activepieces gets ${key}`);
  for (const key of ["ACTIVEPIECES_URL", "ACTIVEPIECES_ADMIN_EMAIL", "ACTIVEPIECES_ADMIN_PASSWORD", "ACTIVEPIECES_OAUTH_APPS"]) assert.ok(envKeys(service("web-new")).includes(key), key);
});

test("every backup-only key is in .env.example", () => {
  for (const key of BACKUP_ONLY) assert.ok(exampleKeys.includes(key), `${key} is missing from .env.example`);
});

/** What the backup service needs to copy uploaded files and the automations database. */
const COPIED_KEYS = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "ACTIVEPIECES_URL", "AP_POSTGRES_PASSWORD"];

test("the backup service gets the backup and R2 keys, what it copies, and nothing else", () => {
  const backup = service("backup");
  assert.deepEqual(envKeys(backup).sort(), [...BACKUP_ONLY, ...R2_KEYS, ...COPIED_KEYS].sort());
  assert.match(backup, /image: ghcr\.io\/dev-perceptric\/morningtelos-backup:latest/);
  assert.match(backup, /restart: unless-stopped/);
  assert.match(backup, /init: true/);
  assert.doesNotMatch(backup, /ports:|labels:|traefik/);
});

test("the backup service reaches Postgres on the Supabase project's network, and Activepieces' database on its own", () => {
  assert.match(service("backup"), /networks: \[sb-morningtelos, automations\]/);
  assert.match(compose, /\nnetworks:\n  sb-morningtelos:\n    external: true\n/);
  assert.doesNotMatch(service("web-new"), /networks:/);
});

test("the build workflow builds the backup image from web/Dockerfile.backup", () => {
  assert.match(workflow, /- image: morningtelos-backup\n\s+context: web\n\s+file: web\/Dockerfile\.backup/);
});

test("the backup image has pg_dump 17 first on the PATH and Node 22, and runs the nightly loop", () => {
  assert.match(backupDockerfile, /^FROM node:22-bookworm-slim$/m);
  assert.match(backupDockerfile, /install -y --no-install-recommends postgresql-client-17/);
  assert.match(backupDockerfile, /ENV PATH=\/usr\/lib\/postgresql\/17\/bin:\$PATH/);
  assert.match(backupDockerfile, /^USER node$/m);
  assert.match(backupDockerfile, /CMD \["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "scripts\/backup-cron\.ts"\]/);
});

test("the backup image copies every file the backup scripts import, and no packages are needed", () => {
  const copied = new Set<string>();
  for (const m of backupDockerfile.matchAll(/^COPY (.+) \.\/(\S*)$/gm)) {
    const [srcs, dest] = [m[1].split(/\s+/), m[2]];
    for (const f of srcs) copied.add(dest ? `${dest}${f.slice(f.lastIndexOf("/") + 1)}` : f);
  }
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    assert.ok(copied.has(file), `web/Dockerfile.backup does not copy ${file}`);
    const text = read(`../${file}`);
    for (const [, spec] of text.matchAll(/^import [^;]*? from "([^"]+)";/gm)) {
      if (spec.startsWith(".")) walk(new URL(spec, `file:///${file}`).pathname.slice(1));
      else assert.match(spec, /^node:/, `${file} imports ${spec}, which the backup image doesn't install`);
    }
    for (const [, spec] of text.matchAll(/runScript\("([^"]+)"/g)) walk(new URL(spec, `file:///${file}`).pathname.slice(1));
  };
  walk("scripts/backup-cron.ts");
  for (const f of ["scripts/backup.ts", "scripts/restore.ts", "src/lib/backup.ts"]) assert.ok(seen.has(f), `${f} is not reached`);
});

/** Runs one named step's script from a workflow file with this environment. */
function runStep(yml: string, name: string, env: Record<string, string>, cwd?: string) {
  const step = yml.slice(yml.indexOf(`- name: ${name}\n`));
  const lines = step.slice(step.indexOf("run: |\n") + "run: |\n".length).split("\n");
  const indent = lines[0].match(/^ */)![0];
  const body = lines.slice(0, lines.findIndex((l) => l.trim() && !l.startsWith(indent))).join("\n");
  return spawnSync("bash", ["-eo", "pipefail", "-c", body], { env: { PATH: process.env.PATH, ...env } as unknown as NodeJS.ProcessEnv, cwd, encoding: "utf8" });
}

test("the restore test fails and names the secrets that are missing", () => {
  const all = { R2_ENDPOINT: "a", R2_ACCESS_KEY_ID: "b", R2_SECRET_ACCESS_KEY: "c", BACKUP_PRIVATE_KEY: "d" };
  assert.equal(runStep(restoreWorkflow, "Check the secrets are set", all).status, 0);
  const none = runStep(restoreWorkflow, "Check the secrets are set", {});
  assert.equal(none.status, 1);
  for (const key of Object.keys(all)) assert.match(none.stdout, new RegExp(key));
  assert.equal(runStep(restoreWorkflow, "Check the secrets are set", { ...all, BACKUP_PRIVATE_KEY: "" }).status, 1);
  assert.doesNotMatch(restoreWorkflow, /\n    if: /, "nothing skips the job");
});

test("the restore test runs weekly and by hand", () => {
  assert.match(restoreWorkflow, /schedule:\n\s+# .*\n\s+- cron: "43 5 \* \* 0"/);
  assert.match(restoreWorkflow, /workflow_dispatch:/);
  assert.match(restoreWorkflow, /image: postgres:17\n/);
  assert.match(restoreWorkflow, /postgresql-client-17/);
  assert.match(restoreWorkflow, /scripts\/restore\.ts check latest/);
  assert.match(restoreWorkflow, /scripts\/restore\.ts load latest/);
  assert.match(restoreWorkflow, /BACKUP_PREFIX: \$\{\{ vars\.BACKUP_PREFIX \}\}/);
  for (const key of [...R2_KEYS, "BACKUP_PRIVATE_KEY"]) assert.match(restoreWorkflow, new RegExp(`${key}: \\$\\{\\{ secrets\\.${key} \\}\\}`));
  // The private key reaches only the step that decrypts.
  assert.equal(restoreWorkflow.match(/BACKUP_PRIVATE_KEY: \$\{\{ secrets\.BACKUP_PRIVATE_KEY \}\}/g)?.length, 2);
  assert.match(restoreWorkflow, /if: always\(\)\n\s+run: rm -rf "\$RESTORE_DIR"/);
});

test("web-compose.yml runs the job worker every minute with CRON_SECRET, over the private network", () => {
  const cron = compose.slice(compose.indexOf("\n  cron:"));
  assert.ok(compose.includes("\n  cron:"), "no cron service");
  assert.match(cron, /CRON_SECRET: \$\{CRON_SECRET:-\}/);
  assert.match(cron, /Authorization: Bearer \$\$CRON_SECRET/);
  assert.match(cron, /http:\/\/web-new:3000\/api\/worker/);
  assert.match(cron, /sleep 60/);
});

test("web-compose.yml sends the app's database calls straight to this VPS", () => {
  assert.match(compose, /extra_hosts:\n\s+- "db\.morningtelos\.com:host-gateway"/);
});


test("the app answers at chat.morningtelos.com only, ahead of the old app's router", () => {
  const web = service("web-new");
  assert.match(web, /routers\.morningtelos-web\.rule=Host\(`chat\.morningtelos\.com`\)\n/);
  assert.match(web, /routers\.morningtelos-web\.priority=\d{3,}/);
  assert.doesNotMatch(compose, /new\.morningtelos\.com/);
});

test("the app never gets the deploy's database address", () => {
  assert.equal(compose.includes("MIGRATE_DATABASE_URL"), false);
});

test("deploy-web.sh updates the database with the new image before it restarts the app", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const migrate = sh.indexOf("node scripts/migrate.mjs");
  assert.ok(migrate > sh.indexOf("pull"), "migrate after pull");
  assert.ok(migrate < sh.indexOf('"${COMPOSE[@]}" up -d'), "migrate before up -d");
  const docker = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /COPY --from=build \/app\/supabase \.\/supabase/);
  assert.match(docker, /COPY --from=build \/app\/scripts\/migrate\.mjs/);
});

test("the deploy finds the database itself and never prints its password", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  assert.match(sh, /supabase\/postgres:\*/);
  assert.match(sh, /MIGRATE_DB_NETWORK:-sb-morningtelos/);
  assert.match(sh, /docker run --rm --network "\$\{db#\*@\}"/);
  assert.match(sh, /sed -n 's\/\^POSTGRES_PASSWORD=\/\/p'/);
  assert.equal(/echo[^\n]*PGPASSWORD|set -x/.test(sh), false);
});

test("the deploy script updates itself from the new image", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const pull = sh.indexOf('"${COMPOSE[@]}" pull');
  const swap = sh.indexOf('exec bash "$NEW"');
  const migrate = sh.indexOf("node scripts/migrate.mjs");
  assert.ok(pull > 0 && swap > pull && migrate > swap, "it swaps in the newest copy after pull and before the database update");
  assert.match(sh, /--entrypoint cat "\$IMAGE" deploy-web\.sh/);
  assert.match(sh, /DEPLOY_DIR:-/);
  assert.match(sh, /trap 'rm -f "\$DEPLOY_TMP"' EXIT/);
});

test("the app image carries the newest deploy script", () => {
  const wf = readFileSync(new URL("../../.github/workflows/build-images.yml", import.meta.url), "utf8");
  assert.match(wf, /cp deploy\/deploy-web\.sh web\/deploy-web\.sh/);
  const docker = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /COPY --from=build \/app\/deploy-web\.sh \.\/deploy-web\.sh/);
});

test("every deploy refreshes the website at the commit being deployed", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const wf = readFileSync(new URL("../../.github/workflows/build-images.yml", import.meta.url), "utf8");
  const site = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");
  // The workflow runs on website changes and hands the server this commit.
  assert.match(wf, /- "site\/\*\*"/);
  assert.match(wf, /deploy-web\.sh "\$GITHUB_SHA"/);
  // The deploy can run with no app build, when only the website changed.
  assert.match(wf, /needs\.build\.result == 'skipped'/);
  // It fails unless morningtelos.com serves this commit's pages.
  assert.match(wf, /Check the website serves this commit/);
  // The server script reads the commit and recreates only the website container, with its own file on top.
  assert.match(sh, /SSH_ORIGINAL_COMMAND/);
  assert.match(sh, /-f "\$override" up -d --no-deps --force-recreate web/);
  assert.ok(sh.indexOf("refresh_site ||") > sh.indexOf('"${COMPOSE[@]}" up -d'), "the website refreshes after the app");
  // The command in that file is the same as the website's in docker-compose.yml, apart from the commit.
  const lines = (text: string, from: string) => {
    const start = text.indexOf("set -e;", text.indexOf(from));
    const end = text.indexOf("daemon off;'", start);
    return text.slice(start, end).split("\n").map((l) => l.trim().replace(/tar\.gz\/\S+;/, "tar.gz/REF;"));
  };
  assert.deepEqual(lines(sh, "write_site_override()"), lines(site, "  web:"));
  // The self-update keeps the commit passed by hand.
  assert.match(sh, /exec bash "\$NEW" "\$@"/);
});

test("scripts/deploy.sh no longer talks to the destroyed Hostinger server", () => {
  const sh = readFileSync(new URL("../../scripts/deploy.sh", import.meta.url), "utf8");
  assert.equal(/hostinger/i.test(sh), false);
  assert.match(sh, /gh workflow run build-images\.yml/);
});

/** The names deploy-web.sh takes from GitHub (its GIVEN_NAMES line). */
const givenNames = () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const line = sh.split("\n").find((l) => l.startsWith('GIVEN_NAMES="')) ?? "";
  return line.slice('GIVEN_NAMES="'.length, -'"'.length).split(" ");
};
const GITHUB_KEYS = ["MOLTSETS_API_KEY", "TELNYX_API_KEY", "TELNYX_FROM", "TELNYX_MESSAGING_PROFILE_ID", "TELNYX_PUBLIC_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_BOT_USERNAME", "TELEGRAM_WEBHOOK_SECRET", "DEEPGRAM_API_KEY", "COMPOSIO_AUTH_CONFIG_GOOGLEMEET", "STRIPE_SECRET_KEY", "SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET"];

test("the deploy takes only an allow-list of keys from GitHub, and the workflow sends each of them from a secret", () => {
  assert.deepEqual(givenNames(), GITHUB_KEYS);
  const web = service("web-new");
  GITHUB_KEYS.forEach((key) => {
    assert.ok(workflow.includes(`${key}: \${{ secrets.${key} }}`), `the workflow doesn't read the ${key} secret`);
    assert.ok(exampleKeys.includes(key), `${key} isn't in .env.example`);
    assert.ok(web.includes(`${key}: \${${key}:-}`), `web-compose.yml doesn't pass ${key}`);
  });
  const sendLoop = workflow.split("\n").find((l) => l.trim().startsWith("for name in TELNYX_API_KEY")) ?? "";
  assert.deepEqual(sendLoop.trim().slice("for name in ".length, -"; do".length).split(" "), GITHUB_KEYS.slice(1), "the workflow sends every other key");
  // The keys ride on one line that starts with MOLTSETS_API_KEY=, which an older copy on the server hands on whole.
  assert.ok(workflow.includes(`keys="MOLTSETS_API_KEY=`));
  assert.ok(workflow.includes(`printf '%s\\n' "$keys" |`));
});

test("the deploy saves GitHub's keys without printing them, and the app gets them even from an older compose file", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  // An older copy hands keys on through GIVEN_MOLTSETS_KEY; this one through GIVEN_KEYS.
  assert.ok(sh.includes('GIVEN_KEYS="MOLTSETS_API_KEY=$GIVEN_MOLTSETS_KEY"'));
  assert.ok(sh.includes('export GIVEN_KEYS="${GIVEN_KEYS:-}"'));
  assert.ok(sh.indexOf("read -r -t 5 line") < sh.indexOf('SELF=$(readlink'), "stdin is read before anything else");
  assert.ok(sh.includes('save_env "$name" "$value"'));
  assert.ok(sh.includes('echo "deploy: using $name from GitHub"'));
  assert.equal(sh.includes("echo \"deploy: using $name from GitHub: $value"), false);
  // Saved keys load first, then GitHub's win, all before the app restarts.
  const order = ["\nload_saved_stripe\n", "\ntake_given_keys\n", '"${COMPOSE[@]}" up -d'].map((s) => sh.indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), "load, take, then up");
  // The keys file goes on top of the server's compose file for every compose call, and holds names only.
  assert.ok(sh.includes('COMPOSE+=(-f "$KEYS_OVERRIDE")'));
  assert.ok(sh.indexOf('COMPOSE+=(-f "$KEYS_OVERRIDE")') < sh.indexOf('"${COMPOSE[@]}" pull'));
  assert.ok(sh.includes("printf '      %s: ${%s:-}\\n' \"$name\" \"$name\""));
});

test("the deploy points the Telegram bot at the app after the restart, only with the keys, and never on a command line", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const fn = sh.slice(sh.indexOf("setup_telegram() {"), sh.indexOf("\n}\n", sh.indexOf("setup_telegram() {")));
  assert.ok(fn.includes('[ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_WEBHOOK_SECRET:-}" ]'), "runs only with the token and the secret");
  assert.ok(fn.includes("-e TELEGRAM_BOT_TOKEN -e TELEGRAM_BOT_USERNAME -e TELEGRAM_WEBHOOK_SECRET"), "the keys go through the environment");
  assert.ok(!fn.includes("$TELEGRAM_BOT_TOKEN") && !fn.includes("${TELEGRAM_BOT_TOKEN}"), "the token is never written out");
  assert.ok(fn.includes("/api/telegram/inbound") && fn.includes("scripts/telegram-setup.mjs"));
  assert.ok(fn.includes("return 0"), "a Telegram problem never stops the deploy");
  assert.ok(sh.indexOf("\nsetup_telegram\n") > sh.indexOf('"${COMPOSE[@]}" up -d'), "after the app restarts with the route");
  const dockerfile = read("../Dockerfile");
  assert.ok(dockerfile.includes("/app/scripts/telegram-setup.mjs") && dockerfile.includes("/app/src/lib/telegramApi.ts"), "the image carries the script and what it reads");
});

test("a Stripe key from GitHub wins over the saved one, and only a live secret key counts", () => {
  const sh = readFileSync(new URL("../../deploy/deploy-web.sh", import.meta.url), "utf8");
  const start = sh.indexOf("SAFE_VALUE='");
  const take = sh.slice(start, sh.indexOf("\n}\n", sh.indexOf("take_given_keys() {")) + "\n}\n".length);
  const script = `GIVEN_NAMES=STRIPE_SECRET_KEY\ngiven() { printf '%s' "$FROM_GITHUB"; }\nsave_env() { export "$1=$2"; }\n${take}\ntake_given_keys >/dev/null 2>&1\nprintf '%s' "$STRIPE_SECRET_KEY"`;
  const keyAfter = (fromGithub: string) =>
    execFileSync("bash", ["-euo", "pipefail", "-c", script], { env: { PATH: process.env.PATH, FROM_GITHUB: fromGithub, STRIPE_SECRET_KEY: "saved" }, encoding: "utf8" });
  // Built here so no key-shaped text sits in the code.
  const live = (kind: string) => [kind, "live", "abc123"].join("_");
  assert.equal(keyAfter(live("rk")), live("rk"));
  assert.equal(keyAfter(live("sk")), live("sk"));
  assert.equal(keyAfter(live("pk")), "saved", "a publishable key is skipped");
  assert.equal(keyAfter(["sk", "test", "abc123"].join("_")), "saved", "a test key is skipped");
  assert.equal(keyAfter(""), "saved", "no key keeps the saved one");
  // Another app's key is copied only after GitHub's had its turn, and Stripe is set up with the winner.
  const order = ["\ntake_given_keys\n", "\ncopy_stripe_key\n", "\nsetup_stripe\n"].map((s) => sh.indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), "take, copy, then set up");
});

test("the app hears docker's stop signal itself and gets time to finish", () => {
  const cmd = JSON.parse(/^CMD (\[.*\])$/m.exec(read("../Dockerfile"))![1]) as string[];
  assert.equal(cmd[0], "node", "npx or a shell in front would take the signal and cut the app off");
  assert.ok(existsSync(new URL(`../${cmd[1]}`, import.meta.url)), cmd[1]);
  assert.match(service("web-new"), /\n {4}stop_grace_period: 30s\n/);
});

test("every container's log has a size limit, and only the app has a memory limit", () => {
  for (const [file, yml] of [["web-compose.yml", compose], ["docker-compose.yml", read("../../docker-compose.yml")]]) {
    const services = yml.slice(yml.indexOf("\nservices:\n") + 1).split(/\n(?=\S)/)[0];
    const blocks = services.split(/\n(?= {2}[a-z][a-z-]*:\n)/).slice(1);
    assert.ok(blocks.length >= 4, `${file}: ${blocks.length}`);
    for (const b of blocks) assert.match(b, /\n {4}logging: \*logs(\n|$)/, `${file}: ${b.split("\n")[0]}`);
    assert.match(yml, /\nx-logs: &logs\n {2}driver: json-file\n {2}options: \{ max-size: "10m", max-file: "5" \}\n/);
    assert.deepEqual(blocks.filter((b) => /mem_limit/.test(b)).map((b) => b.split(":")[0].trim()), file === "web-compose.yml" ? ["web-new"] : []);
  }
  assert.match(service("web-new"), /\n {4}mem_limit: 4g\n/);
});

test("an app change still goes out when a website change follows it, whatever happened to its own run", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mt-compare-"));
  try {
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" }).trim();
    const commit = (file: string, text: string) => {
      mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(dir, file), text);
      git("add", file);
      git("commit", "-qm", file);
      return git("rev-parse", "HEAD");
    };
    mkdirSync(path.join(dir, "bin"));
    writeFileSync(path.join(dir, "bin", "curl"), '#!/bin/sh\n[ -n "$LIVE" ] || exit 22\necho "{\\"commit\\":\\"$LIVE\\"}"\n');
    chmodSync(path.join(dir, "bin", "curl"), 0o755);
    const builds = (LIVE: string, ALWAYS = "false") => {
      const out = path.join(dir, "output");
      writeFileSync(out, "");
      const r = runStep(workflow, "Compare with the live version", { PATH: `${dir}/bin:${process.env.PATH}`, GITHUB_OUTPUT: out, APP_URL: "https://app.test", LIVE, ALWAYS }, dir);
      assert.equal(r.status, 0, r.stderr);
      return readFileSync(out, "utf8").trim() === "app=true";
    };
    git("init", "-q");
    const first = commit("web/app.ts", "1");
    const site = commit("site/index.html", "1");
    assert.equal(builds(first), false, "only the website changed since the live version");
    commit("web/app.ts", "2");
    const last = commit("site/index.html", "2");
    assert.equal(builds(site), true, "the app change before this website change isn't live yet");
    assert.equal(builds(last), false);
    assert.equal(builds(last, "true"), true, "started by hand");
    assert.equal(builds(""), true, "the app doesn't answer");
    assert.equal(builds("f".repeat(40)), true, "the live commit isn't in this history");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.match(workflow, /\nconcurrency:\n {2}group: build-images-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false\n/);
  assert.match(workflow, /fetch-depth: 0/);
});

test("nothing is built or deployed unless the tests pass", () => {
  const job = (name: string) => workflow.slice(workflow.indexOf(`\n  ${name}:\n`)).split(/\n(?= {2}[a-z]+:\n)/)[1];
  for (const cmd of ["npm run lint", "npm run typecheck", "npm test"]) assert.ok(job("test").includes(`- run: ${cmd}\n`), cmd);
  assert.match(job("build"), /needs: \[changes, test\]/);
  // A skipped build is fine only when the app had nothing new.
  assert.match(job("deploy"), /needs\.build\.result == 'skipped' && needs\.changes\.outputs\.app == 'false'/);
});

test("the rollback workflow runs the server's rollback with the deploy's key, never during a deploy", () => {
  const rollback = read("../../.github/workflows/rollback.yml");
  assert.match(rollback, /group: deploy-production\n/);
  assert.match(rollback, /WORDS: rollback \$\{\{ inputs\.dry_run && 'dry-run' \|\| '' \}\}/);
  assert.match(rollback, /"deploy-web\.sh \$WORDS"/);
});
