import assert from "node:assert/strict";
import { test } from "node:test";
import { repliesAlert, sendPush } from "../src/lib/push.ts";

const r = (id: string, person_name: string, subject = "Cake") => ({ id, person_name, person_email: `${id}@x.test`, subject });

test("one alert says what's ready, however many there are", () => {
  assert.equal(repliesAlert([], "w"), null);
  assert.deepEqual(repliesAlert([r("a", "Bo")], "w"), { title: "Your reply to Bo is ready", body: "Cake", data: { ws: "w", thread: "a" } });
  assert.deepEqual(repliesAlert([r("a", "", "")], "w"), { title: "Your reply to a@x.test is ready", body: "Check it and press Send.", data: { ws: "w", thread: "a" } });
  assert.deepEqual(repliesAlert([r("a", "Bo"), r("b", "Ana")], "w"), { title: "2 replies are ready", body: "For Bo and Ana", data: { ws: "w" } });
  assert.equal(repliesAlert([r("a", "Bo"), r("b", "Ana"), r("c", "Cy"), r("d", "Bo")], "w")!.body, "For Bo, Ana and 1 more");
  assert.ok(repliesAlert([r("a", "Bo", "x".repeat(400))], "w")!.body.length <= 120);
});

test("sendPush sends one message a phone, and skips a person with none", async () => {
  const sent: unknown[] = [];
  const fetcher = (async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] });
  }) as unknown as typeof fetch;
  const alert = { title: "t", body: "b", data: {} };
  assert.deepEqual(await sendPush([], alert, fetcher), []);
  assert.deepEqual(await sendPush(["a", "b"], alert, fetcher), ["b"]);
  assert.deepEqual(sent, [["a", "b"].map((to) => ({ to, sound: "default", ...alert }))]);
});
