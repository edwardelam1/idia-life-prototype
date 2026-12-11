// Pure parsing of the Alexa link return (no app imports, so it is testable on its own).
export interface AlexaCallbackDetail {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
  source?: string;
}

export function parseAlexaCallback(query: string): AlexaCallbackDetail {
  const start = query.indexOf("?");
  const params = new URLSearchParams(start >= 0 ? query.slice(start + 1) : query);
  return {
    code: params.get("code") ?? "",
    state: params.get("state") ?? "",
    error: params.get("error") ?? "",
    errorDescription: params.get("error_description") ?? "",
  };
}

/** The app link the iOS and Android shells listen for when the sign-in ran in a system browser. */
export function alexaDeepLink(detail: AlexaCallbackDetail): string {
  const params = new URLSearchParams();
  if (detail.code) params.set("code", detail.code);
  if (detail.state) params.set("state", detail.state);
  if (detail.error) params.set("error", detail.error);
  if (detail.errorDescription) params.set("error_description", detail.errorDescription);
  return `idialife://alexa-callback?${params}`;
}

