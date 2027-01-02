// The pages about two apps working together (site/integrations/gmail/slack/). scripts/build_pairs.py makes them.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ASK_MAX, askFromLink } from "../src/lib/emailLinks.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
const python = (code: string) => execFileSync("python3", ["-c", `import sys, json; sys.path.insert(0, 'scripts'); import build_solutions; import build_pairs as b; ${code}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const made = JSON.parse(python("print(json.dumps(b.built()))")) as Record<string, string>;
const main = (html: string) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));

test("the pair pages are the ones the builder makes, in the sitemap, and linked from both apps", () => {
  assert.ok(Object.keys(made).length >= 3);
  for (const [path, html] of Object.entries(made)) {
    // The menu is added to every page by build_menu.py, so only the page's own part is compared.
    assert.ok(main(read(`site/${path}/index.html`)) === main(html), `${path}: run python3 scripts/build_solutions.py and scripts/build_menu.py`);
    assert.ok(read("site/sitemap.xml").includes(`<loc>https://morningtelos.com/${path}/</loc>`), path);
    for (const app of path.split("/").slice(1)) assert.ok(read(`site/integrations/${app}/index.html`).includes(`href="/${path}/"`), `${app} links to ${path}`);
    // Matches href="/integrations/gmail/" and src="/img/a.webp", nothing in href="https://x.com/".
    // https://regex101.com/?regex=%28%3F%3Asrc%7Chref%29%3D%22%5C%2F%28%5B%5E%22%23%5D%2B%29%22&flags=g&testString=href%3D%22%2Fintegrations%2Fgmail%2F%22
    for (const [, to] of main(html).matchAll(/(?:src|href)="\/([^"#]+)"/g)) assert.ok(existsSync(new URL(`site/${to.endsWith("/") ? `${to}index.html` : to}`, ROOT)), `${path}: ${to}`);
  }
});

test("each ready-made job opens the app with its whole message typed in", () => {
  const jobs = JSON.parse(python("print(json.dumps([[b.address(p), j[2], b.html.unescape(b.link(p, j[2]))] for p in b.PAIRS for j in p['jobs']]))")) as [string, string, string][];
  for (const [path, message, link] of jobs) {
    assert.ok(message.length <= ASK_MAX, message);
    const url = new URL(link);
    assert.equal(askFromLink(url.search), message);
    assert.equal(url.hash, "#signup");
    assert.ok(made[path].includes(link.replaceAll("&", "&amp;")), message);
  }
});

test("the build stops when a job uses something the app can't do", () => {
  const swap = (slug: string) => `p = b.PAIRS[0]; j = p['jobs'][0]; p['jobs'][0] = (*j[:4], ['${slug}', 'SLACK_SEND_MESSAGE'])\ntry: b.check(); print('built')\nexcept AssertionError as e: print(e)`;
  assert.match(python(swap("GMAIL_READ_MINDS")), /can't be used/);
  assert.match(python(swap("GMAIL_FETCH_EMAILS")), /start with a trigger/);
});
