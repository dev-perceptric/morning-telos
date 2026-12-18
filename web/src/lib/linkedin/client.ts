import "server-only";
// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// What Morning Telos does on LinkedIn, as plain functions that take the connected account they act for (an Account from
// account.ts): read a profile and whether the rep is connected, send and withdraw invites, list sent invites and recent
// connections, send a message, read conversations and messages, and read the messages since a moment for the inbox
// sync. Omentir's router answered Unipile-style paths; here each handler is called directly.
// Nothing calls these yet: the inbox sync reads with them next, and Midas's invite and message tools (through
// approvals) send with them after that, only when both live switches are on (live.ts).
// Paging is guarded: a page LinkedIn repeats, or a history that doesn't move older, is "incomplete" (LinkedInError),
// never "nothing there", so a sync never skips replies and a send never mistakes a short read for an empty thread.

import { randomBytes, randomUUID } from "node:crypto";
import { ACCEPT_GRAPHQL, endpoints, PAGE_SIZE } from "./endpoints.ts";
import { LinkedInError, LinkedInUnconfirmed } from "./errors.ts";
import { looksLikeMemberId, parseInvitationId } from "./ids.ts";
import {
  graphqlElements,
  graphqlNextCursor,
  mapConnections,
  mapConversation,
  mapMemberRelationship,
  mapMessage,
  mapProfile,
  mapSentInvitations,
  messageText,
  type Connection,
  type Conversation,
  type Message,
  type Profile,
  type SentInvite,
} from "./mappers.ts";
import { voyagerRequest, type Account } from "./transport.ts";
import { asObject, profileUrn, str, type VoyagerResponse } from "./voyager.ts";

/** LinkedIn's own cap on an invite note (a workspace may set a lower one). */
export const NOTE_MAX = 300;
/** LinkedIn's cap on one message. */
export const MESSAGE_MAX = 8000;
const SENT_PAGE = 100;
const SENT_MAX_OFFSET = 5000;
const SENT_MAX_PAGES = 10;
const CONNECTIONS_PAGE = 40;
const CONNECTIONS_MAX_OFFSET = 2000;
/** The most conversation pages one sync reads (20 each); a busier inbox keeps the newest and reads the rest next time. */
export const SYNC_MAX_PAGES = 25;
/** The most message pages read from one conversation. */
export const MAX_HISTORY_PAGES = 250;
const CHAT_INDEX_PAGES_PER_CALL = 40;
const CHAT_INDEX_MAX_PAGES = 2500;
const DUMMY_SECRET = "dummy";
const TRACKING_BYTES = 16;

const send = (acc: Account, req: Parameters<typeof voyagerRequest>[1]) => voyagerRequest(acc, req) as Promise<VoyagerResponse>;
const time = (m: Pick<Message, "at">) => Date.parse(m.at ?? "");

// ------------------------------------------------------------------ profiles

// A profile link's vanity name: accepts "https://www.linkedin.com/in/dana-demo/" (gives "dana-demo"); refuses
// "https://www.linkedin.com/company/acme".
// https://regex101.com/?regex=linkedin%5C.com%5C%2Fin%5C%2F(%5B%5E%2F%3F%23%5D%2B)&testString=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fdana-demo%2F
const VANITY = /linkedin\.com\/in\/([^/?#]+)/i;

/**
 * What a profile is asked for by: a member id, a vanity name, or a profile link reduced to its vanity name. Links keep
 * accented names percent-encoded (/in/jos%C3%A9); encoded again, LinkedIn looks up "jos%C3%A9" literally, so they're
 * decoded first. A vanity name never has "%" in it.
 */
export function identifierOf(value: string): string {
  const raw = value.trim();
  const slug = raw.match(VANITY)?.[1] ?? raw;
  if (!slug.includes("%")) return slug;
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

// Vanity name to member id, learned from every profile read, so each costs a profile view once per process.
const memberIdByVanity = new Map<string, string>();

/** A profile, by link, vanity name or member id, with how far the rep is from them. */
export async function getProfile(acc: Account, identifier: string): Promise<Profile> {
  const id = identifierOf(identifier);
  let response: VoyagerResponse;
  try {
    response = await send(acc, { path: endpoints.profile(id) });
  } catch (e) {
    if (e instanceof LinkedInError && e.kind === "not_found") throw new LinkedInError("invalid_recipient", e.status);
    throw e;
  }
  const profile = mapProfile(response, id);
  if (!profile) throw new LinkedInError("invalid_recipient");
  if (profile.publicIdentifier) memberIdByVanity.set(profile.publicIdentifier.toLowerCase(), profile.memberId);
  if (profile.distance) return profile;
  // The profile read carries no relationship now; one more read keeps "connected" from staying unknown.
  try {
    const distance = mapMemberRelationship(await send(acc, { path: endpoints.memberRelationship(profile.memberId) }));
    return distance ? { ...profile, distance, connected: distance === "DISTANCE_1" } : profile;
  } catch {
    return profile;
  }
}

/** The member id behind a link or vanity name (one profile read the first time). */
export async function memberIdOf(acc: Account, identifier: string): Promise<string> {
  const id = identifierOf(identifier);
  if (looksLikeMemberId(id)) return id;
  return memberIdByVanity.get(id.toLowerCase()) ?? (await getProfile(acc, id)).memberId;
}

/** Whether the rep is connected to this person: true, false, or null when LinkedIn didn't say (check again later). */
export async function isConnected(acc: Account, identifier: string): Promise<boolean | null> {
  try {
    const profile = await getProfile(acc, identifier);
    return profile.distance ? profile.distance === "DISTANCE_1" : null;
  } catch (e) {
    if (e instanceof LinkedInError && (e.kind === "reconnect" || e.kind === "restricted")) throw e;
    return null;
  }
}

// ------------------------------------------------------------------ invites

// An invitation number anywhere in an answer: accepts "urn:li:fsd_invitation:8001" (gives "8001"); refuses
// "urn:li:fsd_profile:ACo1".
// https://regex101.com/?regex=urn%3Ali%3A(%3F%3Afsd_invitation%7Cfs_relInvitation%7Cinvitation)%3A(%5Cd%2B)&testString=urn%3Ali%3Afsd_invitation%3A8001
const INVITATION_URN = /urn:li:(?:fsd_invitation|fs_relInvitation|invitation):(\d+)/;

/** Sends a connection invite, with an optional note. The invitation's number when LinkedIn gives it. */
export async function sendInvite(acc: Account, memberId: string, note?: string): Promise<{ invitationId: string | null }> {
  if (!looksLikeMemberId(memberId)) throw new LinkedInError("invalid_recipient");
  const text = note?.trim();
  if (text && text.length > NOTE_MAX) throw new LinkedInError("too_long");
  const response = await send(acc, {
    method: "POST",
    write: true,
    path: endpoints.createInvitation(),
    body: { invitee: { inviteeUnion: { memberProfile: profileUrn(memberId) } }, ...(text ? { customMessage: text } : {}) },
  });
  return { invitationId: JSON.stringify(response ?? {}).match(INVITATION_URN)?.[1] ?? null };
}

/** One page of pending invites the rep sent, newest first. `next` is the offset of the next page, or null. */
export async function listSentInvites(acc: Account, start = 0): Promise<{ items: SentInvite[]; next: number | null }> {
  const items = mapSentInvitations(await send(acc, { path: endpoints.sentInvitations(start, SENT_PAGE) }));
  // A short page ends the list; a hard offset cap stops a looping answer.
  return { items, next: items.length >= SENT_PAGE && start + SENT_PAGE < SENT_MAX_OFFSET ? start + SENT_PAGE : null };
}

/** Every pending invite, up to maxPages. `complete` is false when there were more. */
export async function allSentInvites(acc: Account, maxPages = SENT_MAX_PAGES): Promise<{ items: SentInvite[]; complete: boolean }> {
  const walk = async (start: number, left: number, got: SentInvite[]): Promise<{ items: SentInvite[]; complete: boolean }> => {
    const page = await listSentInvites(acc, start);
    const items = [...got, ...page.items];
    if (page.next === null) return { items, complete: true };
    return left <= 1 ? { items, complete: false } : walk(page.next, left - 1, items);
  };
  return walk(0, maxPages, []);
}

/** The page action LinkedIn's sent-invitations page posts to withdraw one invite. */
function sduiWithdrawPayload(invitationId: string) {
  const requestId = "com.linkedin.sdui.requests.mynetwork.addaWithdrawInvitation";
  const requestedArguments = {
    $type: "proto.sdui.actions.requests.RequestedArguments",
    requestedStateKeys: [],
    payload: { inviterActionType: "InviterActionType_WITHDRAW", invitationType: "GenericInvitationType_CONNECTION", invitationUrn: { invitationId } },
    requestMetadata: { $type: "proto.sdui.common.RequestMetadata" },
  };
  return {
    requestId,
    serverRequest: { requestId, requestedArguments, isApfcEnabled: false, isStreaming: false, rumPageKey: "" },
    states: [],
    requestedArguments: { ...requestedArguments, states: [], screenId: "com.linkedin.sdui.flagshipnav.mynetwork.invitations.WithdrawConfirmationDialog", knownTemplateIds: [] },
  };
}

// A page action's answer that holds an error: accepts "{\"errors\": [ {\"code\":1}]}"; refuses "{\"errors\":[]}".
// https://regex101.com/?regex=%22errors%22%3A%5Cs*%5C%5B%5Cs*%5C%7B&testString=%7B%22errors%22%3A%20%5B%20%7B%22code%22%3A1%7D%5D%7D
const PAGE_ERRORS = /"errors":\s*\[\s*\{/;

/** Withdraws a pending invite by the id listSentInvites gave it. */
export async function withdrawInvite(acc: Account, id: string): Promise<void> {
  const invitation = parseInvitationId(id);
  if (!invitation) throw new LinkedInError("bad_request");
  // The sent list now gives a "dummy" secret, and LinkedIn withdraws those through its page action.
  if (invitation.sharedSecret === DUMMY_SECRET) {
    const answer = (await voyagerRequest(acc, {
      method: "POST",
      write: true,
      web: true,
      path: endpoints.sduiWithdrawInvitation(),
      accept: "*/*",
      referer: "https://www.linkedin.com/mynetwork/invitation-manager/sent/",
      body: sduiWithdrawPayload(invitation.invitationId),
    })) as string;
    if (PAGE_ERRORS.test(answer ?? "")) throw new LinkedInError("bad_request");
    return;
  }
  await send(acc, {
    method: "POST",
    write: true,
    path: endpoints.withdrawInvitation(invitation.invitationId),
    body: { invitationId: invitation.invitationId, invitationSharedSecret: invitation.sharedSecret, isGenericInvitation: false },
  });
}

/** One page of the rep's connections, most recent first, for the accept sweep. */
export async function listRecentConnections(acc: Account, start = 0): Promise<{ items: Connection[]; next: number | null }> {
  const items = mapConnections(await send(acc, { path: endpoints.connections(start, CONNECTIONS_PAGE) }));
  items.forEach((c) => (c.publicIdentifier ? memberIdByVanity.set(c.publicIdentifier.toLowerCase(), c.memberId) : undefined));
  return { items, next: items.length >= CONNECTIONS_PAGE && start + CONNECTIONS_PAGE < CONNECTIONS_MAX_OFFSET ? start + CONNECTIONS_PAGE : null };
}

// ------------------------------------------------------------------ conversations and messages

export type ConversationPage = { items: Conversation[]; next?: string; seen: Set<string> };

/**
 * The inbox page after `previous` (the first page without one), newest activity first. A conversation coming back a
 * second time means LinkedIn ignored the cursor: incomplete, never the end of the inbox.
 */
export async function listConversations(acc: Account, previous?: ConversationPage): Promise<ConversationPage> {
  const seen = new Set(previous?.seen);
  if (previous && !previous.next) return { items: [], seen };
  const response = await send(acc, { path: endpoints.conversations(profileUrn(acc.memberId), previous?.next), accept: ACCEPT_GRAPHQL });
  const items = graphqlElements(response)
    .map((c) => mapConversation(c, { selfMemberId: acc.memberId }))
    .filter((c): c is Conversation => Boolean(c))
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  if (items.some((c) => seen.has(c.urn))) throw new LinkedInError("incomplete");
  items.forEach((c) => seen.add(c.urn));
  return { items, next: graphqlNextCursor(response), seen };
}

/**
 * One page of a conversation's messages, newest first: the newest page, or the page before `before` (ms). A page with
 * a message missing its time, or one that doesn't reach older than `before`, is incomplete.
 */
export async function listMessages(acc: Account, conversationUrn: string, before?: number): Promise<Message[]> {
  const response = await send(acc, { path: endpoints.messages(conversationUrn, before), accept: ACCEPT_GRAPHQL });
  const mapped = graphqlElements(response)
    .map((m) => mapMessage(m, { selfMemberId: acc.memberId, conversationUrn }))
    .filter((m): m is Message => Boolean(m));
  if (mapped.some((m) => !Number.isFinite(time(m)))) throw new LinkedInError("incomplete");
  if (before !== undefined && mapped.length && !mapped.some((m) => time(m) < before)) throw new LinkedInError("incomplete");
  return mapped.filter((m) => before === undefined || time(m) < before).sort((a, b) => time(b) - time(a));
}

/** A conversation's messages newer than `since` (all of them with 0), newest first, paging back as far as needed. */
export async function messagesSince(acc: Account, conversationUrn: string, since: number): Promise<Message[]> {
  const walk = async (before: number | undefined, page: number, got: Message[]): Promise<Message[]> => {
    const history = await listMessages(acc, conversationUrn, before);
    if (!history.length) return got;
    const all = [...got, ...history];
    const oldest = Math.min(...history.map(time));
    if (oldest <= since) return all;
    if (page >= MAX_HISTORY_PAGES - 1) throw new LinkedInError("incomplete");
    return walk(oldest, page + 1, all);
  };
  return (await walk(undefined, 0, [])).filter((m) => time(m) > since);
}

/** A message the sync found: the other person on the conversation, and what was written, by whom. */
export type SyncMessage = {
  id: string;
  conversationUrn: string;
  /** The rep wrote it (in LinkedIn, or a workflow did); otherwise the other person did. */
  fromSelf: boolean;
  /** The other person on the conversation. */
  memberId: string;
  profileUrl?: string;
  name?: string;
  text: string;
  at: string;
};

/**
 * Every message in one-to-one conversations since `sinceMs`, oldest first: replies, and the rep's own messages too, so
 * the sync can tell a hand-typed message from a workflow's. Reads every conversation active since then, read or not,
 * past the preview LinkedIn embeds (a reply can hide behind a later message). A busy inbox past SYNC_MAX_PAGES keeps
 * the newest and says `truncated`.
 */
export async function recentInboundMessages(acc: Account, sinceMs: number): Promise<{ messages: SyncMessage[]; truncated: boolean }> {
  const walk = async (previous: ConversationPage | undefined, page: number, got: Conversation[]): Promise<{ conversations: Conversation[]; truncated: boolean }> => {
    const next = await listConversations(acc, previous);
    const active = next.items.filter((c) => c.lastActivityAt >= sinceMs);
    const all = [...got, ...active];
    const reachedOlder = next.items.some((c) => c.lastActivityAt < sinceMs);
    if (!next.items.length || !next.next || reachedOlder) return { conversations: all, truncated: false };
    if (page >= SYNC_MAX_PAGES - 1) return { conversations: all, truncated: true };
    return walk(next, page + 1, all);
  };
  const { conversations, truncated } = await walk(undefined, 0, []);
  const oneToOne = conversations.filter((c) => !c.group && c.other);
  const perConversation = await oneToOne.reduce<Promise<SyncMessage[]>>(async (prior, c) => {
    const done = await prior;
    const history = await messagesSince(acc, c.urn, sinceMs);
    return [
      ...done,
      ...history
        .filter((m) => !m.event && !m.deleted && messageText(m))
        .map((m) => ({ id: m.id, conversationUrn: c.urn, fromSelf: m.fromSelf, memberId: c.other!.memberId, profileUrl: c.other!.profileUrl, name: c.other!.name, text: messageText(m), at: m.at! })),
    ];
  }, Promise.resolve([]));
  const unique = [...new Map(perConversation.map((m) => [m.id, m])).values()];
  return { messages: unique.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), truncated };
}

// ------------------------------------------------------------------ the conversation with one person

// Member to their one-to-one conversation, per account. LinkedIn has no lookup by person this client knows of, so the
// index is built by walking the inbox from the top, a bounded number of pages per call, resumed by the next call.
// Inbox order is newest activity first and a conversation only moves up, so once walked, the conversations it hasn't
// seen are the ones with activity newer than `top`: the first page or two, read again on each lookup.
type ChatIndex = { chats: ReadonlyMap<string, string>; top?: number; walk?: ConversationPage; walkPages: number; complete: boolean };
const chatIndexes = new Map<string, ChatIndex>();
const chatLocks = new Map<string, Promise<unknown>>();
const EMPTY_INDEX: ChatIndex = { chats: new Map(), walkPages: 0, complete: false };

const oneToOne = (conversations: Conversation[]) => conversations.filter((c) => !c.group && c.other);
/** The index with these conversations added; `replace` lets newer activity win a person's conversation. */
const withChats = (chats: ReadonlyMap<string, string>, conversations: Conversation[], replace: boolean) =>
  new Map([...(replace ? [] : oneToOne(conversations).map((c) => [c.other!.memberId, c.urn] as const)), ...chats, ...(replace ? oneToOne(conversations).map((c) => [c.other!.memberId, c.urn] as const) : [])]);
const newestActivity = (conversations: Conversation[], floor = 0) => conversations.reduce((n, c) => Math.max(n, c.lastActivityAt), floor);

/** Reads the top of the inbox down to `watermark`: what's newer since the last lookup. */
async function refreshTop(acc: Account, index: ChatIndex, watermark: number): Promise<ChatIndex> {
  const walk = async (previous: ConversationPage | undefined, page: number, at: ChatIndex): Promise<ChatIndex> => {
    const next = await listConversations(acc, previous);
    const top = page === 0 ? newestActivity(next.items, watermark) : (at.top ?? watermark);
    const updated = { ...at, chats: withChats(at.chats, next.items, true), top };
    if (!next.items.length || !next.next || next.items.some((c) => c.lastActivityAt <= watermark) || page >= SYNC_MAX_PAGES - 1) return updated;
    return walk(next, page + 1, updated);
  };
  return walk(undefined, 0, index);
}

/** Walks the older part of the inbox on from where the last call stopped, until the member turns up. */
async function walkOlder(acc: Account, index: ChatIndex, memberId: string, left: number): Promise<ChatIndex> {
  if (index.complete || index.chats.has(memberId) || left <= 0 || index.walkPages >= CHAT_INDEX_MAX_PAGES) return index;
  let next: ConversationPage;
  try {
    next = await listConversations(acc, index.walk);
  } catch (e) {
    // A cursor LinkedIn no longer takes: walk again from the top later. What's indexed stays.
    chatIndexes.set(acc.id, { ...index, walk: undefined, walkPages: 0 });
    throw e;
  }
  const updated: ChatIndex = {
    chats: withChats(index.chats, next.items, false),
    top: index.top ?? newestActivity(next.items),
    walk: next,
    walkPages: index.walkPages + 1,
    complete: !next.items.length || !next.next,
  };
  chatIndexes.set(acc.id, updated);
  return walkOlder(acc, updated, memberId, left - 1);
}

/**
 * The rep's one-to-one conversation with this member, or null when the whole inbox was read and there is none. A
 * lookup that couldn't read far enough yet is incomplete (try again later), never null.
 */
export async function findConversationWith(acc: Account, memberId: string): Promise<string | null> {
  // One lookup at a time per account, so two sends never walk the same pages.
  const before = chatLocks.get(acc.id) ?? Promise.resolve();
  const run = (async () => {
    try {
      await before;
    } catch {
      // The earlier lookup's failure was its own.
    }
    const start = chatIndexes.get(acc.id) ?? EMPTY_INDEX;
    const fresh = start.top !== undefined ? await refreshTop(acc, start, start.top) : start;
    chatIndexes.set(acc.id, fresh);
    return walkOlder(acc, fresh, memberId, CHAT_INDEX_PAGES_PER_CALL);
  })();
  chatLocks.set(acc.id, run);
  const index = await run;
  const urn = index.chats.get(memberId);
  if (urn) return urn;
  if (index.complete) return null;
  throw new LinkedInError("incomplete");
}

/** Forgets what this process learned about an account's inbox (a disconnect, or a different LinkedIn on reconnect). */
export function forgetInbox(accountId: string) {
  chatIndexes.delete(accountId);
  chatLocks.delete(accountId);
}

// ------------------------------------------------------------------ sending a message

/** Finds the message we just sent by the token we put on it, when LinkedIn's answer left out its id. */
async function findSent(acc: Account, input: { conversationUrn?: string; memberId?: string; originToken: string }): Promise<{ id: string; conversationUrn: string } | null> {
  const conversationUrn = input.conversationUrn ?? (input.memberId ? (await listConversations(acc)).items.find((c) => c.other?.memberId === input.memberId)?.urn : undefined);
  if (!conversationUrn) return null;
  const message = (await listMessages(acc, conversationUrn)).find((m) => m.originToken === input.originToken);
  return message ? { id: message.id, conversationUrn } : null;
}

/**
 * Sends a message: into an existing conversation, or to a member (LinkedIn files it into their one-to-one thread). The
 * message's id, the same one the conversation lists it by, so the owner-message guard knows it as ours. A 403 means the
 * rep isn't connected (not_connected). LinkedIn taking it without saying its id is LinkedInUnconfirmed.
 */
export async function sendMessage(acc: Account, input: { text: string; conversationUrn?: string; memberId?: string }): Promise<{ id: string; conversationUrn: string }> {
  const text = input.text.trim();
  if (!text) throw new LinkedInError("bad_request");
  if (text.length > MESSAGE_MAX) throw new LinkedInError("too_long");
  if (!input.conversationUrn && !(input.memberId && looksLikeMemberId(input.memberId))) throw new LinkedInError("invalid_recipient");
  const originToken = randomUUID();
  const response = asObject(
    await send(acc, {
      method: "POST",
      write: true,
      path: endpoints.createMessage(),
      body: {
        message: { body: { attributes: [], text }, renderContentUnions: [], originToken, ...(input.conversationUrn ? { conversationUrn: input.conversationUrn } : {}) },
        mailboxUrn: profileUrn(acc.memberId),
        trackingId: randomBytes(TRACKING_BYTES).toString("latin1"),
        dedupeByClientGeneratedToken: false,
        ...(!input.conversationUrn && input.memberId ? { hostRecipientUrns: [profileUrn(input.memberId)] } : {}),
      },
    }),
  );
  const data = asObject(response?.data);
  const included = Array.isArray(response?.included) ? (response.included as unknown[]).map(asObject) : [];
  const referenced = included.find((item) => item?.entityUrn === data?.["*value"]);
  const value = asObject(response?.value) || asObject(data?.value) || referenced || response;
  const id = str(value?.entityUrn);
  const conversationUrn = str(value?.conversationUrn) || input.conversationUrn;
  if (id && conversationUrn) return { id, conversationUrn };
  // It went out; only its id is unknown. Look it up rather than call a delivered send unsent.
  let found: { id: string; conversationUrn: string } | null = null;
  try {
    found = await findSent(acc, { conversationUrn, memberId: input.memberId, originToken });
  } catch {
    found = null;
  }
  if (!found) throw new LinkedInUnconfirmed("LinkedIn took this message but didn't return its id. Check the conversation before sending again.");
  return found;
}

// ------------------------------------------------------------------ did the rep type by hand

// Runs of white space: accepts "  " and a new line; refuses "a".
// https://regex101.com/?regex=%5Cs%2B&testString=a%20%20b
const SPACES = /\s+/g;
const squash = (s: string) => s.replace(SPACES, " ").trim();

/**
 * LinkedIn files an accepted invite's note into the thread as a message from the rep. It's recognised by its words,
 * or every accepted invite with a note would read as the rep typing by hand.
 */
export const isInviteNote = (body: string, notes: string[] = []) => Boolean(squash(body)) && notes.some((n) => squash(n) === squash(body));

export type HistoryCheck = {
  conversationUrn: string | null;
  /** The rep wrote something by hand: a message from them that isn't one of ours and isn't an invite note. */
  manual: boolean;
  /** The other person's messages in the thread, so the caller can tell a reply the sync hasn't stored yet. */
  inbound: { id: string; at: string }[];
};

/**
 * Before a workflow messages someone: read the live conversation in full. `ours` are the ids of messages workflows
 * sent; `notes` the invite notes they used. A history that can't be read in full throws (incomplete), never "clear".
 */
export async function checkHistory(acc: Account, input: { memberId: string; ours: Set<string>; notes?: string[] }): Promise<HistoryCheck> {
  const conversationUrn = await findConversationWith(acc, input.memberId);
  if (!conversationUrn) return { conversationUrn: null, manual: false, inbound: [] };
  const history = await messagesSince(acc, conversationUrn, 0);
  const manual = history.some((m) => m.fromSelf && !m.event && !input.ours.has(m.id) && !isInviteNote(m.text, input.notes) && Boolean(messageText(m)));
  const inbound = history.filter((m) => !m.fromSelf && !m.event && !m.deleted && Boolean(messageText(m))).map((m) => ({ id: m.id, at: m.at! }));
  return { conversationUrn, manual, inbound };
}

/** One page size, for callers that page by hand. */
export const CONVERSATION_PAGE = PAGE_SIZE;
