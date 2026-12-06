import { readConfigEnv } from "@/lib/config";
import { containsBlockedTarget } from "@/lib/agent/policy";
import { getDb, searchPastContext, type PastContextHit } from "./index";

export interface HybridMemoryHit extends PastContextHit {
  score: number;
  matchedBy: Array<"fts" | "vector">;
}

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const DEFAULT_EMBED_MODEL = "nomic-embed-text";

const initializedEmbeddingDbs = new WeakSet<object>();

function ensureEmbeddingsSchema(): void {
  const db = getDb();
  if (initializedEmbeddingDbs.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_embeddings (
      doc_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      model TEXT NOT NULL,
      dims INTEGER NOT NULL,
      vector_blob BLOB NOT NULL,
      valid_until TEXT,
      superseded_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memory_embeddings_kind
      ON memory_embeddings(kind, updated_at);
  `);
  initializedEmbeddingDbs.add(db);
}

export function resetEmbeddingsSchemaFlag(): void {
  // Handled automatically per DatabaseSync instance via WeakSet
}

export function float32ToBuffer(vec: number[]): Uint8Array {
  const f32 = new Float32Array(vec);
  return new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
}

export function bufferToFloat32(buf: Uint8Array): Float32Array {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(
  a: Float32Array | number[],
  b: Float32Array | number[]
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export async function generateLocalEmbedding(
  text: string
): Promise<{ vector: number[]; model: string } | null> {
  const clean = text.trim();
  if (!clean) return null;
  if (containsBlockedTarget(clean)) return null;

  const baseUrl = (
    readConfigEnv("OLLAMA_BASE_URL") || DEFAULT_OLLAMA_URL
  ).replace(/\/+$/, "");
  const model = readConfigEnv("CONCIERGE_EMBED_MODEL") || DEFAULT_EMBED_MODEL;

  try {
    const resp = await fetch(`${baseUrl}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: clean.slice(0, 4000) }),
      signal: AbortSignal.timeout(3500),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      embeddings?: number[][];
      embedding?: number[];
    };
    const vector = data.embeddings?.[0] ?? data.embedding;
    if (!Array.isArray(vector) || vector.length === 0) return null;
    return { vector, model };
  } catch {
    return null;
  }
}

export function upsertEmbeddingVector(params: {
  docId: string;
  kind: "memory" | "message";
  title: string;
  content: string;
  model: string;
  vector: number[];
  validUntil?: string | null;
  supersededBy?: string | null;
}): void {
  if (containsBlockedTarget(`${params.title} ${params.content}`)) return;
  ensureEmbeddingsSchema();
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO memory_embeddings
       (doc_id, kind, title, content, model, dims, vector_blob, valid_until, superseded_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(doc_id) DO UPDATE SET
       title = excluded.title,
       content = excluded.content,
       model = excluded.model,
       dims = excluded.dims,
       vector_blob = excluded.vector_blob,
       valid_until = excluded.valid_until,
       superseded_by = excluded.superseded_by,
       updated_at = excluded.updated_at`
  ).run(
    params.docId,
    params.kind,
    params.title,
    params.content.slice(0, 2000),
    params.model,
    params.vector.length,
    float32ToBuffer(params.vector),
    params.validUntil ?? null,
    params.supersededBy ?? null,
    now
  );
}

export function supersedeEmbedding(oldDocId: string, newDocId: string): void {
  ensureEmbeddingsSchema();
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE memory_embeddings
     SET superseded_by = ?, valid_until = ?, updated_at = ?
     WHERE doc_id = ?`
  ).run(newDocId, now, now, oldDocId);
}

export async function indexDocumentEmbedding(params: {
  docId: string;
  kind: "memory" | "message";
  title: string;
  content: string;
}): Promise<boolean> {
  const emb = await generateLocalEmbedding(`${params.title}\n${params.content}`);
  if (!emb) return false;
  upsertEmbeddingVector({
    ...params,
    model: emb.model,
    vector: emb.vector,
  });
  return true;
}

export function searchVectorStore(
  queryVector: number[],
  limit = 10
): Array<PastContextHit & { similarity: number }> {
  ensureEmbeddingsSchema();
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT doc_id, kind, title, content, vector_blob, updated_at
       FROM memory_embeddings
       WHERE superseded_by IS NULL
         AND (valid_until IS NULL OR valid_until > ?)`
    )
    .all(now) as Array<Record<string, unknown>>;

  const scored: Array<PastContextHit & { similarity: number }> = [];
  for (const r of rows) {
    const blob = r.vector_blob as Uint8Array;
    if (!blob || blob.byteLength === 0) continue;
    const vec = bufferToFloat32(blob);
    if (vec.length !== queryVector.length) continue;
    const sim = cosineSimilarity(queryVector, vec);
    if (sim > 0.15) {
      scored.push({
        kind: (String(r.kind) === "memory" ? "memory" : "message") as
          | "memory"
          | "message",
        id: String(r.doc_id),
        title: String(r.title),
        snippet: String(r.content).slice(0, 320),
        createdAt: String(r.updated_at),
        similarity: sim,
      });
    }
  }

  return scored.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

/**
 * Reciprocal Rank Fusion (RRF) combining lexical FTS5/LIKE hits with semantic vector hits.
 * RRF score = sum(1 / (k + rank)), k = 60.
 */
export function fuseHybridResults(
  ftsHits: PastContextHit[],
  vectorHits: Array<PastContextHit & { similarity: number }>,
  limit = 10,
  k = 60
): HybridMemoryHit[] {
  const map = new Map<string, HybridMemoryHit>();

  ftsHits.forEach((hit, idx) => {
    const score = 1 / (k + idx + 1);
    map.set(hit.id, { ...hit, score, matchedBy: ["fts"] });
  });

  vectorHits.forEach((hit, idx) => {
    const score = 1 / (k + idx + 1);
    const existing = map.get(hit.id);
    if (existing) {
      existing.score += score;
      if (!existing.matchedBy.includes("vector")) {
        existing.matchedBy.push("vector");
      }
    } else {
      map.set(hit.id, {
        kind: hit.kind,
        id: hit.id,
        sessionId: hit.sessionId,
        title: hit.title,
        snippet: hit.snippet,
        createdAt: hit.createdAt,
        score,
        matchedBy: ["vector"],
      });
    }
  });

  return Array.from(map.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function searchHybridPastContext(
  query: string,
  limit = 10
): Promise<HybridMemoryHit[]> {
  const ftsHits = searchPastContext(query, limit);
  const queryEmb = await generateLocalEmbedding(query);
  if (!queryEmb) {
    return ftsHits.map((h, i) => ({
      ...h,
      score: 1 / (60 + i + 1),
      matchedBy: ["fts"],
    }));
  }

  const vectorHits = searchVectorStore(queryEmb.vector, limit);
  return fuseHybridResults(ftsHits, vectorHits, limit);
}
