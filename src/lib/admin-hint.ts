// A per-device hint that this Telegram user has been confirmed as an admin by
// the server (on /admin). It only decides whether the footer shows a shortcut
// to /admin: access itself is always checked on the server.

const KEY = "vhc:admin-seen";

export function rememberAdmin(admin: boolean): void {
  try {
    if (admin) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the footer simply shows no shortcut.
  }
}

export function seenAsAdmin(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
