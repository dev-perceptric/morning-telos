// The app's menu (src/lib/menu.ts): the four places and Settings, who sees Staff, and which place and tabs each page shows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { menuAt, menuFor, phoneMenu } from "../src/lib/menu.ts";
import { parseRoute, routePath, WORK, type Route } from "../src/lib/routes.ts";

const customer = menuFor(false);
const staff = menuFor(true);
const at = (path: string, items = customer) => menuAt(items, parseRoute(path).page);
const UUID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

test("four places and Settings for customers, and Staff on top of that for staff", () => {
  assert.deepEqual(customer.map((i) => i.label), ["Chats", "Inbox", "Spaces", "Automations", "Settings"]);
  assert.deepEqual(staff.map((i) => i.label), ["Chats", "Inbox", "Spaces", "Automations", "Settings", "Staff"]);
});

test("customers never get a link to the staff console, and there is no team page to open", () => {
  const paths = customer.flatMap((i) => [i.path, ...i.tabs.map((t) => t.path)]);
  assert.ok(!paths.includes("/staff"));
  for (const p of [...paths, "/staff"]) assert.ok(!p.startsWith("/team"), p);
  assert.equal(at("/staff").place, null);
  assert.equal(at("/staff", staff).place, "staff");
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

test("only Needs your approval, under Chats, carries the count of approvals waiting", () => {
  const counted = customer.flatMap((i) => i.tabs.filter((t) => t.count).map((t) => [i.id, t.label, t.path]));
  assert.deepEqual(counted, [["chats", "Needs your approval", "/approvals"]]);
});

test("pages that left the menu open from their old address, in their new place", () => {
  const cases: [string, string, Route["page"]][] = [
    ["/use-cases", "chats", "home"],
    ["/approvals/12", "chats", "approvals"],
    ["/routines", "automations", "automations"],
    ["/jobs", "automations", "automations"],
    ["/team/archon", "automations", "automations"],
    ["/meetings", "spaces", "meetings"],
    ["/team", "settings", "settings"],
    ["/team/sales", "chats", "home"],
    ["/settings/telos", "settings", "settings"],
    ["/knowledge", "settings", "settings"],
    ["/knowledge/start", "settings", "settings"],
    ["/memory", "settings", "settings"],
    ["/integrations", "settings", "settings"],
    ["/settings/apps", "settings", "settings"],
    ["/billing", "settings", "settings"],
  ];
  for (const [path, place, tab] of cases) assert.deepEqual([at(path).place, at(path).tab], [place, tab], path);
});

test("tabs show where a place has more than one page, but not on one chat or one kind of work", () => {
  assert.deepEqual(at("/").tabs.map((t) => t.label), ["New chat", "All chats", "Needs your approval"]);
  assert.deepEqual(at("/spaces").tabs.map((t) => t.label), ["Spaces", "Meetings"]);
  assert.deepEqual(at("/meetings").tabs.map((t) => t.label), ["Spaces", "Meetings"]);
  for (const p of ["/inbox", "/automations", "/settings"]) assert.deepEqual(at(p).tabs, [], p);
  for (const p of ["/chat", `/chat/${UUID}`]) assert.deepEqual(at(p), { place: "chats", tab: "chats", tabs: [] });
  for (const w of Object.keys(WORK)) assert.deepEqual(at(`/work/${w}`), { place: "chats", tab: "home", tabs: [] }, w);
});

test("the Inbox and Spaces are for every customer, not staff first", () => {
  for (const items of [customer, staff]) {
    assert.equal(at("/inbox", items).place, "inbox");
    assert.equal(at("/spaces", items).place, "spaces");
    assert.equal(at(`/spaces/${UUID}`, items).place, "spaces");
  }
});

test("the phone: the four places on the bar and the rest in More, with nothing lost", () => {
  for (const items of [customer, staff]) {
    const { bar, more } = phoneMenu(items);
    assert.deepEqual(bar.map((i) => i.label), ["Chats", "Inbox", "Spaces", "Automations"]);
    assert.deepEqual([...bar, ...more], items);
  }
});
