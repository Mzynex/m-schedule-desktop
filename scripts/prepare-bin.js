// Collects the Windows helper binaries (ffmpeg, ffprobe, yt-dlp) into build/bin
// so electron-builder can bundle them. Run on a Windows machine (GitHub Actions does this).
const fs = require("fs");
const path = require("path");

const outDir = path.resolve(__dirname, "..", "build", "bin");
fs.mkdirSync(outDir, { recursive: true });

async function download(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

(async () => {
  fs.copyFileSync(require("ffmpeg-static"), path.join(outDir, "ffmpeg.exe"));
  fs.copyFileSync(require("ffprobe-static").path, path.join(outDir, "ffprobe.exe"));
  await download(
    "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
    path.join(outDir, "yt-dlp.exe")
  );
  console.log("Prepared:", fs.readdirSync(outDir).join(", "));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
