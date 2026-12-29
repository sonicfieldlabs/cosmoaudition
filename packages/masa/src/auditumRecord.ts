import {
  evaluateSignalFreshness,
  executeMapping,
  getSignalDefinition,
  getSourceDefinition,
  isExecutableControlDecision,
  manualLocalityPresets,
  mappingCatalog,
  parseAbsoluteTime,
  type ControlDecision,
  type ModulationAttribution,
  type ModulationControlView,
  type ModulationFrame,
  type ObservedSignal,
  type SonicMapping,
  type SourceHealth,
} from "@cosmoaudition/core";
import type { MatterRecord } from "@sonicfield/masa";
import {
  MAX_MASA_SNAPSHOT_SIGNALS,
  MAX_MASA_SNAPSHOT_SOURCES,
  MasaSnapshotInputError,
  type SnapshotLike,
} from "./snapshotRecord";

export const COSMOAUDITION_AUDITUM_PROFILE_ID =
  "org.sonicfieldlabs.cosmoaudition/1" as const;
export const COSMOAUDITION_AUDITUM_LAYER_SCHEMA = "auditum.layer/1" as const;
export const COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA =
  "auditum.collection/1" as const;

export type AuditumSha256Ref = `sha256:${string}`;
export type AuditumActorType = "human" | "model" | "sensor" | "ensemble";
export type AuditumTimeBasis = "media_offset_ms" | "utc_iso" | "unanchored";
export type AuditumValueStatus =
  | "known"
  | "unknown"
  | "withheld"
  | "unavailable"
  | "not_applicable";
export type AuditumClaimBasis =
  | "observed"
  | "measured"
  | "inferred"
  | "interpreted"
  | "speculative"
  | "uncertain"
  | "undetermined";
export type AuditumConfidenceKind =
  | "not_provided"
  | "uncalibrated_score"
  | "calibrated_probability";
export type AuditumCollectionKind = "constellation" | "corpus";

export type AuditumJsonPrimitive = boolean | null | number | string;
export type AuditumJsonValue =
  | AuditumJsonPrimitive
  | AuditumJsonValue[]
  | { [key: string]: AuditumJsonValue };

export interface AuditumActor {
  type: AuditumActorType;
  id: string;
  label?: string;
}

export interface AuditumClaimPermissions {
  heard_allowed?: boolean;
  measured_allowed?: boolean;
  inferred_allowed?: boolean;
  interpreted_allowed?: boolean;
  speculative_allowed?: boolean;
}

export interface AuditumTierEvent {
  label: string;
  start_ms?: number;
  end_ms?: number;
  start_utc?: string;
  end_utc?: string;
  value?: AuditumJsonValue;
  value_status?: AuditumValueStatus;
  unit?: string;
  absence_reason?: string;
  confidence?: number;
  confidence_kind?: AuditumConfidenceKind;
  uncertainty?: string;
  basis?: AuditumClaimBasis;
  notes?: string;
}

export interface AuditumTier {
  name: string;
  description?: string;
  events: AuditumTierEvent[];
}

export interface AuditumEncounterLayer {
  schema: typeof COSMOAUDITION_AUDITUM_LAYER_SCHEMA;
  kind: "encounter";
  parent_ids: [];
  created_at: string;
  subject: string;
  occurred_at?: string;
  media_absence?: {
    absence_kind: "refused" | "not_retained" | "unavailable" | "forgotten" | "non_audio";
    subject?: string;
    attributed_to: string;
    note?: string;
  };
  environment?: {
    coarse_region?: string;
    setting?: string;
    notes?: string;
  };
  ext?: Record<string, Record<string, AuditumJsonValue>>;
}

export interface AuditumObservationLayer {
  schema: typeof COSMOAUDITION_AUDITUM_LAYER_SCHEMA;
  kind: "observation";
  parent_ids: AuditumSha256Ref[];
  created_at: string;
  listener: AuditumActor;
  time_basis: AuditumTimeBasis;
  apparatus?: {
    name?: string;
    version?: string;
    notes?: string;
  };
  listening_mode?: string;
  claim_permissions?: AuditumClaimPermissions;
  tiers: AuditumTier[];
  summary?: string;
  limits?: string[];
  ext?: Record<string, Record<string, AuditumJsonValue>>;
}

export type AuditumLayer = AuditumEncounterLayer | AuditumObservationLayer;

export interface AuditumLayerEntry<T extends AuditumLayer = AuditumLayer> {
  readonly id: AuditumSha256Ref;
  readonly layer: T;
  readonly canonicalJson: string;
}

export interface AuditumCollectionMember {
  genesis_id: AuditumSha256Ref;
  status?: "present" | "forgotten" | "withheld" | "unavailable";
  absence_reason?: string;
  head_ids?: AuditumSha256Ref[];
  logical_ids?: string[];
  role?: string;
  start_utc?: string;
}

export interface AuditumCollectionTie {
  from_genesis_id: AuditumSha256Ref;
  to_genesis_id: AuditumSha256Ref;
  from_layer_id?: AuditumSha256Ref;
  to_layer_id?: AuditumSha256Ref;
  from_time_range_ms?: [number, number];
  to_time_range_ms?: [number, number];
  relation_type: string;
  note?: string;
}

export interface AuditumCollection {
  schema: typeof COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA;
  collection_id: string;
  collection_kind: AuditumCollectionKind;
  missing_member_policy: "surface_absence" | "fail_closed";
  title: string;
  description?: string;
  created_at: string;
  profiles: string[];
  logical_ids?: string[];
  members: AuditumCollectionMember[];
  ties?: AuditumCollectionTie[];
  ext?: Record<string, Record<string, AuditumJsonValue>>;
}

export interface CosmoauditionHumanListener {
  readonly id: string;
  readonly label?: string;
  readonly listeningMode?: string;
}

export interface CosmoauditionMasaLinkage {
  readonly recordId: string;
  readonly masaVersion?: string;
  readonly href?: string;
  readonly integritySha256?: string;
}

export interface CosmoauditionAuditumOptions {
  /** Custom subject line for the encounter layer. */
  readonly subject?: string;
  /** Coarse, privacy-safe region description (never precise GPS or local paths). */
  readonly coarseRegion?: string;
  /**
   * When true and snapshot coordinates do not match a named city preset, emit
   * only a 1-degree rounded grid cell. Defaults to false (omitted for privacy).
   */
  readonly includeCoarsenedCoordinates?: boolean;
  /** Map of withheld signal/channel IDs to explicit absence reasons. */
  readonly withheldChannels?: Readonly<Record<string, string>>;
  /**
   * Explicit human listener attribution. When omitted (the default), all
   * observations carry `heard_allowed: false`.
   */
  readonly humanListener?: CosmoauditionHumanListener;
  /** Optional MASA MatterRecord to link by record ID and integrity digest. */
  readonly masaRecord?: MatterRecord;
  /** Optional lightweight MASA record reference when the full record is external. */
  readonly masaRecordRef?: CosmoauditionMasaLinkage;
}

export interface CosmoauditionAuditumSnapshotExport {
  readonly profile: typeof COSMOAUDITION_AUDITUM_PROFILE_ID;
  readonly profiles: readonly string[];
  readonly generatedAt: string;
  readonly acquisitionMode: string;
  readonly originMode: string;
  readonly genesisId: AuditumSha256Ref;
  readonly headIds: readonly AuditumSha256Ref[];
  readonly encounter: AuditumLayerEntry<AuditumEncounterLayer>;
  readonly signalObservation: AuditumLayerEntry<AuditumObservationLayer>;
  readonly modulationObservation?: AuditumLayerEntry<AuditumObservationLayer>;
  readonly layers: readonly AuditumLayerEntry[];
  readonly media: readonly [];
  readonly logicalIds: readonly string[];
  readonly redactedCount: number;
}

export interface CosmoauditionAuditumAbsentMember {
  readonly genesisId: AuditumSha256Ref;
  readonly status: "forgotten" | "withheld" | "unavailable";
  readonly absenceReason: string;
  readonly logicalIds?: readonly string[];
  readonly role?: string;
}

export interface CosmoauditionAuditumCollectionOptions {
  readonly collectionId?: string;
  readonly collectionKind?: AuditumCollectionKind;
  readonly missingMemberPolicy?: "surface_absence" | "fail_closed";
  readonly title?: string;
  readonly description?: string;
  readonly createdAt?: string;
  readonly snapshotOptions?: CosmoauditionAuditumOptions;
  readonly absentMembers?: readonly CosmoauditionAuditumAbsentMember[];
  /** When true (default), link sequential present snapshots with `cosmo:follows` ties. */
  readonly linkSequence?: boolean;
  readonly extraTies?: readonly AuditumCollectionTie[];
}

interface NormalizedModulationEntry {
  readonly mappingId: string;
  readonly signalId: string;
  readonly target: string;
  readonly status: ControlDecision["status"];
  readonly reason: ControlDecision["reason"];
  readonly outputValue: number | null;
  readonly normalizedInput: number | null;
  readonly rawNormalizedInput: number | null;
  readonly mappingAmount: number;
  readonly curve: SonicMapping["scale"];
  readonly smoothingMs: number;
  readonly missingData: SonicMapping["missingData"];
  readonly epistemicNote: string;
}

const ADAPTER_VERSION = "0.4.0";
const RFC3339_UTC_PATTERN =
  /^(?!0000)[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\.[0-9]{1,9})?Z$/u;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/u;
const SHA256_REF_PATTERN = /^sha256:[0-9a-f]{64}$/u;
const PROFILE_ID_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\/[0-9]+(?:\.[0-9]+)?$/u;
const SAFE_HTTPS_RESOLVER_PATTERN =
  /^https:\/\/(\[[a-fA-F0-9:.]+\]|[a-zA-Z0-9.-]+)(?::([0-9]+))?(?:[/?](?:[a-zA-Z0-9._~:/?@!$&'()*+,;=-]|%[a-fA-F0-9]{2})*)?$/u;
const INLINE_URI_PATTERN =
  /(?<![a-z0-9_])(?:[a-z][a-z0-9+.-]*:\/\/[^\s"'<>()[\]]+|file:[^\s"'<>()[\]]+)/giu;
const LOCAL_PATH_PATTERN =
  /(?:file:\/\/[^\s"'`]+|(?:^|[\s("'`])(?:\/(?:Users|home|var|tmp|etc|private|Volumes|opt|srv)\/[^\s"'`]+|[A-Za-z]:\\[^\s"'`]+|~\/[^\s"'`]+|\.\.?\/[^\s"'`]+))/gu;
const INLINE_CREDENTIAL_PATTERN =
  /\b(?:api[_-]?key|x[_-]?api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|passphrase|private[_-]?key|secret|session[_-]?token|session[_-]?id|token|authorization|auth|key|signature|sig|credential)\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s;,&"'`]+)/giu;
const INLINE_USERINFO_PATTERN = /(?:^|[\s/])[^\s:@/]+:[^\s@/]+@[^\s"'<>()[\]]+/gu;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu;
const KNOWN_SECRET_PREFIX_PATTERN =
  /\b(?:AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,})\b/gu;
const SENSITIVE_PARAM_EXACT =
  /^(?:accesskey|accesskeyid|accesstoken|apikey|apisecret|auth|authkey|authorization|authtoken|awsaccesskeyid|awssecretaccesskey|bearer|bearertoken|clientsecret|cookie|credential|credentials|googleaccessid|idtoken|jwt|key|keypairid|oauthsecret|oauthsignature|oauthtoken|passwd|passphrase|password|privatekey|refreshtoken|secret|secretaccesskey|securitytoken|session|sessionid|sessiontoken|sig|signature|signingkey|token|webhooksecret|xamzcredential|xamzsecuritytoken|xamzsignature|xapikey|xgoogcredential|xgoogsecuritytoken|xgoogsignature)$/u;
const SENSITIVE_PARAM_SUFFIX =
  /(?:accesskeyid|accesstoken|apikey|apisecret|authkey|authtoken|awssecretaccesskey|bearertoken|clientsecret|idtoken|oauthsecret|oauthsignature|oauthtoken|passwd|passphrase|password|privatekey|refreshtoken|secret|secretaccesskey|securitytoken|sessiontoken|signature|signingkey|token|webhooksecret)$/u;
const MAX_JCS_DEPTH = 128;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Serialize a JSON value according to RFC 8785 (JCS) with UTF-16 code-unit
 * key ordering, finite IEEE-754 numbers, sparse-array null normalization, and
 * lone-surrogate rejection.
 */
export function canonicalizeCosmoAuditumJson(value: unknown): string {
  return serializeJcs(value, new Set<object>(), 0);
}

/**
 * Compute the content-addressed Auditum Record layer ID (`sha256:<hex>`) from
 * the UTF-8 bytes of its RFC 8785 JCS representation.
 */
export function computeCosmoAuditumLayerId(layer: AuditumLayer): AuditumSha256Ref {
  return `sha256:${sha256HexUtf8(canonicalizeCosmoAuditumJson(layer))}`;
}

/**
 * Convert a Cosmoaudition situated observation snapshot into content-addressed
 * `auditum.layer/1` payloads (`encounter`, situated signal `observation`, and
 * authored modulation `observation`) under `org.sonicfieldlabs.cosmoaudition/1`.
 */
export function buildSnapshotAuditumRecord(
  snapshot: SnapshotLike,
  options: CosmoauditionAuditumOptions = {},
): CosmoauditionAuditumSnapshotExport {
  return buildAuditumExport(snapshot, options);
}

/**
 * Convert a `cosmo/modulation/v0.2` ModulationFrame directly into schema-valid
 * `auditum.layer/1` payloads under `org.sonicfieldlabs.cosmoaudition/1`,
 * preserving recorded `frame.controls` and `frame.absences` verbatim rather
 * than recomputing mapping decisions from signals.
 */
export function buildModulationFrameAuditumRecord(
  frame: ModulationFrame,
  options: CosmoauditionAuditumOptions = {},
): CosmoauditionAuditumSnapshotExport {
  const snapshot: SnapshotLike = {
    generatedAt: frame.generatedAt,
    mode: frame.acquisitionMode,
    ...(frame.originMode === undefined ? {} : { originMode: frame.originMode }),
    signals: frame.signals.map((sig) => ({
      id: sig.id,
      label: sig.label,
      layer: sig.layer,
      unit: sig.unit,
      value: sig.value,
      normalized: sig.normalized,
      timestamp: sig.timestamp,
      sourceId: sig.sourceId,
      confidence: sig.confidence,
      staleAfterSeconds: sig.staleAfterSeconds,
      acquisitionMode: sig.acquisitionMode,
      sphere: sig.sphere,
      epistemicStatus: sig.epistemicStatus,
      temporalCharacter: sig.temporalCharacter,
      signalKind: sig.signalKind,
      normalization: sig.normalization,
      ...(sig.observedInterval === undefined
        ? {}
        : { observedInterval: sig.observedInterval }),
      ...(sig.generator === undefined ? {} : { generator: sig.generator }),
      ...(sig.error === undefined ? {} : { error: sig.error }),
    })),
    sources: frame.sources,
  };

  const mergedOptions: CosmoauditionAuditumOptions = {
    ...options,
    ...(options.subject === undefined
      ? { subject: `Cosmoaudition modulation frame ${frame.frameId}` }
      : {}),
    ...(options.masaRecordRef === undefined &&
    options.masaRecord === undefined &&
    frame.masaRecordHref !== undefined
      ? {
          masaRecordRef: {
            recordId: frame.frameId,
            href: frame.masaRecordHref,
          },
        }
      : {}),
  };

  const exported = buildAuditumExport(snapshot, mergedOptions, {
    recordedControls: frame.controls,
    recordedAttribution: frame.attribution,
    frameId: frame.frameId,
  });
  const frameLogicalIds = uniqueStrings([
    ...exported.logicalIds,
    ...(isSafeLogicalId(frame.frameId) ? [frame.frameId] : []),
  ]);
  return {
    ...exported,
    logicalIds: frameLogicalIds,
  };
}

function buildAuditumExport(
  snapshot: SnapshotLike,
  options: CosmoauditionAuditumOptions,
  frameContext?: {
    recordedControls: readonly ModulationControlView[];
    recordedAttribution: readonly ModulationAttribution[];
    frameId: string;
  },
): CosmoauditionAuditumSnapshotExport {
  assertBoundedAuditumSnapshot(snapshot);

  const sanitizer = new Sanitizer();
  const createdAt = toUtcTimestamp(snapshot.generatedAt);
  const acquisitionMode = snapshot.mode.trim();
  const originMode = (snapshot.originMode ?? snapshot.mode).trim();
  const isFixture = originMode === "fixture";
  const withheldChannels = options.withheldChannels ?? {};
  const masaLink = resolveMasaLinkage(options, sanitizer);

  const sourceIds = uniqueStrings([
    ...snapshot.sources.map((s) => s.sourceId),
    ...snapshot.signals.map((s) => s.sourceId),
    ...(frameContext?.recordedAttribution.map((a) => a.sourceId) ?? []),
  ]).sort(compareUtf16);
  const healthBySourceId = new Map<string, SourceHealth>(
    snapshot.sources.map((source) => [source.sourceId, source]),
  );
  const attributionBySourceId = new Map<string, ModulationAttribution>(
    (frameContext?.recordedAttribution ?? []).map((entry) => [entry.sourceId, entry]),
  );
  const signalCountBySource = new Map<string, number>();
  for (const signal of snapshot.signals) {
    signalCountBySource.set(
      signal.sourceId,
      (signalCountBySource.get(signal.sourceId) ?? 0) + 1,
    );
  }

  const sourceAttributions: AuditumJsonValue[] = sourceIds.map((sourceId) => {
    const def = getSourceDefinition(sourceId);
    const health = healthBySourceId.get(sourceId);
    const frameAttr = attributionBySourceId.get(sourceId);
    const hasExplicitNullProvider =
      frameAttr !== undefined &&
      Object.prototype.hasOwnProperty.call(frameAttr, "provider") &&
      frameAttr.provider === null;
    const safeProvider = hasExplicitNullProvider
      ? null
      : sanitizePublicUri(
          frameAttr?.provider ?? def?.endpoint ?? def?.endpointPattern,
          sanitizer,
        );
    const entry: Record<string, AuditumJsonValue> = {
      source_id: sourceId,
      label: sanitizer.sanitizeText(frameAttr?.label ?? def?.label ?? sourceId),
      route: def?.route ?? "internal",
      acquisition_mode: frameAttr?.originalAcquisitionMode ?? originMode,
      fixture: (frameAttr?.originalAcquisitionMode ?? originMode) === "fixture",
      status: health?.status ?? def?.status ?? "ready",
      confidence: health?.confidence ?? "low",
      license_note: sanitizer.sanitizeText(
        frameAttr?.licenseNote ??
          def?.licenseNote ??
          "Local runtime signal; no external license applies.",
      ),
      limitation: sanitizer.sanitizeText(
        frameAttr?.limitation ?? def?.limitation ?? "Bounded snapshot scope only.",
      ),
    };
    if (safeProvider !== undefined) {
      entry.provider_uri = safeProvider;
    }
    return entry;
  });

  const channelDefinitions: AuditumJsonValue[] = snapshot.signals.map((signal) => {
    const catalogDef = getSignalDefinition(signal.id, signal.sourceId);
    const withheldReason = withheldChannels[signal.id];
    const isWithheld = withheldReason !== undefined;
    const channel: Record<string, AuditumJsonValue> = {
      id: signal.id,
      label: isWithheld ? "Withheld channel" : sanitizer.sanitizeText(signal.label),
      layer: signal.layer,
      unit: isWithheld ? (catalogDef?.unit ?? "") : sanitizer.sanitizeText(signal.unit),
      source_id: signal.sourceId,
      epistemic_status: signal.epistemicStatus ?? catalogDef?.epistemicStatus ?? "reported",
      temporal_character:
        signal.temporalCharacter ?? catalogDef?.temporalCharacter ?? "context",
      signal_kind: signal.signalKind ?? catalogDef?.signalKind ?? "observation",
      withheld: isWithheld,
    };
    const sphere = signal.sphere ?? catalogDef?.sphere;
    if (sphere !== undefined) {
      channel.sphere = sphere;
    }
    return channel;
  });

  // Preserve recorded ModulationFrame controls verbatim when supplied; otherwise
  // compute decisions from snapshot signals and mappingRoutes.
  const modulationEntries: NormalizedModulationEntry[] =
    frameContext !== undefined
      ? frameContext.recordedControls.map((control) =>
          normalizeRecordedControl(control, withheldChannels),
        )
      : computeSnapshotModulationEntries(
          snapshot,
          createdAt,
          acquisitionMode,
          withheldChannels,
        );

  // 1. Encounter layer (privacy-respecting locality, non_audio media_absence)
  const locality = resolveSituatedEnvironment(
    snapshot.coordinates,
    originMode,
    options,
    sanitizer,
  );
  const subject = clampText(
    sanitizer.sanitizeText(
      options.subject ??
        `Cosmoaudition situated observation snapshot (${originMode}${locality.coarseRegion ? `, ${locality.coarseRegion}` : ""})`,
    ),
    2048,
  );

  const encounterExt: Record<string, AuditumJsonValue> = {
    adapter_version: ADAPTER_VERSION,
    record_kind: frameContext !== undefined ? "modulation_frame" : "situated_snapshot",
    ...(frameContext === undefined ? {} : { frame_id: sanitizer.sanitizeText(frameContext.frameId) }),
    acquisition_mode: acquisitionMode,
    origin_mode: originMode,
    fixture: isFixture,
    coordinates_policy: locality.policy,
    sources: sourceAttributions,
    channels: channelDefinitions,
    modulation_targets: modulationEntries.map((entry) => ({
      mapping_id: entry.mappingId,
      signal_id: entry.signalId,
      target: entry.target,
      curve: entry.curve,
      missing_data: entry.missingData,
    })),
  };
  if (masaLink !== undefined) {
    encounterExt.masa_record = masaLink;
  }

  const encounterLayer: AuditumEncounterLayer = {
    schema: COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
    kind: "encounter",
    parent_ids: [],
    created_at: createdAt,
    occurred_at: createdAt,
    subject,
    media_absence: {
      absence_kind: "non_audio",
      subject: "situated_telemetry_snapshot",
      attributed_to: COSMOAUDITION_AUDITUM_PROFILE_ID,
      note: "Situated planetary and local telemetry snapshot; no acoustic waveform is embedded or claimed as heard.",
    },
    environment: locality.environment,
    ext: {
      [COSMOAUDITION_AUDITUM_PROFILE_ID]: encounterExt,
    },
  };
  const encounterEntry = createLayerEntry(encounterLayer);

  // 2. Signal Observation layer (direct sensor/telemetry readings + withheld/unavailable channels)
  const humanAttributed = options.humanListener !== undefined;
  const signalClaimPermissions: AuditumClaimPermissions = {
    heard_allowed: humanAttributed,
    measured_allowed: true,
    inferred_allowed: true,
    interpreted_allowed: true,
    speculative_allowed: true,
  };

  const signalEvents: AuditumTierEvent[] = [];
  const withheldIds: string[] = [];
  const unavailableIds: string[] = [];

  for (const signal of snapshot.signals) {
    const event = signalToTierEvent(
      signal,
      createdAt,
      acquisitionMode,
      originMode,
      withheldChannels[signal.id],
      signalClaimPermissions,
      sanitizer,
    );
    signalEvents.push(event);
    if (event.value_status === "withheld") withheldIds.push(signal.id);
    if (event.value_status === "unavailable") unavailableIds.push(signal.id);
  }

  // Surface explicitly withheld channels not already present in snapshot.signals
  const seenSignalIds = new Set(snapshot.signals.map((s) => s.id));
  for (const [channelId, reason] of Object.entries(withheldChannels).sort(([a], [b]) =>
    compareUtf16(a, b),
  )) {
    if (seenSignalIds.has(channelId)) continue;
    withheldIds.push(channelId);
    signalEvents.push({
      label: clampText(channelId, 1024),
      start_utc: createdAt,
      value_status: "withheld",
      absence_reason: clampText(sanitizer.sanitizeText(reason) || "Channel withheld.", 1024),
      confidence_kind: "not_provided",
      basis: "undetermined",
    });
  }

  // Surface sources declared in snapshot.sources that emitted no signals (e.g. error/blocked)
  const absentSourceEvents: AuditumTierEvent[] = [];
  for (const source of snapshot.sources) {
    if ((signalCountBySource.get(source.sourceId) ?? 0) > 0) continue;
    const isWithheld = source.status === "blocked" || source.status === "deferred";
    const status: AuditumValueStatus = isWithheld ? "withheld" : "unavailable";
    if (isWithheld) withheldIds.push(source.sourceId);
    else unavailableIds.push(source.sourceId);
    absentSourceEvents.push({
      label: clampText(source.sourceId, 1024),
      start_utc: source.fetchedAt ? toUtcTimestamp(source.fetchedAt, createdAt) : createdAt,
      value_status: status,
      absence_reason: clampText(
        sanitizer.sanitizeText(
          source.error ??
            `Source ${source.sourceId} (${source.status}, ${source.confidence}) produced no readings.`,
        ),
        1024,
      ),
      confidence_kind: "not_provided",
      basis: "undetermined",
    });
  }

  const signalTiers: AuditumTier[] = [
    {
      name: "situated_signals",
      description: "Situated Cosmoaudition sensor and telemetry signal readings",
      events: signalEvents,
    },
  ];
  if (absentSourceEvents.length > 0) {
    signalTiers.push({
      name: "unavailable_sources",
      description: "Declared sources that yielded no signal values in this snapshot",
      events: absentSourceEvents,
    });
  }

  const signalListener: AuditumActor = humanAttributed
    ? {
        type: "human",
        id: clampText(sanitizer.sanitizeText(options.humanListener!.id), 512),
        ...(options.humanListener!.label === undefined
          ? {}
          : { label: clampText(sanitizer.sanitizeText(options.humanListener!.label), 256) }),
      }
    : {
        type: "sensor",
        id: "cosmoaudition:situated-signal-observer",
        label: "Cosmoaudition Situated Signal Observer",
      };

  const signalLimits: string[] = [];
  if (!humanAttributed) {
    signalLimits.push(
      "Automated sensor and telemetry observation; heard_allowed is false and no human listening is claimed.",
    );
  }
  if (isFixture) {
    signalLimits.push(
      "Values originate from a local fixture rather than live provider telemetry.",
    );
  }
  if (acquisitionMode === "archive") {
    signalLimits.push("Replayed from archived observation data.");
  }

  const signalObsExt: Record<string, AuditumJsonValue> = {
    observation_role: "situated_signals",
    acquisition_mode: acquisitionMode,
    origin_mode: originMode,
    fixture: isFixture,
    signal_count: snapshot.signals.length,
    source_count: sourceIds.length,
    withheld_channel_ids: uniqueStrings(withheldIds),
    unavailable_channel_ids: uniqueStrings(unavailableIds),
    channels: channelDefinitions,
    sources: sourceAttributions,
  };
  if (masaLink !== undefined) {
    signalObsExt.masa_record = masaLink;
  }

  const signalObsLayer: AuditumObservationLayer = {
    schema: COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
    kind: "observation",
    parent_ids: [encounterEntry.id],
    created_at: createdAt,
    listener: signalListener,
    time_basis: "utc_iso",
    apparatus: {
      name: "Cosmoaudition Signal Observer",
      version: ADAPTER_VERSION,
      notes: `acquisition_mode=${acquisitionMode}; origin_mode=${originMode}`,
    },
    ...(options.humanListener?.listeningMode === undefined
      ? {}
      : {
          listening_mode: clampText(
            sanitizer.sanitizeText(options.humanListener.listeningMode),
            128,
          ),
        }),
    claim_permissions: signalClaimPermissions,
    tiers: signalTiers,
    ...(signalLimits.length > 0 ? { limits: signalLimits } : {}),
    ext: {
      [COSMOAUDITION_AUDITUM_PROFILE_ID]: signalObsExt,
    },
  };
  const signalObsEntry = createLayerEntry(signalObsLayer);

  // 3. Authored Modulation Observation layer (derived/interpreted control decisions)
  let modulationEntry: AuditumLayerEntry<AuditumObservationLayer> | undefined;
  if (modulationEntries.length > 0) {
    const modulationClaimPermissions: AuditumClaimPermissions = {
      heard_allowed: false,
      measured_allowed: false,
      inferred_allowed: true,
      interpreted_allowed: true,
      speculative_allowed: false,
    };

    const modulationEvents: AuditumTierEvent[] = modulationEntries.map((entry) =>
      modulationEntryToTierEvent(entry, createdAt, modulationClaimPermissions, sanitizer),
    );
    const executableCount = modulationEntries.filter(isNormalizedExecutable).length;
    const absenceCount = modulationEntries.length - executableCount;

    const modExt: Record<string, AuditumJsonValue> = {
      observation_role: "authored_modulation",
      completion_semantics: "scheduled-not-heard",
      recorded_controls_preserved: frameContext !== undefined,
      acquisition_mode: acquisitionMode,
      origin_mode: originMode,
      executable_count: executableCount,
      absence_count: absenceCount,
      modulation_targets: modulationEntries.map((entry) => ({
        mapping_id: entry.mappingId,
        signal_id: entry.signalId,
        target: entry.target,
        status: entry.status,
        reason: entry.reason,
        mapping_amount: entry.mappingAmount,
        curve: entry.curve,
        smoothing_ms: entry.smoothingMs,
        missing_data: entry.missingData,
      })),
    };
    if (masaLink !== undefined) {
      modExt.masa_record = masaLink;
    }

    const modulationLayer: AuditumObservationLayer = {
      schema: COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
      kind: "observation",
      parent_ids: [signalObsEntry.id],
      created_at: createdAt,
      listener: {
        type: "model",
        id: "cosmoaudition:modulation-mapper",
        label: "Cosmoaudition Authored Modulation Engine",
      },
      time_basis: "utc_iso",
      apparatus: {
        name: "@cosmoaudition/core.executeMapping",
        version: ADAPTER_VERSION,
        notes: "Authored signal-to-modulation projection; scheduled control values only.",
      },
      claim_permissions: modulationClaimPermissions,
      tiers: [
        {
          name: "modulation_targets",
          description:
            "Authored modulation decisions and explicit absences derived from situated signals",
          events: modulationEvents,
        },
      ],
      limits: [
        "Authored sonification mapping is an interpreted or inferred relation, not a direct physical measurement or the source's voice.",
        "Control outputs represent scheduled modulation values only (heard_allowed: false).",
      ],
      ext: {
        [COSMOAUDITION_AUDITUM_PROFILE_ID]: modExt,
      },
    };
    modulationEntry = createLayerEntry(modulationLayer);
  }

  const layers: AuditumLayerEntry[] = [
    encounterEntry,
    signalObsEntry,
    ...(modulationEntry === undefined ? [] : [modulationEntry]),
  ];
  const headIds: AuditumSha256Ref[] = [
    modulationEntry === undefined ? signalObsEntry.id : modulationEntry.id,
  ];
  const logicalIds: string[] = [];
  if (
    masaLink !== undefined &&
    typeof masaLink.record_id === "string" &&
    isSafeLogicalId(masaLink.record_id)
  ) {
    logicalIds.push(masaLink.record_id);
  }

  return {
    profile: COSMOAUDITION_AUDITUM_PROFILE_ID,
    profiles: [COSMOAUDITION_AUDITUM_PROFILE_ID],
    generatedAt: createdAt,
    acquisitionMode,
    originMode,
    genesisId: encounterEntry.id,
    headIds,
    encounter: encounterEntry,
    signalObservation: signalObsEntry,
    ...(modulationEntry === undefined ? {} : { modulationObservation: modulationEntry }),
    layers,
    media: [],
    logicalIds,
    redactedCount: sanitizer.redactions,
  };
}

/**
 * Compose one or more Cosmoaudition snapshots, modulation frames, or exported
 * Auditum records into a schema-valid `auditum.collection/1` (`constellation`
 * or `corpus`) document, enforcing `auditum.collection/1` reference semantics.
 */
export function buildCosmoauditionAuditumCollection(
  inputs: readonly (
    | SnapshotLike
    | ModulationFrame
    | CosmoauditionAuditumSnapshotExport
  )[],
  options: CosmoauditionAuditumCollectionOptions = {},
): AuditumCollection {
  const exports = inputs.map((item) => {
    if (isCosmoAuditumExport(item)) return item;
    if (isModulationFrame(item)) {
      return buildModulationFrameAuditumRecord(item, options.snapshotOptions);
    }
    return buildSnapshotAuditumRecord(item, options.snapshotOptions);
  });
  const absentMembers = options.absentMembers ?? [];

  if (exports.length === 0 && absentMembers.length === 0) {
    throw new MasaSnapshotInputError(
      "A Cosmoaudition Auditum collection requires at least one snapshot or absent member.",
    );
  }

  const sanitizer = new Sanitizer();
  const collectionKind: AuditumCollectionKind =
    options.collectionKind ?? "constellation";
  const missingMemberPolicy = options.missingMemberPolicy ?? "surface_absence";
  const createdAt = toUtcTimestamp(
    options.createdAt ?? exports[0]?.generatedAt ?? new Date().toISOString(),
  );

  const members: AuditumCollectionMember[] = [];
  const logicalIds: string[] = [];

  for (const item of exports) {
    for (const logicalId of item.logicalIds) {
      if (!logicalIds.includes(logicalId)) {
        logicalIds.push(logicalId);
      }
    }
    members.push({
      genesis_id: item.genesisId,
      status: "present",
      head_ids: [...item.headIds],
      ...(item.logicalIds.length > 0 ? { logical_ids: [...item.logicalIds] } : {}),
      role: `cosmo:${item.originMode}-snapshot`,
      start_utc: item.generatedAt,
    });
  }

  for (const absent of absentMembers) {
    if (!SHA256_REF_PATTERN.test(absent.genesisId)) {
      throw new MasaSnapshotInputError("Absent collection member has invalid genesisId.");
    }
    let validatedLogicalIds: string[] | undefined;
    if (absent.logicalIds !== undefined && absent.logicalIds.length > 0) {
      assertUniqueSafeLogicalIds(absent.logicalIds, "absent member logical_ids");
      validatedLogicalIds = absent.logicalIds.map((id) => id.trim());
    }
    members.push({
      genesis_id: absent.genesisId,
      status: absent.status,
      absence_reason: clampText(
        sanitizer.sanitizeText(absent.absenceReason) || "Snapshot absent.",
        1024,
      ),
      ...(validatedLogicalIds === undefined ? {} : { logical_ids: validatedLogicalIds }),
      ...(absent.role === undefined
        ? {}
        : { role: clampText(sanitizer.sanitizeText(absent.role), 128) }),
    });
  }

  const ties: AuditumCollectionTie[] = [];
  if (options.linkSequence ?? true) {
    for (let index = 1; index < exports.length; index += 1) {
      const previous = exports[index - 1]!;
      const current = exports[index]!;
      ties.push({
        from_genesis_id: current.genesisId,
        to_genesis_id: previous.genesisId,
        relation_type: "cosmo:follows",
        note: `Sequential snapshot from ${previous.generatedAt} to ${current.generatedAt}`,
      });
    }
  }
  if (options.extraTies !== undefined) {
    for (const tie of options.extraTies) {
      const sanitizedNote =
        tie.note === undefined ? undefined : clampText(sanitizer.sanitizeText(tie.note), 2048);
      ties.push({
        from_genesis_id: tie.from_genesis_id,
        to_genesis_id: tie.to_genesis_id,
        ...(tie.from_layer_id === undefined ? {} : { from_layer_id: tie.from_layer_id }),
        ...(tie.to_layer_id === undefined ? {} : { to_layer_id: tie.to_layer_id }),
        ...(tie.from_time_range_ms === undefined
          ? {}
          : { from_time_range_ms: tie.from_time_range_ms }),
        ...(tie.to_time_range_ms === undefined ? {} : { to_time_range_ms: tie.to_time_range_ms }),
        relation_type: tie.relation_type,
        ...(sanitizedNote === undefined || sanitizedNote.length === 0
          ? {}
          : { note: sanitizedNote }),
      });
    }
  }

  const collectionHash = sha256HexUtf8(
    canonicalizeCosmoAuditumJson({
      profile: COSMOAUDITION_AUDITUM_PROFILE_ID,
      kind: collectionKind,
      members: members.map((m) => ({
        genesis_id: m.genesis_id,
        status: m.status ?? "present",
        head_ids: m.head_ids ?? [],
      })),
    }),
  );

  const collection: AuditumCollection = {
    schema: COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA,
    collection_id: clampText(
      sanitizer.sanitizeText(
        options.collectionId ??
          `urn:sfl:cosmoaudition:collection:${collectionHash.slice(0, 24)}`,
      ),
      256,
    ),
    collection_kind: collectionKind,
    missing_member_policy: missingMemberPolicy,
    title: clampText(
      sanitizer.sanitizeText(
        options.title ??
          `Cosmoaudition ${collectionKind} (${members.length} ${members.length === 1 ? "snapshot" : "snapshots"})`,
      ),
      512,
    ),
    ...(options.description === undefined
      ? {}
      : { description: clampText(sanitizer.sanitizeText(options.description), 4096) }),
    created_at: createdAt,
    profiles: [COSMOAUDITION_AUDITUM_PROFILE_ID],
    ...(logicalIds.length > 0 ? { logical_ids: logicalIds } : {}),
    members,
    ...(ties.length > 0 ? { ties } : {}),
    ext: {
      [COSMOAUDITION_AUDITUM_PROFILE_ID]: {
        adapter_version: ADAPTER_VERSION,
        member_count: members.length,
        present_count: exports.length,
        absent_count: absentMembers.length,
        acquisition_modes: uniqueStrings(exports.map((e) => e.acquisitionMode)),
        origin_modes: uniqueStrings(exports.map((e) => e.originMode)),
      },
    },
  };

  assertValidCollectionSemantics(collection);
  return collection;
}

function assertValidCollectionSemantics(collection: AuditumCollection): void {
  if (
    typeof collection.collection_id !== "string" ||
    collection.collection_id.trim().length === 0 ||
    collection.collection_id.length > 256
  ) {
    throw new MasaSnapshotInputError(
      "COSMO_AUDITUM_COLLECTION_ID: collection_id must be a non-empty string of at most 256 characters.",
    );
  }
  if (
    typeof collection.title !== "string" ||
    collection.title.trim().length === 0 ||
    collection.title.length > 512
  ) {
    throw new MasaSnapshotInputError(
      "COSMO_AUDITUM_COLLECTION_TITLE: title must be a non-empty string of at most 512 characters.",
    );
  }
  if (!RFC3339_UTC_PATTERN.test(collection.created_at)) {
    throw new MasaSnapshotInputError(
      "COSMO_AUDITUM_COLLECTION_TIMESTAMP: created_at must be an RFC 3339 UTC timestamp.",
    );
  }
  if (collection.profiles.length === 0) {
    throw new MasaSnapshotInputError(
      "COSMO_AUDITUM_COLLECTION_PROFILES: profiles must contain at least one profile identifier.",
    );
  }
  const seenProfiles = new Set<string>();
  for (const profile of collection.profiles) {
    if (!PROFILE_ID_PATTERN.test(profile)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_PROFILE: Invalid profile identifier '${profile}'.`,
      );
    }
    if (seenProfiles.has(profile)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_DUPLICATE_PROFILE: Duplicate profile '${profile}'.`,
      );
    }
    seenProfiles.add(profile);
  }
  if (collection.logical_ids !== undefined) {
    assertUniqueSafeLogicalIds(collection.logical_ids, "collection logical_ids");
  }
  if (collection.members.length === 0) {
    throw new MasaSnapshotInputError(
      "COSMO_AUDITUM_COLLECTION_MEMBERS: Collection must contain at least one member.",
    );
  }

  const policy = collection.missing_member_policy;
  const memberIds = new Set<AuditumSha256Ref>();
  const memberMeta = new Map<
    AuditumSha256Ref,
    { status: NonNullable<AuditumCollectionMember["status"]>; reason: string | undefined }
  >();

  for (const member of collection.members) {
    if (!SHA256_REF_PATTERN.test(member.genesis_id)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid member genesis_id ${member.genesis_id}.`,
      );
    }
    if (member.start_utc !== undefined && !RFC3339_UTC_PATTERN.test(member.start_utc)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_TIMESTAMP: Invalid member start_utc '${member.start_utc}'.`,
      );
    }
    if (member.head_ids !== undefined) {
      const seenHeads = new Set<string>();
      for (const headId of member.head_ids) {
        if (!SHA256_REF_PATTERN.test(headId)) {
          throw new MasaSnapshotInputError(
            `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid member head_id '${headId}'.`,
          );
        }
        if (seenHeads.has(headId)) {
          throw new MasaSnapshotInputError(
            `COSMO_AUDITUM_COLLECTION_DUPLICATE_HEAD: Duplicate head_id '${headId}' on member ${member.genesis_id}.`,
          );
        }
        seenHeads.add(headId);
      }
    }
    if (member.logical_ids !== undefined) {
      assertUniqueSafeLogicalIds(member.logical_ids, `member ${member.genesis_id} logical_ids`);
    }

    const status = member.status ?? "present";
    const prior = memberMeta.get(member.genesis_id);
    if (prior !== undefined) {
      if (prior.status !== status) {
        throw new MasaSnapshotInputError(
          `COSMO_AUDITUM_COLLECTION_CONFLICT: Member ${member.genesis_id} declares conflicting statuses.`,
        );
      }
      if (prior.reason !== member.absence_reason) {
        throw new MasaSnapshotInputError(
          `COSMO_AUDITUM_COLLECTION_CONFLICT: Member ${member.genesis_id} declares conflicting absence reasons.`,
        );
      }
    }
    if (policy === "fail_closed" && status !== "present") {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_FAIL_CLOSED: Member ${member.genesis_id} is ${status} under fail_closed policy.`,
      );
    }
    if (status !== "present") {
      if (typeof member.absence_reason !== "string" || member.absence_reason.trim().length === 0) {
        throw new MasaSnapshotInputError(
          `COSMO_AUDITUM_COLLECTION_ABSENCE_REASON: Non-present member ${member.genesis_id} requires absence_reason.`,
        );
      }
    } else if (!member.head_ids || member.head_ids.length === 0) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_HEADS: Present member ${member.genesis_id} requires head_ids.`,
      );
    }
    memberMeta.set(member.genesis_id, { status, reason: member.absence_reason });
    memberIds.add(member.genesis_id);
  }

  for (const tie of collection.ties ?? []) {
    if (!SHA256_REF_PATTERN.test(tie.from_genesis_id)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid tie from_genesis_id '${tie.from_genesis_id}'.`,
      );
    }
    if (!SHA256_REF_PATTERN.test(tie.to_genesis_id)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid tie to_genesis_id '${tie.to_genesis_id}'.`,
      );
    }
    if (tie.from_layer_id !== undefined && !SHA256_REF_PATTERN.test(tie.from_layer_id)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid tie from_layer_id '${tie.from_layer_id}'.`,
      );
    }
    if (tie.to_layer_id !== undefined && !SHA256_REF_PATTERN.test(tie.to_layer_id)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_INVALID_ID: Invalid tie to_layer_id '${tie.to_layer_id}'.`,
      );
    }
    if (
      typeof tie.relation_type !== "string" ||
      tie.relation_type.trim().length === 0 ||
      tie.relation_type.length > 128
    ) {
      throw new MasaSnapshotInputError(
        "COSMO_AUDITUM_COLLECTION_TIE_RELATION: Collection tie relation_type must be a non-empty string of at most 128 characters.",
      );
    }
    if (!memberIds.has(tie.from_genesis_id) || !memberIds.has(tie.to_genesis_id)) {
      throw new MasaSnapshotInputError(
        "COSMO_AUDITUM_COLLECTION_UNDECLARED_TIE: Collection tie references an undeclared member.",
      );
    }
    if (
      tie.from_time_range_ms !== undefined &&
      (!Number.isFinite(tie.from_time_range_ms[0]) ||
        !Number.isFinite(tie.from_time_range_ms[1]) ||
        tie.from_time_range_ms[0] < 0 ||
        tie.from_time_range_ms[0] > tie.from_time_range_ms[1])
    ) {
      throw new MasaSnapshotInputError(
        "COSMO_AUDITUM_COLLECTION_TIE_RANGE: Collection tie has reversed from_time_range_ms.",
      );
    }
    if (
      tie.to_time_range_ms !== undefined &&
      (!Number.isFinite(tie.to_time_range_ms[0]) ||
        !Number.isFinite(tie.to_time_range_ms[1]) ||
        tie.to_time_range_ms[0] < 0 ||
        tie.to_time_range_ms[0] > tie.to_time_range_ms[1])
    ) {
      throw new MasaSnapshotInputError(
        "COSMO_AUDITUM_COLLECTION_TIE_RANGE: Collection tie has reversed to_time_range_ms.",
      );
    }
  }
}

function assertUniqueSafeLogicalIds(ids: readonly string[], label: string): void {
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string" || !isSafeLogicalId(raw)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_LOGICAL_ID: Invalid entry in ${label}.`,
      );
    }
    const normalized = raw.trim();
    if (seen.has(normalized)) {
      throw new MasaSnapshotInputError(
        `COSMO_AUDITUM_COLLECTION_DUPLICATE_LOGICAL_ID: Duplicate entry '${normalized}' in ${label}.`,
      );
    }
    seen.add(normalized);
  }
}

function normalizeRecordedControl(
  control: ModulationControlView,
  withheldChannels: Readonly<Record<string, string>>,
): NormalizedModulationEntry {
  const withheldReason = withheldChannels[control.signalId];
  if (withheldReason !== undefined) {
    return {
      mappingId: control.mappingId,
      signalId: control.signalId,
      target: control.target,
      status: "refused",
      reason: "policy-refusal",
      outputValue: null,
      normalizedInput: null,
      rawNormalizedInput: null,
      mappingAmount: control.mappingAmount,
      curve: control.curve,
      smoothingMs: control.smoothingMs,
      missingData: control.missingData,
      epistemicNote: "",
    };
  }
  const isPolicyWithheld =
    control.status === "refused" ||
    control.reason === "policy-refusal" ||
    control.reason === "route-disabled";
  return {
    mappingId: control.mappingId,
    signalId: control.signalId,
    target: control.target,
    status: control.status,
    reason: control.reason,
    outputValue: isPolicyWithheld ? null : control.outputValue,
    normalizedInput: isPolicyWithheld ? null : control.normalizedInput,
    rawNormalizedInput: isPolicyWithheld ? null : control.rawNormalizedInput,
    mappingAmount: control.mappingAmount,
    curve: control.curve,
    smoothingMs: control.smoothingMs,
    missingData: control.missingData,
    epistemicNote: isPolicyWithheld ? "" : control.epistemicNote,
  };
}

function computeSnapshotModulationEntries(
  snapshot: SnapshotLike,
  createdAt: string,
  acquisitionMode: string,
  withheldChannels: Readonly<Record<string, string>>,
): NormalizedModulationEntry[] {
  const entries: NormalizedModulationEntry[] = [];
  for (const signal of snapshot.signals) {
    for (const mapping of mappingCatalog) {
      if (mapping.signalId !== signal.id) continue;
      if (withheldChannels[signal.id] !== undefined) {
        entries.push({
          mappingId: mapping.id,
          signalId: signal.id,
          target: mapping.target,
          status: "refused",
          reason: "policy-refusal",
          outputValue: null,
          normalizedInput: null,
          rawNormalizedInput: null,
          mappingAmount: snapshot.mappingRoutes?.[mapping.id]?.amount ?? 1,
          curve: mapping.scale,
          smoothingMs: mapping.smoothingMs,
          missingData: mapping.missingData,
          epistemicNote: "",
        });
        continue;
      }
      const route = snapshot.mappingRoutes?.[mapping.id];
      const previousOutput = snapshot.previousOutputs?.[mapping.id];
      const decision = executeMapping(mapping, signal, {
        now: createdAt,
        mode: acquisitionMode,
        ...(route === undefined ? {} : { enabled: route.enabled, amount: route.amount }),
        ...(previousOutput === undefined || !Number.isFinite(previousOutput)
          ? {}
          : { previousOutput }),
      });
      const isPolicyWithheld =
        decision.status === "refused" ||
        decision.reason === "policy-refusal" ||
        decision.reason === "route-disabled";
      entries.push({
        mappingId: mapping.id,
        signalId: signal.id,
        target: mapping.target,
        status: decision.status,
        reason: decision.reason,
        outputValue:
          !isPolicyWithheld && isExecutableControlDecision(decision)
            ? decision.outputValue
            : null,
        normalizedInput: isPolicyWithheld ? null : decision.normalizedInput,
        rawNormalizedInput: isPolicyWithheld
          ? null
          : (decision.rawNormalizedInput ?? decision.normalizedInput),
        mappingAmount: decision.mappingAmount ?? 1,
        curve: mapping.scale,
        smoothingMs: mapping.smoothingMs,
        missingData: mapping.missingData,
        epistemicNote: isPolicyWithheld ? "" : decision.epistemicNote,
      });
    }
  }
  return entries;
}

function isNormalizedExecutable(
  entry: NormalizedModulationEntry,
): entry is NormalizedModulationEntry & {
  status: "applied" | "held" | "uncertainty";
  outputValue: number;
} {
  return (
    (entry.status === "applied" ||
      entry.status === "held" ||
      entry.status === "uncertainty") &&
    entry.outputValue !== null &&
    Number.isFinite(entry.outputValue)
  );
}

function signalToTierEvent(
  signal: ObservedSignal,
  generatedAt: string,
  acquisitionMode: string,
  originMode: string,
  withheldReason: string | undefined,
  claimPermissions: AuditumClaimPermissions,
  sanitizer: Sanitizer,
): AuditumTierEvent {
  const catalogDef = getSignalDefinition(signal.id, signal.sourceId);
  const epistemicStatus =
    signal.epistemicStatus ?? catalogDef?.epistemicStatus ?? "reported";
  const temporalCharacter =
    signal.temporalCharacter ?? catalogDef?.temporalCharacter ?? "context";
  const signalKind = signal.signalKind ?? catalogDef?.signalKind ?? "observation";

  const startUtc = toUtcTimestamp(
    signal.observedInterval?.start ?? signal.timestamp,
    generatedAt,
  );
  const endUtc =
    signal.observedInterval?.end === undefined
      ? undefined
      : toUtcTimestamp(signal.observedInterval.end, startUtc);
  const validEndUtc =
    endUtc !== undefined && Date.parse(endUtc) >= Date.parse(startUtc)
      ? endUtc
      : undefined;
  const safeUnit = sanitizer.sanitizeText(signal.unit);

  // Withheld channels suppress raw readings, labels, units, signal notes, and error prose completely.
  if (withheldReason !== undefined) {
    const withheldUnit = catalogDef?.unit;
    return {
      label: clampText(signal.id, 1024),
      start_utc: startUtc,
      ...(validEndUtc === undefined ? {} : { end_utc: validEndUtc }),
      value_status: "withheld",
      ...(withheldUnit !== undefined && withheldUnit.length > 0
        ? { unit: clampText(withheldUnit, 64) }
        : {}),
      absence_reason: clampText(
        sanitizer.sanitizeText(withheldReason) || "Sensor channel withheld by policy.",
        1024,
      ),
      confidence_kind: "not_provided",
      basis: "undetermined",
      notes: clampText(`source:${signal.sourceId}; layer:${signal.layer}`, 4096),
    };
  }

  const freshness = evaluateSignalFreshness(signal, {
    now: generatedAt,
    mode: acquisitionMode,
  });

  const uncertaintyParts: string[] = [];
  if (originMode === "fixture") {
    uncertaintyParts.push("Local fixture value; not live provider telemetry");
  }
  if (acquisitionMode === "archive") {
    uncertaintyParts.push("Archived replay");
  }
  if (
    signal.confidence === "low" ||
    signal.confidence === "stale" ||
    signal.confidence === "error"
  ) {
    uncertaintyParts.push(`confidence:${signal.confidence}`);
  }
  if (freshness.status !== "current") {
    uncertaintyParts.push(`freshness:${freshness.status} (${freshness.reason})`);
  }
  if (signal.notes !== undefined && signal.notes.trim().length > 0) {
    uncertaintyParts.push(sanitizer.sanitizeText(signal.notes));
  }

  if (signal.confidence === "error" || signal.value === null) {
    const reason =
      signal.error ??
      (signal.confidence === "error"
        ? "Source reported an error; channel reading unavailable."
        : "Channel emitted no numeric value; zero is never substituted.");
    return {
      label: clampText(signal.id, 1024),
      start_utc: startUtc,
      ...(validEndUtc === undefined ? {} : { end_utc: validEndUtc }),
      value_status: "unavailable",
      ...(safeUnit.length > 0 ? { unit: clampText(safeUnit, 64) } : {}),
      absence_reason: clampText(sanitizer.sanitizeText(reason) || "Channel unavailable.", 1024),
      confidence_kind: "not_provided",
      ...(uncertaintyParts.length > 0
        ? { uncertainty: clampText(uncertaintyParts.join("; "), 1024) }
        : {}),
      basis: "undetermined",
      notes: clampText(`source:${signal.sourceId}; layer:${signal.layer}`, 4096),
    };
  }

  const basis = enforceClaimPermissionsBasis(
    mapSignalBasis(
      epistemicStatus,
      temporalCharacter,
      signalKind,
      claimPermissions.heard_allowed !== false,
    ),
    claimPermissions,
  );

  return {
    label: clampText(signal.id, 1024),
    start_utc: startUtc,
    ...(validEndUtc === undefined ? {} : { end_utc: validEndUtc }),
    value: Object.is(signal.value, -0) ? 0 : signal.value,
    value_status: "known",
    ...(safeUnit.length > 0 ? { unit: clampText(safeUnit, 64) } : {}),
    confidence_kind: "not_provided",
    ...(uncertaintyParts.length > 0
      ? { uncertainty: clampText(uncertaintyParts.join("; "), 1024) }
      : {}),
    basis,
    notes: clampText(
      `source:${signal.sourceId}; layer:${signal.layer}; epistemic:${epistemicStatus}; temporal:${temporalCharacter}`,
      4096,
    ),
  };
}

function modulationEntryToTierEvent(
  entry: NormalizedModulationEntry,
  generatedAt: string,
  claimPermissions: AuditumClaimPermissions,
  sanitizer: Sanitizer,
): AuditumTierEvent {
  const baseNotes = clampText(
    `mapping:${entry.mappingId}; signal:${entry.signalId}; curve:${entry.curve}; smoothingMs:${entry.smoothingMs}; missingData:${entry.missingData}`,
    4096,
  );

  if (isNormalizedExecutable(entry)) {
    const rawBasis: AuditumClaimBasis =
      entry.status === "applied" ? "interpreted" : "inferred";
    const basis = enforceClaimPermissionsBasis(rawBasis, claimPermissions);
    const uncertaintyParts: string[] = [];
    if (entry.status === "held") {
      uncertaintyParts.push(
        `Held prior bounded output due to ${entry.reason}; not a fresh measurement`,
      );
    } else if (entry.status === "uncertainty") {
      uncertaintyParts.push(
        `Explicit uncertainty output (${entry.reason}); not a fresh measurement`,
      );
    }
    uncertaintyParts.push(
      "Scheduled modulation value only; does not attest audio playback or human hearing",
    );

    return {
      label: clampText(entry.target, 1024),
      start_utc: generatedAt,
      value: Object.is(entry.outputValue, -0) ? 0 : entry.outputValue,
      value_status: "known",
      confidence_kind: "not_provided",
      uncertainty: clampText(uncertaintyParts.join("; "), 1024),
      basis,
      notes: baseNotes,
    };
  }

  const isPolicyWithheld =
    entry.status === "refused" ||
    entry.reason === "route-disabled" ||
    entry.reason === "policy-refusal";
  const valueStatus: AuditumValueStatus = isPolicyWithheld ? "withheld" : "unavailable";
  const absenceReason = isPolicyWithheld
    ? entry.reason === "route-disabled"
      ? "Control route disabled by operator policy (route-disabled)."
      : "Control withheld by policy (policy-refusal)."
    : clampText(
        sanitizer.sanitizeText(
          entry.epistemicNote.trim().length > 0
            ? `${entry.status} (${entry.reason}): ${entry.epistemicNote}`
            : `${entry.status} (${entry.reason})`,
        ) || `${entry.status} (${entry.reason})`,
        1024,
      );

  return {
    label: clampText(entry.target, 1024),
    start_utc: generatedAt,
    value_status: valueStatus,
    absence_reason: absenceReason,
    confidence_kind: "not_provided",
    basis: "undetermined",
    notes: baseNotes,
  };
}

function mapSignalBasis(
  epistemicStatus: ObservedSignal["epistemicStatus"],
  temporalCharacter: ObservedSignal["temporalCharacter"],
  signalKind: ObservedSignal["signalKind"],
  heardAllowed: boolean,
): AuditumClaimBasis {
  if (temporalCharacter === "forecast") {
    return "inferred";
  }
  switch (epistemicStatus) {
    case "measured":
      return "measured";
    case "reported":
      return heardAllowed ? "observed" : "inferred";
    case "derived":
      return "inferred";
    case "interpreted":
      return "interpreted";
    case "speculative":
      return "speculative";
    default:
      if (signalKind === "derived") return "inferred";
      if (signalKind === "generator") return "interpreted";
      return "undetermined";
  }
}

function enforceClaimPermissionsBasis(
  basis: AuditumClaimBasis,
  perms: AuditumClaimPermissions,
): AuditumClaimBasis {
  if (basis === "observed" && perms.heard_allowed === false) {
    return perms.inferred_allowed === false ? "undetermined" : "inferred";
  }
  if (basis === "measured" && perms.measured_allowed === false) {
    return perms.inferred_allowed === false ? "undetermined" : "inferred";
  }
  if (basis === "inferred" && perms.inferred_allowed === false) {
    return "undetermined";
  }
  if (basis === "interpreted" && perms.interpreted_allowed === false) {
    return "undetermined";
  }
  if (basis === "speculative" && perms.speculative_allowed === false) {
    return "undetermined";
  }
  return basis;
}

function resolveSituatedEnvironment(
  coordinates: SnapshotLike["coordinates"],
  originMode: string,
  options: CosmoauditionAuditumOptions,
  sanitizer: Sanitizer,
): {
  coarseRegion?: string;
  policy: string;
  environment: NonNullable<AuditumEncounterLayer["environment"]>;
} {
  const setting =
    originMode === "fixture"
      ? "local-fixture-simulation"
      : originMode === "archive"
        ? "archived-observation-replay"
        : "situated-planetary-telemetry";

  if (options.coarseRegion !== undefined && options.coarseRegion.trim().length > 0) {
    const safeRegion = clampText(sanitizer.sanitizeText(options.coarseRegion), 256);
    return {
      coarseRegion: safeRegion,
      policy: "caller_coarse_region",
      environment: {
        coarse_region: safeRegion,
        setting,
        notes: "Situated locality provided at coarse region granularity.",
      },
    };
  }

  if (coordinates !== undefined) {
    const matched = manualLocalityPresets.find(
      (preset) =>
        Math.abs(preset.latitude - coordinates.latitude) <= 0.05 &&
        Math.abs(preset.longitude - coordinates.longitude) <= 0.05,
    );
    if (matched !== undefined) {
      const coarseRegion = `${matched.label}, ${matched.region}`;
      return {
        coarseRegion,
        policy: "matched_coarse_locality",
        environment: {
          coarse_region: coarseRegion,
          setting,
          notes:
            "Matched to coarse locality preset; exact request coordinates omitted from portable layer.",
        },
      };
    }

    if (options.includeCoarsenedCoordinates === true) {
      const latCell = Math.round(coordinates.latitude);
      const lonCell = Math.round(coordinates.longitude);
      const coarseRegion = `Coarsened ~1 deg cell (${latCell}, ${lonCell})`;
      return {
        coarseRegion,
        policy: "coarsened_1deg",
        environment: {
          coarse_region: coarseRegion,
          setting,
          notes: "Request coordinates coarsened to ~1 degree grid for portability.",
        },
      };
    }

    return {
      policy: "omitted_for_privacy",
      environment: {
        setting,
        notes:
          "Manual request coordinates omitted from portable Auditum layer to preserve locality privacy.",
      },
    };
  }

  return {
    policy: "not_supplied",
    environment: {
      setting,
    },
  };
}

function resolveMasaLinkage(
  options: CosmoauditionAuditumOptions,
  sanitizer: Sanitizer,
): Record<string, AuditumJsonValue> | undefined {
  if (options.masaRecord !== undefined) {
    const record = options.masaRecord;
    const linkage: Record<string, AuditumJsonValue> = {
      record_id: sanitizer.sanitizeText(record.id),
      masa_version: record.masaVersion,
      profiles: [...record.profiles],
      disclosure: record.disclosure,
    };
    if (
      record.integrity.state === "known" &&
      typeof record.integrity.value === "object" &&
      record.integrity.value !== null &&
      "digest" in record.integrity.value &&
      typeof (record.integrity.value as { digest?: unknown }).digest === "string"
    ) {
      const digest = (record.integrity.value as { digest: string }).digest.toLowerCase();
      if (SHA256_HEX_PATTERN.test(digest)) {
        linkage.integrity_sha256 = digest;
      }
    }
    if (options.masaRecordRef?.href !== undefined) {
      const safeHref = sanitizePublicUri(options.masaRecordRef.href, sanitizer);
      if (safeHref !== undefined) linkage.href = safeHref;
    }
    return linkage;
  }

  if (options.masaRecordRef !== undefined) {
    const ref = options.masaRecordRef;
    const linkage: Record<string, AuditumJsonValue> = {
      record_id: sanitizer.sanitizeText(ref.recordId),
    };
    if (ref.masaVersion !== undefined) {
      linkage.masa_version = sanitizer.sanitizeText(ref.masaVersion);
    }
    if (ref.href !== undefined) {
      const safeHref = sanitizePublicUri(ref.href, sanitizer);
      if (safeHref !== undefined) linkage.href = safeHref;
    }
    if (
      ref.integritySha256 !== undefined &&
      SHA256_HEX_PATTERN.test(ref.integritySha256.toLowerCase())
    ) {
      linkage.integrity_sha256 = ref.integritySha256.toLowerCase();
    }
    return linkage;
  }

  return undefined;
}

function assertBoundedAuditumSnapshot(snapshot: SnapshotLike): void {
  if (
    typeof snapshot.generatedAt !== "string" ||
    !Number.isFinite(Date.parse(snapshot.generatedAt))
  ) {
    throw new MasaSnapshotInputError("Snapshot generatedAt must be a date-time.");
  }
  if (typeof snapshot.mode !== "string" || snapshot.mode.trim().length === 0) {
    throw new MasaSnapshotInputError("Snapshot mode must be explicit.");
  }
  if (
    snapshot.originMode !== undefined &&
    (typeof snapshot.originMode !== "string" || snapshot.originMode.trim().length === 0)
  ) {
    throw new MasaSnapshotInputError(
      "Snapshot originMode must be a non-empty string when provided.",
    );
  }
  if (snapshot.signals.length > MAX_MASA_SNAPSHOT_SIGNALS) {
    throw new MasaSnapshotInputError(
      `Snapshot exceeds the ${MAX_MASA_SNAPSHOT_SIGNALS}-signal boundary.`,
    );
  }
  const uniqueSources = new Set([
    ...snapshot.sources.map((s) => s.sourceId),
    ...snapshot.signals.map((s) => s.sourceId),
  ]);
  if (uniqueSources.size > MAX_MASA_SNAPSHOT_SOURCES) {
    throw new MasaSnapshotInputError(
      `Snapshot exceeds the ${MAX_MASA_SNAPSHOT_SOURCES}-source boundary.`,
    );
  }
  for (const signal of snapshot.signals) {
    if (!Number.isFinite(Date.parse(signal.timestamp))) {
      throw new MasaSnapshotInputError(`Signal ${signal.id} has an invalid timestamp.`);
    }
    if (signal.value !== null && !Number.isFinite(signal.value)) {
      throw new MasaSnapshotInputError(`Signal ${signal.id} has a non-finite value.`);
    }
    if (signal.normalized !== null && !Number.isFinite(signal.normalized)) {
      throw new MasaSnapshotInputError(
        `Signal ${signal.id} has a non-finite normalized value.`,
      );
    }
  }
}

function createLayerEntry<T extends AuditumLayer>(layer: T): AuditumLayerEntry<T> {
  const canonicalJson = canonicalizeCosmoAuditumJson(layer);
  const id: AuditumSha256Ref = `sha256:${sha256HexUtf8(canonicalJson)}`;
  return { id, layer, canonicalJson };
}

function isCosmoAuditumExport(
  value: SnapshotLike | ModulationFrame | CosmoauditionAuditumSnapshotExport,
): value is CosmoauditionAuditumSnapshotExport {
  return (
    typeof value === "object" &&
    value !== null &&
    "profile" in value &&
    value.profile === COSMOAUDITION_AUDITUM_PROFILE_ID &&
    "genesisId" in value
  );
}

function isModulationFrame(
  value: SnapshotLike | ModulationFrame,
): value is ModulationFrame {
  return "contract" in value && value.contract === "cosmo/modulation/v0.2";
}

function toUtcTimestamp(value: string, fallback?: string): string {
  const trimmed = value.trim();
  if (RFC3339_UTC_PATTERN.test(trimmed)) {
    return trimmed;
  }
  const parsed = parseAbsoluteTime(trimmed) ?? Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const iso = new Date(parsed).toISOString();
    if (RFC3339_UTC_PATTERN.test(iso)) return iso;
  }
  if (fallback !== undefined && RFC3339_UTC_PATTERN.test(fallback)) {
    return fallback;
  }
  throw new MasaSnapshotInputError(`Invalid UTC timestamp: ${value}`);
}

function isSensitiveParamKey(key: string): boolean {
  const normalized = key.normalize("NFKC").replace(/[^A-Za-z0-9]/gu, "").toLowerCase();
  return SENSITIVE_PARAM_EXACT.test(normalized) || SENSITIVE_PARAM_SUFFIX.test(normalized);
}

/**
 * Normalize and validate a public RFC 3986 HTTPS URI.
 * - Rejects non-HTTPS schemes, credentials (`user:pass@`), private/local hosts,
 *   and credential-bearing query or hash parameters (`api_key`, `token`, etc.).
 * - Strips unresolved RFC 6570 template segments/queries (such as `{lat}` / `{lon}`
 *   on Open-Meteo endpoint patterns) down to a clean RFC 3986 public endpoint base URI.
 */
function sanitizePublicUri(
  value: string | undefined,
  sanitizer: Sanitizer,
): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (
    new RegExp(LOCAL_PATH_PATTERN.source, "u").test(trimmed) ||
    isFilesystemPath(trimmed) ||
    trimmed.includes("\\") ||
    new RegExp(INLINE_CREDENTIAL_PATTERN.source, "iu").test(trimmed)
  ) {
    sanitizer.redactions += 1;
    return undefined;
  }

  let candidate = trimmed;
  if (candidate.includes("{") || candidate.includes("}")) {
    // Strip unresolved RFC 6570 template queries and path segments safely.
    const schemeMatch = /^https:\/\/([^/?#]+)([^?#]*)/iu.exec(candidate);
    if (schemeMatch === null) {
      sanitizer.redactions += 1;
      return undefined;
    }
    const authority = schemeMatch[1]!;
    const rawPath = schemeMatch[2] ?? "";
    if (authority.includes("@") || authority.includes("{") || authority.includes("}")) {
      sanitizer.redactions += 1;
      return undefined;
    }
    const pathSegments = rawPath.split("/");
    const cleanSegments: string[] = [];
    for (const seg of pathSegments) {
      if (seg.includes("{") || seg.includes("}")) break;
      cleanSegments.push(seg);
    }
    const cleanPath = cleanSegments.join("/").replace(/\/+$/u, "");
    candidate = `https://${authority}${cleanPath}`;
  }

  if (!SAFE_HTTPS_RESOLVER_PATTERN.test(candidate)) {
    sanitizer.redactions += 1;
    return undefined;
  }
  if (candidate.slice(8).includes("://")) {
    sanitizer.redactions += 1;
    return undefined;
  }
  try {
    const decoded = decodeURIComponent(candidate);
    if (
      /(?:^|[^a-z0-9_])file:/iu.test(decoded) ||
      decoded.includes("\\") ||
      decoded.slice(8).includes("://")
    ) {
      sanitizer.redactions += 1;
      return undefined;
    }
  } catch {
    sanitizer.redactions += 1;
    return undefined;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") {
      sanitizer.redactions += 1;
      return undefined;
    }
    if (parsed.username !== "" || parsed.password !== "") {
      sanitizer.redactions += 1;
      return undefined;
    }
    if (isLocalOrPrivateHost(parsed.hostname)) {
      sanitizer.redactions += 1;
      return undefined;
    }
    for (const key of parsed.searchParams.keys()) {
      if (isSensitiveParamKey(key)) {
        sanitizer.redactions += 1;
        return undefined;
      }
    }
    if (parsed.hash.length > 1) {
      for (const key of new URLSearchParams(parsed.hash.slice(1)).keys()) {
        if (isSensitiveParamKey(key)) {
          sanitizer.redactions += 1;
          return undefined;
        }
      }
    }
    return candidate;
  } catch {
    sanitizer.redactions += 1;
    return undefined;
  }
}

function isSafeLogicalId(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return false;
  if (trimmed.includes("[redacted-")) return false;
  if (
    isFilesystemPath(trimmed) ||
    new RegExp(LOCAL_PATH_PATTERN.source, "u").test(trimmed) ||
    new RegExp(INLINE_CREDENTIAL_PATTERN.source, "iu").test(trimmed) ||
    new RegExp(INLINE_USERINFO_PATTERN.source, "u").test(trimmed) ||
    new RegExp(BEARER_TOKEN_PATTERN.source, "iu").test(trimmed) ||
    new RegExp(KNOWN_SECRET_PREFIX_PATTERN.source, "u").test(trimmed)
  ) {
    return false;
  }
  const uriMatches = trimmed.match(new RegExp(INLINE_URI_PATTERN.source, "giu"));
  if (uriMatches !== null) {
    const probe = new Sanitizer();
    for (const match of uriMatches) {
      if (sanitizePublicUri(match, probe) !== match) return false;
    }
  }
  const queryPattern = /[?&#]([^=&#\s]+)=/gu;
  let queryMatch: RegExpExecArray | null;
  while ((queryMatch = queryPattern.exec(trimmed)) !== null) {
    if (isSensitiveParamKey(queryMatch[1]!)) return false;
  }
  return true;
}

function isFilesystemPath(value: string): boolean {
  return (
    /^(?:\/|~[^\\/]*[\\/]|[A-Za-z]:|\\\\|file:)/iu.test(value) ||
    value.includes("\\") ||
    value.split("/").includes("..")
  );
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/u, "");
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    !host.includes(".")
  ) {
    return true;
  }
  if (/^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(?:1[6-9]|2[0-9]|3[0-1])\./u.test(host)) {
    return true;
  }
  return false;
}

class Sanitizer {
  redactions = 0;

  sanitizeText(value: string): string {
    const trimmed = value.trim();
    if (trimmed.length === 0) return "";
    if (isFilesystemPath(trimmed)) {
      this.redactions += 1;
      return "[redacted-local-path]";
    }

    let result = trimmed;

    // 1. Validate or scrub every embedded URI (including credential-bearing URLs,
    //    URI templates, non-HTTPS schemes, private hosts, and file:// URIs).
    result = result.replace(INLINE_URI_PATTERN, (match) => {
      const stripped = match.replace(/[.,;!?)]+$/u, "");
      const suffix = match.slice(stripped.length);
      const safe = sanitizePublicUri(stripped, this);
      if (safe !== undefined) {
        return `${safe}${suffix}`;
      }
      return `[redacted-uri]${suffix}`;
    });

    // 2. Scrub inline local filesystem paths.
    result = result.replace(LOCAL_PATH_PATTERN, (match) => {
      this.redactions += 1;
      const lead = /^\s/u.test(match) ? match[0] : "";
      return `${lead}[redacted-local-path]`;
    });

    // 3. Scrub inline credential assignments, sensitive query parameters, bare
    //    userinfo, bearer tokens, and secret prefixes.
    result = result.replace(
      /([?&#])([^=&#\s]+)=([^&#\s"'`]*)/gu,
      (match, sep: string, key: string) => {
        if (isSensitiveParamKey(key)) {
          this.redactions += 1;
          return `${sep}[redacted-credential]`;
        }
        return match;
      },
    );
    result = result.replace(INLINE_USERINFO_PATTERN, (match) => {
      this.redactions += 1;
      const lead = /^[\s/]/u.test(match) ? match[0] : "";
      return `${lead}[redacted-uri]`;
    });
    result = result.replace(BEARER_TOKEN_PATTERN, () => {
      this.redactions += 1;
      return "[redacted-credential]";
    });
    result = result.replace(INLINE_CREDENTIAL_PATTERN, () => {
      this.redactions += 1;
      return "[redacted-credential]";
    });
    result = result.replace(KNOWN_SECRET_PREFIX_PATTERN, () => {
      this.redactions += 1;
      return "[redacted-credential]";
    });

    // 4. Neutralize stray backslashes and space-separated slashes.
    if (result.includes("\\")) {
      this.redactions += 1;
      result = result.replace(/\\+/gu, "-");
    }
    result = result.replace(/\s+\/\s+/gu, " or ");

    return result;
  }
}

function clampText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  return trimmed.length <= maxLength ? trimmed : trimmed.slice(0, maxLength);
}

function uniqueStrings<T extends string = string>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function assertNoLoneSurrogates(text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
        continue;
      }
      throw new RangeError("AUDITUM_JCS_LONE_SURROGATE: Unpaired high surrogate.");
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw new RangeError("AUDITUM_JCS_LONE_SURROGATE: Unpaired low surrogate.");
    }
  }
}

function serializeJcs(value: unknown, ancestors: Set<object>, depth: number): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("AUDITUM_JCS_NON_FINITE: Non-finite numbers are prohibited in JCS.");
    }
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") {
    assertNoLoneSurrogates(value);
    return JSON.stringify(value);
  }
  if (typeof value !== "object") {
    throw new TypeError(`AUDITUM_JCS_UNSUPPORTED_TYPE: Cannot canonicalize ${typeof value}.`);
  }
  if (depth >= MAX_JCS_DEPTH) {
    throw new RangeError(`AUDITUM_JCS_DEPTH: Exceeded max nesting depth ${MAX_JCS_DEPTH}.`);
  }
  if (ancestors.has(value)) {
    throw new TypeError("AUDITUM_JCS_CYCLE: Circular reference detected.");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const items: string[] = [];
      for (let i = 0; i < value.length; i += 1) {
        const elem = value[i];
        items.push(elem === undefined ? "null" : serializeJcs(elem, ancestors, depth + 1));
      }
      return `[${items.join(",")}]`;
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort(compareUtf16);
    const parts: string[] = [];
    for (const key of keys) {
      assertNoLoneSurrogates(key);
      parts.push(`${JSON.stringify(key)}:${serializeJcs(obj[key], ancestors, depth + 1)}`);
    }
    return `{${parts.join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

function encodeUtf8(text: string): Uint8Array {
  assertNoLoneSurrogates(text);
  const bytes: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const codePoint = text.codePointAt(index)!;
    if (codePoint > 0xffff) index += 1;
    if (codePoint <= 0x7f) {
      bytes.push(codePoint);
    } else if (codePoint <= 0x7ff) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function sha256HexUtf8(text: string): string {
  const input = encodeUtf8(text);
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(input.length / 0x20000000), false);
  view.setUint32(paddedLength - 4, (input.length << 3) >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, "0"))
    .join("");
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}
