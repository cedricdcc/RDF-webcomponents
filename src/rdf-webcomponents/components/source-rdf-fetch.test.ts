import { afterEach, describe, expect, it, vi } from 'vitest';

describe('fetchRdfWithWrxFallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
    const result = await fetchRdfWithWrxFallback('https://example.org/resource', {
      Authorization: 'Bearer token',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://example.org/resource', {
      headers: expect.objectContaining({
        Accept:
          'text/turtle,application/n-triples,application/n-quads,application/rdf+xml,application/ld+json,text/html',
        Authorization: 'Bearer token',
      }),
    });
    expect(result.contentType).toBe('application/n-triples');
    expect(result.url).toBe('https://example.org/resource');
    expect(consoleWarnMock).toHaveBeenCalledWith(
      expect.stringContaining('wrx returned invalid or no RDF content for https://example.org/resource'),
    );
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
});
