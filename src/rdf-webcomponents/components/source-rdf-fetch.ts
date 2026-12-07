import type {
  WrxDiscoveryMetadata,
  WrxDiscoveryMode,
  WrxLinkRelation,
  WrxLogEntry,
  WrxTraceStep,
} from '../types';

type WrxExtractedRdf = {
  uri?: string;
  content: string;
  format?: string;
  mime?: string;
  source?: string;
  url?: string;
  provenance?: string;
};

type WrxOverview = {
  found: WrxExtractedRdf[];
  notFound: string[];
  trace: WrxTraceStep[];
  provenance?: string;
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

let wrxModulePromise: Promise<WrxModule | null> | null = null;
let fetchProxyChain: Promise<void> = Promise.resolve();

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

function withScopedFetch<T>(
  corsProxy: string | undefined,
  customHeaders: Record<string, string>,
  capturedHtml: Array<{ url: string; html: string }>,
  capturedLinkHeaders: Array<{ url: string; header: string }>,
  fn: () => Promise<T>,
): Promise<T> {
  const needsWrapper =
    Boolean(corsProxy?.trim()) ||
    Object.keys(customHeaders).length > 0 ||
    typeof globalThis.fetch === 'function';

  if (!needsWrapper || typeof globalThis.fetch !== 'function') {
    return fn();
  }

  const run = async (): Promise<T> => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      const proxiedUrl = applyCorsProxy(rawUrl, corsProxy);
      const mergedHeaders = new Headers(init?.headers);
      for (const [k, v] of Object.entries(customHeaders)) {
        if (!mergedHeaders.has(k)) {
          mergedHeaders.set(k, v);
        }
      }
      // Browsers reject forbidden User-Agent header in fetch or trigger unnecessary CORS preflight
      if (typeof window !== 'undefined' && mergedHeaders.has('user-agent')) {
        mergedHeaders.delete('user-agent');
      }

      const nextInit: RequestInit = {
        ...init,
        headers: mergedHeaders,
      };

      const response = await originalFetch(
        typeof input === 'string' || input instanceof URL || proxiedUrl !== rawUrl
          ? proxiedUrl
          : input,
        nextInit,
      );

      const linkHdr = response.headers?.get?.('link');
      if (linkHdr) {
        capturedLinkHeaders.push({ url: rawUrl, header: linkHdr });
      }

      const ct = (response.headers?.get?.('content-type') ?? '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
        try {
          const cloned = response.clone();
          const html = await cloned.text();
          if (html) {
            capturedHtml.push({ url: rawUrl, html });
          }
        } catch {
          // Ignore clone failures on mocked responses
        }
      }

      return response;
    }) as typeof globalThis.fetch;

    try {
      return await fn();
    } finally {
      globalThis.fetch = originalFetch;
    }
  };

  const chained = fetchProxyChain.then(run, run);
  fetchProxyChain = chained.then(
    () => undefined,
    () => undefined,
  );
  return chained;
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
  let trace: WrxTraceStep[] = [];
  let provenanceTurtle = '';
  let matchedStage = 'None';
  let conceptualUri = deriveConceptualUri ? deriveConceptualUri(resolvedUrl) : resolvedUrl;
  let wrxThrew = false;

  try {
    if (wrx && (mode === 'all' ? extractAllRDF || extractRDF : extractRDF)) {
      await withScopedFetch(options?.corsProxy, headers, capturedHtml, capturedLinkHeaders, async () => {
        if (mode === 'all' && typeof extractAllRDF === 'function') {
          const overview = await extractAllRDF(resolvedUrl, {
            all: true,
            timeout,
          });
          trace = overview.trace ?? [];
          provenanceTurtle = overview.provenance ?? '';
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
      });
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

  const linkRelations = collectLinkRelations(wrx, capturedHtml, capturedLinkHeaders);

  if (hits.length > 0) {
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

  if (wrx && !wrxThrew) {
    console.warn(
      `[source-rdf][${getRuntimeLabel()}] wrx returned invalid or no RDF content for ${sourceUrl}; falling back to direct fetch.`,
    );
  }

  const directTarget = applyCorsProxy(sourceUrl, options?.corsProxy);
  const response = await fetch(directTarget, {
    headers: {
      Accept: RDF_ACCEPT,
      ...headers,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch ${sourceUrl}: ${response.status} ${response.statusText}`);
  }

  const fallbackContent = await response.text();
  const fallbackHit: WrxFetchHit = {
    content: fallbackContent,
    url: response.url || sourceUrl,
    contentType: response.headers.get('Content-Type'),
    source: 'direct-fetch',
  };

  return {
    hits: [fallbackHit],
    discovery: {
      mode,
      matchedStage: 'Direct Fetch Fallback',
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
