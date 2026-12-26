// The first step after sign-up: teach the team the business (src/components/KnowledgeStart.tsx). Three questions a
// website rarely answers well, saved as one Knowledge doc. Pure, so the screen and the tests share one set of rules.
import { isRecent } from "./analytics.ts";
import { ABOUT_FIELDS, capText, cleanDoc, type AboutKey } from "./knowledge.ts";
import { can, type Role } from "./workspace.ts";

export type AnswerKey = "offer" | "place" | "rules";
export type Answers = Record<AnswerKey, string>;
/** The questions, the heading each answer gets in the doc, and the parts of the website doc that answer it (none for house rules). */
export const QUESTIONS: { key: AnswerKey; label: string; example: string; heading: string; site: AboutKey[] }[] = [
  { key: "offer", label: "What do you sell, and what does it cost?", example: "Custom cakes from $80. Delivery is $15 in town.", heading: "What we sell and what it costs", site: ["prices", "sell"] },
  { key: "place", label: "Where and when do you work?", example: "Austin and nearby towns. Tuesday to Saturday, 8 to 5.", heading: "Where and when we work", site: ["contact", "area"] },
  { key: "rules", label: "What should your team always or never say?", example: "Always ask about allergies. Never promise same-day orders.", heading: "What to always or never say", site: [] },
];
export const NO_ANSWERS: Answers = { offer: "", place: "", rules: "" };
/** Most letters in one answer. */
export const MAX_ANSWER = 4000;

/** New workspaces only: a team that has been here longer finds the same step in Home's Finish setup. */
const NEW_FOR_MS = 7 * 864e5;

/** Whether Home may open this step by itself: for the owner of a new workspace who hasn't finished or skipped it. */
export const mayOffer = (o: { role: Role; createdAt: string | undefined; seen: boolean }, now: number) => o.role === "owner" && !o.seen && isRecent(o.createdAt, now, NEW_FOR_MS);

/** Who can use the step at all. */
export const canTeach = (role: Role) => can(role, "editKnowledge");

/** The doc made from the answers, or null when every answer is empty. */
export function basicsDoc(business: string, answers: Answers): { title: string; body: string; agent: string | null } | null {
  const parts = QUESTIONS.flatMap((q) => {
    const text = answers[q.key].trim().slice(0, MAX_ANSWER);
    return text ? [`${q.heading}:\n${text}`] : [];
  });
  if (!parts.length) return null;
  const title = capText(`The basics of ${business.trim() || "the business"}`, 200).text;
  const doc = cleanDoc({ title, body: `Written by someone at the business. If the website says something else, trust this.\n\n${parts.join("\n\n")}` });
  return doc.ok ? doc.value : null;
}

/** What the website doc already says for each question. Empty when the site doesn't say (or the doc is only its raw words). */
export function siteAnswers(body: string): Answers {
  const marks = ABOUT_FIELDS.map((f) => ({ key: f.key, start: body.indexOf(`\n${f.label}:`), size: f.label.length + 2 })).filter((m) => m.start >= 0);
  const end = body.lastIndexOf("\n\nMade from your website.");
  const said = (key: AboutKey) => {
    const m = marks.find((x) => x.key === key);
    if (!m) return "";
    const next = Math.min(...marks.filter((x) => x.start > m.start).map((x) => x.start), end > m.start ? end : body.length);
    return body.slice(m.start + m.size, next).replace(/\s+/g, " ").trim();
  };
  return Object.fromEntries(QUESTIONS.map((q) => [q.key, q.site.map(said).filter(Boolean).map((t) => (/[.!?]$/.test(t) ? t : `${t}.`)).join(" ")])) as Answers;
}
