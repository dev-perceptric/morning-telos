// The phase 1 gate (issue #18): a stranger signs up, pays, invites a member and deletes the workspace, with no help.
// It drives a real browser against a staging copy of the app, so it runs only when E2E_BASE_URL is set:
//
//   cd web && npx playwright install chromium     (once)
//   E2E_BASE_URL=https://staging.example.com npm run e2e
//
// What staging needs (all of it lives on the staging server; this file reads no keys):
// - Supabase with sign-up email confirmation off (GOTRUE_MAILER_AUTOCONFIRM=true), so a new account gets straight in
// - Stripe test-mode keys, the prices from `npm run stripe:setup`, and a test-mode webhook to /api/billing/webhook
// - Resend, so the invite email goes out
// - Turnstile off, or Cloudflare's always-pass test keys
//
// Every address it uses is Resend's test inbox (delivered+...@resend.dev), so no real person gets mail.
// A failed run still deletes the workspace it made. Screenshots of a failure go to E2E_SCREENSHOTS (default: the temp folder).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright";

// How long each kind of wait may take, in milliseconds.
const PAGE_WAIT_MS = 20_000;
const SIGNUP_WAIT_MS = 30_000;
const CHECKOUT_WAIT_MS = 30_000;
const PAYMENT_WAIT_MS = 60_000;
const WEBHOOK_WAIT_MS = 90_000;
const RELOAD_EVERY_MS = 5_000;
const DELETE_WAIT_MS = 30_000;
const TEST_WAIT_MS = 300_000;

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 900;
const HEADING_LEVEL = 2;
const RUN_ID_BASE = 36;
const RUN_ID_BYTES = 3;
const PASSWORD_BYTES = 12;
const EXPIRY_YEARS_AHEAD = 5;
const TWO_DIGIT_YEAR = 100;

// The trial's line in the workspace menu: matches "Free trial, 14 days left" and "Free trial, 1 day left", not "Free trial ended".
// https://regex101.com/?regex=%5EFree%20trial%2C%20%5Cd%2B%20days%3F%20left%24&testString=Free%20trial%2C%2014%20days%20left%0AFree%20trial%2C%201%20day%20left%0AFree%20trial%20ended&flags=gm&flavor=javascript
const TRIAL_LABEL = /^Free trial, \d+ days? left$/;

const MS_PER_SECOND = 1_000;

// Just the scheme and host, so "https://staging.example.com/" and "https://staging.example.com" both work.
const rawBase = (process.env.E2E_BASE_URL ?? "").trim();
const BASE = rawBase ? new URL(rawBase).origin : "";
const SHOTS = process.env.E2E_SCREENSHOTS?.trim() || join(tmpdir(), "morningtelos-e2e");
const PRODUCTION = new Set(["chat.morningtelos.com", "morningtelos.com", "www.morningtelos.com"]);

const run = `${Date.now().toString(RUN_ID_BASE)}${randomBytes(RUN_ID_BYTES).toString("hex")}`;
const owner = { name: "Gate Tester", email: `delivered+mt-${run}@resend.dev`, password: `Mt-${randomBytes(PASSWORD_BYTES).toString("base64url")}-9z` };
const member = `delivered+mt-${run}-member@resend.dev`;
const business = `Gate Check ${run}`;

// Stripe's test card. Any future expiry and any CVC work.
const expiryYear = (new Date().getFullYear() + EXPIRY_YEARS_AHEAD) % TWO_DIGIT_YEAR;
const CARD = { number: "4242 4242 4242 4242", expiry: `12 / ${expiryYear}`, cvc: "123", country: "US", zip: "10001" };

let browser: Browser | undefined;
let page: Page | undefined;
let signedUp = false;
let deleted = false;

const shown = (p: Page, selector: string) => p.locator(selector).isVisible();

/** Runs one step. A failure says which step, the page it was on and where its screenshot is. */
async function step(name: string, fn: (p: Page) => Promise<void>) {
  const p = page!;
  try {
    await fn(p);
  } catch (e) {
    let shot = "";
    try {
      mkdirSync(SHOTS, { recursive: true });
      shot = join(SHOTS, `${run}-${name.split(" ").join("-")}.png`);
      await p.screenshot({ path: shot, fullPage: true });
    } catch {
      shot = "";
    }
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`Step "${name}" failed on ${p.url()}${shot ? ` (screenshot: ${shot})` : ""}: ${why}`, { cause: e });
  }
}

async function signUp(p: Page) {
  await p.goto(`${BASE}/signup`);
  await p.getByLabel("Your name").fill(owner.name);
  await p.getByLabel("Business name").fill(business);
  await p.getByLabel("Email").fill(owner.email);
  await p.getByLabel("Password", { exact: true }).fill(owner.password);
  await p.getByRole("button", { name: "Start free trial" }).click();

  // The workspace menu shows the plan once the app has loaded the workspace the database made at sign-up.
  const inApp = p.getByText(TRIAL_LABEL).first();
  // A new owner first sees "Teach your team your business".
  const skip = p.getByRole("button", { name: "Skip for now" });
  const emailWall = p.getByText("We sent a link to").first();
  // Only the form's own errors. Next.js adds a hidden route announcer with role="alert" to every page.
  const problem = p.locator("form").getByRole("alert").first();
  await inApp.or(skip).or(emailWall).or(problem).first().waitFor({ timeout: SIGNUP_WAIT_MS });
  if (await problem.isVisible()) throw new Error(`The sign-up form said: ${await problem.innerText()}`);
  if (await emailWall.isVisible()) {
    throw new Error("Staging asks new accounts to confirm their email, and the test can't read that inbox. Turn off email confirmation on staging (GOTRUE_MAILER_AUTOCONFIRM=true).");
  }
  if (await skip.isVisible()) await skip.click();
  await inApp.waitFor();
  signedUp = true;
}

async function seeTrial(p: Page) {
  await p.goto(`${BASE}/billing`);
  await p.getByRole("heading", { level: HEADING_LEVEL, name: "Free trial", exact: true }).waitFor();
  await p.getByRole("button", { name: "Get 4,000 credits" }).waitFor();
}

async function payForPlan(p: Page) {
  await p.getByRole("button", { name: "Get 4,000 credits" }).click();
  await p.waitForURL((u) => u.hostname === "checkout.stripe.com", { timeout: CHECKOUT_WAIT_MS });
  assert.ok(!p.url().includes("cs_live_"), "Stripe Checkout opened in live mode. Staging must use Stripe test-mode keys.");

  // With more than one way to pay turned on, Checkout lists them. Pick card.
  const cardTab = p.locator('[data-testid="card-accordion-item-button"]');
  const cardNumber = p.locator("#cardNumber");
  await cardNumber.or(cardTab).first().waitFor({ timeout: CHECKOUT_WAIT_MS });
  if (await cardTab.isVisible()) await cardTab.click();

  const email = p.locator("#email");
  if ((await email.isVisible()) && (await email.isEditable())) await email.fill(owner.email);
  await cardNumber.fill(CARD.number);
  await p.locator("#cardExpiry").fill(CARD.expiry);
  await p.locator("#cardCvc").fill(CARD.cvc);
  if (await shown(p, "#billingName")) await p.locator("#billingName").fill(owner.name);
  if (await shown(p, "#billingCountry")) await p.locator("#billingCountry").selectOption(CARD.country);
  if (await shown(p, "#billingPostalCode")) await p.locator("#billingPostalCode").fill(CARD.zip);
  // "Save my information with Link" can start ticked, and then Checkout won't pay without a phone number.
  const link = p.locator("#enableStripePass");
  if ((await link.isVisible()) && (await link.isChecked())) await link.uncheck();

  await p.locator('[data-testid="hosted-payment-submit-button"]').click();
  await p.waitForURL((u) => u.href.startsWith(`${BASE}/billing`), { timeout: PAYMENT_WAIT_MS });
}

/** Reloads Billing until the plan shows the paid plan. The webhook can reach the server a moment after Stripe's redirect. */
async function waitForPlan(p: Page, deadline: number): Promise<void> {
  const paid = p.getByRole("heading", { level: HEADING_LEVEL, name: "4,000 credits a month", exact: true });
  if (await paid.waitFor({ timeout: RELOAD_EVERY_MS }).then(() => true, () => false)) return;
  if (Date.now() > deadline) {
    throw new Error(`The plan is still not paid ${WEBHOOK_WAIT_MS / MS_PER_SECOND} seconds after paying. Check that staging's Stripe webhook points at /api/billing/webhook.`);
  }
  await p.reload();
  return waitForPlan(p, deadline);
}

async function seePaidPlan(p: Page) {
  await p.getByText("Thanks! Your plan is active.").waitFor();
  await waitForPlan(p, Date.now() + WEBHOOK_WAIT_MS);
  await p.getByText("Current plan", { exact: true }).waitFor();
  await p.getByText("4,000 credits a month", { exact: true }).first().waitFor();
}

async function inviteMember(p: Page) {
  await p.goto(`${BASE}/settings/members`);
  await p.getByLabel("Email to invite").fill(member);
  await p.getByRole("button", { name: "Send invite" }).click();
  await p.getByRole("heading", { name: "Waiting to join" }).waitFor();
  await p.getByText(member, { exact: true }).waitFor();
  const emailed = p.getByText(`We emailed an invite to ${member}.`, { exact: false });
  if (!(await emailed.isVisible())) {
    const said = await p.locator(".note-box").first().innerText().catch(() => "nothing");
    throw new Error(`The invite was saved, but its email didn't go out. The screen said: ${said}`);
  }
}

async function deleteWorkspace(p: Page) {
  await p.goto(`${BASE}/settings`);
  await p.getByLabel(`Type ${business} to confirm`).fill(business);
  await p.getByRole("button", { name: "Delete workspace forever" }).click();
  await p.getByText(`${business} was deleted.`, { exact: false }).waitFor({ timeout: DELETE_WAIT_MS });
  // With no workspace left, the app asks about the business again.
  await p.getByRole("button", { name: "Start my free trial" }).waitFor();
  deleted = true;
}

test(
  "phase 1 gate: a stranger signs up, pays, invites a member and deletes the workspace",
  { skip: BASE ? false : "set E2E_BASE_URL to a staging copy of the app to run it", timeout: TEST_WAIT_MS },
  async () => {
    assert.ok(!PRODUCTION.has(new URL(BASE).hostname), "E2E_BASE_URL is production. This test makes accounts and pays, so point it at staging.");
    browser = await chromium.launch({ headless: process.env.E2E_HEADED !== "1" });
    page = await browser.newPage({ viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT } });
    page.setDefaultTimeout(PAGE_WAIT_MS);

    await step("sign up", signUp);
    await step("see the free trial", seeTrial);
    await step("pay for the plan", payForPlan);
    await step("see the paid plan", seePaidPlan);
    await step("invite a member", inviteMember);
    await step("delete the workspace", deleteWorkspace);
  },
);

after(async () => {
  // A run that failed partway still deletes its workspace, so staging doesn't fill up with test businesses.
  if (page && signedUp && !deleted) await deleteWorkspace(page).catch(() => {});
  await browser?.close();
});
