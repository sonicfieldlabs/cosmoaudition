import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { buildModulationFrame, type ObservedSignal } from "@cosmoaudition/core";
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
} from "../auditumRecord";
import { buildSnapshotMatterRecord, type SnapshotLike } from "../snapshotRecord";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const siblingAuditumRoot = resolve(repoRoot, "../auditum-record");
const layerSchemaPath = resolve(siblingAuditumRoot, "schemas/v1/layer.schema.json");
const collectionSchemaPath = resolve(siblingAuditumRoot, "schemas/v1/collection.schema.json");
const jcsVectorsPath = resolve(siblingAuditumRoot, "conformance/jcs-vectors.json");

type ValidatorFn = ((data: unknown) => boolean) & { errors?: unknown[] | null };

interface AuditumValidators {
  validateLayer: ValidatorFn;
  validateCollection: ValidatorFn;
}

function loadSiblingAuditumValidators(): AuditumValidators | undefined {
  if (!existsSync(layerSchemaPath) || !existsSync(collectionSchemaPath)) {
    return undefined;
  }
  // Resolve ajv and ajv-formats from @sonicfield/masa-validator via realpathSync
  // without adding any new dependencies to @cosmoaudition/masa.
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

function assertNoLocalPathLeak(value: unknown): void {
  const json = JSON.stringify(value);
  expect(json).not.toMatch(/(?:file:\/\/|\/(?:Users|home|tmp|private|Volumes)\/|[A-Za-z]:\\\\Users\\\\|\.\.\/)/u);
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

  it("produces RFC 8785 JCS and SHA-256 layer IDs matching node:crypto and JCS vectors", () => {
    expect(canonicalizeCosmoAuditumJson({ z: 1, a: 2, negZero: -0 })).toBe(
      '{"a":2,"negZero":0,"z":1}',
    );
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

  it("converts a situated snapshot into schema-valid encounter and observation layers preserving epistemic typing and absences", async () => {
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

    // Locality matched to Bogota preset; raw exact coordinates are never embedded.
    expect(exported.encounter.layer.environment?.coarse_region).toBe("Bogota, Colombia");
    expect(JSON.stringify(exported.layers)).not.toContain("4.711");
    expect(JSON.stringify(exported.layers)).not.toContain("-74.0721");

    // Optional MASA linkage preserved in ext & logicalIds.
    expect(
      exported.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.masa_record,
    ).toMatchObject({
      record_id: masaRecord.id,
      masa_version: "0.2.0",
    });
    expect(exported.logicalIds).toContain(masaRecord.id);

    // Signal observation layer: automated sensor -> heard_allowed: false!
    const sigLayer = exported.signalObservation.layer;
    expect(sigLayer.parent_ids).toEqual([exported.genesisId]);
    expect(sigLayer.listener.type).toBe("sensor");
    expect(sigLayer.claim_permissions?.heard_allowed).toBe(false);
    expect(sigLayer.time_basis).toBe("utc_iso");

    const sigEvents = sigLayer.tiers.find((t) => t.name === "situated_signals")?.events ?? [];
    // Direct sensor reading -> basis "measured", value_status "known"
    expect(sigEvents.find((e) => e.label === "browser_fetch_latency")).toMatchObject({
      value: 42,
      value_status: "known",
      unit: "ms",
      basis: "measured",
    });
    // Derived aggregate -> basis "inferred"
    expect(sigEvents.find((e) => e.label === "earthquake_count_1h")).toMatchObject({
      value: 6,
      value_status: "known",
      basis: "inferred",
    });
    // Null value -> value_status "unavailable" with absence_reason, never 0!
    const missingTemp = sigEvents.find((e) => e.label === "local_temperature_2m");
    expect(missingTemp?.value).toBeUndefined();
    expect(missingTemp?.value_status).toBe("unavailable");
    expect(missingTemp?.absence_reason).toBeTruthy();
    // Explicitly withheld channel -> value_status "withheld" with absence_reason
    const withheldChannel = sigEvents.find((e) => e.label === "local_microphone_level");
    expect(withheldChannel).toMatchObject({
      value_status: "withheld",
      absence_reason: "Owner opted out of local acoustic channel capture.",
    });
    // Blocked source with no signals surfaced explicitly in unavailable_sources tier
    const absentSourceTier = sigLayer.tiers.find((t) => t.name === "unavailable_sources");
    expect(absentSourceTier?.events[0]).toMatchObject({
      label: "carbon_intensity_gb",
      value_status: "withheld",
      absence_reason: "Regional feed blocked by policy.",
    });

    // Modulation observation layer: chained to signalObservation, heard_allowed: false, measured_allowed: false!
    const modEntry = exported.modulationObservation;
    expect(modEntry).toBeDefined();
    expect(modEntry!.layer.parent_ids).toEqual([exported.signalObservation.id]);
    expect(modEntry!.layer.listener.type).toBe("model");
    expect(modEntry!.layer.claim_permissions?.heard_allowed).toBe(false);
    expect(modEntry!.layer.claim_permissions?.measured_allowed).toBe(false);
    expect(modEntry!.layer.claim_permissions?.interpreted_allowed).toBe(true);

    const modEvents = modEntry!.layer.tiers[0]?.events ?? [];
    // Applied earthquake mapping -> basis "interpreted", value_status "known"
    expect(
      modEvents.some((e) => e.value_status === "known" && e.basis === "interpreted"),
    ).toBe(true);
    // Refused stale mempool mapping -> value_status "unavailable" with absence_reason
    expect(
      modEvents.some(
        (e) =>
          e.value_status === "unavailable" &&
          typeof e.absence_reason === "string" &&
          e.absence_reason.includes("stale-input"),
      ),
    ).toBe(true);

    // Verify deterministic JCS content-addressed IDs and real Draft 2020-12 schema validation
    for (const entry of exported.layers) {
      expect(entry.id).toBe(computeCosmoAuditumLayerId(entry.layer));
      const nodeSha = createHash("sha256").update(entry.canonicalJson, "utf8").digest("hex");
      expect(entry.id).toBe(`sha256:${nodeSha}`);
      assertNoLocalPathLeak(entry.layer);
      if (validators !== undefined) {
        const valid = validators.validateLayer(entry.layer);
        expect(valid, JSON.stringify(validators.validateLayer.errors)).toBe(true);
      }
    }
  });

  it("allows heard_allowed: true only when explicitly human-attributed and keeps modulation heard_allowed: false", () => {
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
    expect(exported.signalObservation.layer.listening_mode).toBe("situated-ambient");
    // Modulation layer remains automated -> heard_allowed is still false!
    expect(exported.modulationObservation?.layer.claim_permissions?.heard_allowed).toBe(false);

    if (validators !== undefined) {
      for (const entry of exported.layers) {
        expect(
          validators.validateLayer(entry.layer),
          JSON.stringify(validators.validateLayer.errors),
        ).toBe(true);
      }
    }
  });

  it("never leaks exact unknown coordinates or machine-local paths into portable layers", () => {
    const snapshot: SnapshotLike = {
      ...situatedSnapshot(),
      coordinates: { latitude: 6.2442, longitude: -75.5812 },
      signals: [
        signal({
          id: "earthquake_count_1h",
          sourceId: "usgs_earthquakes",
          value: 2,
          notes: "Loaded from /Users/alice/cosmo/local.json",
          error: "file:///tmp/scratch/debug.log",
        }),
      ],
    };

    const exported = buildSnapshotAuditumRecord(snapshot, {
      subject: "Run from file:///Users/alice/session",
      masaRecordRef: {
        recordId: "urn:cosmo:test:1",
        href: "file:///Users/alice/record.masa.json",
      },
    });

    expect(exported.redactedCount).toBeGreaterThanOrEqual(3);
    expect(exported.encounter.layer.environment?.coarse_region).toBeUndefined();
    expect(
      exported.encounter.layer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.coordinates_policy,
    ).toBe("omitted_for_privacy");
    assertNoLocalPathLeak(exported.layers);
    expect(JSON.stringify(exported.layers)).not.toContain("6.2442");
    expect(JSON.stringify(exported.layers)).not.toContain("-75.5812");

    // Opting into coarsened coordinates emits only 1-degree rounded grid cell.
    const coarsened = buildSnapshotAuditumRecord(snapshot, {
      includeCoarsenedCoordinates: true,
    });
    expect(coarsened.encounter.layer.environment?.coarse_region).toBe(
      "Coarsened ~1 deg cell (6, -76)",
    );
  });

  it("converts a ModulationFrame and composes a schema-valid auditum.collection/1 constellation", () => {
    const firstSnapshot = situatedSnapshot();
    const secondSnapshot: SnapshotLike = {
      ...firstSnapshot,
      generatedAt: "2026-07-28T12:05:00.000Z",
      signals: firstSnapshot.signals.map((sig) => ({
        ...sig,
        timestamp: sig.confidence === "stale" ? sig.timestamp : "2026-07-28T12:05:00.000Z",
      })),
    };

    const frame = buildModulationFrame({
      generatedAt: firstSnapshot.generatedAt,
      mode: firstSnapshot.mode,
      signals: firstSnapshot.signals,
      sources: firstSnapshot.sources,
      frameId: "cosmo:frame:test-01",
      masaRecordHref: "https://cosmoaudition.sonicfield.org/records/test-01",
    });

    const fromFrame = buildModulationFrameAuditumRecord(frame, {
      coarseRegion: "Medellin, Colombia (coarsened)",
    });
    expect(fromFrame.logicalIds).toContain("cosmo:frame:test-01");

    const collection = buildCosmoauditionAuditumCollection(
      [fromFrame, secondSnapshot],
      {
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
      },
    );

    expect(collection.schema).toBe(COSMOAUDITION_AUDITUM_COLLECTION_SCHEMA);
    expect(collection.collection_kind).toBe("constellation");
    expect(collection.profiles).toEqual([COSMOAUDITION_AUDITUM_PROFILE_ID]);
    expect(collection.members).toHaveLength(3);
    expect(collection.ties).toHaveLength(1);
    expect(collection.ties?.[0]?.relation_type).toBe("cosmo:follows");
    assertNoLocalPathLeak(collection);

    if (validators !== undefined) {
      for (const entry of fromFrame.layers) {
        expect(
          validators.validateLayer(entry.layer),
          JSON.stringify(validators.validateLayer.errors),
        ).toBe(true);
      }
      expect(
        validators.validateCollection(collection),
        JSON.stringify(validators.validateCollection.errors),
      ).toBe(true);
    }
  });
});
