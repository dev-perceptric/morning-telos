// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// LinkedIn (Voyager) answers turned into the few shapes Morning Telos uses: a profile with its connection distance, the
// sent invitations and recent connections, and messaging (conversations and messages). Only profiles, relationships
// and messaging are kept; search, posts, companies and reactions are left out (Omniscient's docs/linkedin-plan.md). Pure.

import { LinkedInError } from "./errors.ts";
import { cleanProfileUrl, invitationIdOf, profileUrlFor } from "./ids.ts";
import {
  activityIdFromUrn,
  asArray,
  asObject,
  collectionElements,
  companyIdFromUrn,
  isoFromMillis,
  profileIdFromUrn,
  str,
  text,
  vectorImageUrl,
  VoyagerIndex,
  type VoyagerEntity,
  type VoyagerResponse,
} from "./voyager.ts";

type Rec = Record<string, unknown>;

/** SELF, DISTANCE_1 (connected), DISTANCE_2, DISTANCE_3 or OUT_OF_NETWORK. */
export type Distance = string;

export type Profile = {
  memberId: string;
  publicIdentifier?: string;
  profileUrl?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  headline?: string;
  location?: string;
  pictureUrl?: string;
  /** The current role, most recent first. */
  title?: string;
  company?: string;
  distance?: Distance;
  connected?: boolean;
};

export type SentInvite = { id: string; sentAt?: string; memberId?: string; publicIdentifier?: string; profileUrl?: string };
export type Connection = { memberId: string; publicIdentifier?: string; profileUrl?: string; firstName?: string; lastName?: string; connectedAt?: string };

export type Attendee = { memberId: string; name?: string; firstName?: string; lastName?: string; headline?: string; profileUrl?: string; pictureUrl?: string; self?: boolean };
export type Message = {
  /** LinkedIn's message urn: stable, so it dedupes. */
  id: string;
  conversationUrn: string;
  text: string;
  fromSelf: boolean;
  sender?: Attendee;
  /** ISO time LinkedIn delivered it; missing only on a broken answer. */
  at?: string;
  /** A LinkedIn notice in the thread (not a person writing). */
  event?: boolean;
  /** Taken back by its sender. */
  deleted?: boolean;
  /** A file, photo, voice note or shared post. */
  attachment?: boolean;
  subject?: string;
  /** The token a send put on it, to find our own message when LinkedIn didn't say its id. */
  originToken?: string;
};
export type Conversation = {
  urn: string;
  group: boolean;
  /** The other person on a one-to-one conversation. */
  other?: Attendee;
  attendees: Attendee[];
  unread: number;
  lastActivityAt: number;
  /** The newest message or two LinkedIn embeds in the list; the full history comes from listMessages. */
  messages: Message[];
};

const fullName = (first: unknown, last: unknown) => [text(first), text(last)].filter(Boolean).join(" ") || undefined;

// ------------------------------------------------------------------ profile

// Entities like urn:li:fsd_profilePosition:(ACoXXX,123) belong to member ACoXXX. A full profile can embed other
// people (recommenders), so each section keeps only the asked member's entries.
const ownedBy = (memberId: string) => (entity: VoyagerEntity) => typeof entity.entityUrn === "string" && entity.entityUrn.includes(memberId);

function distanceFromRelationship(relationship: Rec | null | undefined): Distance | undefined {
  const union = asObject(relationship?.memberRelationshipUnion) || asObject(relationship?.memberRelationshipData) || asObject(relationship);
  if (!union) return undefined;
  if (union.self) return "SELF";
  // Live answers point at the connection (`*connection`) instead of inlining it.
  if (union.connection || union["*connection"]) return "DISTANCE_1";
  return str(asObject(union.noConnection)?.memberDistance);
}

/** A member relationship read: DISTANCE_1 when connected, else LinkedIn's distance. */
export const mapMemberRelationship = (response: VoyagerResponse) => distanceFromRelationship(asObject(response.data));

/** A full profile read, for the member asked about (by vanity name or member id). Null when it isn't there. */
export function mapProfile(response: VoyagerResponse, identifier: string): Profile | null {
  const index = new VoyagerIndex(response);
  const candidates = [...collectionElements(response, index), ...index.ofType("identity.profile.Profile")].filter((e) => profileIdFromUrn(e.entityUrn));
  const wanted = identifier.toLowerCase();
  const profile = candidates.find((e) => str(e.publicIdentifier)?.toLowerCase() === wanted || profileIdFromUrn(e.entityUrn)?.toLowerCase() === wanted) || candidates[0];
  if (!profile) return null;
  const memberId = profileIdFromUrn(profile.entityUrn) as string;
  const geo = index.ref(profile, "geo") || index.ref(asObject(profile.geoLocation), "geo");
  const positions = index
    .ofType("identity.profile.Position")
    .filter(ownedBy(memberId))
    .map((e) => {
      const range = asObject(e.dateRange) || asObject(e.timePeriod);
      return { title: text(e.title), company: text(e.companyName) || text(index.ref(e, "company")?.name), current: Boolean(range && !range.end && !range.endDate), start: JSON.stringify(range?.start ?? "") };
    })
    .sort((a, b) => Number(b.current) - Number(a.current) || b.start.localeCompare(a.start));
  const distance = distanceFromRelationship(index.ref(profile, "memberRelationship") || asObject(profile.memberRelationship));
  const publicIdentifier = str(profile.publicIdentifier);
  return {
    memberId,
    publicIdentifier,
    profileUrl: profileUrlFor(publicIdentifier),
    firstName: text(profile.firstName),
    lastName: text(profile.lastName),
    name: fullName(profile.firstName, profile.lastName),
    headline: text(profile.headline),
    location: text(geo?.defaultLocalizedName) || text(profile.locationName),
    pictureUrl: vectorImageUrl(profile.profilePicture),
    title: positions[0]?.title,
    company: positions[0]?.company,
    ...(distance ? { distance, connected: distance === "DISTANCE_1" } : {}),
  };
}

/** A MiniProfile (invitations) as a person. */
function mapMiniProfile(mini: Rec | undefined) {
  if (!mini) return null;
  const memberId = profileIdFromUrn(mini.dashEntityUrn) || profileIdFromUrn(mini.entityUrn);
  const publicIdentifier = str(mini.publicIdentifier);
  if (!memberId && !publicIdentifier) return null;
  return { memberId, publicIdentifier, profileUrl: profileUrlFor(publicIdentifier) };
}

// ------------------------------------------------------------- relationships

// The invitation number at the end of its urn: accepts "urn:li:fs_relInvitation:7001" (gives "7001"); refuses
// "urn:li:fs_relInvitation:abc".
// https://regex101.com/?regex=%3A(%5Cd%2B)%24&testString=urn%3Ali%3Afs_relInvitation%3A7001
const INVITATION_NUMBER = /:(\d+)$/;

export function mapSentInvitations(response: VoyagerResponse): SentInvite[] {
  const index = new VoyagerIndex(response);
  const views = collectionElements(response, index);
  const invitations = views.length ? views.map((view) => index.ref(view, "invitation") || view) : index.ofType("relationships.invitation.Invitation", "relationships.Invitation");
  return invitations.flatMap((invitation) => {
    const invitationId = str(invitation.entityUrn)?.match(INVITATION_NUMBER)?.[1];
    const secret = str(invitation.sharedSecret);
    if (!invitationId || !secret) return [];
    const person = mapMiniProfile((index.ref(invitation, "toMember") || index.ref(invitation, "invitee")) as Rec | undefined);
    return [{ id: invitationIdOf(invitationId, secret), sentAt: isoFromMillis(invitation.sentTime), memberId: person?.memberId, publicIdentifier: person?.publicIdentifier, profileUrl: person?.profileUrl }];
  });
}

export function mapConnections(response: VoyagerResponse): Connection[] {
  const index = new VoyagerIndex(response);
  return collectionElements(response, index).flatMap((connection) => {
    const profile = index.ref(connection, "connectedMemberResolutionResult") || index.get(connection.connectedMember);
    const memberId = profileIdFromUrn(profile?.entityUrn) || profileIdFromUrn(connection.connectedMember);
    if (!memberId) return [];
    const publicIdentifier = str(profile?.publicIdentifier);
    return [{ memberId, publicIdentifier, profileUrl: profileUrlFor(publicIdentifier), firstName: text(profile?.firstName), lastName: text(profile?.lastName), connectedAt: isoFromMillis(connection.createdAt) }];
  });
}

// --------------------------------------------------------------- messaging

/** Messaging GraphQL answers inline JSON: data.<queryName>.elements[]. An error or no collection is never "empty". */
export function graphqlElements(response: unknown): Rec[] {
  if (asArray(asObject(response)?.errors).length) throw new LinkedInError("incomplete");
  const data = asObject(asObject(response)?.data);
  const found = Object.values(data || {})
    .map(asObject)
    .find((v) => v && Array.isArray(v.elements));
  if (!found) throw new LinkedInError("incomplete");
  return (found.elements as unknown[]).map(asObject).filter(Boolean) as Rec[];
}

/** The cursor for the next page of a messaging collection; absent on the last. */
export function graphqlNextCursor(response: unknown): string | undefined {
  const data = asObject(asObject(response)?.data);
  return Object.values(data || {})
    .map((v) => str(asObject(asObject(v)?.metadata)?.nextCursor))
    .find(Boolean);
}

// The participant prefix on a messaging entity urn: accepts "urn:li:msg_messagingParticipant:urn:li:fsd_profile:A";
// refuses "urn:li:fsd_profile:A" (nothing to drop).
// https://regex101.com/?regex=%5Eurn%3Ali%3Amsg_messagingParticipant%3A&testString=urn%3Ali%3Amsg_messagingParticipant%3Aurn%3Ali%3Afsd_profile%3AA
const PARTICIPANT_PREFIX = /^urn:li:msg_messagingParticipant:/;
const IN_PATH = "/in/";
const MEMBER_SLUG_PREFIX = "ACo";

export function mapParticipant(participant: Rec | undefined, selfMemberId: string): Attendee | null {
  if (!participant) return null;
  const rawIdentity = str(participant.hostIdentityUrn) || str(participant.entityUrn)?.replace(PARTICIPANT_PREFIX, "");
  const memberId = profileIdFromUrn(rawIdentity);
  const companyId = memberId ? undefined : companyIdFromUrn(rawIdentity) || companyIdFromUrn(participant.backendUrn);
  const id = memberId || (companyId ? `company:${companyId}` : undefined);
  if (!id) return null;
  const type = asObject(participant.participantType);
  const member = asObject(type?.member);
  const organization = asObject(type?.organization);
  const rawUrl = cleanProfileUrl(member?.profileUrl) || cleanProfileUrl(organization?.pageUrl);
  // Messaging often links a person by member id (/in/ACo...), which is no profile link.
  const profileUrl = rawUrl?.split(IN_PATH)[1]?.startsWith(MEMBER_SLUG_PREFIX) ? undefined : rawUrl;
  return {
    memberId: id,
    name: fullName(member?.firstName, member?.lastName) || text(organization?.name) || text(asObject(type?.custom)?.name),
    firstName: text(member?.firstName),
    lastName: text(member?.lastName),
    headline: text(member?.headline) || text(organization?.tagline),
    ...(profileUrl ? { profileUrl } : {}),
    pictureUrl: vectorImageUrl(member?.profilePicture) || vectorImageUrl(organization?.logo),
    ...(memberId === selfMemberId ? { self: true } : {}),
  };
}

/** True when the message carries a file, photo, voice note, video or shared post. */
function hasAttachment(message: Rec): boolean {
  return asArray(message.renderContent).some((content) => {
    const r = asObject(content);
    if (!r) return false;
    return Boolean(activityIdFromUrn(asObject(r.hostUrnData)?.hostUrn) || r.file || r.vectorImage || r.audio || r.video || r.unavailableContent || r.unavailable);
  });
}

const RECALLED = "RECALLED";
const SYSTEM = "SYSTEM";

export function mapMessage(message: Rec, input: { selfMemberId: string; conversationUrn: string }): Message | null {
  const urn = str(message.entityUrn);
  if (!urn) return null;
  const sender = mapParticipant(asObject(message.sender) || undefined, input.selfMemberId);
  const format = str(message.messageBodyRenderFormat);
  const recalled = format === RECALLED;
  return {
    id: urn,
    conversationUrn: input.conversationUrn,
    text: recalled ? "" : text(message.body) || "",
    fromSelf: sender?.memberId === input.selfMemberId,
    ...(sender ? { sender } : {}),
    at: isoFromMillis(message.deliveredAt),
    ...(format === SYSTEM ? { event: true } : {}),
    ...(recalled ? { deleted: true } : {}),
    ...(!recalled && hasAttachment(message) ? { attachment: true } : {}),
    ...(str(message.subject) ? { subject: str(message.subject) } : {}),
    ...(str(message.originToken) ? { originToken: str(message.originToken) } : {}),
  };
}

const elementsOf = (value: unknown) => asArray(asObject(value)?.elements).map(asObject).filter(Boolean) as Rec[];

export function mapConversation(conversation: Rec, input: { selfMemberId: string }): Conversation | null {
  const urn = str(conversation.entityUrn);
  if (!urn) return null;
  const attendees = asArray(conversation.conversationParticipants)
    .map((p) => mapParticipant(asObject(p) || undefined, input.selfMemberId))
    .filter((a): a is Attendee => Boolean(a));
  const other = attendees.find((a) => !a.self);
  const group = conversation.groupChat === true;
  // LinkedIn's self-only notes thread is no conversation with anyone.
  if (!group && !other) return null;
  return {
    urn,
    group,
    ...(group ? {} : { other }),
    attendees,
    unread: Number(conversation.unreadCount) || 0,
    lastActivityAt: Number(conversation.lastActivityAt) || 0,
    messages: elementsOf(conversation.messages)
      .map((m) => mapMessage(m, { selfMemberId: input.selfMemberId, conversationUrn: urn }))
      .filter((m): m is Message => Boolean(m)),
  };
}

/** What a message reads as on the timeline: its words, or a short line for one that is only an attachment. */
export const ATTACHMENT_TEXT = "[Sent an attachment]";
export const messageText = (m: Pick<Message, "text" | "attachment">) => m.text.trim() || (m.attachment ? ATTACHMENT_TEXT : "");
