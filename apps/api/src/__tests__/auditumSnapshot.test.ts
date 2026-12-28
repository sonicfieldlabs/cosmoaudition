import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  COSMOAUDITION_AUDITUM_LAYER_SCHEMA,
  COSMOAUDITION_AUDITUM_PROFILE_ID,
} from "@cosmoaudition/masa";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import { apiSecurityHeaders } from "../securityHeaders";

const siblingAuditumCorePath = resolve(
  import.meta.dirname,
  "../../../../../auditum-record/packages/auditum-ts/src/index.ts",
);

interface SiblingAuditumCore {
  packAuditum: (input: Record<string, unknown>) => Promise<Uint8Array>;
  verifyAuditumBytes: (
    bytes: Uint8Array,
  ) => Promise<{ valid: boolean; errors: Array<{ code: string; message: string; path?: string }> }>;
  authorizeExport: (bytes: Uint8Array, ctx: Record<string, unknown>) => Promise<boolean>;
}

async function loadSiblingAuditumCore(): Promise<SiblingAuditumCore | undefined> {
  if (!existsSync(siblingAuditumCorePath)) return undefined;
  return (await import(pathToFileURL(siblingAuditumCorePath).href)) as SiblingAuditumCore;
}

describe("Auditum snapshot API", () => {
  it("exports a schema-valid Auditum Record bundle descriptor with security headers and MASA linkage", async () => {
    const core = await loadSiblingAuditumCore();
    const response = await app.request(
      "/api/snapshot/auditum?mode=fixture&lat=6.2442&lon=-75.5812",
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBeNull();
    for (const [name, value] of Object.entries(apiSecurityHeaders)) {
      expect(response.headers.get(name)).toBe(value);
    }

    const body = (await response.json()) as {
      format: string;
      profile: string;
      profiles: string[];
      requiredProfiles: string[];
      logicalIds: string[];
      projection: string;
      genesisId: string;
      headIds: string[];
      media: unknown[];
      layers: Array<{
        schema: string;
        kind: string;
        claim_permissions?: { heard_allowed?: boolean };
        ext?: Record<string, Record<string, unknown>>;
      }>;
      disclosures: unknown[];
    };

    expect(body.format).toBe("auditum/1");
    expect(body.profile).toBe(COSMOAUDITION_AUDITUM_PROFILE_ID);
    expect(body.profiles).toEqual([COSMOAUDITION_AUDITUM_PROFILE_ID]);
    expect(body.requiredProfiles).toEqual([]);
    expect(body.projection).toBe("full");
    expect(body.genesisId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(body.headIds.length).toBeGreaterThanOrEqual(1);
    expect(body.media).toEqual([]);
    expect(body.disclosures).toEqual([]);
    expect(body.layers.length).toBeGreaterThanOrEqual(2);
    expect(
      body.layers.every((layer) => layer.schema === COSMOAUDITION_AUDITUM_LAYER_SCHEMA),
    ).toBe(true);

    const encounter = body.layers.find((layer) => layer.kind === "encounter");
    expect(encounter?.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.masa_record).toMatchObject({
      masa_version: "0.2.0",
    });

    // Observations remain non-human telemetry unless explicitly human-attributed.
    for (const layer of body.layers.filter((item) => item.kind === "observation")) {
      expect(layer.claim_permissions?.heard_allowed).toBe(false);
    }

    // Exact manual request coordinates must not leak into portable Auditum layers.
    const serialized = JSON.stringify(body.layers);
    expect(serialized).not.toContain("6.2442");
    expect(serialized).not.toContain("-75.5812");

    if (core !== undefined) {
      const bytes = await core.packAuditum(body);
      const verified = await core.verifyAuditumBytes(bytes);
      expect(verified.valid, JSON.stringify(verified.errors)).toBe(true);
      const authorized = await core.authorizeExport(bytes, {
        destination_audience: "public_archive",
        evaluation_time: "2026-12-28T00:00:00Z",
        public_fields_reviewed: true,
        reviewed_profiles: [COSMOAUDITION_AUDITUM_PROFILE_ID],
      });
      expect(authorized).toBe(true);
    }
  });

  it("sets attachment Content-Disposition when download=1 is requested", async () => {
    const response = await app.request("/api/snapshot/auditum?mode=fixture&download=1");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="cosmoaudition-fixture-snapshot.auditum.json"',
    );
  });

  it("enforces withheld-reading protection when channels are withheld", async () => {
    const response = await app.request(
      "/api/snapshot/auditum?mode=fixture&withheld=solar_wind_speed",
    );
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      layers: Array<{
        kind: string;
        tiers?: Array<{
          events: Array<{
            label: string;
            value?: unknown;
            value_status?: string;
            absence_reason?: string;
            notes?: string;
          }>;
        }>;
        ext?: Record<string, Record<string, unknown>>;
      }>;
    };

    const observations = body.layers.filter((layer) => layer.kind === "observation");
    const signalLayer = observations[0]!;
    const withheldSignal = signalLayer.tiers?.[0]?.events.find(
      (event) => event.label === "solar_wind_speed",
    );
    expect(withheldSignal).toMatchObject({
      value_status: "withheld",
      absence_reason: "Withheld by operator request.",
    });
    expect(withheldSignal?.value).toBeUndefined();
    expect(
      signalLayer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.withheld_channel_ids,
    ).toContain("solar_wind_speed");

    const modulationLayer = observations[1];
    const withheldControl = modulationLayer?.tiers?.[0]?.events.find((event) =>
      event.notes?.includes("signal:solar_wind_speed"),
    );
    if (withheldControl !== undefined) {
      expect(withheldControl.value_status).toBe("withheld");
      expect(withheldControl.value).toBeUndefined();
    }
  });

  it("refuses invalid query parameters cleanly", async () => {
    const badMode = await app.request("/api/snapshot/auditum?mode=invalid");
    expect(badMode.status).toBe(400);

    const badDownload = await app.request("/api/snapshot/auditum?mode=fixture&download=2");
    expect(badDownload.status).toBe(400);

    const badWithheld = await app.request(
      "/api/snapshot/auditum?mode=fixture&withheld=../etc/passwd",
    );
    expect(badWithheld.status).toBe(400);
  });
});
