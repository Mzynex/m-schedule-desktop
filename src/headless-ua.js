// Hidden (headless) Chromium announces itself as "HeadlessChrome". Use a normal Chrome UA
// with the same major version as the bundled browser so uploads look like regular browsing.
const fs = require("fs");
const path = require("path");

function headlessUserAgent() {
  let major = "131";
  try {
    const pkg = require.resolve("playwright-core/package.json");
    const info = JSON.parse(fs.readFileSync(path.join(path.dirname(pkg), "browsers.json"), "utf8"));
    const chromiumInfo = info.browsers.find((b) => b.name === "chromium");
    major = String(chromiumInfo.browserVersion).split(".")[0];
  } catch {
    // fall back to default
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

module.exports = { headlessUserAgent };
