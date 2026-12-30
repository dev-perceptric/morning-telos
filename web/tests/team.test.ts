// Telos (src/lib/team.ts): one assistant under eight saved keys, its areas of work, the names people used before, and
// the lists in SQL that must match.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { MODEL_CHOICES, MODELS, modelFor, ROUTINE_MODEL } from "../src/lib/models.ts";
import { agentByGod, agentFace, AGENTS, AUTOMATION_RULES, CONNECT_HELP, ESCALATE, isAgentKey, JOBS, LEAD, ORDER, SHARED_RULES, SOCIAL_FLOW, workingAgents } from "../src/lib/team.ts";

test("one assistant: every saved key is Telos, and only Telos takes work", () => {
  // Saved rows still carry these keys, so they stay, in this order.
  assert.deepEqual(ORDER, ["chief", "sales", "support", "forms", "email", "social", "seo", "web"]);
  assert.deepEqual(Object.keys(AGENTS), ORDER);
  for (const k of ORDER) assert.deepEqual(AGENTS[k], { ...AGENTS.chief, key: k }, k);
  assert.equal(AGENTS.chief.god, "Telos");
  assert.deepEqual(AGENTS.chief.apps, ["*"]);
  assert.equal(LEAD, "chief");
  assert.deepEqual(workingAgents(), [LEAD]);
  assert.ok(isAgentKey("sales") && !isAgentKey("telos") && !isAgentKey("toString") && !isAgentKey(null));
});

test("every area of work has a title and rules, in plain words that name nobody but Telos", () => {
  assert.deepEqual(Object.keys(JOBS), ORDER);
  assert.deepEqual(ORDER.map((k) => JOBS[k].title), ["Running the day", "Leads and sales", "Customer questions", "Calendar, meetings and tasks", "Email campaigns", "Social media and ads", "Getting found online", "Automations"]);
  const text = [AGENTS.chief.job, ...SHARED_RULES, ...ORDER.flatMap((k) => JOBS[k].rules)];
  for (const t of text) {
    assert.doesNotMatch(t, /[—–]/, t);
    assert.doesNotMatch(t, /\b(Alexander|Midas|Irene|Cleo|Cyrus|Leo|Theseus|Archon)\b|teammate/i, t);
  }
  for (const k of ORDER) assert.ok(JOBS[k].rules.length >= 2, k);
  for (const s of AGENTS.chief.job.split(/\. /)) assert.ok(s.split(" ").length <= 25, s);
});

test("the rules that keep the owner in charge are there: the approval before anything goes out, the hand over of hard questions, honest facts", () => {
  assert.match(SHARED_RULES.join(" "), /Never send, book, post or change anything without the owner's approval, unless the owner put you on autopilot\./);
  assert.ok(JOBS.support.rules.includes(ESCALATE));
  assert.match(ESCALATE, /refunds, legal questions, medical questions or angry customers/);
  for (const line of CONNECT_HELP) assert.ok(JOBS.chief.rules.includes(line));
  for (const line of SOCIAL_FLOW) assert.ok(JOBS.social.rules.includes(line));
  // The apps for each kind of work, and the useful part in chat when one isn't connected.
  for (const [k, apps] of [["sales", /HubSpot/], ["support", /Zendesk/], ["forms", /Google Calendar or Calendly/], ["email", /Gmail or Outlook/]] as const) {
    assert.match(JOBS[k].rules[0], apps, k);
    assert.match(JOBS[k].rules[0], /show a connect_apps card/, k);
  }
  for (const k of ["sales", "forms", "email"] as const) assert.match(JOBS[k].rules.join(" "), /Never invent/, k);
});

test("automations: made off, the owner's approval for anything live, and no passwords in chat", () => {
  for (const line of AUTOMATION_RULES) assert.ok(JOBS.web.rules.includes(line));
  const rules = JOBS.web.rules.join(" ");
  assert.match(rules, /A new automation is saved off/);
  assert.match(rules, /use save_schedule/);
  assert.match(rules, /Never turn on, change a live automation, turn off or delete one without the owner's approval, unless the owner put you on autopilot\./);
  assert.match(rules, /Never ask for a password, key or code in chat\./);
  assert.match(rules, /Never invent/);
  assert.doesNotMatch(rules, /Framer|Webflow|Shopify|publish_site/);
});

test("Telos's picture is in public/img", () => {
  assert.ok(existsSync(new URL(`../public${agentFace()}`, import.meta.url)), `${agentFace()} is missing`);
});

test("the SQL agent and model lists match team.ts and models.ts", () => {
  const sql = readFileSync(new URL("../supabase/011_ai_team.sql", import.meta.url), "utf8");
  const agentLists = [...sql.matchAll(/agent in \(([^)]+)\)/g)].map((m) => m[1].split(",").map((s) => s.trim().replace(/'/g, "")));
  assert.ok(agentLists.length >= 3, "messages, agent_prefs and ai_usage each check the agent");
  for (const list of agentLists) assert.deepEqual(list, ORDER);
  // Approvals and activity (013) check the agent the same way.
  const approvals = readFileSync(new URL("../supabase/013_approvals.sql", import.meta.url), "utf8");
  const more = [...approvals.matchAll(/agent in \(([^)]+)\)/g)].map((m) => m[1].split(",").map((s) => s.trim().replace(/'/g, "")));
  assert.equal(more.length, 2, "approvals and activity each check the agent");
  for (const list of more) assert.deepEqual(list, ORDER);
  const models = sql.match(/model in \(([^)]+)\)/)![1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(models, [...MODEL_CHOICES]);
});

test("the agent lists in 014 (routines, skills, memories) match team.ts", () => {
  const sql = readFileSync(new URL("../supabase/014_routines_skills_memory.sql", import.meta.url), "utf8");
  const lists = [...sql.matchAll(/agent in \(([^)]+)\)/g)].map((m) => m[1].split(",").map((s) => s.trim().replace(/'/g, "")));
  assert.equal(lists.length, 3);
  for (const list of lists) assert.deepEqual(list, ORDER);
});

test("agentByGod: Telos, and every name a teammate had before, is Telos; anyone else is nobody", () => {
  for (const n of ["Telos", "TELOS", "Alexander", "Midas", "Irene", "Cleo", "Cyrus", "Leo", "Theseus", "Archon", "ATHENA", "Hermes", "Hestia", "Hora", "Iris", "Aphrodite", "Artemis", "hephaestus"]) assert.equal(agentByGod(n), LEAD, n);
  for (const n of ["Zeus", "", "toString", undefined, null, 7]) assert.equal(agentByGod(n), null, String(n));
});

test("modelFor: an explicit choice, then the agent's setting, then auto", () => {
  assert.equal(modelFor("haiku", "sonnet"), MODELS.haiku);
  assert.equal(modelFor("auto", "sonnet"), MODELS.sonnet);
  assert.equal(modelFor(null, "opus"), MODELS.opus);
  assert.equal(modelFor("gpt", "nope"), MODELS.auto);
  // The team's default is the current Sonnet; Opus stays a choice in the picker.
  assert.equal(MODELS.auto, "claude-sonnet-5-5");
  assert.equal(MODELS.opus, "claude-opus-5-5");
  assert.equal(modelFor(null), "claude-sonnet-5-5");
  assert.equal(modelFor(ROUTINE_MODEL, "opus"), "claude-sonnet-5-5");
});
