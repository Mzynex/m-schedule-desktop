"use strict";

const { app, BrowserWindow, shell, dialog, Menu } = require("electron");
const path = require("path");
const fs = require("fs");
const net = require("net");
const http = require("http");
const { spawn, spawnSync } = require("child_process");

const APP_NAME = "M Schedule";
const appRoot = path.resolve(__dirname, "..");
const resourcesBin = app.isPackaged
  ? path.join(process.resourcesPath, "bin")
  : path.join(appRoot, "build", "bin");

let dataDir;
let browsersDir;
let serverProc = null;
let mainWindow = null;
let splash = null;
let quitting = false;
let serverPort = 0;
let shuttingDown = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

function setSplash(text) {
  if (splash && !splash.isDestroyed()) {
    splash.webContents
      .executeJavaScript(`window.setMsg(${JSON.stringify(text)})`)
      .catch(() => {});
  }
}

function createSplash() {
  splash = new BrowserWindow({
    width: 460,
    height: 340,
    frame: false,
    resizable: false,
    backgroundColor: "#000000",
    icon: path.join(appRoot, "build", "icon.ico"),
    show: false,
  });
  splash.loadFile(path.join(__dirname, "splash.html"));
  splash.once("ready-to-show", () => splash.show());
}

function prepareDataDir() {
  dataDir = path.join(app.getPath("userData"), "data");
  browsersDir = path.join(app.getPath("userData"), "browsers");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(browsersDir, { recursive: true });

  const envPath = path.join(dataDir, ".env");
  if (!fs.existsSync(envPath)) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(appRoot, ".env.example"), "utf8");
    } catch {}
    let tz = "UTC";
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {}
    text = text.replace(/^TZ=.*$/m, `TZ=${tz}`);
    fs.writeFileSync(envPath, text);
  }

  const adDir = path.join(dataDir, "autodownload");
  fs.mkdirSync(adDir, { recursive: true });
  const ytSrc = path.join(resourcesBin, "yt-dlp.exe");
  const ytDst = path.join(adDir, "yt-dlp.exe");
  if (fs.existsSync(ytSrc) && !fs.existsSync(ytDst)) {
    try {
      fs.copyFileSync(ytSrc, ytDst);
    } catch {}
  }
}

function chromiumInstalled() {
  try {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browsersDir;
    const { chromium } = require("playwright-core");
    return fs.existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

function childEnv(extra = {}) {
  const sep = process.platform === "win32" ? ";" : ":";
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    MSCHEDULE_DATA_DIR: dataDir,
    PLAYWRIGHT_BROWSERS_PATH: browsersDir,
    PATH: `${resourcesBin}${sep}${process.env.PATH || ""}`,
    ...extra,
  };
}

function installChromium() {
  return new Promise((resolve, reject) => {
    const cli = path.join(appRoot, "node_modules", "playwright-core", "cli.js");
    const child = spawn(process.execPath, [cli, "install", "chromium"], {
      env: childEnv(),
      windowsHide: true,
    });
    let tail = "";
    const onData = (buf) => {
      const text = buf.toString();
      tail = (tail + text).slice(-600);
      const pct = text.match(/(\d{1,3})%/g);
      if (pct) setSplash(`Downloading browser engine... ${pct[pct.length - 1]}`);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`Browser download failed (code ${code}).\n${tail}`))
    );
  });
}

function findFreePort(preferred) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      const srv = net.createServer();
      srv.once("error", () => (port === 0 ? resolve(preferred) : tryPort(0)));
      srv.once("listening", () => {
        const { port: bound } = srv.address();
        srv.close(() => resolve(bound));
      });
      srv.listen(port, "127.0.0.1");
    };
    tryPort(preferred);
  });
}

function waitForServer(port, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1500 }, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", retry);
      req.on("timeout", () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) reject(new Error("The dashboard did not start in time."));
      else setTimeout(attempt, 400);
    };
    attempt();
  });
}

async function startServer() {
  const port = await findFreePort(3000);
  serverProc = spawn(process.execPath, [path.join(appRoot, "src", "dashboard-server.js")], {
    cwd: dataDir,
    env: childEnv({
      DASHBOARD_HOST: "127.0.0.1",
      DASHBOARD_PORT: String(port),
      DASHBOARD_ALLOW_REMOTE: "false",
    }),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logFile = fs.createWriteStream(path.join(dataDir, "m-schedule.log"), { flags: "a" });
  serverProc.stdout.pipe(logFile);
  serverProc.stderr.pipe(logFile);
  serverProc.on("exit", (code) => {
    serverProc = null;
    if (!quitting) {
      dialog.showErrorBox(APP_NAME, `The background service stopped unexpectedly (code ${code}). The app will close.`);
      app.quit();
    }
  });
  await waitForServer(port);
  serverPort = port;
  return port;
}

function killServer() {
  if (!serverProc) return;
  const pid = serverProc.pid;
  serverProc = null;
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
    } else {
      process.kill(pid);
    }
  } catch {}
}

function createMainWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: "#000000",
    title: APP_NAME,
    icon: path.join(appRoot, "build", "icon.ico"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  mainWindow.loadURL(`http://127.0.0.1:${port}`);
  mainWindow.once("ready-to-show", () => {
    if (splash && !splash.isDestroyed()) splash.close();
    mainWindow.show();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.on("page-title-updated", (e) => e.preventDefault());
  mainWindow.on("closed", () => (mainWindow = null));
}

app.whenReady().then(async () => {
  try {
    app.setName(APP_NAME);
    createSplash();
    prepareDataDir();
    if (!chromiumInstalled()) {
      setSplash("First run: downloading browser engine (one time, ~150 MB)...");
      await installChromium();
    }
    setSplash("Starting M Schedule...");
    const port = await startServer();
    createMainWindow(port);
  } catch (error) {
    dialog.showErrorBox(APP_NAME, String(error && error.message ? error.message : error));
    quitting = true;
    killServer();
    app.quit();
  }
});

// Close any open login browsers politely so Chromium can flush cookies to disk
// (a forced kill can lose a fresh login).
function closeLoginBrowsers() {
  if (!serverPort) return Promise.resolve();
  const post = (platform) =>
    new Promise((resolve) => {
      const req = http.request(
        { host: "127.0.0.1", port: serverPort, path: `/api/${platform}/login/close`, method: "POST", timeout: 8000 },
        (res) => {
          res.resume();
          res.on("end", resolve);
        }
      );
      req.on("error", resolve);
      req.on("timeout", () => {
        req.destroy();
        resolve();
      });
      req.end();
    });
  return Promise.all(["tiktok", "instagram", "youtube"].map(post)).then(
    () => new Promise((r) => setTimeout(r, 1500))
  );
}

app.on("before-quit", (event) => {
  quitting = true;
  if (!shuttingDown) {
    shuttingDown = true;
    event.preventDefault();
    closeLoginBrowsers().finally(() => {
      killServer();
      app.quit();
    });
    return;
  }
  killServer();
});
app.on("window-all-closed", () => {
  if (!splash || splash.isDestroyed()) app.quit();
});
