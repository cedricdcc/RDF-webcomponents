import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

async function startServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('fetchRdfWithWrxFallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.doUnmock('wrx');
    vi.resetModules();
  });

  it('uses wrx extraction when available', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn().mockResolvedValue({
        content: '@prefix ex: <https://example.org/> .',
        format: 'text/turtle',
        url: 'https://example.org/metadata.ttl',
      }),
    }));

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const consoleLogMock = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarnMock = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrxFallback } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {});

    expect(result).toEqual({
      content: '@prefix ex: <https://example.org/> .',
      contentType: 'text/turtle',
      url: 'https://example.org/metadata.ttl',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(consoleLogMock).toHaveBeenCalledWith(
      expect.stringContaining('wrx extracted RDF from https://example.org/resource'),
    );
    expect(consoleWarnMock).not.toHaveBeenCalled();
  });

  it('uses wrx extraction when it returns a string', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn().mockResolvedValue('@prefix ex: <https://example.org/> .'),
    }));

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const consoleLogMock = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarnMock = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrxFallback } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {});

    expect(result).toEqual({
      content: '@prefix ex: <https://example.org/> .',
      contentType: null,
      url: 'https://example.org/resource',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to direct fetch when wrx returns null', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn().mockResolvedValue(null),
    }));

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<https://example.org/s> <https://example.org/p> "o" .', {
        status: 200,
        headers: { 'Content-Type': 'application/n-triples' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const consoleWarnMock = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrxFallback } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://example.org/resource', {
      headers: expect.objectContaining({
        Accept:
          'text/turtle,application/n-triples,application/n-quads,application/rdf+xml,application/ld+json,text/html',
      }),
    });
    expect(result.contentType).toBe('application/n-triples');
    expect(result.url).toBe('https://example.org/resource');
    expect(consoleWarnMock).toHaveBeenCalledWith(
      expect.stringContaining('wrx returned invalid or no RDF content for https://example.org/resource'),
    );
  });

  it('bypasses wrx for authenticated requests without mutating globalThis.fetch', async () => {
    const extractRdfMock = vi.fn();
    vi.doMock('wrx', () => ({
      extractRDF: extractRdfMock,
    }));

    let fetchRefDuringCall: typeof globalThis.fetch | undefined;
    const fetchMock = vi.fn().mockImplementation(async () => {
      fetchRefDuringCall = globalThis.fetch;
      return new Response('<https://example.org/s> <https://example.org/p> "o" .', {
        status: 200,
        headers: { 'Content-Type': 'application/n-triples' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { fetchRdfWithWrxFallback } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {
      Authorization: 'Bearer token',
    });

    expect(extractRdfMock).not.toHaveBeenCalled();
    expect(fetchRefDuringCall).toBe(fetchMock);
    expect(globalThis.fetch).toBe(fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.org/resource',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept:
            'text/turtle,application/n-triples,application/n-quads,application/rdf+xml,application/ld+json,text/html',
          Authorization: 'Bearer token',
        }),
      }),
    );
    expect(result.contentType).toBe('application/n-triples');
    expect(result.url).toBe('https://example.org/resource');
  });

  it('falls back to direct fetch when wrx throws', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn().mockRejectedValue(new Error('wrx failed')),
    }));

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('@prefix ex: <https://example.org/> . ex:s ex:p ex:o .', {
        status: 200,
        headers: { 'Content-Type': 'text/turtle' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const consoleWarnMock = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrxFallback } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.contentType).toBe('text/turtle');
    expect(consoleWarnMock).toHaveBeenCalledWith(
      expect.stringContaining('wrx extraction threw for https://example.org/resource'),
      expect.any(Error)
    );
  });

  it('collects multiple hits, trace, and provenance in exhaustive mode', async () => {
    vi.doMock('wrx', () => ({
      extractAllRDF: vi.fn().mockResolvedValue({
        found: [
          {
            uri: 'https://example.org/resource',
            url: 'https://example.org/resource#embedded',
            content: '{"@context":"https://schema.org/","@type":"Dataset","name":"Demo"}',
            mime: 'application/ld+json',
            format: 'jsonld',
            source: 'embedded-script',
          },
          {
            uri: 'https://example.org/resource',
            url: 'https://example.org/dataset.ttl',
            content: '@prefix ex: <https://example.org/> . ex:a ex:b "c" .',
            mime: 'text/turtle',
            format: 'turtle',
            source: 'signposting-html-link',
          },
        ],
        notFound: ['sitemap-signposting'],
        trace: [
          {
            stage: 3,
            source: 'signposting-html-link',
            label: 'FAIR HTML Signposting & Embedded Scripts',
            found: true,
            hits: [
              { format: 'jsonld', url: 'https://example.org/resource', chars: 64 },
              { format: 'turtle', url: 'https://example.org/dataset.ttl', chars: 48 },
            ],
          },
        ],
        provenance: '@prefix prov: <http://www.w3.org/ns/prov#> . <urn:act> a prov:Activity .',
      }),
    }));

    const consoleLogMock = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { fetchRdfWithWrx } = await import('./source-rdf-fetch');

    const result = await fetchRdfWithWrx('https://example.org/resource', {}, { mode: 'all' });
    expect(result.hits).toHaveLength(2);
    expect(result.discovery.mode).toBe('all');
    expect(result.discovery.usedFallback).toBe(false);
    expect(result.discovery.matchedStage).toContain('Stage 3');
    expect(result.discovery.provenanceTurtle).toContain('prov:Activity');
    expect(consoleLogMock).toHaveBeenCalled();
  });

  it('rewrites cross-origin URLs when applyCorsProxy is configured', async () => {
    const { applyCorsProxy } = await import('./source-rdf-fetch');
    expect(applyCorsProxy('https://example.org/a.ttl', 'https://corsproxy.io/?url=')).toBe(
      'https://corsproxy.io/?url=https%3A%2F%2Fexample.org%2Fa.ttl',
    );
    expect(
      applyCorsProxy('https://example.org/a.ttl', 'https://proxy.local/fetch?target={url}&raw=1'),
    ).toBe('https://proxy.local/fetch?target=https%3A%2F%2Fexample.org%2Fa.ttl&raw=1');
    expect(applyCorsProxy('/demo/people.ttl', 'https://corsproxy.io/?url=')).toBe('/demo/people.ttl');
  });

  it('does not leak custom headers, corsProxy, or response metadata to concurrent globalThis.fetch calls', async () => {
    const extractRdfMock = vi.fn();
    const parseRfc8288LinkHeaderMock = vi.fn((header: string, baseUri: string) => {
      const match = /<([^>]+)>;\s*rel="([^"]+)"/.exec(header);
      if (!match) return [];
      return [{ href: match[1], rel: [match[2]], anchor: baseUri }];
    });
    const parseHtmlDiscoveryMock = vi.fn(() => ({
      links: [{ href: 'https://unrelated.example/html-secret.ttl', rel: ['describedby'] }],
      embeddedRdf: [],
      selfConceptualUri: null,
    }));
    vi.doMock('wrx', () => ({
      extractRDF: extractRdfMock,
      parseRfc8288LinkHeader: parseRfc8288LinkHeaderMock,
      parseHtmlDiscovery: parseHtmlDiscoveryMock,
    }));

    let releaseTargetResponse!: () => void;
    const targetReleasePromise = new Promise<void>((resolve) => {
      releaseTargetResponse = resolve;
    });
    let markTargetStarted!: () => void;
    const targetRequestStarted = new Promise<void>((resolve) => {
      markTargetStarted = resolve;
    });

    const targetHeadersReceived: http.IncomingHttpHeaders[] = [];
    const unrelatedHeadersReceived: http.IncomingHttpHeaders[] = [];
    const proxyRequestedUrls: string[] = [];

    const targetServer = await startServer(async (req, res) => {
      targetHeadersReceived.push({ ...req.headers });
      markTargetStarted();
      await targetReleasePromise;
      res.writeHead(200, {
        'Content-Type': 'text/turtle',
        Link: '<https://example.org/target-meta.ttl>; rel="describedby"; type="text/turtle"',
      });
      res.end('@prefix ex: <https://example.org/> . ex:target ex:ok "yes" .');
    });

    const unrelatedServer = await startServer((req, res) => {
      unrelatedHeadersReceived.push({ ...req.headers });
      res.writeHead(200, {
        'Content-Type': 'text/html',
        Link: '<https://unrelated.example/secret.ttl>; rel="describedby"',
      });
      res.end('<html><head><link rel="describedby" href="https://unrelated.example/html-secret.ttl" /></head></html>');
    });

    const proxyServer = await startServer(async (req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const proxiedTarget = reqUrl.searchParams.get('url') ?? '';
      proxyRequestedUrls.push(proxiedTarget);

      const upstreamHeaders: Record<string, string> = {};
      if (typeof req.headers['x-canary-auth'] === 'string') {
        upstreamHeaders['x-canary-auth'] = req.headers['x-canary-auth'];
      }
      if (typeof req.headers.accept === 'string') {
        upstreamHeaders.accept = req.headers.accept;
      }

      const upstreamRes = await fetch(proxiedTarget, { headers: upstreamHeaders });
      const body = await upstreamRes.text();
      const responseHeaders: Record<string, string> = {
        'Content-Type': upstreamRes.headers.get('content-type') ?? 'text/plain',
      };
      const linkHdr = upstreamRes.headers.get('link');
      if (linkHdr) {
        responseHeaders.Link = linkHdr;
      }
      res.writeHead(upstreamRes.status, responseHeaders);
      res.end(body);
    });

    try {
      const originalFetch = globalThis.fetch;
      const { fetchRdfWithWrx } = await import('./source-rdf-fetch');

      const targetUrl = `http://127.0.0.1:${targetServer.port}/resource.ttl`;
      const wrxPromise = fetchRdfWithWrx(
        targetUrl,
        { 'X-Canary-Auth': 'canary-marker-token-9f8e7d' },
        { mode: 'first', corsProxy: `http://127.0.0.1:${proxyServer.port}/proxy?url=` },
      );

      await targetRequestStarted;
      expect(globalThis.fetch).toBe(originalFetch);

      const unrelatedRes = await globalThis.fetch(
        `http://127.0.0.1:${unrelatedServer.port}/unrelated-api`,
      );
      expect(unrelatedRes.ok).toBe(true);
      await unrelatedRes.text();

      releaseTargetResponse();
      const result = await wrxPromise;

      expect(extractRdfMock).not.toHaveBeenCalled();
      expect(unrelatedHeadersReceived).toHaveLength(1);
      expect(unrelatedHeadersReceived[0]['x-canary-auth']).toBeUndefined();
      expect(proxyRequestedUrls).toEqual([targetUrl]);
      expect(
        proxyRequestedUrls.some((url) => url.includes(String(unrelatedServer.port))),
      ).toBe(false);
      expect(targetHeadersReceived).toHaveLength(1);
      expect(targetHeadersReceived[0]['x-canary-auth']).toBe('canary-marker-token-9f8e7d');

      expect(result.hits[0].content).toContain('ex:target ex:ok "yes"');
      expect(result.hits[0].url).toBe(targetUrl);
      expect(parseHtmlDiscoveryMock).not.toHaveBeenCalled();
      expect(parseRfc8288LinkHeaderMock).toHaveBeenCalledTimes(1);
      expect(
        result.discovery.linkRelations.some((r) => r.href.includes('unrelated.example')),
      ).toBe(false);
      expect(
        result.discovery.linkRelations.some((r) => r.href === 'https://example.org/target-meta.ttl'),
      ).toBe(true);
    } finally {
      await Promise.all([targetServer.close(), unrelatedServer.close(), proxyServer.close()]);
    }
  });

  it('strips User-Agent header in browser environments', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn(),
    }));
    vi.stubGlobal('window', { location: { href: 'https://app.example.org/', origin: 'https://app.example.org' } });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('@prefix ex: <https://example.org/> . ex:a ex:b ex:c .', {
        status: 200,
        headers: { 'Content-Type': 'text/turtle' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
    await fetchRdfWithWrx('https://protected.example.org/data.ttl', {
      Authorization: 'Bearer secret',
      'User-Agent': 'custom-agent/1.0',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const sentHeaders = init.headers as Record<string, string>;
    expect(sentHeaders.Authorization).toBe('Bearer secret');
    expect(
      Object.keys(sentHeaders).some((k) => k.toLowerCase() === 'user-agent'),
    ).toBe(false);
  });

  it('strips custom headers on cross-origin redirects', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn(),
    }));
    const destHeadersReceived: http.IncomingHttpHeaders[] = [];
    const originHeadersReceived: http.IncomingHttpHeaders[] = [];

    const destServer = await startServer((req, res) => {
      destHeadersReceived.push({ ...req.headers });
      res.writeHead(200, { 'Content-Type': 'text/turtle' });
      res.end('@prefix ex: <https://example.org/> . ex:redirected ex:ok "true" .');
    });

    const originServer = await startServer((req, res) => {
      originHeadersReceived.push({ ...req.headers });
      res.writeHead(302, {
        Location: `http://127.0.0.1:${destServer.port}/final.ttl`,
      });
      res.end();
    });

    try {
      const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
      const result = await fetchRdfWithWrx(
        `http://127.0.0.1:${originServer.port}/start.ttl`,
        { 'X-Canary-Auth': 'origin-only-secret' },
      );

      expect(originHeadersReceived).toHaveLength(1);
      expect(originHeadersReceived[0]['x-canary-auth']).toBe('origin-only-secret');
      expect(destHeadersReceived).toHaveLength(1);
      expect(destHeadersReceived[0]['x-canary-auth']).toBeUndefined();
      expect(result.hits[0].content).toContain('ex:redirected ex:ok "true"');
    } finally {
      await Promise.all([originServer.close(), destServer.close()]);
    }
  });

  it('short-circuits blob: and data: URLs without invoking wrx', async () => {
    const extractRdfMock = vi.fn();
    const extractAllRdfMock = vi.fn();
    vi.doMock('wrx', () => ({
      extractRDF: extractRdfMock,
      extractAllRDF: extractAllRdfMock,
    }));

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response('@prefix ex: <https://example.org/> . ex:blob ex:ok "true" .', {
        status: 200,
        headers: { 'Content-Type': 'text/turtle' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
    const blobResult = await fetchRdfWithWrx('blob:https://app.example.org/1234', {}, { mode: 'all' });
    const dataResult = await fetchRdfWithWrx(
      'data:text/turtle,@prefix%20ex%3A%20%3Chttps%3A%2F%2Fexample.org%2F%3E%20.%20ex%3Ad%20ex%3Aok%20%221%22%20.',
      {},
      { mode: 'all' },
    );

    expect(extractRdfMock).not.toHaveBeenCalled();
    expect(extractAllRdfMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(blobResult.discovery.matchedStage).toBe('Direct Fetch (Inline)');
    expect(blobResult.discovery.usedFallback).toBe(false);
    expect(dataResult.discovery.matchedStage).toBe('Direct Fetch (Inline)');
    expect(dataResult.discovery.usedFallback).toBe(false);
  });

  it('runs scoped HTML + Signposting discovery through corsProxy without mutating globalThis.fetch', async () => {
    const extractAllRdfMock = vi.fn();
    const parseHtmlDiscoveryMock = vi.fn((_html: string, baseUri: string) => ({
      links: [
        {
          rel: ['describedby'],
          href: new URL('./data.ttl', baseUri).toString(),
          type: 'text/turtle',
        },
      ],
      embeddedRdf: [
        {
          content: '{"@context":"https://schema.org/","@type":"Dataset","name":"Proxy Demo"}',
          mime: 'application/ld+json',
          format: 'jsonld',
        },
      ],
      selfConceptualUri: null,
    }));
    vi.doMock('wrx', () => ({
      extractAllRDF: extractAllRdfMock,
      parseHtmlDiscovery: parseHtmlDiscoveryMock,
    }));

    const requestedUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    const fetchMock = vi.fn().mockImplementation(async (input: string | URL | Request) => {
      expect(globalThis.fetch).toBe(fetchMock);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const parsed = new URL(url);
      const target = parsed.searchParams.get('url') ?? '';

      if (target === 'https://remote.example.org/dataset/page.html') {
        return new Response(
          `<!DOCTYPE html><html><head>
            <link rel="describedby" href="./data.ttl" type="text/turtle" />
            <script type="application/ld+json">{"@context":"https://schema.org/","@type":"Dataset","name":"Proxy Demo"}</script>
          </head><body></body></html>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      if (target === 'https://remote.example.org/dataset/data.ttl') {
        return new Response('@prefix ex: <https://example.org/> . ex:ds ex:ok "yes" .', {
          status: 200,
          headers: { 'Content-Type': 'text/turtle' },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
      const result = await fetchRdfWithWrx(
        'https://remote.example.org/dataset/page.html',
        {},
        { mode: 'all', corsProxy: 'https://proxy.example.org/?url=' },
      );

      expect(extractAllRdfMock).not.toHaveBeenCalled();
      expect(parseHtmlDiscoveryMock).toHaveBeenCalledWith(
        expect.any(String),
        'https://remote.example.org/dataset/page.html',
      );
      expect(requestedUrls).toEqual([
        'https://proxy.example.org/?url=https%3A%2F%2Fremote.example.org%2Fdataset%2Fpage.html',
        'https://proxy.example.org/?url=https%3A%2F%2Fremote.example.org%2Fdataset%2Fdata.ttl',
      ]);
      expect(result.hits).toHaveLength(2);
      expect(result.hits.some((h) => h.content.includes('Proxy Demo'))).toBe(true);
      expect(result.hits.some((h) => h.content.includes('ex:ds ex:ok "yes"'))).toBe(true);
      expect(result.discovery.usedFallback).toBe(false);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });

  it('falls back to scoped discovery when wrx throws on an HTML Signposting page', async () => {
    vi.doMock('wrx', () => ({
      extractAllRDF: vi.fn().mockRejectedValue(new Error('CORS preflight failed')),
      parseHtmlDiscovery: vi.fn(() => ({
        links: [
          {
            rel: ['describedby'],
            href: 'https://signposting.example.org/graph.ttl',
            type: 'text/turtle',
          },
        ],
        embeddedRdf: [
          {
            content: '{"@context":"https://schema.org/","@type":"Dataset","name":"Embedded"}',
            mime: 'application/ld+json',
            format: 'jsonld',
          },
        ],
        selfConceptualUri: null,
      })),
    }));

    const fetchMock = vi.fn().mockImplementation(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://signposting.example.org/landing') {
        return new Response(
          `<!DOCTYPE html><html><head>
            <link rel="describedby" href="https://signposting.example.org/graph.ttl" type="text/turtle" />
            <script type="application/ld+json">{"@context":"https://schema.org/","@type":"Dataset","name":"Embedded"}</script>
          </head></html>`,
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      }
      if (url === 'https://signposting.example.org/graph.ttl') {
        return new Response('@prefix ex: <https://example.org/> . ex:sp ex:ok "true" .', {
          status: 200,
          headers: { 'Content-Type': 'text/turtle' },
        });
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
    const result = await fetchRdfWithWrx('https://signposting.example.org/landing', {}, { mode: 'all' });

    expect(result.hits).toHaveLength(2);
    expect(result.hits.some((h) => h.content.includes('Embedded'))).toBe(true);
    expect(result.hits.some((h) => h.content.includes('ex:sp ex:ok "true"'))).toBe(true);
    expect(result.discovery.usedFallback).toBe(false);
  });

  it('throws a clear error when HTML response has no embedded RDF or reachable Signposting links', async () => {
    vi.doMock('wrx', () => ({
      extractRDF: vi.fn().mockResolvedValue(null),
      parseHtmlDiscovery: vi.fn(() => ({
        links: [],
        embeddedRdf: [],
        selfConceptualUri: null,
      })),
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!DOCTYPE html><html><body><h1>Plain Page</h1></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { fetchRdfWithWrx } = await import('./source-rdf-fetch');
    await expect(
      fetchRdfWithWrx('https://plain.example.org/page.html', {}, { mode: 'first' }),
    ).rejects.toThrow('No RDF metadata found at https://plain.example.org/page.html');
  });
});
