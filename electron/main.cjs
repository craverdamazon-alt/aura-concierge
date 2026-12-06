const { app, BrowserWindow, Menu, Tray, nativeImage, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PORT = Number(process.env.AURA_PORT || 3001);
const BASE_URL = `http://127.0.0.1:${PORT}`;

let mainWindow = null;
let tray = null;
let serverProc = null;
let isQuitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function resolveIconPath() {
  const candidates = [
    path.join(__dirname, "icon.ico"),
    path.join(__dirname, "icon.png"),
    path.join(process.resourcesPath || "", "icon.ico"),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function checkServerReady() {
  return new Promise((resolve) => {
    const req = http.get(`${BASE_URL}/api/status`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkServerReady()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function stopServer() {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill();
    } catch {
      // Ignore
    }
  }
  serverProc = null;
}

async function startStandaloneServer() {
  if (await checkServerReady()) {
    return;
  }

  const userData = app.getPath("userData");
  fs.mkdirSync(path.join(userData, ".concierge-data"), { recursive: true });
  fs.mkdirSync(path.join(userData, ".concierge-browser"), { recursive: true });
  fs.mkdirSync(path.join(userData, "artcraft-projects"), { recursive: true });

  const standaloneRoot = app.isPackaged
    ? path.join(process.resourcesPath, "standalone")
    : path.join(__dirname, "..", ".next", "standalone");

  const serverEntry = path.join(standaloneRoot, "server.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `Aura standalone server not found at ${serverEntry}. Run "npm run build" first.`
    );
  }

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(PORT),
    AURA_DESKTOP_APP: "1",
    AURA_USER_DATA_DIR: userData,
    CONCIERGE_DB_PATH: path.join(userData, ".concierge-data", "concierge.db"),
    CONCIERGE_BROWSER_PROFILE_DIR: path.join(userData, ".concierge-browser"),
    CONCIERGE_ARTCRAFT_WORKSPACE: path.join(userData, "artcraft-projects"),
  };

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: standaloneRoot,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const logPath = path.join(userData, ".concierge-data", "desktop-server.log");
  const logStream = fs.createWriteStream(logPath, { flags: "a" });
  serverProc.stdout?.pipe(logStream);
  serverProc.stderr?.pipe(logStream);

  serverProc.on("exit", () => {
    serverProc = null;
  });

  const ready = await waitForServer(35000);
  if (!ready) {
    throw new Error(
      `Aura local server did not start within 35s. Check logs at ${logPath}`
    );
  }
}

function createWindow() {
  const iconPath = resolveIconPath();
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: "Aura — Personal AI Concierge",
    backgroundColor: "#090b10",
    icon: iconPath || undefined,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(BASE_URL)) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#090b10;color:#e2e8f0;font-family:system-ui,sans-serif;flex-direction:column;gap:12px;"><div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;">Aura</div><div style="font-size:13px;color:#94a3b8;">Starting your local AI concierge engine...</div></body></html>`)
  );
}

function createTray() {
  const iconPath = resolveIconPath();
  const img = iconPath
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(img);
  tray.setToolTip("Aura — Personal AI Concierge");

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Open Aura",
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: "Open in Default Browser",
      click: () => shell.openExternal(BASE_URL),
    },
    { type: "separator" },
    {
      label: "Restart Aura Engine",
      click: async () => {
        stopServer();
        try {
          await startStandaloneServer();
          mainWindow?.loadURL(BASE_URL);
        } catch (err) {
          console.error(err);
        }
      },
    },
    { type: "separator" },
    {
      label: "Quit Aura",
      click: () => {
        isQuitting = true;
        stopServer();
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on("double-click", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  createWindow();
  createTray();

  try {
    await startStandaloneServer();
    if (mainWindow) {
      await mainWindow.loadURL(BASE_URL);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    mainWindow?.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#090b10;color:#fda4af;font-family:system-ui,sans-serif;padding:32px;text-align:center;"><div><h2>Aura failed to start</h2><p style="color:#cbd5e1;font-size:13px;max-width:520px;">${msg.replace(/</g, "&lt;")}</p></div></body></html>`)
    );
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  stopServer();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && !tray) {
    app.quit();
  }
});
