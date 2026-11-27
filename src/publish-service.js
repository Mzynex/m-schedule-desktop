// One-form publishing: a single video + title + description sent to every ticked platform.
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { config } = require("./config");
const { getActiveAccount, hasSavedPlatformSession } = require("./account-manager");

const PLATFORMS = ["tiktok", "instagram", "youtube"];
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const MAX_BYTES = 4 * 1024 * 1024 * 1024;
const jobs = new Map();

function publishDir() {
  return path.resolve(config.dataRoot, "publish");
}

function loadUploader(platform) {
  if (platform === "tiktok") return require("./tiktok-uploader");
  if (platform === "instagram") return require("./instagram-uploader");
  return require("./youtube-uploader");
}

async function saveIncomingVideo(req) {
  const rawName = decodeURIComponent(String(req.headers["x-filename"] || "video.mp4"));
  const ext = path.extname(rawName).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    throw new Error("Please choose a video file (.mp4, .mov, .m4v or .webm).");
  }
  const stem = path.basename(rawName, ext).replace(/[^\w.-]+/g, "_").slice(0, 60) || "video";
  const fileId = `${Date.now()}-${crypto.randomBytes(3).toString("hex")}-${stem}${ext}`;
  await fsp.mkdir(publishDir(), { recursive: true });
  const dest = path.join(publishDir(), fileId);

  await new Promise((resolve, reject) => {
    let size = 0;
    const out = fs.createWriteStream(dest);
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        req.destroy(new Error("Video is too large (4 GB max)."));
      }
    });
    req.on("error", (error) => {
      out.destroy();
      reject(error);
    });
    out.on("error", reject);
    out.on("finish", resolve);
    req.pipe(out);
  });
  const { size } = await fsp.stat(dest);
  if (size === 0) {
    await fsp.rm(dest, { force: true });
    throw new Error("The video file was empty.");
  }
  return { fileId, name: rawName, size };
}

async function getConnections() {
  const account = await getActiveAccount();
  const out = {};
  for (const platform of PLATFORMS) {
    out[platform] = await hasSavedPlatformSession(platform, account.id).catch(() => false);
  }
  return out;
}

function startPublish({ fileId, title, description, platforms }) {
  const safeId = path.basename(String(fileId || ""));
  const videoPath = path.join(publishDir(), safeId);
  const chosen = PLATFORMS.filter((p) => Array.isArray(platforms) && platforms.includes(p));
  if (!safeId || !fs.existsSync(videoPath)) throw new Error("Choose a video first.");
  if (chosen.length === 0) throw new Error("Tick at least one platform.");

  const cleanTitle = String(title || "").trim();
  const cleanDescription = String(description || "").trim();
  const caption = [cleanTitle, cleanDescription].filter(Boolean).join("\n\n");

  const id = crypto.randomBytes(6).toString("hex");
  const job = {
    id,
    done: false,
    platforms: Object.fromEntries(chosen.map((p) => [p, { status: "waiting", error: null }])),
  };
  jobs.set(id, job);

  (async () => {
    const account = await getActiveAccount();
    await Promise.all(
      chosen.map(async (platform) => {
        const entry = job.platforms[platform];
        entry.status = "uploading";
        try {
          const result = await loadUploader(platform).uploadVideo({
            videoPath,
            caption,
            title: cleanTitle,
            description: cleanDescription,
            accountId: account.id,
          });
          if (result && result.ok) {
            entry.status = "done";
          } else {
            entry.status = "failed";
            entry.error = (result && result.error) || "Upload failed.";
            console.error(`[publish] ${platform} failed:`, entry.error);
          }
        } catch (error) {
          entry.status = "failed";
          entry.error = error && error.message ? error.message : String(error);
          console.error(`[publish] ${platform} failed:`, error && error.stack ? error.stack : error);
        }
      })
    );
    job.done = true;
    if (Object.values(job.platforms).every((p) => p.status === "done")) {
      fsp.rm(videoPath, { force: true }).catch(() => {});
    }
  })();

  return id;
}

function getJob(id) {
  return jobs.get(String(id)) || null;
}

module.exports = { saveIncomingVideo, getConnections, startPublish, getJob };
