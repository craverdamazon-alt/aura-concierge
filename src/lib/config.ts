import fs from "node:fs";
import path from "node:path";

export function resolveEnvLocalPath(): string {
  const userDataDir = process.env.AURA_USER_DATA_DIR?.trim();
  if (userDataDir) {
    return path.resolve(userDataDir, ".env.local");
  }
  return path.resolve(process.cwd(), ".env.local");
}

/**
 * Reads a non-empty value from `.env.local` first so project-specific keys
 * always win over stale OS-level environment variables (which Next.js does not
 * override by default), falling back to `process.env`.
 */
export function readConfigEnv(key: string): string | undefined {
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    try {
      const envPath = resolveEnvLocalPath();
      if (fs.existsSync(envPath)) {
        const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith("#")) continue;
          const eq = line.indexOf("=");
          if (eq <= 0) continue;
          if (line.slice(0, eq).trim() === key) {
            let val = line.slice(eq + 1).trim();
            if (
              (val.startsWith('"') && val.endsWith('"')) ||
              (val.startsWith("'") && val.endsWith("'"))
            ) {
              val = val.slice(1, -1).trim();
            }
            if (val.length > 0) return val;
          }
        }
      }
    } catch {
      // Fall back to process.env
    }
  }
  const fallback = process.env[key]?.trim();
  return fallback && fallback.length > 0 ? fallback : undefined;
}
