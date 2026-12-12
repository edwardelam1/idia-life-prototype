import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { alexaDeepLink, completeAlexaLinking, parseAlexaCallback } from "@/lib/alexaLinking";

/**
 * Amazon returns here after the person approves linking.
 * Signed in (web, or the app's own view): finish linking and go back to the app.
 * Not signed in (the sign-in ran in a system browser): hand the result to the app.
 */
const AlexaCallback = () => {
  const navigate = useNavigate();
  const [appLink, setAppLink] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const detail = { ...parseAlexaCallback(window.location.search), source: "web_route" };

    (async () => {
      console.log("[ALEXA_CALLBACK_PAGE][BEGIN: Route]");
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;

      if (!data?.session) {
        // Hand Amazon's exact answer back to the app, untouched.
        const link = window.location.search ? `idialife://alexa-callback${window.location.search}` : alexaDeepLink(detail);
        console.log("[ALEXA_CALLBACK_PAGE][END: Route] no session here - handing back to the app");
        setAppLink(link);
        window.location.href = link;
        return;
      }

      const result = await completeAlexaLinking(detail);
      if (cancelled) return;
      console.log(`[ALEXA_CALLBACK_PAGE][END: Route] linked=${result.ok}`);
      const params = new URLSearchParams({ alexa: result.ok ? "success" : "error" });
      if (!result.ok && result.reason) params.set("reason", result.reason);
      navigate(`/?${params}`, { replace: true });
    })();

    return () => { cancelled = true; };
  }, [navigate]);

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      <div className="w-8 h-8 border-2 border-muted border-t-primary rounded-full animate-spin" aria-hidden="true" />
      <h1 className="text-lg font-semibold text-foreground">Finishing your Alexa connection…</h1>
      {appLink && (
        <a href={appLink} className="text-sm font-medium text-primary underline underline-offset-4">
          Return to Life by IDIA
        </a>
      )}
    </main>
  );
};

export default AlexaCallback;
