import { useCanGoBack, useRouter } from "@tanstack/react-router";
import { useBackButton } from "./telegram";

/**
 * Telegram's BackButton for a screen: it returns the guest to the screen they
 * actually came from (a history step keeps that screen's scroll and filters).
 * Only when the screen opened the app — a shared link, a bot button — is there
 * nothing to step back to, and `fallback` takes them to the screen's parent.
 */
export function useAppBack(fallback: () => void, active = true) {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  useBackButton(() => {
    if (canGoBack) router.history.back();
    else fallback();
  }, active);
}
