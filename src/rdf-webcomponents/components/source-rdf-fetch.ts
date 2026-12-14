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
  parseLinksetJson?: (
    jsonContent: string | object,
    baseUri: string,
  ) => Array<{
    anchor: string;
    href: string;
    rel: string[];
    type?: string;
    profile?: string;
    title?: string;
  }>;
  parseLinksetText?: (
    text: string,
    baseUri: string,
  ) => Array<{
    anchor: string;
    href: string;
    rel: string[];
    type?: string;
    profile?: string;
    title?: string;
  }>;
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

const RDF_CONTENT_TYPES = new Set([
  'text/turtle',
  'application/turtle',
  'application/ld+json',
  'application/rdf+xml',
  'application/n-triples',
  'application/n-quads',
  'application/trig',
  'text/n3',
]);

const RDF_FILE_EXTENSION_RE = /\.(ttl|nt|nq|nquads|rdf|owl|jsonld|n3|trig)(?:[?#]|$)/i;

function baseContentType(contentType: string | null): string {
  if (!contentType) return '';
  const semi = contentType.indexOf(';');
  return (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
}

function isRdfContentType(contentType: string | null): boolean {
  return RDF_CONTENT_TYPES.has(baseContentType(contentType));
}

function isHtmlContentType(contentType: string | null): boolean {
  const ct = baseContentType(contentType);
  return ct === 'text/html' || ct === 'application/xhtml+xml';
}

function looksLikeHtml(content: string): boolean {
  const trimmed = content.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    /^<\s*(html|head|body|!doctype)\b/i.test(trimmed)
  );
}

function hasRdfFileExtension(url: string): boolean {
  return RDF_FILE_EXTENSION_RE.test(url.trim());
}

function isCandidateSignpostingLink(
  relTokens: string[],
  type: string | undefined,
  href: string,
): boolean {
  if (relTokens.includes('describedby')) {
    return true;
  }
  if (relTokens.includes('alternate')) {
    return isRdfContentType(type ?? null) || hasRdfFileExtension(href);
  }
  return false;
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

    try {
      response = await fetch(currentUrl, requestInit);
    } catch (error) {
      if (
        error instanceof TypeError &&
        typeof window !== 'undefined' &&
        !hasCorsProxy &&
        /^https?:/i.test(resolvedUrl) &&
        window.location?.href &&
        !hasSameOrigin(resolvedUrl, window.location.href)
      ) {
        throw new Error(
          `Failed to fetch ${sourceUrl}: blocked by browser CORS or network error. Try configuring a CORS proxy (e.g. https://corsproxy.io/?url=).`,
        );
      }
      throw error;
    }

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

  if (content && (isHtmlContentType(contentType) || looksLikeHtml(content))) {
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

type CandidateSignpostingLink = {
  rel: string[];
  href: string;
  type?: string;
  source: 'signposting-link-header' | 'signposting-html-link';
};

function mergeTraceStep(trace: WrxTraceStep[], nextStep: WrxTraceStep): void {
  const idx = trace.findIndex((step) => step.stage === nextStep.stage);
  if (idx >= 0) {
    if (nextStep.found || !trace[idx].found) {
      trace[idx] = nextStep;
    }
  } else {
    trace.push(nextStep);
  }
}

async function discoverScopedRdf(
  sourceUrl: string,
  resolvedUrl: string,
  headers: Record<string, string>,
  params: {
    mode: WrxDiscoveryMode;
    corsProxy?: string;
    wrx: WrxModule | null;
    conceptualUri: string;
    provenanceTurtle: string;
    logs: WrxLogEntry[];
    trace: WrxTraceStep[];
    wrxLinkRelations: WrxLinkRelation[];
    bypassWrxForScopedFetch: boolean;
  },
): Promise<WrxFetchResult> {
  const { mode, corsProxy, wrx, provenanceTurtle, logs, trace, wrxLinkRelations, bypassWrxForScopedFetch } =
    params;
  let { conceptualUri } = params;
  const hasCorsProxy = Boolean(corsProxy?.trim());

  const capturedHtml: Array<{ url: string; html: string }> = [];
  const capturedLinkHeaders: Array<{ url: string; header: string }> = [];

  const initialHit = await fetchDirectScoped(
    sourceUrl,
    resolvedUrl,
    headers,
    corsProxy,
    capturedHtml,
    capturedLinkHeaders,
  );

  const baseUri = hasCorsProxy ? resolvedUrl : initialHit.url || resolvedUrl;
  const isHtml = isHtmlContentType(initialHit.contentType) || looksLikeHtml(initialHit.content);
  const isRdf =
    isRdfContentType(initialHit.contentType) || (!isHtml && initialHit.content.trim().length > 0);

  const scopedHits: WrxFetchHit[] = [];
  const seenContent = new Set<string>();
  const pushHit = (hit: WrxFetchHit) => {
    const key = `${hit.format ?? hit.contentType ?? ''}|${hit.content.trim()}`;
    if (!seenContent.has(key)) {
      seenContent.add(key);
      scopedHits.push(hit);
    }
  };

  if (isRdf) {
    pushHit(initialHit);
    mergeTraceStep(trace, {
      stage: 1,
      source: 'content-negotiation',
      label: 'Stage 1: Direct Content Negotiation',
      found: true,
      hits: [
        {
          format: initialHit.contentType ?? 'unknown',
          url: initialHit.url,
          chars: initialHit.content.length,
        },
      ],
    });
  }

  const parsedLinkRelations: WrxLinkRelation[] = [];
  const candidateLinks: CandidateSignpostingLink[] = [];

  const parseRfc8288LinkHeader = getOptionalExport(wrx, 'parseRfc8288LinkHeader');
  if (parseRfc8288LinkHeader) {
    for (const entry of capturedLinkHeaders) {
      try {
        const parsed = parseRfc8288LinkHeader(entry.header, entry.url);
        for (const item of parsed) {
          parsedLinkRelations.push({
            rel: item.rel.join(' ') || 'related',
            href: item.href,
            anchor: item.anchor ?? entry.url,
            title: item.title,
            type: item.type,
            origin: 'link-header',
          });
          candidateLinks.push({
            rel: item.rel,
            href: item.href,
            type: item.type,
            source: 'signposting-link-header',
          });
        }
      } catch {
        // Ignore parse failures
      }
    }
  }

  const parseHtmlDiscovery = getOptionalExport(wrx, 'parseHtmlDiscovery');
  const embeddedHits: WrxFetchHit[] = [];
  if (parseHtmlDiscovery) {
    for (const entry of capturedHtml) {
      try {
        const parsed = parseHtmlDiscovery(entry.html, entry.url);
        if (parsed.selfConceptualUri) {
          conceptualUri = parsed.selfConceptualUri;
        }
        for (const item of parsed.links) {
          parsedLinkRelations.push({
            rel: item.rel.join(' ') || 'related',
            href: item.href,
            anchor: entry.url,
            title: item.title,
            type: item.type,
            profile: item.profile,
            origin: 'html',
          });
          candidateLinks.push({
            rel: item.rel,
            href: item.href,
            type: item.type,
            source: 'signposting-html-link',
          });
        }
        for (const embedded of parsed.embeddedRdf) {
          if (embedded.content?.trim()) {
            const hit: WrxFetchHit = {
              content: embedded.content,
              url: entry.url,
              contentType: embedded.mime,
              format: embedded.format || embedded.mime,
              source: 'embedded-script',
            };
            pushHit(hit);
            embeddedHits.push(hit);
          }
        }
      } catch {
        // Ignore parse failures
      }
    }
  }

  if (embeddedHits.length > 0) {
    mergeTraceStep(trace, {
      stage: 3,
      source: 'signposting-html-link',
      label: 'Stage 3: HTML Signposting & Embedded RDF',
      found: true,
      hits: embeddedHits.map((h) => ({
        format: h.format ?? h.contentType ?? 'unknown',
        url: h.url,
        chars: h.content.length,
      })),
    });
  }

  const MAX_TARGET_FETCHES = 8;
  const visited = new Set<string>([resolvedUrl]);
  let targetFetches = 0;

  const linksetLinks = candidateLinks.filter((l) => l.rel.includes('linkset'));
  if ((scopedHits.length === 0 || mode === 'all') && linksetLinks.length > 0) {
    const parseLinksetJson = getOptionalExport(wrx, 'parseLinksetJson');
    const parseLinksetText = getOptionalExport(wrx, 'parseLinksetText');

    for (const link of linksetLinks) {
      if (mode === 'first' && scopedHits.length > 0) break;
      if (targetFetches >= MAX_TARGET_FETCHES) break;

      let targetHref: string;
      try {
        targetHref = new URL(link.href, baseUri).toString();
      } catch {
        continue;
      }
      if (!/^https?:/i.test(targetHref) || visited.has(targetHref)) continue;
      visited.add(targetHref);
      targetFetches++;

      try {
        const targetHeaders = hasSameOrigin(targetHref, resolvedUrl) ? headers : {};
        const linksetHit = await fetchDirectScoped(
          targetHref,
          targetHref,
          targetHeaders,
          corsProxy,
          [],
          [],
        );
        const ct = baseContentType(linksetHit.contentType);
        const trimmed = linksetHit.content.trim();
        const entries =
          (ct.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) &&
          parseLinksetJson
            ? parseLinksetJson(linksetHit.content, targetHref)
            : parseLinksetText
              ? parseLinksetText(linksetHit.content, targetHref)
              : [];

        for (const entry of entries) {
          parsedLinkRelations.push({
            rel: entry.rel.join(' ') || 'related',
            href: entry.href,
            anchor: entry.anchor ?? targetHref,
            title: entry.title,
            type: entry.type,
            profile: entry.profile,
            origin: 'linkset',
          });
          candidateLinks.push({
            rel: entry.rel,
            href: entry.href,
            type: entry.type,
            source: 'signposting-link-header',
          });
        }
      } catch {
        // Ignore linkset fetch/parse failures
      }
    }
  }

  const stage2Hits: WrxFetchHit[] = [];
  const stage3LinkHits: WrxFetchHit[] = [];

  if (scopedHits.length === 0 || mode === 'all') {
    for (const link of candidateLinks) {
      if (mode === 'first' && scopedHits.length > 0) break;
      if (targetFetches >= MAX_TARGET_FETCHES) break;
      if (!isCandidateSignpostingLink(link.rel, link.type, link.href)) continue;

      let targetHref: string;
      try {
        targetHref = new URL(link.href, baseUri).toString();
      } catch {
        continue;
      }
      if (!/^https?:/i.test(targetHref) || visited.has(targetHref)) continue;
      visited.add(targetHref);
      targetFetches++;

      try {
        const targetHeaders = hasSameOrigin(targetHref, resolvedUrl) ? headers : {};
        const targetHit = await fetchDirectScoped(
          targetHref,
          targetHref,
          targetHeaders,
          corsProxy,
          [],
          [],
        );
        const targetIsHtml =
          isHtmlContentType(targetHit.contentType) || looksLikeHtml(targetHit.content);
        if (!targetIsHtml && targetHit.content.trim().length > 0) {
          const resolvedHit: WrxFetchHit = {
            content: targetHit.content,
            url: targetHit.url,
            contentType: targetHit.contentType ?? link.type ?? null,
            format: link.type ?? undefined,
            source: link.source,
          };
          pushHit(resolvedHit);
          if (link.source === 'signposting-link-header') {
            stage2Hits.push(resolvedHit);
          } else {
            stage3LinkHits.push(resolvedHit);
          }
        }
      } catch {
        // Ignore individual signposting target failures
      }
    }
  }

  if (stage2Hits.length > 0) {
    mergeTraceStep(trace, {
      stage: 2,
      source: 'signposting-link-header',
      label: 'Stage 2: HTTP Link Header & Linkset Discovery',
      found: true,
      hits: stage2Hits.map((h) => ({
        format: h.format ?? h.contentType ?? 'unknown',
        url: h.url,
        chars: h.content.length,
      })),
    });
  }

  if (stage3LinkHits.length > 0) {
    const combinedStage3 = [...embeddedHits, ...stage3LinkHits];
    mergeTraceStep(trace, {
      stage: 3,
      source: 'signposting-html-link',
      label: 'Stage 3: HTML Signposting & Embedded RDF',
      found: true,
      hits: combinedStage3.map((h) => ({
        format: h.format ?? h.contentType ?? 'unknown',
        url: h.url,
        chars: h.content.length,
      })),
    });
  }

  // Deduplicate relations without re-invoking wrx parsers on already parsed entries
  const linkRelations = collectLinkRelations(null, [], [], [
    ...wrxLinkRelations,
    ...parsedLinkRelations,
  ]);

  if (scopedHits.length > 0) {
    const firstFoundStep = trace.find((step) => step.found);
    const matchedStage = firstFoundStep
      ? `Stage ${firstFoundStep.stage}: ${firstFoundStep.label}`
      : bypassWrxForScopedFetch
        ? 'Scoped Discovery'
        : 'Direct Discovery Fallback';

    return {
      hits: scopedHits,
      discovery: {
        mode,
        matchedStage,
        conceptualUri,
        trace,
        provenanceTurtle,
        linkRelations,
        hits: scopedHits.map((h) => ({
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

  if (isHtml) {
    throw new Error(
      `No RDF metadata found at ${sourceUrl} (response was HTML with no embedded RDF or reachable Signposting links)`,
    );
  }

  return {
    hits: [initialHit],
    discovery: {
      mode,
      matchedStage: bypassWrxForScopedFetch ? 'Direct Fetch (Scoped)' : 'Direct Fetch Fallback',
      conceptualUri,
      trace,
      provenanceTurtle,
      linkRelations,
      hits: [
        {
          url: initialHit.url,
          format: initialHit.contentType ?? 'unknown',
          mime: initialHit.contentType ?? undefined,
          source: 'direct-fetch',
          chars: initialHit.content.length,
        },
      ],
      logs,
      usedFallback: true,
    },
  };
}

export async function fetchRdfWithWrx(
  sourceUrl: string,
  headers: Record<string, string>,
  options?: WrxFetchOptions,
): Promise<WrxFetchResult> {
  const mode: WrxDiscoveryMode = options?.mode === 'all' ? 'all' : 'first';
  const resolvedUrl = resolveBrowserUrl(sourceUrl);

  if (/^(blob|data):/i.test(resolvedUrl)) {
    const inlineHit = await fetchDirectScoped(sourceUrl, resolvedUrl, headers, undefined, [], []);
    return {
      hits: [inlineHit],
      discovery: {
        mode,
        matchedStage: 'Direct Fetch (Inline)',
        conceptualUri: resolvedUrl,
        trace: [],
        provenanceTurtle: '',
        linkRelations: [],
        hits: [
          {
            url: inlineHit.url,
            format: inlineHit.contentType ?? 'unknown',
            mime: inlineHit.contentType ?? undefined,
            source: 'direct-fetch',
            chars: inlineHit.content.length,
          },
        ],
        logs: [],
        usedFallback: false,
      },
    };
  }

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

  return discoverScopedRdf(sourceUrl, resolvedUrl, headers, {
    mode,
    corsProxy: options?.corsProxy,
    wrx,
    conceptualUri,
    provenanceTurtle,
    logs,
    trace,
    wrxLinkRelations,
    bypassWrxForScopedFetch,
  });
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
