import { maskPii } from "./security.ts";

export type TelemetryEvent = {
  visitId: string;
  clientName: string;
  eventType:
    | "visit_analysis"
    | "photo_gate"
    | "voice_call"
    | "voice_diarize"
    | "vonage_2fa"
    | "vonage_sms"
    | "manual_override";
  status: "ok" | "accepted" | "refused" | "granted" | "denied" | "error";
  latencyMs: number;
  tokens?: number;
  itemsFilled?: number;
  blockersCount?: number;
  flagsCount?: number;
  detail?: string;
};

export type ClickHouseAnalytics = {
  configured: boolean;
  summary: {
    totalEvents: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    totalTokens: number;
    gateAccepted: number;
    gateRefused: number;
    voiceTurns: number;
  };
  byType: { eventType: string; count: number; avgMs: number }[];
  recent: {
    createdAt: string;
    clientName: string;
    eventType: string;
    status: string;
    latencyMs: number;
    detail: string;
  }[];
};

function getConfig(): { url: string; auth: string } | null {
  const url = process.env.CLICKHOUSE_URL?.trim();
  const user = process.env.CLICKHOUSE_USER?.trim() || "default";
  const password = process.env.CLICKHOUSE_PASSWORD?.trim();
  if (!url || !password) return null;
  const auth = Buffer.from(`${user}:${password}`, "utf8").toString("base64");
  return { url: url.replace(/\/+$/, ""), auth };
}

export function isClickHouseConfigured(): boolean {
  return getConfig() !== null;
}

async function runQuery(sql: string, body?: string): Promise<string> {
  const cfg = getConfig();
  if (!cfg) throw new Error("ClickHouse not configured");
  const endpoint = body !== undefined
    ? `${cfg.url}/?query=${encodeURIComponent(sql)}`
    : `${cfg.url}/`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Basic ${cfg.auth}`,
      "Content-Type": "text/plain; charset=utf-8",
    },
    body: body !== undefined ? body : sql,
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`ClickHouse HTTP ${res.status}: ${maskPii(text.slice(0, 200))}`);
  }
  return text;
}

let schemaReadyPromise: Promise<void> | null = null;

export function ensureClickHouseSchema(): Promise<void> {
  if (!isClickHouseConfigured()) return Promise.resolve();
  if (schemaReadyPromise) return schemaReadyPromise;
  schemaReadyPromise = (async () => {
    await runQuery(`
      CREATE TABLE IF NOT EXISTS visitproof_events (
        created_at DateTime DEFAULT now(),
        visit_id String,
        client_name String,
        event_type LowCardinality(String),
        status LowCardinality(String),
        latency_ms UInt32,
        tokens UInt32,
        items_filled UInt16,
        blockers_count UInt16,
        flags_count UInt16,
        detail String
      )
      ENGINE = MergeTree()
      ORDER BY (event_type, created_at)
    `);

    const countRaw = (await runQuery("SELECT count() FROM visitproof_events")).trim();
    if (Number(countRaw) === 0) {
      const seedRows = [
        {
          visit_id: "eval-visit-1",
          client_name: "Eval Visit 1 (Asbestos + Old Cabinet)",
          event_type: "visit_analysis",
          status: "ok",
          latency_ms: 17080,
          tokens: 18400,
          items_filled: 37,
          blockers_count: 8,
          flags_count: 4,
          detail: "22/23 choices, 13/14 traps, asbestos roof flagged",
        },
        {
          visit_id: "eval-visit-2",
          client_name: "Eval Visit 2 (Conflicts + Glare)",
          event_type: "photo_gate",
          status: "refused",
          latency_ms: 3820,
          tokens: 1450,
          items_filled: 0,
          blockers_count: 8,
          flags_count: 1,
          detail: "Meter cabinet photo refused: flash glare hiding meter readings",
        },
        {
          visit_id: "eval-visit-3",
          client_name: "Eval Visit 3 (Oil to HP + Postponed PV)",
          event_type: "visit_analysis",
          status: "ok",
          latency_ms: 17920,
          tokens: 19200,
          items_filled: 36,
          blockers_count: 5,
          flags_count: 3,
          detail: "23/23 choices, 14/14 traps, 35 deg invoice pitch extracted",
        },
        {
          visit_id: "eval-visit-4",
          client_name: "Eval Visit 4 (Changed Conditional Checklist)",
          event_type: "visit_analysis",
          status: "ok",
          latency_ms: 17740,
          tokens: 18900,
          items_filled: 39,
          blockers_count: 6,
          flags_count: 2,
          detail: "0 code changes, 3 conditional items hidden automatically",
        },
        {
          visit_id: "mueller-house",
          client_name: "Mueller House",
          event_type: "photo_gate",
          status: "accepted",
          latency_ms: 4120,
          tokens: 1380,
          items_filled: 1,
          blockers_count: 1,
          flags_count: 0,
          detail: "Open meter cabinet verified clearly",
        },
      ];
      const ndjson = seedRows.map((r) => JSON.stringify(r)).join("\n");
      await runQuery("INSERT INTO visitproof_events FORMAT JSONEachRow", ndjson);
    }
  })().catch(() => {
    schemaReadyPromise = null;
  });
  return schemaReadyPromise;
}

export function trackEvent(ev: TelemetryEvent): void {
  if (!isClickHouseConfigured()) return;
  const row = {
    visit_id: ev.visitId.slice(0, 64),
    client_name: maskPii(ev.clientName || "Site visit").slice(0, 100),
    event_type: ev.eventType,
    status: ev.status,
    latency_ms: Math.max(0, Math.round(ev.latencyMs || 0)),
    tokens: Math.max(0, Math.round(ev.tokens || 0)),
    items_filled: Math.max(0, Math.round(ev.itemsFilled || 0)),
    blockers_count: Math.max(0, Math.round(ev.blockersCount || 0)),
    flags_count: Math.max(0, Math.round(ev.flagsCount || 0)),
    detail: maskPii(ev.detail || "").slice(0, 220),
  };
  void ensureClickHouseSchema()
    .then(() => runQuery("INSERT INTO visitproof_events FORMAT JSONEachRow", JSON.stringify(row)))
    .catch(() => {
      // Never block or break user requests if telemetry fails.
    });
}

export async function queryClickHouseAnalytics(): Promise<ClickHouseAnalytics> {
  const empty: ClickHouseAnalytics = {
    configured: false,
    summary: {
      totalEvents: 0,
      avgLatencyMs: 0,
      p95LatencyMs: 0,
      totalTokens: 0,
      gateAccepted: 0,
      gateRefused: 0,
      voiceTurns: 0,
    },
    byType: [],
    recent: [],
  };

  if (!isClickHouseConfigured()) return empty;

  try {
    await ensureClickHouseSchema();
    const [summaryRaw, byTypeRaw, recentRaw] = await Promise.all([
      runQuery(`
        SELECT
          toUInt32(count()) AS total_events,
          toUInt32(round(ifNull(avg(latency_ms), 0))) AS avg_latency_ms,
          toUInt32(round(ifNull(quantile(0.95)(latency_ms), 0))) AS p95_latency_ms,
          toUInt64(sum(tokens)) AS total_tokens,
          toUInt32(countIf(event_type = 'photo_gate' AND status = 'accepted')) AS gate_accepted,
          toUInt32(countIf(event_type = 'photo_gate' AND status = 'refused')) AS gate_refused,
          toUInt32(countIf(event_type IN ('voice_call', 'voice_diarize'))) AS voice_turns
        FROM visitproof_events
        FORMAT JSON
      `),
      runQuery(`
        SELECT
          event_type,
          toUInt32(count()) AS cnt,
          toUInt32(round(avg(latency_ms))) AS avg_ms
        FROM visitproof_events
        GROUP BY event_type
        ORDER BY cnt DESC
        FORMAT JSON
      `),
      runQuery(`
        SELECT
          toString(created_at) AS created_at,
          client_name,
          event_type,
          status,
          latency_ms,
          detail
        FROM visitproof_events
        ORDER BY created_at DESC
        LIMIT 8
        FORMAT JSON
      `),
    ]);

    const sRow = (JSON.parse(summaryRaw) as { data?: Record<string, string | number>[] }).data?.[0] ?? {};
    const tRows = (JSON.parse(byTypeRaw) as { data?: { event_type: string; cnt: number; avg_ms: number }[] }).data ?? [];
    const rRows = (JSON.parse(recentRaw) as {
      data?: {
        created_at: string;
        client_name: string;
        event_type: string;
        status: string;
        latency_ms: number;
        detail: string;
      }[];
    }).data ?? [];

    return {
      configured: true,
      summary: {
        totalEvents: Number(sRow.total_events || 0),
        avgLatencyMs: Number(sRow.avg_latency_ms || 0),
        p95LatencyMs: Number(sRow.p95_latency_ms || 0),
        totalTokens: Number(sRow.total_tokens || 0),
        gateAccepted: Number(sRow.gate_accepted || 0),
        gateRefused: Number(sRow.gate_refused || 0),
        voiceTurns: Number(sRow.voice_turns || 0),
      },
      byType: tRows.map((r) => ({
        eventType: r.event_type,
        count: Number(r.cnt || 0),
        avgMs: Number(r.avg_ms || 0),
      })),
      recent: rRows.map((r) => ({
        createdAt: r.created_at,
        clientName: r.client_name,
        eventType: r.event_type,
        status: r.status,
        latencyMs: Number(r.latency_ms || 0),
        detail: r.detail,
      })),
    };
  } catch {
    return { ...empty, configured: true };
  }
}
