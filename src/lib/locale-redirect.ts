import { DEFAULT_LOCALE, LOCALES } from "./site";

/**
 * Crawlers and audit tools. They must see the language of the URL they asked
 * for: a crawler rendering a bare (Russian) URL with an English browser
 * language would otherwise index English copy under the Russian address.
 * Same pattern as the launch intro (src/lib/intro-splash.ts).
 */
export const AUTOMATED_AGENT_RE = /bot|crawl|spider|slurp|lighthouse|headless/i;

export function isAutomatedAgent(
  userAgent: string = typeof navigator !== "undefined" ? navigator.userAgent : "",
): boolean {
  return AUTOMATED_AGENT_RE.test(userAgent);
}

/**
 * Inline <head> script: a visitor on a bare URL whose saved or browser
 * language is not Russian is sent to `?lang=xx` before anything paints, so
 * the server renders their language straight away instead of showing the
 * Russian page and switching after hydration.
 *
 * It mirrors detectLocale() (src/lib/i18n.ts) minus the Telegram language:
 * inside Telegram the launch params are not readable yet, so the Mini App
 * keeps the client-side switch in I18nProvider. `location.replace` keeps the
 * hash and leaves no extra history entry, and the new URL carries `lang`, so
 * it can never loop.
 */
export function localeRedirectScript(storageKey: string): string {
  const enabled = JSON.stringify(LOCALES.map((l) => l.code));
  return `(function(){try{var w=window,l=location,n=navigator,u=new URL(l.href);if(u.searchParams.has("lang"))return;if(w.parent!==w||w.TelegramWebviewProxy||/tgWebApp/.test(l.hash+l.search))return;try{if(sessionStorage.getItem("__telegram__initParams"))return}catch(e){}if(${AUTOMATED_AGENT_RE}.test(n.userAgent))return;var a=${enabled},s=null;try{s=localStorage.getItem(${JSON.stringify(storageKey)})}catch(e){}var c=a.indexOf(s)>=0?s:(n.language||"").slice(0,2).toLowerCase();if(a.indexOf(c)<0||c===${JSON.stringify(DEFAULT_LOCALE)})return;u.searchParams.set("lang",c);l.replace(u.href)}catch(e){}})()`;
}
