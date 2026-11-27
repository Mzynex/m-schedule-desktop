// Watches a login browser. As soon as the platform's sign-in cookie appears, the account
// is marked as connected and the login browser is closed (which saves the session).
const { markPlatformConnected } = require("./account-manager");

const AUTH_COOKIES = {
  tiktok: ["sessionid", "sessionid_ss", "sid_tt"],
  instagram: ["sessionid"],
  youtube: ["SAPISID", "__Secure-3PAPISID", "__Secure-3PSID"],
};

function watchForLogin({ context, platform, accountId, onConnected }) {
  const names = new Set(AUTH_COOKIES[platform] || []);
  let stopped = false;
  let seen = 0;

  context.on("close", () => {
    stopped = true;
  });

  const tick = async () => {
    if (stopped) return;
    try {
      const cookies = await context.cookies();
      const found = cookies.some((c) => names.has(c.name) && c.value && c.value.length > 8);
      seen = found ? seen + 1 : 0;
      // Require the cookie on 2 checks in a row, then give the page a few seconds to settle.
      if (seen >= 2) {
        stopped = true;
        await markPlatformConnected(platform, accountId);
        setTimeout(() => {
          Promise.resolve(onConnected()).catch(() => {});
        }, 4000);
        return;
      }
    } catch {
      // context may be closing
    }
    setTimeout(tick, 2000);
  };
  setTimeout(tick, 4000);
}

module.exports = { watchForLogin };
