import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const standaloneSrc = path.join(root, ".next", "standalone");
const staticSrc = path.join(root, ".next", "static");
const publicSrc = path.join(root, "public");
const skillsSrc = path.join(root, "skills");
const stageDir = path.join(root, "desktop-stage", "standalone");

if (!fs.existsSync(path.join(standaloneSrc, "server.js"))) {
  console.error('Missing .next/standalone/server.js. Run "npm run build" first.');
  process.exit(1);
}

console.log("[prepare-desktop] Cleaning desktop-stage...");
fs.rmSync(path.join(root, "desktop-stage"), { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });

console.log("[prepare-desktop] Copying Next.js standalone server...");
fs.cpSync(standaloneSrc, stageDir, {
  recursive: true,
  filter: (src) => {
    const base = path.basename(src);
    // Never leak personal secrets, local runtime DBs, or browser profiles into the installer
    if (
      base === ".env.local" ||
      base === "mcp.json" ||
      base.startsWith(".concierge-")
    ) {
      return false;
    }
    return true;
  },
});

if (fs.existsSync(staticSrc)) {
  console.log("[prepare-desktop] Copying .next/static...");
  fs.cpSync(staticSrc, path.join(stageDir, ".next", "static"), {
    recursive: true,
  });
}

if (fs.existsSync(publicSrc)) {
  console.log("[prepare-desktop] Copying public/...");
  fs.cpSync(publicSrc, path.join(stageDir, "public"), { recursive: true });
}

if (fs.existsSync(skillsSrc)) {
  console.log("[prepare-desktop] Copying default skills/...");
  fs.cpSync(skillsSrc, path.join(stageDir, "skills"), { recursive: true });
}

console.log("[prepare-desktop] Ready at desktop-stage/standalone");
