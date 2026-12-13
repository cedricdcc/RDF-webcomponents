import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCbdConstructQuery,
  buildSparqlQuery,
  MAX_CBD_DEPTH,
  MIN_CBD_DEPTH,
  parseSourceRdfConfigRdf,
  validateSourceRdfConfig,
} from './source-rdf-config';
import { SparqlClient } from '../core/worker/sparql';
import { LinkOrchestration } from './link-orchestration';

describe('source-rdf config validation', () => {
  it('requires url for file strategy', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "file" .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');
    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(/requires a url/i);
  });

  it('requires exactly one selector for sparql', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "sparql" ;
        srdf:url <https://example.org/sparql> ;
        srdf:subject <https://example.org/s1> ;
        srdf:subjectClass <https://example.org/Person> .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(
      /exactly one of: subject, subject-query, subject-class/i,
    );
  });

  it('enforces DESCRIBE/CONSTRUCT for subject-query', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "sparql" ;
        srdf:url <https://example.org/sparql> ;
        srdf:subjectQuery "SELECT ?s WHERE { ?s ?p ?o }" .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(
      /must be a DESCRIBE or CONSTRUCT/i,
    );
  });

  it('accepts CONSTRUCT with PREFIX/BASE preamble', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "sparql" ;
        srdf:url <https://example.org/sparql> ;
        srdf:subjectQuery """BASE <https://example.org/>
PREFIX ex: <https://example.org/>
CONSTRUCT { ?s ?p ?o }
WHERE { ?s ?p ?o }""" .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).not.toThrow();
  });

  it('requires subject for cbd', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "cbd" ;
        srdf:url <https://example.org/sparql> .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(/cbd strategy requires subject/i);
  });

  it('rejects removed graph strategy', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "graph" ;
        srdf:url <https://example.org/sparql> .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(/Unsupported strategy/i);
  });

  it('warns on irrelevant properties for strategy', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "file" ;
        srdf:url <https://example.org/data.ttl> ;
        srdf:subject <https://example.org/unused> .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');

    const warnings = validateSourceRdfConfig(parsed.config, parsed.providedKeys);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/not used by strategy 'file'/i);
  });

  it('parses headers from RDF config', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:url <https://example.org/data.ttl> ;
        srdf:headers "{\\"Authorization\\":\\"Bearer token123\\"}" .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');
    expect(parsed.config.headers).toEqual({ Authorization: 'Bearer token123' });
  });

  it('supports wrx strategy, discoveryMode, corsProxy, and timeout', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "wrx" ;
        srdf:url <https://example.org/resource> ;
        srdf:discoveryMode "all" ;
        srdf:corsProxy "https://corsproxy.io/?url=" ;
        srdf:timeout 12000 .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');
    expect(parsed.config.strategy).toBe('wrx');
    expect(parsed.config.discoveryMode).toBe('all');
    expect(parsed.config.corsProxy).toBe('https://corsproxy.io/?url=');
    expect(parsed.config.timeout).toBe(12000);
    expect(validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toEqual([]);
  });

  it('rejects invalid discoveryMode values', async () => {
    const rdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "wrx" ;
        srdf:url <https://example.org/resource> ;
        srdf:discoveryMode "invalid-mode" .
    `;

    const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');
    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(
      /Unsupported discoveryMode/i,
    );
  });
});

describe('source-rdf query builders', () => {
  it('builds DESCRIBE query for sparql subject', () => {
    const query = buildSparqlQuery('sparql', {
      url: 'https://example.org/sparql',
      subject: 'https://example.org/s1',
    });

    expect(query).toContain('DESCRIBE <https://example.org/s1>');
  });

  it('builds CONSTRUCT query for class extraction', () => {
    const query = buildSparqlQuery('sparql', {
      url: 'https://example.org/sparql',
      subjectClass: 'https://example.org/Person',
    });

    expect(query).toContain('CONSTRUCT');
    expect(query).toContain('<https://example.org/Person>');
  });

  it('builds cbd construct query with depth', () => {
    const query = buildCbdConstructQuery('https://example.org/s1', 3);
    expect(query).toContain('CONSTRUCT');
    expect(query).toContain('?p3');
    expect(query).toContain('https://example.org/s1');
  });

  it('clamps excessive or non-positive cbd depth values', () => {
    const tooHigh = buildCbdConstructQuery('https://example.org/s1', 100);
    expect(tooHigh).toContain('?p10');
    expect(tooHigh).not.toContain('?p11');

    const tooLow = buildCbdConstructQuery('https://example.org/s1', 0);
    expect(tooLow).toContain('?p1');
    expect(tooLow).not.toContain('?p2');
  });

  it('rejects IRI breakout in srdf:subjectClass during validation and query building', async () => {
    const parsed = await parseSourceRdfConfigRdf(
      '@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .\n' +
        '[] a srdf:SourceRdfConfig ; srdf:url <http://127.0.0.1/sparql> ; srdf:strategy "sparql" ;\n' +
        '  srdf:subjectClass "http://example.org/C> . ?s ?p ?o } # CANARY_CLASS" .',
      'turtle',
      'inline-config-attribute',
    );

    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(/Invalid SPARQL IRI/i);
    expect(() => buildSparqlQuery('sparql', parsed.config)).toThrow(/Invalid SPARQL IRI/i);
  });

  it('rejects invalid subject IRIs in validateSourceRdfConfig, buildSparqlQuery, and buildCbdConstructQuery', () => {
    const malicious = 'http://example.org/s1> . ?s ?p ?o }';

    expect(() =>
      validateSourceRdfConfig(
        { url: 'https://example.org/sparql', strategy: 'sparql', subject: malicious },
        new Set(['url', 'strategy', 'subject']),
      ),
    ).toThrow(/Invalid SPARQL IRI/i);

    expect(() =>
      validateSourceRdfConfig(
        { url: 'https://example.org/sparql', strategy: 'cbd', subject: 'http://example.org/s1 { ?s ?p ?o }' },
        new Set(['url', 'strategy', 'subject']),
      ),
    ).toThrow(/Invalid SPARQL IRI/i);

    expect(() =>
      buildSparqlQuery('sparql', { url: 'https://example.org/sparql', subject: malicious }),
    ).toThrow(/Invalid SPARQL IRI/i);

    expect(() => buildCbdConstructQuery('http://example.org/s1 with space', 2)).toThrow(/Invalid SPARQL IRI/i);
  });
});

describe('CBD depth bounds and linear formatting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('accepts valid integer CBD depths within [MIN_CBD_DEPTH, MAX_CBD_DEPTH]', async () => {
    for (const depth of [MIN_CBD_DEPTH, 2, MAX_CBD_DEPTH]) {
      const rdf = `
        @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
        [] a srdf:SourceRdfConfig ;
          srdf:strategy "cbd" ;
          srdf:url <https://example.org/sparql> ;
          srdf:subject <https://example.org/s1> ;
          srdf:depth ${depth} .
      `;
      const parsed = await parseSourceRdfConfigRdf(rdf, 'turtle', 'test://config.ttl');
      expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).not.toThrow();
    }
  });

  it('rejects out-of-range, non-integer, and non-finite depths in validateSourceRdfConfig', async () => {
    const invalidDepths = [0, -1, -50, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, MAX_CBD_DEPTH + 1, 50000];

    for (const depth of invalidDepths) {
      expect(() =>
        validateSourceRdfConfig(
          {
            strategy: 'cbd',
            url: 'https://example.org/sparql',
            subject: 'https://example.org/s1',
            depth,
          },
          new Set(['strategy', 'url', 'subject', 'depth']),
        ),
      ).toThrow(/invalid depth/i);
    }

    const hugeDepthRdf = `
      @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
      [] a srdf:SourceRdfConfig ;
        srdf:strategy "cbd" ;
        srdf:url <https://example.org/sparql> ;
        srdf:subject <https://example.org/s1> ;
        srdf:depth 50000 .
    `;
    const parsed = await parseSourceRdfConfigRdf(hugeDepthRdf, 'turtle', 'inline-config-attribute');
    expect(() => validateSourceRdfConfig(parsed.config, parsed.providedKeys)).toThrow(/invalid depth/i);
  });

  it('safely bounds depth in buildCbdConstructQuery for direct callers', () => {
    const capped = buildCbdConstructQuery('https://example.org/s1', 50000);
    const cappedOptionals = capped.match(/OPTIONAL \{/g) ?? [];
    expect(cappedOptionals).toHaveLength(MAX_CBD_DEPTH);
    expect(capped).toContain(`?p${MAX_CBD_DEPTH}`);
    expect(capped).not.toContain(`?p${MAX_CBD_DEPTH + 1}`);

    for (const badDepth of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const bounded = buildCbdConstructQuery('https://example.org/s1', badDepth);
      const optionals = bounded.match(/OPTIONAL \{/g) ?? [];
      expect(optionals).toHaveLength(MIN_CBD_DEPTH);
    }

    const floored = buildCbdConstructQuery('https://example.org/s1', 2.5);
    expect(floored.match(/OPTIONAL \{/g) ?? []).toHaveLength(2);
  });

  it('rejects invalid depths in SparqlClient.extractCbd without making HTTP requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new SparqlClient({ endpoint: 'http://127.0.0.1:1/sparql' });

    const invalidDepths = [2000, MAX_CBD_DEPTH + 1, 0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (const depth of invalidDepths) {
      await expect(
        client.extractCbd({ subject: 'http://example.org/s', depth }),
      ).rejects.toThrow(RangeError);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('formats SparqlClient CBD queries with constant linear indentation', async () => {
    const capturedQueries: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = String(init?.body ?? '');
      const query = decodeURIComponent(body.replace(/^query=/, ''));
      capturedQueries.push(query);
      return new Response('', {
        status: 200,
        headers: { 'Content-Type': 'text/turtle' },
      });
    });

    const client = new SparqlClient({ endpoint: 'http://127.0.0.1:1/sparql' });
    await client.extractCbd({ subject: 'http://example.org/s', depth: MAX_CBD_DEPTH });

    expect(capturedQueries).toHaveLength(1);
    const query = capturedQueries[0];
    const [constructSection, whereSection] = query.split('} WHERE {');

    const constructBlankLines = constructSection
      .split('\n')
      .filter((line) => /^\s+\?o\d+ \?p\d+ \?o\d+ \.$/.test(line));
    expect(constructBlankLines).toHaveLength(MAX_CBD_DEPTH);
    for (const line of constructBlankLines) {
      expect(line.startsWith('  ?o')).toBe(true);
      expect(line.startsWith('   ')).toBe(false);
    }

    const optionalLines = whereSection.split('\n').filter((line) => line.includes('OPTIONAL {'));
    expect(optionalLines).toHaveLength(MAX_CBD_DEPTH);
    for (const line of optionalLines) {
      expect(line).toBe('  OPTIONAL {');
    }

    const whereTripleLines = whereSection
      .split('\n')
      .filter((line) => /^\s+\?o\d* \?p\d+ \?o\d+ \.$/.test(line));
    expect(whereTripleLines).toHaveLength(MAX_CBD_DEPTH);
    for (const line of whereTripleLines) {
      expect(line.startsWith('    ?o')).toBe(true);
      expect(line.startsWith('     ')).toBe(false);
    }
  });

  it('validates adapter config depth in LinkOrchestration._buildAdapterConfigRdf', () => {
    const buildAdapterConfigRdf = (
      LinkOrchestration.prototype as unknown as {
        _buildAdapterConfigRdf: (config: { depth?: number; strategy?: string }) => string;
      }
    )._buildAdapterConfigRdf.bind(LinkOrchestration.prototype);

    const validTurtle = buildAdapterConfigRdf({ strategy: 'cbd', depth: 3 });
    expect(validTurtle).toContain('srdf:depth 3');

    for (const badDepth of [0, -2, 2.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_CBD_DEPTH + 1, 50000]) {
      expect(() => buildAdapterConfigRdf({ strategy: 'cbd', depth: badDepth })).toThrow(RangeError);
    }
  });
});
