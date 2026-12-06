import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/lib/db";
import {
  cosineSimilarity,
  fuseHybridResults,
  resetEmbeddingsSchemaFlag,
  searchVectorStore,
  supersedeEmbedding,
  upsertEmbeddingVector,
} from "@/lib/db/hybrid-memory";
import {
  createDurableRun,
  getDurableRunByTask,
  recordIdempotentStep,
  resetDurableSchemaFlag,
  signApprovalResumeToken,
  suspendDurableRunForApproval,
  verifyApprovalResumeToken,
} from "@/lib/db/durable";

describe("MT1: hybrid SQLite vector + FTS5 RRF memory", () => {
  beforeEach(() => {
    process.env.CONCIERGE_DB_PATH = ":memory:";
    resetDbForTests();
    resetEmbeddingsSchemaFlag();
  });

  it("stores Float32 embeddings, searches by cosine similarity, and respects temporal superseding", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0);

    upsertEmbeddingVector({
      docId: "mem-old",
      kind: "memory",
      title: "[travel] favorite_airline",
      content: "Prefers British Airways",
      model: "nomic-embed-text",
      vector: [0.9, 0.1, 0.0],
    });
    upsertEmbeddingVector({
      docId: "mem-new",
      kind: "memory",
      title: "[travel] favorite_airline_2026",
      content: "Switched to Virgin Atlantic",
      model: "nomic-embed-text",
      vector: [0.85, 0.15, 0.0],
    });

    supersedeEmbedding("mem-old", "mem-new");

    const hits = searchVectorStore([0.9, 0.1, 0.0], 5);
    expect(hits.map((h) => h.id)).toEqual(["mem-new"]);
  });

  it("merges FTS5 and vector hits using Reciprocal Rank Fusion (RRF)", () => {
    const fts = [
      { kind: "memory" as const, id: "a", title: "A", snippet: "alpha", createdAt: "2026-12-06" },
      { kind: "memory" as const, id: "b", title: "B", snippet: "beta", createdAt: "2026-12-06" },
    ];
    const vec = [
      { kind: "memory" as const, id: "b", title: "B", snippet: "beta", createdAt: "2026-12-06", similarity: 0.92 },
      { kind: "memory" as const, id: "c", title: "C", snippet: "gamma", createdAt: "2026-12-06", similarity: 0.80 },
    ];

    const fused = fuseHybridResults(fts, vec, 5);
    expect(fused[0].id).toBe("b");
    expect(fused[0].matchedBy).toEqual(["fts", "vector"]);
    expect(fused.map((h) => h.id)).toEqual(["b", "a", "c"]);
  });
});

describe("MT2: durable task checkpointing & HMAC-signed HITL tokens", () => {
  beforeEach(() => {
    process.env.CONCIERGE_DB_PATH = ":memory:";
    resetDbForTests();
    resetDurableSchemaFlag();
  });

  it("signs and verifies HMAC approval resume tokens and rejects tampered tokens", () => {
    const token = signApprovalResumeToken({
      approvalId: "appr-1",
      taskId: "task-1",
      sessionId: "sess-1",
      issuedAt: 1796550000000,
    });
    const ok = verifyApprovalResumeToken(token, "appr-1");
    expect(ok.valid).toBe(true);
    expect(ok.taskId).toBe("task-1");

    const wrongId = verifyApprovalResumeToken(token, "appr-2");
    expect(wrongId.valid).toBe(false);

    const tampered = token.slice(0, -4) + "dead";
    expect(verifyApprovalResumeToken(tampered, "appr-1").valid).toBe(false);
  });

  it("persists durable runs, HITL suspension tokens, and idempotent steps", () => {
    const run = createDurableRun({
      sessionId: "sess-1",
      taskId: "task-1",
      traceId: "trace-1",
      checkpoint: { goal: "Publish demo app" },
    });

    const resumeToken = suspendDurableRunForApproval({
      taskId: "task-1",
      approvalId: "appr-99",
      sessionId: "sess-1",
      summary: "Publish Floot app",
    });

    const loaded = getDurableRunByTask("task-1");
    expect(loaded?.status).toBe("awaiting_approval");
    expect(loaded?.resumeToken).toBe(resumeToken);
    expect(verifyApprovalResumeToken(loaded!.resumeToken!, "appr-99").valid).toBe(true);

    const first = recordIdempotentStep({
      runId: run.runId,
      idempotencyKey: "floot:publish:app-1",
      stepName: "publish_app",
      status: "completed",
      result: { deployedUrl: "https://demo.floot.app" },
    });
    expect(first.duplicate).toBe(false);

    const retry = recordIdempotentStep({
      runId: run.runId,
      idempotencyKey: "floot:publish:app-1",
      stepName: "publish_app",
      status: "completed",
    });
    expect(retry.duplicate).toBe(true);
    expect(retry.existingResultJson).toContain("https://demo.floot.app");
  });
});
