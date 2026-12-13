import type {
  WrxDiscoveryMetadata,
  WrxDiscoveryMode,
  WrxLinkRelation,
  WrxLogEntry,
  WrxTraceStep,
} from '../types';

type WrxLinkRelationObservation = {
  anchor?: string;
  rel: string;
  href: string;
  title?: string;
  options?: Array<{ name: string; value?: string }>;
  origin?: {
    type?: string;
    sourceUri?: string;
  };
};

type WrxExtractedRdf = {
  uri?: string;
  content: string;
  format?: string;
  mime?: string;
  source?: string;
  url?: string;
  provenance?: string;
  linkRelations?: WrxLinkRelationObservation[];
};

type WrxOverview = {
  found: WrxExtractedRdf[];
  notFound: string[];
  trace: WrxTraceStep[];
  provenance?: string;
  linkRelations?: WrxLinkRelationObservation[];
};

type WrxModule = {
  extractRDF?: (url: string, options?: { timeout?: number; userAgent?: string }) => Promise<unknown>;
  extractAllRDF?: (
    url: string,
    options?: { all?: boolean; timeout?: number; userAgent?: string },
  ) => Promise<WrxOverview>;
  addLogListener?: (cb: (event: WrxLogEntry) => void) => void;
  removeLogListener?: (cb: (event: WrxLogEntry) => void) => void;
  deriveConceptualUri?: (uri: string) => string;
  parseHtmlDiscovery?: (
    html: string,
    baseUri: string,
  ) => {
    links: Array<{ rel: string[]; href: string; type?: string; profile?: string; title?: string }>;
    embeddedRdf: Array<{ content: string; mime: string; format: string }>;
    selfConceptualUri: string | null;
  };
  parseRfc8288LinkHeader?: (
    header: string,
    baseUri: string,
  ) => Array<{ rel: string[]; href: string; type?: string; title?: string; anchor?: string }>;
};

export type WrxFetchHit = {
  content: string;
  url: string;
  contentType: string | null;
  format?: string;
  source?: string;
};

export type WrxFetchOptions = {
  mode?: WrxDiscoveryMode;
  corsProxy?: string;
  timeout?: number;
};

export type WrxFetchResult = {
  hits: WrxFetchHit[];
  discovery: WrxDiscoveryMetadata;
};

const RDF_ACCEPT =
  'text/turtle,application/n-triples,application/n-quads,application/rdf+xml,application/ld+json,text/html';
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

let wrxModulePromise: Promise<WrxModule | null> | null = null;

function getOptionalExport<K extends keyof WrxModule>(
  mod: WrxModule | null,
  key: K,
): WrxModule[K] | undefined {
  if (!mod) {
    return undefined;
  }
  try {
    const desc = Object.getOwnPropertyDescriptor(mod, key);
    if (desc && desc.value !== undefined) {
      return desc.value as WrxModule[K];
    }
    if (key in mod) {
      return mod[key];
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getRuntimeLabel(): string {
  return typeof window === 'undefined' ? 'server' : 'client';
}

async function getWrxModule(): Promise<WrxModule | null> {
  if (!wrxModulePromise) {
    wrxModulePromise = import('wrx')
      .then((module) => module as unknown as WrxModule)
      .catch((error) => {
        console.warn(
          `[source-rdf][${getRuntimeLabel()}] wrx module could not be loaded; using direct fetch fallback.`,
          error,
        );
        return null;
      });
  }

  return wrxModulePromise;
}

export function resolveBrowserUrl(sourceUrl: string): string {
  if (typeof window === 'undefined' || !window.location?.href) {
    return sourceUrl;
  }
  try {
    return new URL(sourceUrl, window.location.href).toString();
  } catch {
    return sourceUrl;
  }
}

export function applyCorsProxy(targetUrl: string, corsProxy?: string): string {
  const proxy = corsProxy?.trim();
  if (!proxy) {
    return targetUrl;
  }
  if (!/^https?:\/\//i.test(targetUrl)) {
    return targetUrl;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.origin === window.location.origin) {
        return targetUrl;
      }
    } catch {
      return targetUrl;
    }
  }

  if (proxy.includes('{url}')) {
    return proxy.replace('{url}', encodeURIComponent(targetUrl));
  }
  return `${proxy}${encodeURIComponent(targetUrl)}`;
}

function hasSameOrigin(targetUrl: string, referenceUrl: string): boolean {
  try {
    return new URL(targetUrl).origin === new URL(referenceUrl).origin;
  } catch {
    return false;
  }
}

function buildRequestHeaders(
  baseHeaders: Record<string, string>,
  customHeaders: Record<string, string>,
  includeCustomHeaders: boolean,
): Record<string, string> {
  const result: Record<string, string> = {};

  const setHeader = (key: string, value: string) => {
    const lower = key.toLowerCase();
    // Browsers reject forbidden User-Agent header in fetch or trigger unnecessary CORS preflight
    if (typeof window !== 'undefined' && lower === 'user-agent') {
      return;
    }
    for (const existingKey of Object.keys(result)) {
      if (existingKey.toLowerCase() === lower) {
        delete result[existingKey];
      }
    }
    result[key] = value;
  };

  for (const [k, v] of Object.entries(baseHeaders)) {
    setHeader(k, v);
  }
  if (includeCustomHeaders) {
    for (const [k, v] of Object.entries(customHeaders)) {
      setHeader(k, v);
    }
  }

  return result;
}

function normalizeWrxLinkRelations(
  observations: WrxLinkRelationObservation[] | undefined,
): WrxLinkRelation[] {
  if (!Array.isArray(observations) || observations.length === 0) {
    return [];
  }
  const normalized: WrxLinkRelation[] = [];
  for (const obs of observations) {
    if (!obs?.href) {
      continue;
    }
    const typeOpt = obs.options?.find((opt) => opt.name.toLowerCase() === 'type')?.value;
    const profileOpt = obs.options?.find((opt) => opt.name.toLowerCase() === 'profile')?.value;
    const rawOriginType = obs.origin?.type;
    const origin: WrxLinkRelation['origin'] =
      rawOriginType === 'html' || rawOriginType === 'link-header' || rawOriginType === 'linkset'
        ? rawOriginType
        : rawOriginType
          ? 'other'
          : undefined;

    normalized.push({
      rel: obs.rel || 'related',
      href: obs.href,
      anchor: obs.anchor ?? obs.origin?.sourceUri,
      title: obs.title,
      type: typeOpt,
      profile: profileOpt,
      origin,
    });
  }
  return normalized;
}

async function fetchDirectScoped(
  sourceUrl: string,
  resolvedUrl: string,
  customHeaders: Record<string, string>,
  corsProxy: string | undefined,
  capturedHtml: Array<{ url: string; html: string }>,
  capturedLinkHeaders: Array<{ url: string; header: string }>,
): Promise<WrxFetchHit> {
  const hasCustomHeaders = Object.keys(customHeaders).length > 0;
  const hasCorsProxy = Boolean(corsProxy?.trim());
  const directTarget = applyCorsProxy(resolvedUrl, corsProxy);
  const manualRedirects = hasCustomHeaders && !hasCorsProxy && typeof window === 'undefined';

  let currentUrl = directTarget;
  let includeCustomHeaders = hasCustomHeaders;
  let response: Response | null = null;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const requestHeaders = buildRequestHeaders(
      { Accept: RDF_ACCEPT },
      customHeaders,
      includeCustomHeaders,
    );
    const requestInit: RequestInit = manualRedirects
      ? { headers: requestHeaders, redirect: 'manual' }
      : { headers: requestHeaders };

    response = await fetch(currentUrl, requestInit);

    const linkHdr = response.headers?.get?.('link');
    if (linkHdr) {
      capturedLinkHeaders.push({
        url: hasCorsProxy ? resolvedUrl : response.url || currentUrl,
        header: linkHdr,
      });
    }

    if (manualRedirects && REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers?.get?.('location');
      if (location && redirectCount < MAX_REDIRECTS) {
        const nextUrl = new URL(location, currentUrl).toString();
        includeCustomHeaders = hasSameOrigin(nextUrl, resolvedUrl);
        currentUrl = nextUrl;
        continue;
      }
    }

    break;
  }

  if (!response || !response.ok) {
    const status = response ? `${response.status} ${response.statusText}` : 'no response';
    throw new Error(`Failed to fetch ${sourceUrl}: ${status}`);
  }

  const content = await response.text();
  const contentType = response.headers?.get?.('content-type') ?? null;
  const finalUrl = hasCorsProxy ? sourceUrl : response.url || currentUrl || sourceUrl;

  const ct = (contentType ?? '').toLowerCase();
  if (content && (ct.includes('text/html') || ct.includes('application/xhtml+xml'))) {
    capturedHtml.push({ url: hasCorsProxy ? resolvedUrl : finalUrl, html: content });
  }

  return {
    content,
    url: finalUrl,
    contentType,
    source: 'direct-fetch',
  };
}

function normalizeExtractedHit(
  raw: unknown,
  fallbackUrl: string,
): WrxFetchHit | null {
  if (typeof raw === 'string' && raw.trim()) {
    return {
      content: raw,
      url: fallbackUrl,
      contentType: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as WrxExtractedRdf;
    if (typeof obj.content === 'string' && obj.content.trim()) {
      return {
        content: obj.content,
        url: obj.url ?? fallbackUrl,
        contentType: obj.mime ?? obj.format ?? null,
        format: obj.format,
        source: obj.source,
      };
    }
  }
  return null;
}

function collectLinkRelations(
  wrx: WrxModule | null,
  capturedHtml: Array<{ url: string; html: string }>,
  capturedLinkHeaders: Array<{ url: string; header: string }>,
  wrxRelations: WrxLinkRelation[] = [],
): WrxLinkRelation[] {
  const relations: WrxLinkRelation[] = [];
  const seen = new Set<string>();

  const pushRelation = (rel: WrxLinkRelation) => {
    const key = `${rel.rel}|${rel.href}|${rel.origin ?? ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      relations.push(rel);
    }
  };

  for (const rel of wrxRelations) {
    pushRelation(rel);
  }

  const parseRfc8288LinkHeader = getOptionalExport(wrx, 'parseRfc8288LinkHeader');
  if (parseRfc8288LinkHeader) {
    for (const entry of capturedLinkHeaders) {
      try {
        const parsed = parseRfc8288LinkHeader(entry.header, entry.url);
        for (const item of parsed) {
          pushRelation({
            rel: item.rel.join(' ') || 'related',
            href: item.href,
            anchor: item.anchor ?? entry.url,
            title: item.title,
            type: item.type,
            origin: 'link-header',
          });
        }
      } catch {
        // Ignore parse failures
      }
    }
  }

  const parseHtmlDiscovery = getOptionalExport(wrx, 'parseHtmlDiscovery');
  if (parseHtmlDiscovery) {
    for (const entry of capturedHtml) {
      try {
        const parsed = parseHtmlDiscovery(entry.html, entry.url);
        for (const item of parsed.links) {
          pushRelation({
            rel: item.rel.join(' ') || 'related',
            href: item.href,
            anchor: entry.url,
            title: item.title,
            type: item.type,
            profile: item.profile,
            origin: 'html',
          });
        }
      } catch {
        // Ignore parse failures
      }
    }
  }

  return relations;
}

export async function fetchRdfWithWrx(
  sourceUrl: string,
  headers: Record<string, string>,
  options?: WrxFetchOptions,
): Promise<WrxFetchResult> {
  const mode: WrxDiscoveryMode = options?.mode === 'all' ? 'all' : 'first';
  const resolvedUrl = resolveBrowserUrl(sourceUrl);
  const timeout = options?.timeout ?? 8000;
  const wrx = await getWrxModule();

  const logs: WrxLogEntry[] = [];
  const capturedHtml: Array<{ url: string; html: string }> = [];
  const capturedLinkHeaders: Array<{ url: string; header: string }> = [];

  const addLogListener = getOptionalExport(wrx, 'addLogListener');
  const removeLogListener = getOptionalExport(wrx, 'removeLogListener');
  const deriveConceptualUri = getOptionalExport(wrx, 'deriveConceptualUri');
  const extractAllRDF = getOptionalExport(wrx, 'extractAllRDF');
  const extractRDF = getOptionalExport(wrx, 'extractRDF');

  const logListener = (entry: WrxLogEntry) => {
    logs.push(entry);
  };

  if (addLogListener) {
    addLogListener(logListener);
  }

  const hits: WrxFetchHit[] = [];
  const wrxLinkRelations: WrxLinkRelation[] = [];
  let trace: WrxTraceStep[] = [];
  let provenanceTurtle = '';
  let matchedStage = 'None';
  let conceptualUri = deriveConceptualUri ? deriveConceptualUri(resolvedUrl) : resolvedUrl;
  let wrxThrew = false;

  const hasCustomHeaders = Object.keys(headers).length > 0;
  const hasCorsProxy = Boolean(options?.corsProxy?.trim());
  const bypassWrxForScopedFetch = hasCustomHeaders || hasCorsProxy;

  try {
    if (bypassWrxForScopedFetch) {
      // wrx DiscoveryOptions does not accept a custom fetch implementation.
      // Bypass wrx rather than mutating globalThis.fetch so custom headers and
      // corsProxy never leak into concurrent host application requests.
    } else if (wrx && (mode === 'all' ? extractAllRDF || extractRDF : extractRDF)) {
      if (mode === 'all' && typeof extractAllRDF === 'function') {
        const overview = await extractAllRDF(resolvedUrl, {
          all: true,
          timeout,
        });
        trace = overview.trace ?? [];
        provenanceTurtle = overview.provenance ?? '';
        wrxLinkRelations.push(...normalizeWrxLinkRelations(overview.linkRelations));
        for (const item of overview.found ?? []) {
          const hit = normalizeExtractedHit(item, sourceUrl);
          if (hit) {
            hits.push(hit);
          }
        }
        const firstHitStep = trace.find((step) => step.found);
        matchedStage = firstHitStep
          ? `Stage ${firstHitStep.stage}: ${firstHitStep.label}`
          : hits.length > 0
            ? 'wrx-all'
            : 'None';
        if (overview.found?.[0]?.uri) {
          conceptualUri = overview.found[0].uri;
        }
      } else if (typeof extractRDF === 'function') {
        const extracted = await extractRDF(resolvedUrl, { timeout });
        const hit = normalizeExtractedHit(extracted, sourceUrl);
        if (hit) {
          hits.push(hit);
          const rawObj =
            extracted && typeof extracted === 'object' ? (extracted as WrxExtractedRdf) : null;
          provenanceTurtle = rawObj?.provenance ?? '';
          wrxLinkRelations.push(...normalizeWrxLinkRelations(rawObj?.linkRelations));
          matchedStage = rawObj?.source ?? 'wrx-first';
          if (rawObj?.uri) {
            conceptualUri = rawObj.uri;
          }
          trace = [
            {
              stage: 1,
              source: rawObj?.source ?? 'wrx',
              label: rawObj?.source ?? 'wrx First-Hit Discovery',
              found: true,
              hits: [
                {
                  format: hit.contentType ?? 'unknown',
                  url: hit.url,
                  chars: hit.content.length,
                },
              ],
            },
          ];
        }
      }
    } else {
      console.warn(
        `[source-rdf][${getRuntimeLabel()}] wrx extractor is unavailable; using direct fetch for ${sourceUrl}.`,
      );
    }
  } catch (error) {
    wrxThrew = true;
    console.warn(
      `[source-rdf][${getRuntimeLabel()}] wrx extraction threw for ${sourceUrl}; falling back to direct fetch.`,
      error,
    );
  } finally {
    if (removeLogListener) {
      removeLogListener(logListener);
    }
  }

  if (hits.length > 0) {
    const linkRelations = collectLinkRelations(
      wrx,
      capturedHtml,
      capturedLinkHeaders,
      wrxLinkRelations,
    );
    const primary = hits[0];
    console.log(
      `[source-rdf][${getRuntimeLabel()}] wrx extracted RDF from ${sourceUrl} -> ${primary.url} (${primary.contentType ?? 'unknown format'})`,
    );

    return {
      hits,
      discovery: {
        mode,
        matchedStage,
        conceptualUri,
        trace,
        provenanceTurtle,
        linkRelations,
        hits: hits.map((h) => ({
          url: h.url,
          format: h.format ?? h.contentType ?? 'unknown',
          mime: h.contentType ?? undefined,
          source: h.source,
          chars: h.content.length,
        })),
        logs,
        usedFallback: false,
      },
    };
  }

  if (!bypassWrxForScopedFetch && wrx && !wrxThrew) {
    console.warn(
      `[source-rdf][${getRuntimeLabel()}] wrx returned invalid or no RDF content for ${sourceUrl}; falling back to direct fetch.`,
    );
  }

  const fallbackHit = await fetchDirectScoped(
    sourceUrl,
    resolvedUrl,
    headers,
    options?.corsProxy,
    capturedHtml,
    capturedLinkHeaders,
  );
  const linkRelations = collectLinkRelations(
    wrx,
    capturedHtml,
    capturedLinkHeaders,
    wrxLinkRelations,
  );

  return {
    hits: [fallbackHit],
    discovery: {
      mode,
      matchedStage: bypassWrxForScopedFetch ? 'Direct Fetch (Scoped)' : 'Direct Fetch Fallback',
      conceptualUri,
      trace,
      provenanceTurtle,
      linkRelations,
      hits: [
        {
          url: fallbackHit.url,
          format: fallbackHit.contentType ?? 'unknown',
          mime: fallbackHit.contentType ?? undefined,
          source: 'direct-fetch',
          chars: fallbackHit.content.length,
        },
      ],
      logs,
      usedFallback: true,
    },
  };
}

export async function fetchRdfWithWrxFallback(
  sourceUrl: string,
  headers: Record<string, string>,
  options?: WrxFetchOptions,
): Promise<{ content: string; url: string; contentType: string | null }> {
  const result = await fetchRdfWithWrx(sourceUrl, headers, options);
  const primary = result.hits[0];
  return {
    content: primary.content,
    url: primary.url,
    contentType: primary.contentType,
  };
}
