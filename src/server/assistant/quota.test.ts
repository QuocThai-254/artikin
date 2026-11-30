import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { aiUsage } from "@/lib/db/schema";
import { createTestDb, type TestDatabase } from "@/lib/db/test-utils";

import type { AssistantLimits } from "./config";
import {
  GLOBAL_USAGE_SCOPE,
  KEY_CHECKS_PER_HOUR,
  consumeAssistantQuota,
  consumeKeyCheck,
  consumeOwnKeyQuota,
  nextUtcMidnight,
  ownKeyUsageScope,
  readAssistantUsage,
  userUsageScope,
  utcDay,
} from "./quota";

const LIMITS: AssistantLimits = { user: { chat: 3, pose: 1 }, global: { chat: 5, pose: 10 }, ownKey: { chat: 2, pose: 1 } };
const NOW = new Date("2026-11-30T23:59:30.000Z");

describe("assistant quotas", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(aiUsage);
  });

  const consume = (userId: string, kind: "chat" | "pose" = "chat", now = NOW, limits = LIMITS) =>
    consumeAssistantQuota(testDb.db, { userId, kind, limits, now });

  it("uses UTC days that reset at midnight UTC", () => {
    expect(utcDay(NOW)).toBe("2026-11-30");
    expect(nextUtcMidnight(NOW)).toBe("2026-12-01T00:00:00.000Z");
    expect(userUsageScope("global")).not.toBe(GLOBAL_USAGE_SCOPE);
  });

  it("counts per user and kind until the user's limit", async () => {
    await expect(consume("ana")).resolves.toBe(1);
    await consume("ana");
    await consume("ana");
    await expect(consume("ana")).rejects.toMatchObject({
      status: 429,
      code: "AI_QUOTA_REACHED",
      details: { kind: "chat", scope: "user", resetsAt: "2026-12-01T00:00:00.000Z" },
    });
    await expect(consume("ana", "pose")).resolves.toBe(1);
    await expect(consume("ana", "pose")).rejects.toMatchObject({ details: { kind: "pose", scope: "user" } });
    // A new UTC day starts from zero.
    await expect(consume("ana", "chat", new Date("2026-12-01T00:00:01.000Z"))).resolves.toBe(1);
    expect(await readAssistantUsage(testDb.db, "ana", LIMITS, NOW)).toEqual({
      chat: { used: 3, limit: 3 },
      pose: { used: 1, limit: 1 },
      resetsAt: "2026-12-01T00:00:00.000Z",
    });
  });

  it("enforces the site-wide limit and rolls the user's count back when it refuses", async () => {
    for (const userId of ["a", "b"]) {
      await consume(userId);
      await consume(userId);
    }
    await consume("c");
    await expect(consume("c")).rejects.toMatchObject({ details: { kind: "chat", scope: "global" } });
    expect((await readAssistantUsage(testDb.db, "c", LIMITS, NOW)).chat.used).toBe(1);
  });

  it("treats a limit of 0 as switched off", async () => {
    await expect(consume("ana", "pose", NOW, { ...LIMITS, user: { chat: 3, pose: 0 } })).rejects.toMatchObject({ details: { scope: "user" } });
  });

  it("never exceeds a limit under concurrent requests", async () => {
    const limits: AssistantLimits = { user: { chat: 5, pose: 1 }, global: { chat: 100, pose: 1 }, ownKey: { chat: 1, pose: 1 } };
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => consume("busy", "chat", NOW, limits)));
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(5);
    expect((await readAssistantUsage(testDb.db, "busy", limits, NOW)).chat.used).toBe(5);
  });

  it("counts requests with the user's own key under their own cap, never on the free counters", async () => {
    const consumeOwn = () => consumeOwnKeyQuota(testDb.db, { userId: "ana", kind: "chat", limits: LIMITS, now: NOW });
    await expect(consumeOwn()).resolves.toBe(1);
    await expect(consumeOwn()).resolves.toBe(2);
    await expect(consumeOwn()).rejects.toMatchObject({
      status: 429,
      code: "AI_QUOTA_REACHED",
      details: { kind: "chat", scope: "own-key", resetsAt: "2026-12-01T00:00:00.000Z" },
    });
    expect((await readAssistantUsage(testDb.db, "ana", LIMITS, NOW)).chat.used).toBe(0);
    expect((await testDb.db.select().from(aiUsage)).map((row) => row.scope)).toEqual([ownKeyUsageScope("ana")]);
  });

  it("allows a limited number of key checks per user and UTC hour", async () => {
    for (let count = 1; count <= KEY_CHECKS_PER_HOUR; count += 1) await expect(consumeKeyCheck(testDb.db, "ana", NOW)).resolves.toBe(count);
    await expect(consumeKeyCheck(testDb.db, "ana", NOW)).rejects.toMatchObject({
      status: 429,
      code: "AI_KEY_CHECK_LIMIT",
      details: { resetsAt: "2026-12-01T00:00:00.000Z" },
    });
    await expect(consumeKeyCheck(testDb.db, "bob", NOW)).resolves.toBe(1);
    await expect(consumeKeyCheck(testDb.db, "ana", new Date("2026-12-01T00:00:01.000Z"))).resolves.toBe(1);
  });
});
