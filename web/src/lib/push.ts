// Alerts on the iPhone app (mobile/), through Expo's push service: https://docs.expo.dev/push-notifications/sending-notifications/
// The network comes in as a dep, so tests never reach it. It needs no key.
export type Alert = { title: string; body: string; data: Record<string, string> };
export type ReadyReply = { id: string; person_name: string; person_email: string; subject: string };

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const TIMEOUT_MS = 10_000;
const MAX_BODY = 120;
const cut = (s: string) => (s.length > MAX_BODY ? `${s.slice(0, MAX_BODY - 1).trimEnd()}…` : s);

/** One alert for everything one read of an inbox made ready, so a busy morning is one buzz. Null with nothing ready. */
export function repliesAlert(ready: ReadyReply[], ws: string): Alert | null {
  if (!ready.length) return null;
  const who = (r: ReadyReply) => r.person_name || r.person_email || "someone";
  const [first] = ready;
  if (ready.length === 1) return { title: cut(`Your reply to ${who(first)} is ready`), body: cut(first.subject || "Check it and press Send."), data: { ws, thread: first.id } };
  const names = [...new Set(ready.map(who))];
  const more = names.length - 2;
  return { title: `${ready.length} replies are ready`, body: cut(`For ${names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${more} more` : names.join(" and ")}`), data: { ws } };
}

/** Sends one alert to a person's phones. Returns the addresses that don't work anymore, to delete. */
export async function sendPush(tokens: string[], alert: Alert, fetcher: typeof fetch): Promise<string[]> {
  if (!tokens.length) return [];
  const res = await fetcher(SEND_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(tokens.map((to) => ({ to, sound: "default", ...alert }))),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Expo's push service answered ${res.status}.`);
  const out = (await res.json()) as { data?: { status?: string; details?: { error?: string } }[] };
  return tokens.filter((_, i) => out.data?.[i]?.details?.error === "DeviceNotRegistered");
}
