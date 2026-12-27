export type ConnectorSiteField = "baseUrl" | "host";

export function connectorSiteField(id: string): ConnectorSiteField | undefined {
  if (id === "gitlab") return "baseUrl";
  if (id === "meegle") return "host";
  return undefined;
}

export function normalizeGitLabBaseUrl(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return undefined;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return undefined;
  if (url.username || url.password || url.search || url.hash) return undefined;
  const path = url.pathname.replace(/\/+$/g, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function normalizeMeegleHost(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return undefined;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return undefined;
  if (url.username || url.password || url.search || url.hash) return undefined;
  if (url.pathname !== "/" && url.pathname !== "") return undefined;
  return url.host;
}

export function gitLabHostname(baseUrl: string): string {
  const normalized = normalizeGitLabBaseUrl(baseUrl);
  if (!normalized) return "";
  try {
    return new URL(normalized).host;
  } catch {
    return "";
  }
}
