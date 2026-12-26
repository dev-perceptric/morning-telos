// The client's Space next to an open Gmail email: what the side panel says about it. Pure, so tests check it. The
// answer comes from POST /api/extension/space (web/src/lib/extensionSpace.ts).

/** Gmail's address for one email. Opening a reply or compose box adds ?compose=... to it, and it's the same email. */
export const emailUrl = (url) => String(url ?? "").split("?compose=")[0];

const day = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The labeled lines under the to-dos: the last meeting, what's next with the lead, and the client's notes. */
export function spaceFacts(v) {
  return [
    ...(v.meeting ? [{ label: `Met ${day(v.meeting.at)}`, text: v.meeting.text }] : []),
    ...(v.lead ? [v.lead.next ? { label: "Next step", text: v.lead.next } : { label: "Lead", text: v.lead.name }] : []),
    ...(v.space?.about ? [{ label: "Notes", text: v.space.about }] : []),
  ];
}
