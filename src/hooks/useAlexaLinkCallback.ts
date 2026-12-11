import { useEffect, useRef } from "react";
import {
  ALEXA_CALLBACK_EVENT, ALEXA_RETURNED_EVENT, completeAlexaLinking, takePendingAlexaCallback,
  type AlexaCallbackDetail, type AlexaLinkResult,
} from "@/lib/alexaLinking";

/**
 * Finishes Alexa linking when the iOS shell or the Android deep link reports
 * the return (`alexa:oauth-callback`), including one parked before mount.
 */
export function useAlexaLinkCallback(onResult: (result: AlexaLinkResult) => void) {
  const onResultRef = useRef(onResult);
  useEffect(() => { onResultRef.current = onResult; }, [onResult]);

  useEffect(() => {
    const finish = async (detail: AlexaCallbackDetail | null | undefined) => {
      if (!detail) return;
      takePendingAlexaCallback();
      const result = await completeAlexaLinking(detail);
      window.dispatchEvent(new CustomEvent(ALEXA_RETURNED_EVENT, { detail: result }));
      onResultRef.current(result);
    };

    const onCallback = (event: Event) => finish((event as CustomEvent<AlexaCallbackDetail>).detail);
    window.addEventListener(ALEXA_CALLBACK_EVENT, onCallback);
    finish(takePendingAlexaCallback());
    return () => window.removeEventListener(ALEXA_CALLBACK_EVENT, onCallback);
  }, []);
}
