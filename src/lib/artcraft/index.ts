import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { readConfigEnv } from "@/lib/config";

const execFileAsync = promisify(execFile);

export type ArtCraftCategory =
  | "office"
  | "design"
  | "media"
  | "3d_cad"
  | "comms"
  | "meta";

export interface ArtCraftAppInfo {
  id: string;
  name: string;
  category: ArtCraftCategory;
  role: string;
  formats: string[];
  cliPath: string | null;
  guiPath: string | null;
  installed: boolean;
}

interface CatalogDef {
  id: string;
  name: string;
  category: ArtCraftCategory;
  role: string;
  formats: string[];
  folders: string[];
  cliExe: string;
  guiExe: string;
}

const ARTCRAFT_CATALOG: CatalogDef[] = [
  {
    id: "wordcraft",
    name: "WordCraft",
    category: "office",
    role: "Word processor — create, edit, inspect, render, and convert documents (DOCX, PDF, MD, HTML, RTF)",
    formats: [".docx", ".pdf", ".md", ".html", ".odt", ".rtf", ".txt"],
    folders: ["C:\\Program Files\\WordCraft", "C:\\Program Files\\ArtCraft\\WordCraft"],
    cliExe: "wordcraft-cli.exe",
    guiExe: "wordcraft.exe",
  },
  {
    id: "gridcraft",
    name: "GridCraft",
    category: "office",
    role: "Spreadsheets — budgets, financial models, tables, formulas, CSV/XLSX data processing",
    formats: [".xlsx", ".csv", ".gcraft"],
    folders: ["C:\\Program Files\\GridCraft", "C:\\Program Files\\ArtCraft\\GridCraft"],
    cliExe: "gridcraft-cli.exe",
    guiExe: "gridcraft.exe",
  },
  {
    id: "deckcraft",
    name: "DeckCraft",
    category: "office",
    role: "Presentations — build pitch decks, add slides, render slide PNGs, convert to PPTX/PDF",
    formats: [".deckcraft", ".pptx", ".pdf", ".png"],
    folders: ["C:\\Program Files\\ArtCraft\\DeckCraft", "C:\\Program Files\\DeckCraft"],
    cliExe: "deckcraft-cli.exe",
    guiExe: "deckcraft.exe",
  },
  {
    id: "pdfcraft",
    name: "PdfCraft",
    category: "office",
    role: "PDF workbench — combine, split, extract, OCR, optimize, audit redactions, render PDF pages",
    formats: [".pdf", ".png", ".jpg"],
    folders: ["C:\\Program Files\\PdfCraft", "C:\\Program Files\\ArtCraft\\PdfCraft"],
    cliExe: "pdfcraft-cli.exe",
    guiExe: "pdfcraft.exe",
  },
  {
    id: "mailcraft",
    name: "MailCraft",
    category: "comms",
    role: "Local-first email, calendar & contacts — inspect mailboxes, search threads, import/export EML/MBOX/ICS/VCF",
    formats: [".eml", ".mbox", ".ics", ".vcf"],
    folders: ["C:\\Program Files\\MailCraft", "C:\\Program Files\\ArtCraft\\MailCraft"],
    cliExe: "mailcraft-cli.exe",
    guiExe: "mailcraft.exe",
  },
  {
    id: "photocraft",
    name: "PhotoCraft",
    category: "design",
    role: "Raster image editor (Photoshop alternative) — convert, batch process, layers, PSD/PNG/JPG/WebP/EXR",
    formats: [".pcraft", ".psd", ".png", ".jpg", ".webp", ".tif"],
    folders: ["C:\\Program Files\\PhotoCraft", "C:\\Program Files\\ArtCraft\\PhotoCraft"],
    cliExe: "photocraft-cli.exe",
    guiExe: "photocraft.exe",
  },
  {
    id: "vectorcraft",
    name: "VectorCraft",
    category: "design",
    role: "Vector illustration (Illustrator alternative) — logos, icons, SVG graphics, print vector artwork",
    formats: [".svg", ".pdf", ".png"],
    folders: ["C:\\Program Files\\VectorCraft", "C:\\Program Files\\ArtCraft\\VectorCraft"],
    cliExe: "vectorcraft-cli.exe",
    guiExe: "vectorcraft.exe",
  },
  {
    id: "designcraft",
    name: "DesignCraft",
    category: "design",
    role: "Desktop publishing & layout (InDesign alternative) — brochures, magazines, books, multi-page print PDFs",
    formats: [".dcraft", ".pdf"],
    folders: ["C:\\Program Files\\DesignCraft", "C:\\Program Files\\ArtCraft\\DesignCraft"],
    cliExe: "designcraft-cli.exe",
    guiExe: "designcraft.exe",
  },
  {
    id: "figcraft",
    name: "FigCraft",
    category: "design",
    role: "UI/UX interface design & wireframing (Figma alternative) — app mockups, web screens, design systems",
    formats: [".fcraft", ".svg", ".png"],
    folders: ["C:\\Program Files\\FigCraft", "C:\\Program Files\\ArtCraft\\FigCraft"],
    cliExe: "figcraft-cli.exe",
    guiExe: "figcraft.exe",
  },
  {
    id: "lightcraft",
    name: "LightCraft",
    category: "design",
    role: "Photography RAW editing, color grading & batch photo catalog management (Lightroom alternative)",
    formats: [".raw", ".dng", ".jpg", ".png"],
    folders: ["C:\\Program Files\\LightCraft", "C:\\Program Files\\ArtCraft\\LightCraft"],
    cliExe: "lightcraft-cli.exe",
    guiExe: "lightcraft.exe",
  },
  {
    id: "filmcraft",
    name: "FilmCraft",
    category: "media",
    role: "Non-linear video editing (Premiere alternative) — timelines, cuts, renders, exports",
    formats: [".mp4", ".mov", ".webm"],
    folders: ["C:\\Program Files\\FilmCraft", "C:\\Program Files\\ArtCraft\\FilmCraft"],
    cliExe: "filmcraft-cli.exe",
    guiExe: "filmcraft.exe",
  },
  {
    id: "effectcraft",
    name: "EffectCraft",
    category: "media",
    role: "Motion graphics, VFX & compositing (After Effects alternative) — animated titles, intros, visual effects",
    formats: [".mp4", ".mov", ".png"],
    folders: ["C:\\Program Files\\EffectCraft", "C:\\Program Files\\ArtCraft\\EffectCraft"],
    cliExe: "effectcraft-cli.exe",
    guiExe: "effectcraft.exe",
  },
  {
    id: "anicraft",
    name: "AniCraft",
    category: "media",
    role: "2D/frame animation studio — character animation, storyboards, animated loops",
    formats: [".mp4", ".gif", ".png"],
    folders: ["C:\\Program Files\\ArtCraft\\AniCraft", "C:\\Program Files\\AniCraft"],
    cliExe: "anicraft-cli.exe",
    guiExe: "anicraft.exe",
  },
  {
    id: "soundcraft",
    name: "SoundCraft",
    category: "media",
    role: "Audio DAW & mastering (Pro Tools alternative) — podcasts, soundtracks, voice cleanup, mixing",
    formats: [".wav", ".mp3", ".flac", ".ogg"],
    folders: ["C:\\Program Files\\SoundCraft", "C:\\Program Files\\ArtCraft\\SoundCraft"],
    cliExe: "soundcraft-cli.exe",
    guiExe: "soundcraft.exe",
  },
  {
    id: "cadcraft",
    name: "CADCraft",
    category: "3d_cad",
    role: "2D/3D technical drafting & CAD drawings (AutoCAD alternative) — blueprints, floorplans, schematics",
    formats: [".dxf", ".svg", ".pdf"],
    folders: ["C:\\Program Files\\CADCraft", "C:\\Program Files\\ArtCraft\\CADCraft"],
    cliExe: "cadcraft-cli.exe",
    guiExe: "cadcraft.exe",
  },
  {
    id: "solidcraft",
    name: "SolidCraft",
    category: "3d_cad",
    role: "Parametric 3D solid modeling & engineering parts — STL/STEP 3D printing & mechanical design",
    formats: [".step", ".stl", ".obj"],
    folders: ["C:\\Program Files\\SolidCraft", "C:\\Program Files\\ArtCraft\\SolidCraft"],
    cliExe: "solidcraft-cli.exe",
    guiExe: "solidcraft.exe",
  },
  {
    id: "materialcraft",
    name: "MaterialCraft",
    category: "3d_cad",
    role: "PBR material & shader authoring for 3D scenes and product renders",
    formats: [".png", ".exr"],
    folders: ["C:\\Program Files\\MaterialCraft", "C:\\Program Files\\ArtCraft\\MaterialCraft"],
    cliExe: "materialcraft-cli.exe",
    guiExe: "materialcraft.exe",
  },
  {
    id: "texturecraft",
    name: "TextureCraft",
    category: "3d_cad",
    role: "Procedural textures & surface painting for 3D assets and graphics",
    formats: [".png", ".tif", ".exr"],
    folders: ["C:\\Program Files\\TextureCraft", "C:\\Program Files\\ArtCraft\\TextureCraft"],
    cliExe: "texturecraft-cli.exe",
    guiExe: "texturecraft.exe",
  },
  {
    id: "craft-anything",
    name: "Craft Anything",
    category: "meta",
    role: "Cross-suite multi-app creative hub & generator",
    formats: ["*"],
    folders: ["C:\\Program Files\\Craft Anything", "C:\\Program Files\\ArtCraft\\Craft Anything"],
    cliExe: "craft-anything-cli.exe",
    guiExe: "craft-anything.exe",
  },
];

export function resolveArtCraftWorkspace(): string {
  const configured =
    readConfigEnv("CONCIERGE_ARTCRAFT_WORKSPACE") || "artcraft-projects";
  const resolved = path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

/**
 * Ensures any relative or absolute path stays strictly inside the sandboxed
 * ArtCraft workspace directory (blocks path traversal like `../../Windows`).
 */
export function resolveSafeWorkspacePath(relativeOrAbs: string): string {
  const root = resolveArtCraftWorkspace();
  const normalizedRoot = path.resolve(root);
  const candidate = path.isAbsolute(relativeOrAbs)
    ? path.resolve(relativeOrAbs)
    : path.resolve(normalizedRoot, relativeOrAbs);

  const rel = path.relative(normalizedRoot, candidate);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      `Security block: path "${relativeOrAbs}" escapes the ArtCraft workspace (${normalizedRoot}).`
    );
  }
  return candidate;
}

export function discoverArtCraftApps(): ArtCraftAppInfo[] {
  return ARTCRAFT_CATALOG.map((def) => {
    let cliPath: string | null = null;
    let guiPath: string | null = null;

    for (const folder of def.folders) {
      const candidateCli = path.join(folder, def.cliExe);
      const candidateGui = path.join(folder, def.guiExe);
      if (!cliPath && fs.existsSync(candidateCli)) cliPath = candidateCli;
      if (!guiPath && fs.existsSync(candidateGui)) guiPath = candidateGui;
    }

    return {
      id: def.id,
      name: def.name,
      category: def.category,
      role: def.role,
      formats: def.formats,
      cliPath,
      guiPath,
      installed: Boolean(cliPath || guiPath),
    };
  });
}

export function getArtCraftApp(appId: string): ArtCraftAppInfo | null {
  const normalized = appId.trim().toLowerCase().replace(/\s+/g, "-");
  return (
    discoverArtCraftApps().find(
      (a) => a.id === normalized || a.name.toLowerCase() === appId.trim().toLowerCase()
    ) ?? null
  );
}

export interface WorkspaceEntry {
  relativePath: string;
  isDir: boolean;
  sizeBytes: number;
  modifiedAt: string;
}

export function listWorkspaceFiles(subDir = "", maxEntries = 120): WorkspaceEntry[] {
  const root = resolveArtCraftWorkspace();
  const startDir = subDir ? resolveSafeWorkspacePath(subDir) : root;
  if (!fs.existsSync(startDir)) return [];

  const results: WorkspaceEntry[] = [];

  function walk(dir: string, depth: number) {
    if (results.length >= maxEntries || depth > 3) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (results.length >= maxEntries) break;
      const full = path.join(dir, item.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      try {
        const st = fs.statSync(full);
        results.push({
          relativePath: rel,
          isDir: item.isDirectory(),
          sizeBytes: item.isDirectory() ? 0 : st.size,
          modifiedAt: st.mtime.toISOString(),
        });
        if (item.isDirectory()) {
          walk(full, depth + 1);
        }
      } catch {
        // ignore unreadable entries
      }
    }
  }

  walk(startDir, 0);
  return results;
}

export function writeWorkspaceTextFile(
  relativePath: string,
  content: string
): { fullPath: string; relativePath: string; bytes: number } {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
  const root = resolveArtCraftWorkspace();
  return {
    fullPath,
    relativePath: path.relative(root, fullPath).replace(/\\/g, "/"),
    bytes: Buffer.byteLength(content, "utf8"),
  };
}

export function readWorkspaceTextFile(
  relativePath: string,
  maxChars = 12000
): { relativePath: string; content: string; truncated: boolean } {
  const fullPath = resolveSafeWorkspacePath(relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`File not found in ArtCraft workspace: ${relativePath}`);
  }
  const raw = fs.readFileSync(fullPath, "utf8");
  const root = resolveArtCraftWorkspace();
  return {
    relativePath: path.relative(root, fullPath).replace(/\\/g, "/"),
    content: raw.slice(0, maxChars),
    truncated: raw.length > maxChars,
  };
}

const READ_ONLY_SUBCOMMANDS = new Set([
  "--help",
  "-h",
  "help",
  "--version",
  "-v",
  "version",
  "info",
  "text",
  "inspect",
  "list",
  "folders",
  "show",
  "commands",
  "describe",
  "tools",
  "audit",
  "check",
  "links",
]);

export function isReadOnlyArtCraftArgs(args: string[]): boolean {
  if (args.length === 0) return true;
  const first = args[0].toLowerCase();
  if (READ_ONLY_SUBCOMMANDS.has(first)) return true;
  if (args.some((a) => a === "--help" || a === "-h")) return true;
  return false;
}

/**
 * Executes an installed ArtCraft `*-cli.exe` directly via execFile (no shell injection),
 * with cwd confined to the ArtCraft workspace.
 */
export async function runArtCraftCli(params: {
  appId: string;
  args: string[];
  workingSubDir?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  cwd: string;
  cliPath: string;
}> {
  const app = getArtCraftApp(params.appId);
  if (!app || !app.cliPath) {
    throw new Error(
      `ArtCraft CLI not found for "${params.appId}". Run artcraft_list_apps to see installed apps.`
    );
  }

  // Block obvious traversal arguments attempting to escape workspace
  for (const arg of params.args) {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(arg)) {
      throw new Error(
        `Security block: parent directory traversal ("..") is not permitted in ArtCraft CLI arguments.`
      );
    }
  }

  const cwd = params.workingSubDir
    ? resolveSafeWorkspacePath(params.workingSubDir)
    : resolveArtCraftWorkspace();
  fs.mkdirSync(cwd, { recursive: true });

  try {
    const { stdout, stderr } = await execFileAsync(app.cliPath, params.args, {
      cwd,
      timeout: Math.min(Math.max(params.timeoutMs ?? 60_000, 3_000), 120_000),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return {
      ok: true,
      exitCode: 0,
      stdout: String(stdout || "").slice(0, 12000),
      stderr: String(stderr || "").slice(0, 4000),
      cwd,
      cliPath: app.cliPath,
    };
  } catch (err) {
    const e = err as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    return {
      ok: false,
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: String(e.stdout || "").slice(0, 12000),
      stderr: String(e.stderr || e.message || String(err)).slice(0, 4000),
      cwd,
      cliPath: app.cliPath,
    };
  }
}

/**
 * Launches a native ArtCraft GUI application on the PC desktop (e.g. for RustDesk review).
 */
export function launchArtCraftGui(params: {
  appId: string;
  fileRelativePath?: string;
}): { launched: boolean; guiPath: string; openedFile: string | null } {
  const app = getArtCraftApp(params.appId);
  if (!app || !app.guiPath) {
    throw new Error(`ArtCraft GUI executable not found for "${params.appId}".`);
  }

  const args: string[] = [];
  let openedFile: string | null = null;
  if (params.fileRelativePath?.trim()) {
    openedFile = resolveSafeWorkspacePath(params.fileRelativePath.trim());
    args.push(openedFile);
  }

  const child = spawn(app.guiPath, args, {
    cwd: resolveArtCraftWorkspace(),
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  return { launched: true, guiPath: app.guiPath, openedFile };
}
