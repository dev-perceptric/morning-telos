"use client";

// The staff console's LinkedIn IPs: the static IPs each connected LinkedIn goes through (linkedin_proxies, 043). Staff
// add one they bought (host, port, country) and remove one no account uses. Each connect needs a free one, so the
// count of free IPs shows at the top. Everything comes from POST /api/staff/linkedin_ip* (src/lib/linkedin/staffIps.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import type { LinkedInIp, LinkedInIpState } from "@/lib/linkedin/staffIps";
import { callApi, message } from "./nav";
import { Empty, ErrorText, input, Notice, Section } from "./ui";

type IpList = { ips: LinkedInIp[]; free: number };

const STATE_TONE: Record<LinkedInIpState, string> = { free: "green", "in use": "", held: "amber", resting: "clay" };
const STATE_LABEL: Record<LinkedInIpState, string> = { free: "Free", "in use": "In use", held: "Held by a connect", resting: "Resting" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function StaffLinkedInIps({ sb }: { sb: SupabaseClient }) {
  const [data, setData] = useState<IpList | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [country, setCountry] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const d = await callApi<IpList>(sb, "/api/staff/linkedin_ips", {});
        if (live) setData(d);
      } catch (e) {
        if (live) setError(message(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [sb, version]);

  const act = async (action: "linkedin_ip_add" | "linkedin_ip_remove", body: Record<string, unknown>, ok: string) => {
    setBusy(action === "linkedin_ip_remove" ? String(body.id) : action);
    setError("");
    setDone("");
    try {
      await callApi(sb, `/api/staff/${action}`, body);
      setDone(ok);
      if (action === "linkedin_ip_add") {
        setHost("");
        setPort("");
      }
      setVersion((v) => v + 1);
    } catch (e) {
      setError(message(e));
    }
    setBusy("");
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    void act("linkedin_ip_add", { host, port, country }, `Added ${host}:${port}.`);
  };

  return (
    <Section title="LinkedIn IPs" num={data ? `${data.free} free of ${data.ips.length}` : undefined}>
      <p className="hint-s mb-3">Each connected LinkedIn uses one IP of its own. An IP rests 30 days after a disconnect before anyone else gets it.</p>
      {done ? <Notice>{done}</Notice> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={add}>
        <input aria-label="IP or host" className={input} placeholder="203.0.113.7" value={host} onChange={(e) => setHost(e.target.value)} required />
        <input aria-label="Port" className={input} placeholder="Port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} required />
        <input aria-label="Country code" className={input} placeholder="Country, like GB" value={country} onChange={(e) => setCountry(e.target.value)} required />
        <button type="submit" className="btn" disabled={busy === "linkedin_ip_add"}>
          Add IP
        </button>
      </form>
      <div className="card list">
        {data?.ips.map((ip) => (
          <div key={ip.id} className="row flex-wrap">
            <span className="main">
              <b>
                {ip.host}:{ip.port}
              </b>
              <small>{ip.country}</small>
            </span>
            {ip.restsUntil ? <span className="meta">Free on {day(ip.restsUntil)}</span> : null}
            <span className={`tag ${STATE_TONE[ip.state]}`}>{STATE_LABEL[ip.state]}</span>
            {ip.state === "in use" ? null : (
              <button type="button" className="btn sm" disabled={busy === ip.id} onClick={() => act("linkedin_ip_remove", { id: ip.id }, `Removed ${ip.host}:${ip.port}.`)}>
                Remove
              </button>
            )}
          </div>
        ))}
        {data && !data.ips.length ? <Empty title="No LinkedIn IPs yet">Add the static IPs you bought. Nobody can connect LinkedIn until one is free.</Empty> : null}
      </div>
    </Section>
  );
}
