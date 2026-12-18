// Adapted from Omentir (https://github.com/vanshyadav1408/Omentir), MIT License, Copyright (c) the Omentir authors.
// Helpers for LinkedIn's internal web API ("Voyager"). REST endpoints answer in a normalized form: `data` holds
// references (`*elements`, `*profile`) and the referenced entities live flat in `included`, each with an `entityUrn`
// and a `$type`. Parsers find entities by urn or by `$type` suffix rather than by a fixed path, so LinkedIn adding or
// moving a wrapper does not break them. Pure: no network.

export type VoyagerEntity = Record<string, unknown> & { entityUrn?: string; $type?: string };
export type VoyagerResponse = {
  data?: Record<string, unknown>;
  included?: VoyagerEntity[];
  elements?: unknown[];
  paging?: { start?: number; count?: number; total?: number };
};

export const asObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** LinkedIn wraps most visible text as { text: "..." } (TextViewModel), and messaging wraps names the same way. */
export function text(value: unknown): string | undefined {
  if (typeof value === "string") return str(value);
  const record = asObject(value);
  if (!record) return undefined;
  return str(record.text) || text(record.attributedText);
}

export class VoyagerIndex {
  private byUrn = new Map<string, VoyagerEntity>();
  readonly entities: VoyagerEntity[];

  constructor(response: VoyagerResponse | null | undefined) {
    this.entities = asArray(response?.included).filter((entity): entity is VoyagerEntity => Boolean(asObject(entity)));
    this.byUrn = new Map(this.entities.filter((e) => typeof e.entityUrn === "string").map((e) => [e.entityUrn as string, e]));
  }

  get(urn: unknown) {
    return typeof urn === "string" ? this.byUrn.get(urn) : undefined;
  }

  /** Follows a `*field` reference on an entity, or returns an inline object. */
  ref(entity: Record<string, unknown> | null | undefined, field: string) {
    if (!entity) return undefined;
    const inline = asObject(entity[field]);
    if (inline) return inline as VoyagerEntity;
    return this.get(entity[`*${field}`]);
  }

  ofType(...suffixes: string[]) {
    return this.entities.filter((entity) => suffixes.some((suffix) => typeof entity.$type === "string" && entity.$type.endsWith(suffix)));
  }
}

/** The ordered top-level results of a normalized collection response. */
export function collectionElements(response: VoyagerResponse, index: VoyagerIndex) {
  const data = asObject(response.data);
  const refs = asArray(data?.["*elements"]);
  if (refs.length) return refs.map((urn) => index.get(urn)).filter((item): item is VoyagerEntity => Boolean(item));
  return [...asArray(data?.elements), ...asArray(response.elements)].map(asObject).filter(Boolean) as VoyagerEntity[];
}

/** Largest rendition of a LinkedIn VectorImage ({ rootUrl, artifacts }). */
export function vectorImageUrl(value: unknown): string | undefined {
  const image = asObject(value);
  if (!image) return undefined;
  const nested =
    asObject(image.vectorImage) ||
    asObject(asObject(image.displayImageReference)?.vectorImage) ||
    asObject(asObject(image.displayImageReferenceResolutionResult)?.vectorImage) ||
    asObject(image["com.linkedin.common.VectorImage"]) ||
    null;
  if (nested && nested !== image) return vectorImageUrl(nested);
  const rootUrl = str(image.rootUrl);
  const artifacts = asArray(image.artifacts)
    .map(asObject)
    .filter((artifact): artifact is Record<string, unknown> => Boolean(artifact))
    .sort((a, b) => Number(b.width || 0) - Number(a.width || 0));
  const segment = str(artifacts[0]?.fileIdentifyingUrlPathSegment);
  if (rootUrl && segment) return `${rootUrl}${segment}`;
  if (segment?.startsWith("https://")) return segment;
  const url = str(image.url);
  return url?.startsWith("https://") ? url : undefined;
}

// A profile urn and its member id: accepts "urn:li:fsd_profile:ACoAA1", "urn:li:member:123"; refuses
// "urn:li:company:1", "ACoAA1".
// https://regex101.com/?regex=%5Eurn%3Ali%3A(%3F%3Afsd_profile%7Cfs_miniProfile%7Cfs_profile%7Cfs_normalized_profile%7Cmember%7Cperson)%3A(%5B%5E%2C)%5D%2B)%24&testString=urn%3Ali%3Afsd_profile%3AACoAA1
const PROFILE_URN = /^urn:li:(?:fsd_profile|fs_miniProfile|fs_profile|fs_normalized_profile|member|person):([^,)]+)$/;
// A company urn and its number: accepts "urn:li:fsd_company:123", "urn:li:organization:9"; refuses "urn:li:company:abc".
// https://regex101.com/?regex=%5Eurn%3Ali%3A(%3F%3Afs_normalized_company%7Cfsd_company%7Cfs_company%7Ccompany%7Corganization)%3A(%5Cd%2B)%24&testString=urn%3Ali%3Afsd_company%3A123
const COMPANY_URN = /^urn:li:(?:fs_normalized_company|fsd_company|fs_company|company|organization):(\d+)$/;
// A post urn and its number: accepts "urn:li:activity:7000", "urn:li:ugcPost:12"; refuses "urn:li:comment:1".
// https://regex101.com/?regex=urn%3Ali%3A(%3F%3Aactivity%7CugcPost%7Cshare)%3A(%5Cd%2B)&testString=urn%3Ali%3Aactivity%3A7000
const POST_URN = /urn:li:(?:activity|ugcPost|share):(\d+)/;

export const profileIdFromUrn = (urn: unknown) => str(urn)?.match(PROFILE_URN)?.[1];
export const companyIdFromUrn = (urn: unknown) => str(urn)?.match(COMPANY_URN)?.[1];
export const activityIdFromUrn = (urn: unknown) => str(urn)?.match(POST_URN)?.[1];
export const profileUrn = (memberId: string) => `urn:li:fsd_profile:${memberId}`;

export function isoFromMillis(value: unknown) {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
}

// The characters Rest.li uses as syntax, which encodeURIComponent leaves alone: accepts "(", "!"; refuses "a", "-".
// https://regex101.com/?regex=%5B!'()*%5D&testString=(a)
const RESTLI_SYNTAX = /[!'()*]/g;
const HEX = 16;

/** Rest.li 2.0 query encoding: values inside List(...) and (key:value) also escape Rest.li's own syntax. */
export const restliEncode = (value: string) => encodeURIComponent(value).replace(RESTLI_SYNTAX, (char) => `%${char.charCodeAt(0).toString(HEX).toUpperCase()}`);
