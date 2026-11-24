import { useEffect, useSyncExternalStore } from "react";
import { notify } from "@/lib/notify";
import { consumePendingWelcome, getPendingWelcome, subscribePendingWelcome } from "@/lib/pendingWelcome";

/** Called only by the mounted app, below identity and consent gates. */
export function usePendingWelcome(userId: string | undefined, appReady: boolean) {
  const pending = useSyncExternalStore(subscribePendingWelcome, getPendingWelcome, () => null);

  useEffect(() => {
    if (!appReady || !userId || pending !== userId) return;
    let frame: number | undefined;
    const showWhenVisible = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (document.visibilityState !== "visible") return;
      frame = requestAnimationFrame(() => {
        if (document.visibilityState !== "visible") return;
        if (consumePendingWelcome(userId, appReady)) {
          notify.success("Welcome back!", { description: "You've been signed in successfully." });
        }
      });
    };
    showWhenVisible();
    document.addEventListener("visibilitychange", showWhenVisible);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", showWhenVisible);
    };
  }, [pending, userId, appReady]);
}