// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// Every LinkedIn internal endpoint the client calls, in one place: what linkedin.com's own web app calls. LinkedIn
// rotates GraphQL query ids and decoration versions without notice; when a call starts failing with 400, 404 or 500,
// capture the current value from a logged-in browser (DevTools, Network, filter "voyager") and update it here. Nothing
// else hard-codes a path, query id or decoration.
//
// Omentir checked every read here against a live session on 2026-11-11. The writes (createInvitation,
// withdrawInvitation, createMessage) were tried only once, by hand (Omniscient's docs/linkedin-plan.md, "What is weak").
// Rest.li 2.0 treats ":" as syntax: a literal colon inside a query value is percent-encoded or LinkedIn answers 400.
// Search, posts, companies and attachments are left out on purpose (Omniscient's docs/linkedin-plan.md, "What we skip").

import { restliEncode } from "./voyager.ts";

export const ACCEPT_NORMALIZED = "application/vnd.linkedin.normalized+json+2.1";
export const ACCEPT_GRAPHQL = "application/graphql";

export const QUERY_IDS = {
  // What linkedin.com/messaging sends when its conversation list scrolls.
  conversations: "messengerConversations.cee0648f17e09c88a360194008a806c5",
  messages: "messengerMessages.5846eeb71c981f11e0134cb6626cc314",
  messagesBefore: "messengerMessages.4088d03bc70c91c3fa68965cb42336de",
} as const;

export const DECORATIONS = {
  fullProfile: "com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-93",
  invitationCreate: "com.linkedin.voyager.dash.deco.relationships.InvitationCreationResultWithInvitee-3",
  connections: "com.linkedin.voyager.dash.deco.web.mynetwork.ConnectionListWithProfile-16",
} as const;

/** Messages a page in a conversation, and conversations a page in the inbox. */
export const PAGE_SIZE = 20;

// Paths are relative to VOYAGER_BASE. Query strings are pre-built because Rest.li syntax (List(...), (key:value)) must
// not be re-encoded by URLSearchParams.
export const endpoints = {
  me: () => "/me",

  profile: (identifier: string) => `/identity/dash/profiles?q=memberIdentity&memberIdentity=${restliEncode(identifier)}&decorationId=${DECORATIONS.fullProfile}`,

  // Connection state with one member: connected, or how far away. (The old /identity/profiles/{id}/networkinfo is 410.)
  memberRelationship: (memberId: string) => `/voyagerRelationshipsDashMemberRelationships/${restliEncode(`urn:li:fsd_memberRelationship:${memberId}`)}`,

  createInvitation: () => `/voyagerRelationshipsDashMemberRelationships?action=verifyQuotaAndCreateV2&decorationId=${DECORATIONS.invitationCreate}`,

  sentInvitations: (start: number, count: number) => `/relationships/sentInvitationViewsV2?count=${count}&start=${start}&invitationType=CONNECTION&q=invitationType`,

  withdrawInvitation: (invitationId: string) => `/relationships/invitations/${encodeURIComponent(invitationId)}?action=withdraw`,

  connections: (start: number, count: number) => `/relationships/dash/connections?decorationId=${DECORATIONS.connections}&count=${count}&q=search&sortType=RECENTLY_ADDED&start=${start}`,

  // Newest first, 20 a page. The first page takes no cursor; each next page takes the nextCursor the previous one
  // returned. INBOX is every conversation in the Focused and Other tabs; PRIMARY_INBOX would miss replies filed in Other.
  conversations: (mailboxUrn: string, nextCursor?: string) =>
    `/voyagerMessagingGraphQL/graphql?queryId=${QUERY_IDS.conversations}&variables=(query:(predicateUnions:List((conversationCategoryPredicate:(category:INBOX)))),count:${PAGE_SIZE},mailboxUrn:${restliEncode(mailboxUrn)}${
      nextCursor ? `,nextCursor:${restliEncode(nextCursor)}` : ""
    })`,

  messages: (conversationUrn: string, deliveredBefore?: number) =>
    deliveredBefore
      ? `/voyagerMessagingGraphQL/graphql?queryId=${QUERY_IDS.messagesBefore}&variables=(deliveredAt:${deliveredBefore},conversationUrn:${restliEncode(conversationUrn)},countBefore:${PAGE_SIZE},countAfter:0)`
      : `/voyagerMessagingGraphQL/graphql?queryId=${QUERY_IDS.messages}&variables=(conversationUrn:${restliEncode(conversationUrn)})`,

  createMessage: () => "/voyagerMessagingDashMessengerMessages?action=createMessage",

  // LinkedIn's sent-invitation list now gives a "dummy" secret, and withdraws through this page action instead.
  sduiWithdrawInvitation: () => "/flagship-web/rsc-action/actions/server-request?sduiid=com.linkedin.sdui.requests.mynetwork.addaWithdrawInvitation",
};
