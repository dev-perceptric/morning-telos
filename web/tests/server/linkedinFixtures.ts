// Invented LinkedIn answers for the client tests, in the shapes linkedin.com's own web app gets back (Voyager's
// normalized JSON and the messaging GraphQL). Every id, name and text here is made up.

export const SELF = "ACoAAself0001";
export const ALICE = "ACoAAalice001";
export const BOB = "ACoAAbob00001";
export const CAROL = "ACoAAcarol001";
export const SENT_AT = 1765000000000;

export const conversationUrn = (id: string) => `urn:li:msg_conversation:(urn:li:fsd_profile:${SELF},2-${id})`;
export const messageUrn = (id: string) => `urn:li:msg_message:(urn:li:fsd_profile:${SELF},2-${id})`;

export function participant(memberId: string, first: string, last: string, slug = memberId.toLowerCase()) {
  return {
    hostIdentityUrn: `urn:li:fsd_profile:${memberId}`,
    entityUrn: `urn:li:msg_messagingParticipant:urn:li:fsd_profile:${memberId}`,
    participantType: {
      member: {
        firstName: { text: first },
        lastName: { text: last },
        headline: { text: `${first} at Example` },
        profileUrl: `https://www.linkedin.com/in/${slug}`,
      },
    },
  };
}

export const self = participant(SELF, "Sam", "Rep", "sam-rep");
export const alice = participant(ALICE, "Alice", "Ash", "alice-ash");
export const bob = participant(BOB, "Bob", "Birch", "bob-birch");
export const carol = participant(CAROL, "Carol", "Cedar", "carol-cedar");

export function message(id: string, sender: ReturnType<typeof participant>, text: string, at: number, extra: Record<string, unknown> = {}) {
  return { entityUrn: messageUrn(id), deliveredAt: at, body: { text, attributes: [] }, sender, renderContent: [], ...extra };
}

export function conversation(id: string, other: ReturnType<typeof participant> | ReturnType<typeof participant>[], lastActivityAt: number, messages: unknown[] = [], extra: Record<string, unknown> = {}) {
  const others = Array.isArray(other) ? other : [other];
  return {
    entityUrn: conversationUrn(id),
    lastActivityAt,
    unreadCount: 0,
    read: true,
    groupChat: others.length > 1,
    conversationParticipants: [self, ...others],
    messages: { elements: messages },
    ...extra,
  };
}

export const graphql = (queryName: string, elements: unknown[], nextCursor?: string) => ({
  data: { [queryName]: { elements, metadata: nextCursor ? { nextCursor } : {} } },
});

export function profileResponse(memberId: string, slug: string, distance?: string) {
  const urn = `urn:li:fsd_profile:${memberId}`;
  return {
    data: { "*elements": [urn] },
    included: [
      {
        $type: "com.linkedin.voyager.dash.identity.profile.Profile",
        entityUrn: urn,
        publicIdentifier: slug,
        firstName: "Alice",
        lastName: "Ash",
        headline: "Head of Ops at Example",
        ...(distance ? { memberRelationship: { memberRelationshipUnion: distance === "DISTANCE_1" ? { connection: {} } : { noConnection: { memberDistance: distance } } } } : {}),
      },
    ],
  };
}

export const relationshipResponse = (connected: boolean) => ({ data: { memberRelationshipUnion: connected ? { "*connection": "urn:li:fsd_connection:1" } : { noConnection: { memberDistance: "DISTANCE_2" } } } });

export function sentInvitationsResponse(secret = "s3cr3t") {
  return {
    data: { "*elements": ["urn:li:fs_relInvitationView:7001"] },
    included: [
      { $type: "com.linkedin.voyager.relationships.invitation.InvitationView", entityUrn: "urn:li:fs_relInvitationView:7001", "*invitation": "urn:li:fs_relInvitation:7001" },
      { $type: "com.linkedin.voyager.relationships.invitation.Invitation", entityUrn: "urn:li:fs_relInvitation:7001", sharedSecret: secret, sentTime: SENT_AT, "*toMember": "urn:li:fs_miniProfile:ACoAAalice001" },
      { $type: "com.linkedin.voyager.identity.shared.MiniProfile", entityUrn: "urn:li:fs_miniProfile:ACoAAalice001", publicIdentifier: "alice-ash" },
    ],
  };
}

export function connectionsResponse() {
  return {
    data: { "*elements": ["urn:li:fsd_connection:ACoAAbob00001"] },
    included: [
      { $type: "com.linkedin.voyager.dash.relationships.Connection", entityUrn: "urn:li:fsd_connection:ACoAAbob00001", createdAt: SENT_AT, "*connectedMemberResolutionResult": "urn:li:fsd_profile:ACoAAbob00001" },
      { $type: "com.linkedin.voyager.dash.identity.profile.Profile", entityUrn: "urn:li:fsd_profile:ACoAAbob00001", publicIdentifier: "bob-birch", firstName: "Bob", lastName: "Birch" },
    ],
  };
}
