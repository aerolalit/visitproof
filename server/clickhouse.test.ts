import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isClickHouseConfigured, queryClickHouseAnalytics } from "./clickhouse.ts";

describe("clickhouse", () => {
  it("returns unconfigured empty analytics cleanly when env vars are absent", async () => {
    const prevUrl = process.env.CLICKHOUSE_URL;
    const prevPw = process.env.CLICKHOUSE_PASSWORD;
    delete process.env.CLICKHOUSE_URL;
    delete process.env.CLICKHOUSE_PASSWORD;
    try {
      assert.equal(isClickHouseConfigured(), false);
      const data = await queryClickHouseAnalytics();
      assert.equal(data.configured, false);
      assert.equal(data.summary.totalEvents, 0);
    } finally {
      if (prevUrl !== undefined) process.env.CLICKHOUSE_URL = prevUrl;
      if (prevPw !== undefined) process.env.CLICKHOUSE_PASSWORD = prevPw;
    }
  });
});
