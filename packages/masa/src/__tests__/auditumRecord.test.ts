import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildModulationFrame,
  mappingCatalog,
  sourceDefinitions,
  type ObservedSignal,
} from "@cosmoaudition/core";
import { describe, expect, it } from "vitest";
import {
  buildCosmoauditionAuditumCollection,
  buildModulationFrameAuditumRecord,
  buildSnapshotAuditumRecord,
  canonicalizeCosmoAuditumJson,
  computeCosmoAuditumLayerId,
  COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA,
  COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
  COSMOAUDITION_AUDITUM_PROFILE_ID,
  type CosmoauditionAuditumSnapshotExport,
} from "../auditumRecord";
import {
  buildSnapshotMatterRecord,
  MasaSnapshotInputError,
  type SnapshotLike,
} from "../snapshotRecord";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const siblingAuditumRoot = resolve(repoRoot, "../auditum-record");
const layerSchemaPath = resolve(siblingAuditumRoot, "schemas/v1/layer.schema.json");
const collectionSchemaPath = resolve(siblingAuditumRoot, "schemas/v1/collection.schema.json");
const jcsVectorsPath = resolve(siblingAuditumRoot, "conformance/jcs-vectors.json");
const configuredAuditumCorePath = process.env.AUDITUM_CORE_PATH;
const auditumCorePath =
  configuredAuditumCorePath ??
  resolve(siblingAuditumRoot, "packages/auditum-ts/src/index.ts");

type ValidatorFn = ((data: unknown) => boolean) & { errors?: unknown[] | null };

interface AuditumValidators {
  validateLayer: ValidatorFn;
  validateCollection: ValidatorFn;
}

interface AuditumCoreModule {
  packAuditum: (input: Record<string, unknown>) => Promise<Uint8Array>;
  verifyAuditumBytes: (
    bytes: Uint8Array,
  ) => Promise<{ valid: boolean; errors: Array<{ code: string; message: string; path?: string }> }>;
  authorizeExport: (bytes: Uint8Array, ctx: Record<string, unknown>) => Promise<boolean>;
  validateCollection: (doc: unknown) => unknown;
}

function loadSiblingAuditumValidators(): AuditumValidators | undefined {
  if (!existsSync(layerSchemaPath) || !existsSync(collectionSchemaPath)) {
    return undefined;
  }
  const validatorEntry = realpathSync(
    resolve(
      import.meta.dirname,
      "../../node_modules/@sonicfield/masa-validator/dist/index.js",
    ),
  );
  const validatorRequire = createRequire(validatorEntry);
  const { Ajv2020 } = validatorRequire("ajv/dist/2020.js") as {
    Ajv2020: new (opts: Record<string, unknown>) => {
      compile: (schema: object) => ValidatorFn;
    };
  };
  const addFormats = validatorRequire("ajv-formats") as (
    ajv: unknown,
    opts: { formats: string[]; keywords: boolean },
  ) => void;

  const ajv = new Ajv2020({
    allErrors: true,
    allowUnionTypes: true,
    coerceTypes: false,
    strict: false,
    validateFormats: true,
  });
  addFormats(ajv, { formats: ["date-time", "uri"], keywords: false });

  const layerSchema = JSON.parse(readFileSync(layerSchemaPath, "utf8")) as object;
  const collectionSchema = JSON.parse(readFileSync(collectionSchemaPath, "utf8")) as object;
  return {
    validateLayer: ajv.compile(layerSchema),
    validateCollection: ajv.compile(collectionSchema),
  };
}

async function loadAuditumCore(): Promise<AuditumCoreModule | undefined> {
  if (!existsSync(auditumCorePath)) {
    if (configuredAuditumCorePath !== undefined) {
      throw new Error(`Configured AUDITUM_CORE_PATH does not exist: ${configuredAuditumCorePath}`);
    }
    return undefined;
  }
  return (await import(pathToFileURL(auditumCorePath).href)) as AuditumCoreModule;
}

async function packVerifyAndAuthorize(
  core: AuditumCoreModule,
  exported: CosmoauditionAuditumSnapshotExport,
): Promise<Uint8Array> {
  const bytes = await core.packAuditum({
    profiles: [...exported.profiles],
    requiredProfiles: [],
    logicalIds: [...exported.logicalIds],
    projection: "full",
    genesisId: exported.genesisId,
    headIds: [...exported.headIds],
    media: [...exported.media],
    layers: exported.layers.map((entry) => entry.layer),
  });
  const verified = await core.verifyAuditumBytes(bytes);
  expect(verified.valid, JSON.stringify(verified.errors)).toBe(true);
  expect(
    await core.authorizeExport(bytes, {
      destination_audience: "public_archive",
      evaluation_time: "2026-12-28T00:00:00Z",
      public_fields_reviewed: true,
      reviewed_profiles: [COSMOAUDITION_AUDITUM_PROFILE_ID],
    }),
  ).toBe(true);
  return bytes;
}

const generatedAt = "2026-07-28T12:00:00.000Z";

function signal(
  overrides: Partial<ObservedSignal> & Pick<ObservedSignal, "id" | "sourceId">,
): ObservedSignal {
  const { id, sourceId, ...values } = overrides;
  return {
    id,
    sourceId,
    label: id,
    layer: "earth",
    unit: "count",
    value: 5,
    normalized: 0.5,
    timestamp: generatedAt,
    confidence: "high",
    acquisitionMode: "live",
    staleAfterSeconds: 300,
    ...values,
  };
}

function situatedSnapshot(): SnapshotLike {
  return {
    generatedAt,
    mode: "live",
    coordinates: { latitude: 4.711, longitude: -74.0721 },
    sources: [
      {
        sourceId: "browser_fetch_latency",
        status: "ready",
        confidence: "high",
        fetchedAt: generatedAt,
        staleAfterSeconds: 60,
      },
      {
        sourceId: "usgs_earthquakes",
        status: "ready",
        confidence: "high",
        fetchedAt: generatedAt,
        staleAfterSeconds: 300,
      },
      {
        sourceId: "open_meteo_local",
        status: "ready",
        confidence: "high",
        fetchedAt: generatedAt,
        staleAfterSeconds: 600,
      },
      {
        sourceId: "mempool_stats",
        status: "ready",
        confidence: "stale",
        fetchedAt: "2026-07-27T12:00:00.000Z",
        staleAfterSeconds: 60,
      },
      {
        sourceId: "carbon_intensity_gb",
        status: "blocked",
        confidence: "error",
        fetchedAt: null,
        staleAfterSeconds: 1800,
        error: "Regional feed blocked by policy.",
      },
    ],
    signals: [
      signal({
        id: "browser_fetch_latency",
        sourceId: "browser_fetch_latency",
        layer: "interface",
        unit: "ms",
        value: 42,
        normalized: 0.25,
        epistemicStatus: "measured",
        temporalCharacter: "stream",
        signalKind: "observation",
      }),
      signal({
        id: "earthquake_count_1h",
        sourceId: "usgs_earthquakes",
        value: 6,
        normalized: 0.2,
        epistemicStatus: "derived",
        temporalCharacter: "aggregate",
        signalKind: "derived",
      }),
      signal({
        id: "local_temperature_2m",
        sourceId: "open_meteo_local",
        layer: "user",
        unit: "C",
        value: null,
        normalized: null,
        epistemicStatus: "reported",
        temporalCharacter: "forecast",
        signalKind: "observation",
      }),
      signal({
        id: "bitcoin_mempool_vsize",
        sourceId: "mempool_stats",
        layer: "cloud",
        unit: "vbytes",
        value: 80_000_000,
        normalized: 0.7,
        confidence: "stale",
        timestamp: "2026-07-27T12:00:00.000Z",
        epistemicStatus: "reported",
        temporalCharacter: "stream",
        signalKind: "observation",
      }),
    ],
  };
}

function assertNoLocalPathOrSecretLeak(value: unknown): void {
  const json = JSON.stringify(value);
  expect(json).not.toMatch(
    /(?:file:\/\/|\/(?:Users|home|tmp|private|Volumes)\/|[A-Za-z]:\\\\Users\\\\|\.\.\/)/u,
  );
  expect(json).not.toMatch(/(?:api_key=|apiKey=|user:pass@|sk-live-|TOPSECRET)/iu);
}

describe("Cosmoaudition Auditum Record adapter (org.sonicfieldlabs.cosmoaudition/1)", () => {
  const validators = loadSiblingAuditumValidators();

  it("loads sibling Draft 2020-12 Auditum schemas when present and rejects invalid payloads", () => {
    if (existsSync(layerSchemaPath) && existsSync(collectionSchemaPath)) {
      expect(validators).toBeDefined();
      expect(
        validators!.validateLayer({
          schema: COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
          kind: "encounter",
        }),
      ).toBe(false);
      expect(
        validators!.validateCollection({
          schema: COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA,
        }),
      ).toBe(false);
    }
  });

  it("produces RFC 8785 JCS, sparse-array normalization, and SHA-256 layer IDs matching node:crypto and JCS vectors", () => {
    expect(canonicalizeCosmoAuditumJson({ z: 1, a: 2, negZero: -0 })).toBe(
      '{"a":2,"negZero":0,"z":1}',
    );
    // Sparse array holes serialize as null per RFC 8785 and @auditum/core.
    // eslint-disable-next-line no-sparse-arrays
    expect(canonicalizeCosmoAuditumJson([1, , 3])).toBe("[1,null,3]");
    expect(() => canonicalizeCosmoAuditumJson({ bad: Number.POSITIVE_INFINITY })).toThrow(
      /NON_FINITE/,
    );
    expect(() => canonicalizeCosmoAuditumJson("\uDC00")).toThrow(/LONE_SURROGATE/);

    if (existsSync(jcsVectorsPath)) {
      const vectorsDoc = JSON.parse(readFileSync(jcsVectorsPath, "utf8")) as {
        vectors: Array<{ id: string; input: unknown; canonical: string; sha256: string }>;
      };
      for (const vector of vectorsDoc.vectors) {
        const canonical = canonicalizeCosmoAuditumJson(vector.input);
        expect(canonical, vector.id).toBe(vector.canonical);
        const expected = createHash("sha256").update(canonical, "utf8").digest("hex");
        expect(expected, vector.id).toBe(vector.sha256);
      }
    }
  });

  it("converts a situated snapshot with admissible bases, clean Open-Meteo URIs, and passes @auditum/core pack, verify, and export authorization", async () => {
    const core = await loadAuditumCore();
    const snapshot = situatedSnapshot();
    const masaRecord = await buildSnapshotMatterRecord(snapshot);
    const exported = buildSnapshotAuditumRecord(snapshot, {
      masaRecord,
      withheldChannels: {
        local_microphone_level: "Owner opted out of local acoustic channel capture.",
      },
    });

    expect(exported.profile).toBe(COSMOAUDITION_AUDITUM_PROFILE_ID);
    expect(exported.layers).toHaveLength(3);
    expect(exported.encounter.layer.schema).toBe(COSMOAUDITION_AUDITUM_LAYER_SCHEMA);
    expect(exported.encounter.layer.parent_ids).toEqual([]);
    expect(exported.encounter.layer.media_absence?.absence_kind).toBe("non_audio");

    // Locality matched to Bogota preset; exact coordinates omitted.
    expect(exported.encounter.layer.environment?.coarse_region).toBe("Bogota, Colombia");
    expect(JSON.stringify(exported.layers)).not.toContain("4.711");
    expect(JSON.stringify(exported.layers)).not.toContain("-74.0721");

    // Open-Meteo endpoint template normalized to clean RFC 3986 URI with zero braces.
    const sourcesExt = exported.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]
      ?.sources as Array<Record<string, unknown>>;
    const openMeteo = sourcesExt.find((s) => s.source_id === "open_meteo_local");
    expect(openMeteo?.provider_uri).toBe("https://api.open-meteo.com/v1/forecast");
    expect(JSON.stringify(exported.layers)).not.toContain("{lat}");
    expect(JSON.stringify(exported.layers)).not.toContain("{lon}");

    // MASA linkage preserved.
    expect(
      exported.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.masa_record,
    ).toMatchObject({
      record_id: masaRecord.id,
      masa_version: "0.2.0",
    });

    // Signal observation layer: automated sensor -> heard_allowed: false, NEVER basis "observed"!
    const sigLayer = exported.signalObservation.layer;
    expect(sigLayer.listener.type).toBe("sensor");
    expect(sigLayer.claim_permissions?.heard_allowed).toBe(false);
    const sigEvents = sigLayer.tiers.find((t) => t.name === "situated_signals")?.events ?? [];
    for (const event of sigEvents) {
      expect(event.basis).not.toBe("observed");
    }
    expect(sigEvents.find((e) => e.label === "browser_fetch_latency")).toMatchObject({
      value: 42,
      value_status: "known",
      unit: "ms",
      basis: "measured",
    });
    expect(sigEvents.find((e) => e.label === "earthquake_count_1h")).toMatchObject({
      value: 6,
      value_status: "known",
      basis: "inferred",
    });
    expect(sigEvents.find((e) => e.label === "bitcoin_mempool_vsize")).toMatchObject({
      value: 80_000_000,
      value_status: "known",
      basis: "inferred",
    });
    const missingTemp = sigEvents.find((e) => e.label === "local_temperature_2m");
    expect(missingTemp?.value).toBeUndefined();
    expect(missingTemp?.value_status).toBe("unavailable");
    expect(missingTemp?.absence_reason).toBeTruthy();

    // Modulation observation layer
    const modEntry = exported.modulationObservation!;
    expect(modEntry.layer.claim_permissions?.heard_allowed).toBe(false);
    expect(modEntry.layer.claim_permissions?.measured_allowed).toBe(false);

    for (const entry of exported.layers) {
      expect(entry.id).toBe(computeCosmoAuditumLayerId(entry.layer));
      const nodeSha = createHash("sha256").update(entry.canonicalJson, "utf8").digest("hex");
      expect(entry.id).toBe(`sha256:${nodeSha}`);
      assertNoLocalPathOrSecretLeak(entry.layer);
      if (validators !== undefined) {
        expect(
          validators.validateLayer(entry.layer),
          JSON.stringify(validators.validateLayer.errors),
        ).toBe(true);
      }
    }

    if (core !== undefined) {
      await packVerifyAndAuthorize(core, exported);
    }
  });

  it("preserves recorded ModulationFrame controls verbatim without fabricating outputs for disabled routes", async () => {
    const core = await loadAuditumCore();
    const snapshot = situatedSnapshot();
    const allDisabledRoutes: Record<string, { enabled: boolean; amount: number }> = {};
    for (const mapping of mappingCatalog) {
      allDisabledRoutes[mapping.id] = { enabled: false, amount: 0 };
    }

    const disabledFrame = buildModulationFrame({
      generatedAt: snapshot.generatedAt,
      mode: snapshot.mode,
      signals: snapshot.signals,
      sources: snapshot.sources,
      routes: allDisabledRoutes,
      frameId: "cosmo:frame:all-disabled",
    });
    expect(disabledFrame.controls.length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(disabledFrame.values)).toHaveLength(0);

    const exported = buildModulationFrameAuditumRecord(disabledFrame);
    const modEvents = exported.modulationObservation?.layer.tiers[0]?.events ?? [];
    expect(modEvents).toHaveLength(disabledFrame.controls.length);
    // ZERO applied/known numeric values fabricated when all routes were disabled!
    for (const event of modEvents) {
      expect(event.value).toBeUndefined();
      expect(event.value_status).toBe("withheld");
      expect(event.absence_reason).toContain("route-disabled");
      expect(event.basis).toBe("undetermined");
    }

    // Also verify a held control in a ModulationFrame is preserved faithfully.
    const weatherMapping = mappingCatalog.find((m) => m.signalId === "local_temperature_2m")!;
    const heldFrame = buildModulationFrame({
      generatedAt: snapshot.generatedAt,
      mode: snapshot.mode,
      signals: snapshot.signals,
      sources: snapshot.sources,
      previousOutputs: new Map([[weatherMapping.id, 1800]]),
      frameId: "cosmo:frame:with-held",
    });
    const heldExport = buildModulationFrameAuditumRecord(heldFrame);
    const heldEvent = heldExport.modulationObservation?.layer.tiers[0]?.events.find(
      (e) => e.label === weatherMapping.target,
    );
    expect(heldEvent).toMatchObject({
      value: 1800,
      value_status: "known",
      basis: "inferred",
    });
    expect(heldEvent?.uncertainty).toContain("Held prior bounded output");

    if (core !== undefined) {
      await packVerifyAndAuthorize(core, exported);
      await packVerifyAndAuthorize(core, heldExport);
    }
  });

  it("suppresses raw notes, labels, and readings on withheld channels, suppresses disabled/withheld control epistemic notes, and scrubs credentials and local paths everywhere", async () => {
    const core = await loadAuditumCore();
    const syntheticUserPath = ["", "Users", "alice", "cosmo", "local.json"].join("/");
    const syntheticFileUri = ["file:", "", "", "Users", "alice", "session"].join("/");

    const snapshot: SnapshotLike = {
      ...situatedSnapshot(),
      coordinates: { latitude: 6.2442, longitude: -75.5812 },
      signals: [
        signal({
          id: "browser_fetch_latency",
          sourceId: "browser_fetch_latency",
          label: "Private router latency 99.4 ms at home studio",
          layer: "interface",
          unit: "ms",
          value: 99.4,
          notes: "Sensitive raw sensor reading 99.4 ms captured near home router",
          epistemicStatus: "measured",
        }),
        signal({
          id: "earthquake_count_1h",
          sourceId: "usgs_earthquakes",
          value: 3,
          notes:
            `Fetched via https://api.example.com/v1/quakes?api_key=TOPSECRET999&limit=5 from ${syntheticUserPath} ` +
            'auth="AUTH_QUOTED_SECRET" key=RAW_KEY_VAL signature=\'SIG_QUOTED_VAL\' sig=SHORT_SIG_VAL',
          epistemicStatus: "derived",
          signalKind: "derived",
        }),
      ],
    };

    const exported = buildSnapshotAuditumRecord(snapshot, {
      subject:
        `Run from ${syntheticFileUri} using https://user:pass@api.example.com/feed?token=SECRET auth=INLINE_AUTH`,
      withheldChannels: {
        browser_fetch_latency: "Withheld by local privacy rule.",
      },
      masaRecordRef: {
        recordId: "urn:cosmo:test:1",
        href: "https://api.example.com/records/1?api_key=TOPSECRET888",
      },
    });

    const fullJson = JSON.stringify(exported.layers);
    // Withheld channel suppresses raw value, raw channel label, AND raw signal notes across ALL layers!
    expect(fullJson).not.toContain("99.4");
    expect(fullJson).not.toContain("home router");
    expect(fullJson).not.toContain("home studio");
    const encChannels = exported.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]
      ?.channels as Array<Record<string, unknown>>;
    const sigChannels = exported.signalObservation.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]
      ?.channels as Array<Record<string, unknown>>;
    expect(encChannels.find((c) => c.id === "browser_fetch_latency")?.label).toBe(
      "Withheld channel",
    );
    expect(sigChannels.find((c) => c.id === "browser_fetch_latency")?.label).toBe(
      "Withheld channel",
    );

    // Credential query parameters (api_key, token), userinfo URLs, and free-text auth/key/signature scrubbed everywhere!
    expect(fullJson).not.toContain("TOPSECRET999");
    expect(fullJson).not.toContain("TOPSECRET888");
    expect(fullJson).not.toContain("user:pass@");
    expect(fullJson).not.toContain("api_key=");
    expect(fullJson).not.toContain("AUTH_QUOTED_SECRET");
    expect(fullJson).not.toContain("INLINE_AUTH");
    expect(fullJson).not.toContain("RAW_KEY_VAL");
    expect(fullJson).not.toContain("SIG_QUOTED_VAL");
    expect(fullJson).not.toContain("SHORT_SIG_VAL");
    // Exact coordinates and local paths never leak!
    expect(fullJson).not.toContain("6.2442");
    expect(fullJson).not.toContain("-75.5812");
    assertNoLocalPathOrSecretLeak(exported.layers);

    const withheldEvent = exported.signalObservation.layer.tiers[0]?.events.find(
      (e) => e.label === "browser_fetch_latency",
    );
    expect(withheldEvent).toMatchObject({
      value_status: "withheld",
      absence_reason: "Withheld by local privacy rule.",
      basis: "undetermined",
    });
    expect(withheldEvent?.value).toBeUndefined();
    expect(withheldEvent?.uncertainty).toBeUndefined();

    // ModulationFrame: recorded control epistemicNote prose suppressed on withheld/disabled controls,
    // credential-bearing frameId excluded from logical_ids and scrubbed, and explicit provider: null preserved!
    const baseFrame = buildModulationFrame({
      generatedAt: snapshot.generatedAt,
      mode: snapshot.mode,
      signals: snapshot.signals,
      sources: snapshot.sources,
      routes: Object.fromEntries(
        mappingCatalog.map((mapping) => [
          mapping.id,
          { enabled: mapping.signalId !== "earthquake_count_1h", amount: 0.5 },
        ]),
      ),
      frameId: "cosmo:frame:1?api_key=TOPSECRET_FRAME_KEY&sig=FRAME_SIG",
      masaRecordHref: "https://records.example.org/masa/1",
    });

    const hardenedFrame = {
      ...baseFrame,
      controls: baseFrame.controls.map((control) =>
        control.signalId === "browser_fetch_latency"
          ? {
              ...control,
              epistemicNote: "PRIVATE_WITHHELD_CONTROL_PROSE reading 99.4 ms",
            }
          : control.signalId === "earthquake_count_1h"
            ? {
                ...control,
                epistemicNote: "PRIVATE_DISABLED_ROUTE_PROSE internal calibration note",
              }
            : control,
      ),
      attribution: baseFrame.attribution.map((attr) =>
        attr.sourceId === "usgs_earthquakes" ? { ...attr, provider: null } : attr,
      ),
    };

    const frameExport = buildModulationFrameAuditumRecord(hardenedFrame, {
      withheldChannels: {
        browser_fetch_latency: "Withheld by operator privacy rule.",
      },
    });
    const frameJson = JSON.stringify(frameExport.layers);
    // Credential-bearing frameId MUST NOT survive in logicalIds or layers!
    expect(frameExport.logicalIds).toEqual([]);
    expect(frameJson).not.toContain("TOPSECRET_FRAME_KEY");
    expect(frameJson).not.toContain("FRAME_SIG");
    // Recorded epistemicNote prose MUST NOT survive policy withholding or disabled routes!
    expect(frameJson).not.toContain("PRIVATE_WITHHELD_CONTROL_PROSE");
    expect(frameJson).not.toContain("PRIVATE_DISABLED_ROUTE_PROSE");
    expect(frameJson).not.toContain("99.4");
    expect(frameJson).not.toContain("home studio");

    const modEvents = frameExport.modulationObservation?.layer.tiers[0]?.events ?? [];
    const latencyModEvent = modEvents.find((e) => e.notes?.includes("signal:browser_fetch_latency"));
    expect(latencyModEvent).toMatchObject({
      value_status: "withheld",
      absence_reason: "Control withheld by policy (policy-refusal).",
      basis: "undetermined",
    });
    const quakeModEvent = modEvents.find((e) => e.notes?.includes("signal:earthquake_count_1h"));
    expect(quakeModEvent).toMatchObject({
      value_status: "withheld",
      absence_reason: "Control route disabled by operator policy (route-disabled).",
      basis: "undetermined",
    });

    // Explicit provider: null in frame attribution MUST stay null (never fall back to USGS catalog URI)!
    const encSources = frameExport.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]
      ?.sources as Array<Record<string, unknown>>;
    const sigSources = frameExport.signalObservation.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]
      ?.sources as Array<Record<string, unknown>>;
    expect(encSources.find((s) => s.source_id === "usgs_earthquakes")?.provider_uri).toBeNull();
    expect(sigSources.find((s) => s.source_id === "usgs_earthquakes")?.provider_uri).toBeNull();
    expect(frameJson).not.toContain("earthquake.usgs.gov");

    // Every declared source in sourceDefinitions (including Open-Meteo, Wikimedia, World Bank templates)
    // normalizes cleanly to RFC 3986 URIs passing @auditum/core export authorization.
    const allSourcesSnapshot: SnapshotLike = {
      generatedAt,
      mode: "live",
      sources: sourceDefinitions.map((def) => ({
        sourceId: def.id,
        status: def.status,
        confidence: "high",
        fetchedAt: generatedAt,
        staleAfterSeconds: def.ttlSeconds,
      })),
      signals: [
        signal({
          id: "earthquake_count_1h",
          sourceId: "usgs_earthquakes",
          value: 4,
          epistemicStatus: "derived",
          signalKind: "derived",
        }),
      ],
    };
    const allSourcesExport = buildSnapshotAuditumRecord(allSourcesSnapshot);
    expect(JSON.stringify(allSourcesExport.layers)).not.toMatch(/\{[a-z0-9_-]+\}/iu);

    if (core !== undefined) {
      await packVerifyAndAuthorize(core, exported);
      await packVerifyAndAuthorize(core, frameExport);
      await packVerifyAndAuthorize(core, allSourcesExport);
    }
  });

  it("allows heard_allowed: true only when explicitly human-attributed and keeps modulation heard_allowed: false", async () => {
    const core = await loadAuditumCore();
    const exported = buildSnapshotAuditumRecord(situatedSnapshot(), {
      humanListener: {
        id: "human:listener-01",
        label: "Field listener",
        listeningMode: "situated-ambient",
      },
    });

    expect(exported.signalObservation.layer.listener).toEqual({
      type: "human",
      id: "human:listener-01",
      label: "Field listener",
    });
    expect(exported.signalObservation.layer.claim_permissions?.heard_allowed).toBe(true);
    expect(exported.modulationObservation?.layer.claim_permissions?.heard_allowed).toBe(false);

    if (core !== undefined) {
      await packVerifyAndAuthorize(core, exported);
    }
  });

  it("enforces auditum.collection/1 semantics (fail_closed, conflicting members, undeclared ties) and validates with @auditum/core", async () => {
    const core = await loadAuditumCore();
    const firstSnapshot = situatedSnapshot();
    const secondSnapshot: SnapshotLike = {
      ...firstSnapshot,
      generatedAt: "2026-07-28T12:05:00.000Z",
      signals: firstSnapshot.signals.map((sig) => ({
        ...sig,
        timestamp: sig.confidence === "stale" ? sig.timestamp : "2026-07-28T12:05:00.000Z",
      })),
    };

    const firstExport = buildSnapshotAuditumRecord(firstSnapshot);
    const secondExport = buildSnapshotAuditumRecord(secondSnapshot);

    const collection = buildCosmoauditionAuditumCollection([firstExport, secondExport], {
      collectionKind: "constellation",
      title: "Situated planetary listening constellation",
      absentMembers: [
        {
          genesisId: `sha256:${"c".repeat(64)}`,
          status: "unavailable",
          absenceReason: "Upstream telemetry outage during interval.",
          role: "cosmo:live-snapshot",
        },
      ],
    });

    expect(collection.schema).toBe(COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA);
    expect(collection.members).toHaveLength(3);
    expect(collection.ties).toHaveLength(1);
    if (validators !== undefined) {
      expect(
        validators.validateCollection(collection),
        JSON.stringify(validators.validateCollection.errors),
      ).toBe(true);
    }
    if (core !== undefined) {
      expect(() => core.validateCollection(collection)).not.toThrow();
    }

    // Reject absent member under fail_closed policy.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport], {
        missingMemberPolicy: "fail_closed",
        absentMembers: [
          {
            genesisId: `sha256:${"d".repeat(64)}`,
            status: "forgotten",
            absenceReason: "Pruned from archive.",
          },
        ],
      }),
    ).toThrow(/FAIL_CLOSED/);

    // Reject conflicting statuses for duplicate genesis_id.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport], {
        absentMembers: [
          {
            genesisId: firstExport.genesisId,
            status: "withheld",
            absenceReason: "Conflicts with present snapshot.",
          },
        ],
      }),
    ).toThrow(/CONFLICT/);

    // Reject undeclared tie target.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport], {
        extraTies: [
          {
            from_genesis_id: firstExport.genesisId,
            to_genesis_id: `sha256:${"f".repeat(64)}`,
            relation_type: "cosmo:follows",
          },
        ],
      }),
    ).toThrow(/UNDECLARED_TIE/);

    // Reject duplicate logical_ids on absent members.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport], {
        absentMembers: [
          {
            genesisId: `sha256:${"e".repeat(64)}`,
            status: "withheld",
            absenceReason: "Withheld snapshot.",
            logicalIds: ["urn:cosmo:dup:1", "urn:cosmo:dup:1"],
          },
        ],
      }),
    ).toThrow(/DUPLICATE_LOGICAL_ID/);

    // Reject credential-bearing logical_ids on absent members.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport], {
        absentMembers: [
          {
            genesisId: `sha256:${"e".repeat(64)}`,
            status: "withheld",
            absenceReason: "Withheld snapshot.",
            logicalIds: ["urn:cosmo:snap:1?api_key=SECRET"],
          },
        ],
      }),
    ).toThrow(/LOGICAL_ID/);

    // Reject empty or whitespace-only relation_type on ties.
    expect(() =>
      buildCosmoauditionAuditumCollection([firstExport, secondExport], {
        extraTies: [
          {
            from_genesis_id: secondExport.genesisId,
            to_genesis_id: firstExport.genesisId,
            relation_type: "   ",
          },
        ],
      }),
    ).toThrow(/TIE_RELATION/);

    // Scrub credentials from portable tie notes while remaining schema-valid.
    const scrubbedTieCollection = buildCosmoauditionAuditumCollection([firstExport, secondExport], {
      extraTies: [
        {
          from_genesis_id: secondExport.genesisId,
          to_genesis_id: firstExport.genesisId,
          relation_type: "cosmo:paired-with",
          note: 'Paired via https://user:pass@api.example.com/x?token=SECRET auth="TIE_SECRET"',
        },
      ],
    });
    const tieJson = JSON.stringify(scrubbedTieCollection.ties);
    expect(tieJson).not.toContain("user:pass@");
    expect(tieJson).not.toContain("TIE_SECRET");
    if (validators !== undefined) {
      expect(
        validators.validateCollection(scrubbedTieCollection),
        JSON.stringify(validators.validateCollection.errors),
      ).toBe(true);
    }
    if (core !== undefined) {
      expect(() => core.validateCollection(scrubbedTieCollection)).not.toThrow();
    }
  });

  it("throws MasaSnapshotInputError rather than TypeError for missing or non-string snapshot mode/originMode", () => {
    const base = situatedSnapshot();
    for (const badMode of [undefined, null, 42, "", "   "]) {
      expect(() =>
        buildSnapshotAuditumRecord({
          ...base,
          mode: badMode as unknown as string,
        }),
      ).toThrow(MasaSnapshotInputError);
    }

    for (const badOrigin of [null, 99, "", "   "]) {
      expect(() =>
        buildSnapshotAuditumRecord({
          ...base,
          originMode: badOrigin as unknown as string,
        }),
      ).toThrow(MasaSnapshotInputError);
    }
  });
});
