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

  it("enforces withheld-reading protection across comma-separated and repeated withheld params", async () => {
    const response = await app.request(
      "/api/snapshot/auditum?mode=fixture&withheld=solar_wind_speed&withheld=solar_wind_magnetic_field_bt",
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
    for (const channelId of ["solar_wind_speed", "solar_wind_magnetic_field_bt"]) {
      const withheldSignal = signalLayer.tiers?.[0]?.events.find(
        (event) => event.label === channelId,
      );
      expect(withheldSignal).toMatchObject({
        value_status: "withheld",
        absence_reason: "Withheld by operator request.",
      });
      expect(withheldSignal?.value).toBeUndefined();
      expect(
        signalLayer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.withheld_channel_ids,
      ).toContain(channelId);
    }

    const modulationLayer = observations[1];
    for (const channelId of ["solar_wind_speed", "solar_wind_magnetic_field_bt"]) {
      const withheldControl = modulationLayer?.tiers?.[0]?.events.find((event) =>
        event.notes?.includes(`signal:${channelId}`),
      );
      if (withheldControl !== undefined) {
        expect(withheldControl.value_status).toBe("withheld");
        expect(withheldControl.value).toBeUndefined();
      }
    }

    // Combined comma-separated + repeated forms also withhold every listed channel.
    const combined = await app.request(
      "/api/snapshot/auditum?mode=fixture&withheld=solar_wind_speed,solar_wind_magnetic_field_bt&withheld=solar_wind_speed",
    );
    expect(combined.status).toBe(200);
    const combinedBody = (await combined.json()) as {
      layers: Array<{
        kind: string;
        ext?: Record<string, Record<string, unknown>>;
      }>;
    };
    const combinedSignalLayer = combinedBody.layers.find(
      (layer) => layer.kind === "observation",
    )!;
    expect(
      combinedSignalLayer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.withheld_channel_ids,
    ).toEqual(["solar_wind_speed", "solar_wind_magnetic_field_bt"]);
  });

  it("exports the posted snapshot deterministically via POST /api/snapshot/auditum preserving identity and mapping decisions", async () => {
    const snapshotResponse = await app.request("/api/snapshot?mode=fixture");
    expect(snapshotResponse.status).toBe(200);
    const snapshot = (await snapshotResponse.json()) as Record<string, unknown>;
    const payload = {
      ...snapshot,
      originMode: "fixture",
      mappingRoutes: {
        "solar-magnetic-bz-bipolar-field": { enabled: false, amount: 0.4 },
      },
      withheldChannels: {
        solar_wind_magnetic_field_bt: "Operator withheld magnetic reading.",
      },
    };

    const first = await app.request(
      "/api/snapshot/auditum?download=1&withheld=solar_wind_speed",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    const second = await app.request(
      "/api/snapshot/auditum?download=1&withheld=solar_wind_speed",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-store");
    expect(first.headers.get("content-disposition")).toBe(
      'attachment; filename="cosmoaudition-fixture-snapshot.auditum.json"',
    );

    const firstText = await first.text();
    const secondText = await second.text();
    expect(secondText).toBe(firstText);

    const body = JSON.parse(firstText) as {
      genesisId: string;
      headIds: string[];
      layers: Array<{
        kind: string;
        created_at?: string;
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

    expect(body.genesisId).toMatch(/^sha256:[0-9a-f]{64}$/);
    const encounter = body.layers.find((layer) => layer.kind === "encounter")!;
    expect(encounter.created_at).toBe(snapshot.generatedAt);
    expect(encounter.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.origin_mode).toBe("fixture");

    const signalLayer = body.layers.find((layer) => layer.kind === "observation")!;
    expect(
      signalLayer.ext?.[COSMOAUDITION_AUDITUM_PROFILE_ID]?.withheld_channel_ids,
    ).toEqual(["solar_wind_speed", "solar_wind_magnetic_field_bt"]);
    const magSignal = signalLayer.tiers?.[0]?.events.find(
      (event) => event.label === "solar_wind_magnetic_field_bt",
    );
    expect(magSignal).toMatchObject({
      value_status: "withheld",
      absence_reason: "Operator withheld magnetic reading.",
    });
    expect(magSignal?.value).toBeUndefined();
    const speedSignal = signalLayer.tiers?.[0]?.events.find(
      (event) => event.label === "solar_wind_speed",
    );
    expect(speedSignal).toMatchObject({
      value_status: "withheld",
      absence_reason: "Withheld by operator request.",
    });
    expect(speedSignal?.value).toBeUndefined();

    // Active mappingRoutes decision (route disabled) is preserved in the modulation layer.
    const modulationLayer = body.layers.filter((layer) => layer.kind === "observation")[1];
    const disabledRouteEvent = modulationLayer?.tiers?.[0]?.events.find(
      (event) => event.notes?.includes("mapping:solar-magnetic-bz-bipolar-field"),
    );
    expect(disabledRouteEvent).toMatchObject({
      value_status: "withheld",
      absence_reason: "Control route disabled by operator policy (route-disabled).",
    });
    expect(disabledRouteEvent?.value).toBeUndefined();

    // Invalid withheldChannels body payload is rejected cleanly.
    const badBody = await app.request("/api/snapshot/auditum", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...snapshot,
        withheldChannels: { "../bad": "reason" },
      }),
    });
    expect(badBody.status).toBe(400);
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
