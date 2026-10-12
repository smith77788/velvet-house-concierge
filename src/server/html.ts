/** Escape text for Telegram HTML parse mode (&, <, >). Dependency-free leaf. */
export function escapeHtml(s = ""): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
