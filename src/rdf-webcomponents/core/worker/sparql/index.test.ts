import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCbdConstructQuery,
  buildClassInstancesQuery,
  buildSubjectDiscoveryQuery,
  SparqlClient,
} from './index';

describe('worker SPARQL query builders', () => {
  describe('buildSubjectDiscoveryQuery', () => {
    it('builds a valid discovery query with class, property, literal value, and limit', () => {
      const query = buildSubjectDiscoveryQuery({
        classUri: 'https://example.org/Person',
        property: 'https://example.org/name',
        value: 'Alice',
        limit: 25,
      });

      expect(query).toContain('?s a <https://example.org/Person> .');
      expect(query).toContain('?s <https://example.org/name> "Alice" .');
      expect(query).toContain('LIMIT 25');
    });

    it('rejects invalid classUri and property IRIs', () => {
      expect(() =>
        buildSubjectDiscoveryQuery({
          classUri: 'http://example.org/C> . ?s ?p ?o } # CANARY_DISC_CLASS',
          property: 'http://example.org/p',
          value: 'x" . ?s ?p2 ?o2 # CANARY_VAL',
        }),
      ).toThrow(/Invalid SPARQL IRI/i);

      expect(() =>
        buildSubjectDiscoveryQuery({
          classUri: 'http://example.org/C',
          property: 'http://example.org/p { ?s ?p ?o }',
          value: 'test',
        }),
      ).toThrow(/Invalid SPARQL IRI/i);
    });

    it('escapes quotes, backslashes, and newlines in literal values', () => {
      const query = buildSubjectDiscoveryQuery({
        classUri: 'http://example.org/C',
        property: 'http://example.org/p',
        value: 'x" . ?s ?p2 ?o2 # CANARY_VAL',
      });

      expect(query).toContain('"x\\" . ?s ?p2 ?o2 # CANARY_VAL"');
      expect(query).not.toContain('"x" . ?s ?p2 ?o2');

      const multiline = buildSubjectDiscoveryQuery({
        property: 'http://example.org/p',
        value: 'line1\nline2\\end',
      });
      expect(multiline).toContain('"line1\\nline2\\\\end"');
    });

    it('rejects invalid limit values with RangeError', () => {
      expect(() => buildSubjectDiscoveryQuery({ limit: -1 })).toThrow(RangeError);
      expect(() => buildSubjectDiscoveryQuery({ limit: 0 })).toThrow(RangeError);
      expect(() => buildSubjectDiscoveryQuery({ limit: 1.5 })).toThrow(RangeError);
      expect(() => buildSubjectDiscoveryQuery({ limit: Number.NaN })).toThrow(RangeError);
    });
  });

  describe('buildCbdConstructQuery', () => {
    it('builds valid CBD query and clamps depth to [1, 10]', () => {
      const defaultQuery = buildCbdConstructQuery('https://example.org/s1');
      expect(defaultQuery).toContain('<https://example.org/s1> ?p ?o .');
      expect(defaultQuery).toContain('?bnode2 ?p2 ?o2 .');
      expect(defaultQuery).not.toContain('?bnode3');

      const clampedHigh = buildCbdConstructQuery('https://example.org/s1', 99);
      expect(clampedHigh).toContain('?bnode10 ?p10 ?o10 .');
      expect(clampedHigh).not.toContain('?bnode11');

      const clampedLow = buildCbdConstructQuery('https://example.org/s1', -3);
      expect(clampedLow).toContain('?bnode1 ?p1 ?o1 .');
      expect(clampedLow).not.toContain('?bnode2');
    });

    it('rejects invalid subject IRIs', () => {
      expect(() => buildCbdConstructQuery('http://example.org/s1> . ?s ?p ?o }')).toThrow(/Invalid SPARQL IRI/i);
      expect(() => buildCbdConstructQuery('http://example.org/s1 with space')).toThrow(/Invalid SPARQL IRI/i);
    });
  });

  describe('buildClassInstancesQuery', () => {
    it('builds valid class instances query with optional limit', () => {
      const query = buildClassInstancesQuery('https://example.org/Person', 10);
      expect(query).toContain('?s a <https://example.org/Person> .');
      expect(query).toContain('LIMIT 10');
    });

    it('rejects invalid classUri and invalid limits', () => {
      expect(() => buildClassInstancesQuery('http://example.org/Person> }')).toThrow(/Invalid SPARQL IRI/i);
      expect(() => buildClassInstancesQuery('https://example.org/Person', -5)).toThrow(RangeError);
      expect(() => buildClassInstancesQuery('https://example.org/Person', Number.NaN)).toThrow(RangeError);
    });
  });
});

describe('SparqlClient input validation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects invalid subjectClass in extractData before calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new SparqlClient({ endpoint: 'http://127.0.0.1/sparql' });

    await expect(
      client.extractData('sparql', {
        subjectClass: 'http://example.org/C> . ?s ?p ?o } # CANARY_CLIENT',
      }),
    ).rejects.toThrow(/Invalid SPARQL IRI/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects invalid IRIs in executeDescribe, executeDescribeMultiple, and extractCbd before calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new SparqlClient({ endpoint: 'http://127.0.0.1/sparql' });

    await expect(client.executeDescribe('http://example.org/s> }')).rejects.toThrow(/Invalid SPARQL IRI/i);
    await expect(
      client.executeDescribeMultiple(['https://example.org/ok', 'http://example.org/bad {']),
    ).rejects.toThrow(/Invalid SPARQL IRI/i);
    await expect(
      client.extractCbd({ subject: 'http://example.org/s with whitespace', depth: 2 }),
    ).rejects.toThrow(/Invalid SPARQL IRI/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects invalid limits in resolveSubjects before calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const client = new SparqlClient({ endpoint: 'http://127.0.0.1/sparql' });

    await expect(
      client.resolveSubjects({ subjectClass: 'https://example.org/Person', limit: -1 }),
    ).rejects.toThrow(RangeError);
    await expect(client.resolveSubjects({ limit: 1.5 })).rejects.toThrow(RangeError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('validates CBD depth in extractCbd and sends formatted SPARQL query', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('', {
        status: 200,
        headers: { 'Content-Type': 'text/turtle' },
      }),
    );
    const client = new SparqlClient({ endpoint: 'http://127.0.0.1/sparql' });

    await expect(
      client.extractCbd({
        subject: 'https://example.org/s1',
        depth: 50,
        includeInverse: true,
      }),
    ).rejects.toThrow(RangeError);
    expect(fetchSpy).not.toHaveBeenCalled();

    await client.extractCbd({
      subject: 'https://example.org/s1',
      depth: 10,
      includeInverse: true,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = String(fetchSpy.mock.calls[0][1]?.body ?? '');
    const decodedQuery = decodeURIComponent(body.replace(/^query=/, ''));
    expect(decodedQuery).toContain('<https://example.org/s1> ?p ?o .');
    expect(decodedQuery).toContain('?p10');
    expect(decodedQuery).not.toContain('?p11');
    expect(decodedQuery).toContain('OPTIONAL { ?inverseSubject ?inversePredicate <https://example.org/s1> }');
  });
});
