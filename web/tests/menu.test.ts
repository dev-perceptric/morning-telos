// The app's menu (src/lib/menu.ts): the six places, who sees what, and which place and tabs each page shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { menuAt, menuFor, phoneMenu, STAFF_FIRST } from "../src/lib/menu.ts";
import { parseRoute, routePath, type Route } from "../src/lib/routes.ts";

const customer = menuFor(false);
const staff = menuFor(true);
const at = (path: string, items = customer) => menuAt(items, parseRoute(path).page);
const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

test("six places for customers, and Staff on top of that for staff", () => {
  assert.deepEqual(customer.map((i) => i.label), ["Home", "Chats", "Jobs", "Meetings", "Team", "Settings"]);
  assert.deepEqual(staff.map((i) => i.label), ["Home", "Chats", "Jobs", "Inbox", "Team", "Settings", "Staff"]);
});

test("the sidebar leaves out Chats, because it lists them itself", () => {
  for (const items of [customer, staff]) assert.deepEqual(items.filter((i) => i.phoneOnly).map((i) => i.id), ["chats"]);
});

test("customers never get a link to a staff-first page", () => {
  const paths = customer.flatMap((i) => [i.path, ...i.tabs.map((t) => t.path)]);
  for (const p of STAFF_FIRST) assert.ok(!paths.includes(p), p);
  assert.ok(!paths.includes("/staff"));
  assert.ok(paths.includes("/meetings"));
});

test("every address in the menu opens its own page, and lights up its own place", () => {
  for (const items of [customer, staff])
    for (const i of items) {
      assert.equal(menuAt(items, parseRoute(i.path).page).place, i.id, i.path);
      for (const t of i.tabs) {
        assert.equal(parseRoute(t.path).page, t.page);
        assert.equal(routePath(parseRoute(t.path)), t.path);
        assert.deepEqual([menuAt(items, t.page).place, menuAt(items, t.page).tab], [i.id, t.page]);
      }
    }
});

test("pages that left the menu open from their old address, in their new place", () => {
  const cases: [string, string, Route["page"]][] = [
    ["/use-cases", "home", "useCases"],
    ["/approvals/12", "home", "approvals"],
    ["/automations", "jobs", "routines"],
    ["/routines", "jobs", "routines"],
    ["/jobs", "jobs", "routines"],
    ["/meetings", "inbox", "meetings"],
    ["/knowledge", "team", "knowledge"],
    ["/knowledge/start", "team", "knowledge"],
    ["/memory", "team", "memory"],
    ["/integrations", "settings", "settings"],
    ["/settings/apps", "settings", "settings"],
    ["/billing", "settings", "settings"],
  ];
  for (const [path, place, tab] of cases) assert.deepEqual([at(path).place, at(path).tab], [place, tab], path);
});

test("tabs show where a place has more than one page, but not on one chat or one teammate", () => {
  assert.deepEqual(at("/").tabs.map((t) => t.label), ["Overview", "Use cases", "Approvals"]);
  // Work on a schedule and work that starts by itself share one page.
  assert.deepEqual(at("/jobs").tabs, []);
  assert.deepEqual(at("/meetings").tabs, []);
  assert.deepEqual(at("/meetings", staff).tabs.map((t) => t.label), ["Email", "Meetings"]);
  assert.deepEqual(at("/settings").tabs, []);
  for (const p of ["/chat", `/chat/${UUID}`]) assert.deepEqual(at(p), { place: "chats", tab: "chats", tabs: [] });
  assert.deepEqual([at("/team/sales").place, at("/team/sales").tabs], ["team", []]);
});

test("staff-first addresses: Home for customers, the page itself for staff", () => {
  assert.equal(at("/inbox").place, "home");
  assert.equal(at("/spaces").place, "home");
  assert.equal(at("/inbox", staff).place, "inbox");
  // Spaces isn't in the menu, so nothing lights up.
  assert.deepEqual([at("/spaces", staff).place, at("/spaces", staff).tabs], [null, []]);
});

test("the phone: four places and More, with nothing lost", () => {
  for (const items of [customer, staff]) {
    const { bar, more } = phoneMenu(items);
    assert.deepEqual(bar.map((i) => i.label), ["Home", "Chats", "Jobs", "Team"]);
    assert.equal(bar.length + more.length, items.length);
  }
});
