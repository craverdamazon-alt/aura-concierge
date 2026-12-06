import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function findLatestWindowsInstaller(): {
  fullPath: string;
  filename: string;
  sizeBytes: number;
  updatedAt: string;
} | null {
  const dir = path.resolve(process.cwd(), "dist-desktop");
  if (!fs.existsSync(dir)) return null;

  const candidates = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.toLowerCase().endsWith(".exe") &&
        !entry.name.toLowerCase().includes("uninstaller")
    )
    .map((entry) => {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        fullPath,
        filename: entry.name,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        mtimeMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  if (candidates.length === 0) return null;
  const best = candidates[0];
  return {
    fullPath: best.fullPath,
    filename: best.filename,
    sizeBytes: best.sizeBytes,
    updatedAt: best.updatedAt,
  };
}

export async function GET(request: Request) {
  const installer = findLatestWindowsInstaller();
  const url = new URL(request.url);

  if (url.searchParams.get("info") === "1") {
    return NextResponse.json(
      installer
        ? {
            available: true,
            filename: installer.filename,
            sizeBytes: installer.sizeBytes,
            updatedAt: installer.updatedAt,
          }
        : { available: false }
    );
  }

  if (!installer) {
    return NextResponse.json(
      {
        error:
          'Windows installer not built yet. Run "npm run desktop:build" to generate it.',
      },
      { status: 404 }
    );
  }

  const nodeStream = fs.createReadStream(installer.fullPath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

  return new NextResponse(webStream, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${installer.filename}"`,
      "Content-Length": String(installer.sizeBytes),
      "Cache-Control": "no-store",
    },
  });
}
