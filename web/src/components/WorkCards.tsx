"use client";

// The work cards (src/lib/cards.ts WORK_KINDS): each teammate shows their own work right in the chat. Leads with why
// they fit, a quote or invoice, a doc before it goes to Notion or Google Drive, open times to tap, call notes, a
// campaign, ad results, AI visibility, a live view of a page, and the morning summary.
//
// Every word is shown as text (React escapes it). A button only sends a message as the person, opens a page of the app
// (CARD_LINKS), decides an approval through POST /api/approvals/:id (ApproveBar), or approves or tests a campaign draft
// through its Campaigns tab route (campaignRequest). A page preview frames our own renderer's output (srcDoc) or a site
// builder's preview host (previewUrl), sandboxed with scripts but never the app's origin.

import { useEffect, useRef, useState } from "react";
import {
  AD_NETWORK_NAME,
  bookText,
  builderOf,
  campaignRequest,
  CARD_LINKS,
  dayLabel,
  DOC_PLACE_NAME,
  editPageText,
  followUpText,
  numLabel,
  previewUrl,
  writeToText,
  type AdResultsCard,
  type CampaignPreviewCard,
  type CardLink,
  type DocPreviewCard,
  type LeadListCard,
  type MeetingNotesCard,
  type PagePreviewCard,
  type QuotePreviewCard,
  type SummaryCard,
  type SummaryIcon,
  type TimesCard,
  type VisibilityCard,
  type WorkCard,
} from "@/lib/cards";
import { renderPage } from "@/lib/sites/render";
import { themeOf, type Page, type Section } from "@/lib/sites/schema";
import { can } from "@/lib/workspace";
import { AppLogo, ApproveBar, Done, Ico, Shell, useEnv } from "./cardParts";
import { Icon, type IconName } from "./icons";
import { callApi, message, navigate } from "./nav";
import { ErrorText } from "./ui";

type Views = { [K in WorkCard["kind"]]: (p: { card: Extract<WorkCard, { kind: K }>; answer: string | null }) => React.ReactNode };
/** Each work card's view, by kind. */
const VIEWS: Views = {
  lead_list: ({ card }) => <LeadList card={card} />,
  quote_preview: ({ card }) => <QuotePreview card={card} />,
  doc_preview: ({ card }) => <DocPreview card={card} />,
  times: ({ card, answer }) => <Times card={card} answer={answer} />,
  meeting_notes: ({ card }) => <MeetingNotes card={card} />,
  campaign_preview: ({ card }) => <CampaignPreview card={card} />,
  ad_results: ({ card }) => <AdResults card={card} />,
  visibility: ({ card }) => <Visibility card={card} />,
  page_preview: ({ card }) => <PagePreview card={card} />,
  summary: ({ card }) => <Summary card={card} />,
};

export function WorkCardView({ card, answer }: { card: WorkCard; answer: string | null }) {
  const View = VIEWS[card.kind] as (p: { card: WorkCard; answer: string | null }) => React.ReactNode;
  return <>{View({ card, answer })}</>;
}

const plural = (n: number, word: string) => `${numLabel(n)} ${word}${n === 1 ? "" : "s"}`;
/** Money as people read it: $1,240 or €80.50. */
const CENTS = 2;
const moneyLabel = (n: number, currency: string) => {
  try {
    return n.toLocaleString("en-US", { style: "currency", currency, maximumFractionDigits: Number.isInteger(n) ? 0 : CENTS });
  } catch {
    return `${currency} ${numLabel(n)}`;
  }
};

/** A link to a page of the app that opens in place, like the sidebar's. */
function AppLink({ to, children, className, label }: { to: CardLink; children: React.ReactNode; className?: string; label?: string }) {
  const path = CARD_LINKS[to];
  return (
    <a
      className={className ?? "btn sm"}
      href={path}
      aria-label={label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(path);
      }}
    >
      {children}
    </a>
  );
}

/** A small trend line. The numbers are told in words for screen readers. */
const SPARK_W = 120;
const SPARK_H = 32;
const SPARK_PAD = 3;
const SPARK_LEAST = 2;
const SPARK = { w: SPARK_W, h: SPARK_H, pad: SPARK_PAD, least: SPARK_LEAST } as const;
function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < SPARK.least) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const innerW = SPARK.w - SPARK.pad - SPARK.pad;
  const innerH = SPARK.h - SPARK.pad - SPARK.pad;
  const step = innerW / (values.length - 1);
  const pts = values.map((v, i) => `${SPARK.pad + i * step},${SPARK.h - SPARK.pad - ((v - min) / span) * innerH}`);
  return (
    <svg className="aspark" viewBox={`0 0 ${SPARK.w} ${SPARK.h}`} width={SPARK.w} height={SPARK.h} role="img" aria-label={`${label}: from ${numLabel(values[0])} to ${numLabel(values[values.length - 1])}`}>
      <polyline points={pts.join(" ")} />
    </svg>
  );
}

/** An arrow for which way a trend went, with the words for screen readers. Nothing when it has under two numbers. */
function TrendArrow({ values, what }: { values: number[]; what: string }) {
  if (values.length < SPARK.least) return null;
  const up = values[values.length - 1] >= values[0];
  return (
    <span className={`atrend ${up ? "up" : "down"}`}>
      <Icon name={up ? "trendUp" : "trendDown"} small />
      <span className="sr">
        {what} {up ? "went up" : "went down"}
      </span>
    </span>
  );
}

// ─────────────── Midas: leads and quotes ───────────────

function LeadList({ card }: { card: LeadListCard }) {
  const env = useEnv();
  const editor = can(env.ws.role, "chat");
  return (
    <Shell title={card.title ?? "Leads"} note={card.note ?? plural(card.leads.length, "lead")} icon={<Ico name="user" />}>
      <ul className="alist">
        {card.leads.map((l, i) => (
          <li key={l.lead_id ?? `${l.name}-${i}`} className="alead">
            <div className="alead-top">
              <span className="aav" aria-hidden>
                {(l.name.trim()[0] ?? "?").toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <b className="wrap">{l.name}</b>
                {l.role || l.company ? (
                  <small className="alead-meta">
                    {l.role ? (
                      <span>
                        <Ico name="user" />
                        {l.role}
                      </span>
                    ) : null}
                    {l.company ? (
                      <span>
                        <Ico name="building" />
                        {l.company}
                      </span>
                    ) : null}
                  </small>
                ) : null}
              </span>
              {editor && l.approval_id === null ? (
                <button type="button" className="btn sm" disabled={env.busy} onClick={() => env.reply(writeToText(l), card.agent)}>
                  <Ico name="mail" />
                  Write to {l.name.split(" ")[0]}
                </button>
              ) : null}
            </div>
            <p className="alead-why wrap">{l.why}</p>
            {l.next ? (
              <p className="acard-hint aline wrap">
                <Ico name="calendar" />
                <span className="sr">Next step: </span>
                <span aria-hidden>Next: </span>
                {l.next}
              </p>
            ) : null}
            {l.approval_id !== null ? <ApproveBar id={l.approval_id} approve="Approve email" icon="send" done={`Email to ${l.name} approved`} showTitle /> : null}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

function QuotePreview({ card }: { card: QuotePreviewCard }) {
  const word = card.doc === "invoice" ? "Invoice" : "Quote";
  return (
    <Shell title={card.title ?? `${word} for ${card.customer}`} note={card.note ?? (card.due ? `${card.doc === "invoice" ? "Due" : "Good until"} ${dayLabel(card.due)}` : "QuickBooks")} icon={<AppLogo app="quickbooks" />}>
      <div className="md-table atable" role="region" aria-label={`${word} lines`} tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num al-r">
                Qty
              </th>
              <th scope="col" className="num al-r">
                Price
              </th>
              <th scope="col" className="num al-r">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {card.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.item}</td>
                <td className="num al-r">{numLabel(l.qty)}</td>
                <td className="num al-r">{moneyLabel(l.price, card.currency)}</td>
                <td className="num al-r">{moneyLabel(l.amount, card.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                <span className="aline">
                  <Ico name="money" />
                  Total
                </span>
              </th>
              <td className="num al-r atotal">{moneyLabel(card.total, card.currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <ApproveBar id={card.approval_id} approve={`Approve ${card.doc}`} icon="tick" done={`${word} for ${card.customer} approved`} />
    </Shell>
  );
}

// ─────────────── Irene: a doc before it goes out ───────────────

function DocPreview({ card }: { card: DocPreviewCard }) {
  return (
    <Shell title={card.title ?? "Doc preview"} note={card.note ?? `Goes to ${DOC_PLACE_NAME[card.place]}`} icon={<AppLogo app={card.place} />}>
      <div className="adoc">
        <b className="aline wrap">
          <Ico name="file" />
          {card.doc_title}
        </b>
        <div className="adoc-body wrap-any" tabIndex={0} role="region" aria-label="The page's words" style={{ maxHeight: `${DOC_ROWS_MAX * DOC_LINE_EM}em` }}>
          {card.body}
        </div>
      </div>
      <ApproveBar id={card.approval_id} approve={`Approve and add to ${DOC_PLACE_NAME[card.place]}`} icon="upload" done={`Added to ${DOC_PLACE_NAME[card.place]}: ${card.doc_title}`} />
    </Shell>
  );
}
/** Long docs scroll after this many lines. */
const DOC_LINE_EM = 1.5;
const DOC_ROWS_MAX = 14;

// ─────────────── Cleo: open times and call notes ───────────────

function Times({ card, answer }: { card: TimesCard; answer: string | null }) {
  const env = useEnv();
  const editor = can(env.ws.role, "chat");
  const [picked, setPicked] = useState<string | null>(() => card.slots.find((s) => bookText(s, card.zone) === answer) ?? null);
  const locked = picked !== null || answer !== null || !editor;
  return (
    <Shell title={card.title ?? "Open times"} note={card.note ?? card.zone} icon={card.app ? <AppLogo app={card.app} /> : <Ico name="calendar" />}>
      <div className="aopts" role="group" aria-label={`Open times, ${card.zone}`}>
        {card.slots.map((s) => (
          <button
            key={s}
            type="button"
            className={`aopt${picked === s ? " on" : ""}`}
            aria-pressed={picked === s}
            disabled={locked || env.busy}
            onClick={() => {
              setPicked(s);
              env.reply(bookText(s, card.zone), card.agent);
            }}
          >
            <Ico name="clock" />
            {s}
          </button>
        ))}
      </div>
      <p className="acard-hint aline">
        <Ico name="globe" />
        Times are in {card.zone}. Tap one to book it.
      </p>
      {card.approval_id !== null ? <ApproveBar id={card.approval_id} approve="Send the invite" icon="send" done="Invite sent" showTitle /> : null}
    </Shell>
  );
}

function MeetingNotes({ card }: { card: MeetingNotesCard }) {
  const env = useEnv();
  return (
    <Shell title={card.title ?? "Call notes"} note={card.note ?? dayLabel(card.date)} icon={card.app ? <AppLogo app={card.app} /> : <Ico name="mic" />}>
      <div className="anotes">
        <b className="wrap">{card.call_title}</b>
        <p className="wrap-any">{card.summary}</p>
      </div>
      {card.todos.length ? (
        <div>
          <span className="aq-l aline">
            <Ico name="checkCircle" />
            To-dos
          </span>
          <ul className="atodos">
            {card.todos.map((t, i) => (
              <li key={i}>
                <span className="amark" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="wrap">{t.text}</span>
                  {t.who || t.due ? (
                    <small className="alead-meta">
                      {t.who ? (
                        <span>
                          <Ico name="user" />
                          {t.who}
                        </span>
                      ) : null}
                      {t.due ? (
                        <span>
                          <Ico name="calendar" />
                          by {dayLabel(t.due)}
                        </span>
                      ) : null}
                    </small>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="acard-b">
        {can(env.ws.role, "chat") ? (
          <button type="button" className="btn primary sm" disabled={env.busy} onClick={() => env.reply(followUpText(card.call_title), card.agent)}>
            <Ico name="mail" />
            Draft follow-up
          </button>
        ) : null}
        <AppLink to="meetings">
          <Ico name="next" />
          Open in Meetings
        </AppLink>
      </div>
    </Shell>
  );
}

// ─────────────── Cyrus: a campaign ───────────────

type CampaignState = "draft" | "scheduled" | "sending" | "sent" | "canceled" | string;

function CampaignPreview({ card }: { card: CampaignPreviewCard }) {
  const env = useEnv();
  const { sb, ws } = env;
  const editor = can(ws.role, "approve");
  const [status, setStatus] = useState<CampaignState | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    (async () => {
      const { data } = await sb.from("campaigns").select("status").eq("workspace_id", ws.id).eq("id", card.campaign_id).maybeSingle();
      if (live) setStatus((data as { status?: string } | null)?.status ?? "gone");
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id, card.campaign_id]);
  const run = async (action: "schedule" | "test") => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const req = campaignRequest(ws.id, card.campaign_id, action);
      const out = await callApi<{ to?: string; people?: number }>(sb, req.path, req.body);
      if (action === "test") setNote(`Test sent to ${out.to ?? "your email"}.`);
      else setStatus("scheduled");
    } catch (e) {
      setError(message(e));
    }
    setAsking(false);
    setBusy(false);
  };
  const who = `${card.list ?? "Everyone"}${card.people !== null ? `, ${plural(card.people, "person").replace("persons", "people")}` : ""}`;
  if (status === "scheduled" || status === "sending" || status === "sent") return <Done>Campaign approved: {card.subject}. It goes out from your inbox a few at a time.</Done>;
  return (
    <Shell title={card.title ?? "Campaign"} note={card.note ?? who} icon={card.app ? <AppLogo app={card.app} /> : <Ico name="mail" />}>
      <div className="acamp">
        <div className="acamp-h">
          <b className="wrap">{card.subject}</b>
          {card.preview_text ? <small className="wrap">{card.preview_text}</small> : null}
        </div>
        <div className="acamp-body wrap-any" tabIndex={0} role="region" aria-label="The email's words">
          {card.body}
        </div>
      </div>
      {status === "draft" && editor ? (
        <div className="acard-b">
          {asking ? (
            <>
              <span className="acard-hint">Send it to {who} now?</span>
              <button type="button" className="btn primary sm" disabled={busy} onClick={() => run("schedule")}>
                {busy ? null : <Ico name="send" />}
                {busy ? "Working..." : "Yes, send it"}
              </button>
              <button type="button" className="btn sm" disabled={busy} onClick={() => setAsking(false)}>
                Not yet
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn sm" disabled={busy} onClick={() => run("test")}>
                <Ico name="mail" />
                Send me a test
              </button>
              <button type="button" className="btn primary sm" disabled={busy} onClick={() => setAsking(true)}>
                <Ico name="send" />
                Approve and send
              </button>
              <AppLink to="campaigns">
                <Ico name="next" />
                Open in Campaigns
              </AppLink>
            </>
          )}
        </div>
      ) : (
        <div className="acard-b">
          {status && status !== "draft" ? <span className="acard-hint">This campaign isn&apos;t a draft any more.</span> : null}
          <AppLink to="campaigns">
                <Ico name="next" />
                Open in Campaigns
              </AppLink>
        </div>
      )}
      {note ? <p className="acard-hint" role="status">{note}</p> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </Shell>
  );
}

// ─────────────── Leo: ad results ───────────────

function AdResults({ card }: { card: AdResultsCard }) {
  const env = useEnv();
  const editor = can(env.ws.role, "chat");
  const spent = card.rows.reduce((t, r) => t + r.spend, 0);
  return (
    <Shell title={card.title ?? "Ad results"} note={card.note ?? `${moneyLabel(spent, card.currency)} spent`} icon={<Ico name="chart" />}>
      <ul className="alist">
        {card.rows.map((r, i) => (
          <li key={`${r.campaign}-${i}`} className="aad">
            <div className="alead-top">
              <AppLogo app={AD_APP[r.network]} big />
              <span className="min-w-0 flex-1">
                <b className="wrap">{r.campaign}</b>
                <small>{AD_NETWORK_NAME[r.network]}</small>
              </span>
              <TrendArrow values={r.trend} what={r.result_label ?? "Results"} />
              <Spark values={r.trend} label={`${r.campaign} ${r.result_label ?? "results"} over time`} />
            </div>
            <dl className="astats">
              <div>
                <dt>
                  <Ico name="money" />
                  Spend
                </dt>
                <dd>{moneyLabel(r.spend, card.currency)}</dd>
              </div>
              <div>
                <dt>
                  <Ico name="pointer" />
                  Clicks
                </dt>
                <dd>{numLabel(r.clicks)}</dd>
              </div>
              <div>
                <dt>
                  <Ico name="checkCircle" />
                  {r.result_label ? r.result_label[0].toUpperCase() + r.result_label.slice(1) : "Results"}
                </dt>
                <dd>{numLabel(r.results)}</dd>
              </div>
              <div>
                <dt>
                  <Ico name="chart" />
                  Cost per result
                </dt>
                <dd>{r.cost_per_result === null ? "None yet" : moneyLabel(r.cost_per_result, card.currency)}</dd>
              </div>
            </dl>
            {r.approval_id !== null ? <ApproveBar id={r.approval_id} approve="Approve change" icon="tick" showTitle /> : null}
            {r.approval_id === null && editor && r.actions.length ? (
              <div className="acard-b">
                {r.actions.map((a) => (
                  <button key={a.label} type="button" className="btn sm" disabled={env.busy} onClick={() => env.reply(a.message, card.agent)}>
                    {a.label}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

/** The app each ad network's logo comes from. */
const AD_APP: Record<AdResultsCard["rows"][number]["network"], string> = { meta: "metaads", google: "googleads" };

// ─────────────── Theseus: AI visibility ───────────────

const PERCENT = 100;

function Visibility({ card }: { card: VisibilityCard }) {
  const up = (card.change ?? 0) >= 0;
  const best = Math.max(card.score, ...card.competitors.map((c) => c.score), 1);
  const rows = [{ name: "You", score: card.score, you: true }, ...card.competitors.map((c) => ({ ...c, you: false }))];
  return (
    <Shell title={card.title ?? "AI visibility"} note={card.note ?? card.period ?? undefined} icon={<Ico name="eye" />}>
      <div className="avis">
        <div>
          <b className="avis-n">{numLabel(card.score)}%</b>
          <small>of AI answers name you</small>
        </div>
        {card.change !== null ? (
          <span className={`tag aline ${up ? "green" : "red"}`}>
            <Icon name={up ? "trendUp" : "trendDown"} small />
            {up ? "Up" : "Down"} {numLabel(Math.abs(card.change))} points
          </span>
        ) : null}
        <span className="flex-1" />
        <Spark values={card.trend} label="AI visibility over time" />
      </div>
      {card.competitors.length ? (
        <div>
          <span className="aq-l aline">
            <Ico name="team" />
            You and top competitors
          </span>
          <ul className="abars">
            {rows.map((r) => (
              <li key={r.name} className={r.you ? "you" : undefined}>
                <span className="wrap">{r.name}</span>
                <span className="abar" aria-hidden>
                  <i style={{ width: `${(r.score / best) * PERCENT}%` }} />
                </span>
                <b>{numLabel(r.score)}%</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Shell>
  );
}

// ─────────────── Archon: a page before it goes live ───────────────

/** The page is drawn this wide, then scaled to fit the card, so it looks like the real page. */
const FRAME_W = 1200;
const FRAME_H = 760;
/** The scale before the card's width is known. */
const FIRST_SCALE = 0.5;

/** Our own site's draft page, drawn by the same renderer as the Pages tab. Empty until it loads; null when it's gone. */
function useSitePage(path: string | null): string | null | undefined {
  const { sb, ws } = useEnv();
  const [html, setHtml] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    (async () => {
      const { data: site } = await sb.from("sites").select("id, name, theme, header, footer").eq("workspace_id", ws.id).maybeSingle();
      if (!site) return live && setHtml(null);
      const { data: pages } = await sb.from("site_pages").select("path, title, description, sections").eq("workspace_id", ws.id).eq("site_id", site.id).order("position");
      const list = (pages ?? []) as Page[];
      const page = list.find((p) => p.path === path);
      if (!live) return;
      if (!page) return setHtml(null);
      const doc = { name: site.name as string, theme: themeOf(site.theme), header: site.header as Section, footer: site.footer as Section };
      setHtml(renderPage(doc, page, { pages: list.map((p) => ({ path: p.path, title: p.title })), preview: true, year: new Date().getFullYear() }));
    })();
    return () => {
      live = false;
    };
  }, [sb, ws.id, path]);
  return html;
}

function PagePreview({ card }: { card: PagePreviewCard }) {
  const env = useEnv();
  const html = useSitePage(card.path);
  // Checked again on screen: a builder's preview host, or nothing.
  const url = card.url ? previewUrl(card.url) : null;
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(FIRST_SCALE);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = (w: number) => setScale(w > 0 ? w / FRAME_W : FIRST_SCALE);
    fit(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => fit(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frame = { width: FRAME_W, height: FRAME_H, transform: `scale(${scale})` };
  const builder = builderOf(url);
  return (
    <Shell title={card.title ?? "Page preview"} note={card.note ?? (card.path ?? "Preview")} icon={builder ? <AppLogo app={builder} /> : <Ico name="globe" />}>
      <div ref={box} className="apage" style={{ height: FRAME_H * scale }}>
        {url ? <iframe title={`Preview of ${card.page_title}`} src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" loading="lazy" style={frame} /> : null}
        {!url && html ? <iframe title={`Preview of ${card.page_title}`} srcDoc={html} sandbox="allow-scripts" style={frame} /> : null}
        {!url && html === null ? <p className="acard-hint apage-gone">This page isn&apos;t in the draft any more.</p> : null}
      </div>
      <div className="anotes">
        <b className="wrap">{card.page_title}</b>
        <p className="wrap-any">{card.changed}</p>
      </div>
      <ApproveBar id={card.approval_id} approve="Publish" icon="globe" done={`Published: ${card.page_title}`} showTitle />
      <div className="acard-b">
        {can(env.ws.role, "chat") ? (
          <button type="button" className="btn sm" disabled={env.busy} onClick={() => env.reply(editPageText(card.page_title), card.agent)}>
            <Ico name="edit" />
            Edit
          </button>
        ) : null}
        {url ? (
          <a className="btn sm" href={url} target="_blank" rel="noopener noreferrer">
            <Ico name="external" />
            Open preview
          </a>
        ) : (
          <AppLink to="pages">
            <Ico name="next" />
            Open in Pages
          </AppLink>
        )}
      </div>
    </Shell>
  );
}

// ─────────────── Alexander: the morning summary ───────────────

function Summary({ card }: { card: SummaryCard }) {
  const env = useEnv();
  const editor = can(env.ws.role, "chat");
  return (
    <Shell title={card.title ?? "Your morning"} note={card.note ?? undefined} icon={<Ico name="idea" />}>
      <ul className="asum">
        {card.rows.map((r, i) => (
          <li key={i}>
            <span className="asum-ic">
              <Icon name={SUMMARY_ICON[r.icon]} small />
            </span>
            <b className="asum-n">{r.value}</b>
            <span className="min-w-0 flex-1">
              <span className="wrap">{r.label}</span>
              {r.detail ? <small className="wrap">{r.detail}</small> : null}
            </span>
            {r.action && editor ? (
              <button type="button" className="btn sm" disabled={env.busy} onClick={() => env.reply(r.action!.message, card.agent)}>
                {r.action.label}
              </button>
            ) : null}
            {r.link && !(r.action && editor) ? (
              <AppLink to={r.link} label={`Open ${r.label}`}>
                <Ico name="next" />
                Open
              </AppLink>
            ) : null}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

/** Each summary row's line icon, the same ones the sidebar uses where it has one. */
const SUMMARY_ICON: Record<SummaryIcon, IconName> = {
  approvals: "inbox",
  leads: "user",
  meetings: "calendar",
  visits: "globe",
  money: "money",
  posts: "message",
  email: "mail",
  tasks: "checkCircle",
  visibility: "eye",
  chart: "chart",
};
