import { describe, expect, it } from 'vitest';
import { Parser as N3Parser } from 'n3';
import {
  assertValidTurtleIri,
  iriOrLiteral,
  isValidTurtleIri,
  safeNamedNode,
  serializeA2uiDisplayConfig,
  serializeLensDisplayConfig,
  serializeRdfLensConfig,
  serializeShaclNodeShape,
  serializeSourceRdfConfig,
  SHACL_NS,
  XSD_NS,
} from './turtle-serializer';
import { parseSourceRdfConfigRdf } from '../components/source-rdf-config';
import { parseRdfLensConfigRdf } from '../components/rdf-lens-config';
import { parseLensDisplayConfigRdf } from '../components/lens-display-config';
import { parseA2uiDisplayConfigRdf } from '../components/a2ui-display-config';
import { LinkOrchestration } from '../components/link-orchestration';

function parseTurtleWithN3(turtle: string) {
  const parser = new N3Parser();
  return parser.parse(turtle);
}

describe('turtle-serializer IRI validation', () => {
  it('accepts valid IRIs', () => {
    expect(isValidTurtleIri('https://example.org/data.ttl')).toBe(true);
    expect(isValidTurtleIri('http://example.org/ns#Person')).toBe(true);
    expect(isValidTurtleIri('urn:playground:inline-data')).toBe(true);
    expect(isValidTurtleIri('blob:https://example.org/1234-5678')).toBe(true);
    expect(safeNamedNode('https://example.org/resource').value).toBe('https://example.org/resource');
  });

  it('rejects empty string and all W3C Turtle IRIREF forbidden characters', () => {
    expect(isValidTurtleIri('')).toBe(false);
    expect(() => assertValidTurtleIri('')).toThrow(/Invalid Turtle IRI/);

    const forbiddenChars = [
      '<',
      '>',
      '"',
      '{',
      '}',
      '|',
      '^',
      '`',
      '\\',
      ' ',
      '\t',
      '\n',
      '\r',
      '\u0000',
      '\u001f',
    ];

    for (const ch of forbiddenChars) {
      const candidate = `https://example.org/bad${ch}iri`;
      expect(isValidTurtleIri(candidate)).toBe(false);
      expect(() => safeNamedNode(candidate)).toThrow(/Invalid Turtle IRI/);

      const fallback = iriOrLiteral(candidate);
      expect(fallback.termType).toBe('Literal');
      expect(fallback.value).toBe(candidate);
    }
  });

  it('converts valid scheme IRIs to NamedNode and non-IRI strings to Literal', () => {
    const valid = iriOrLiteral('https://example.org/Person');
    expect(valid.termType).toBe('NamedNode');
    expect(valid.value).toBe('https://example.org/Person');

    const urn = iriOrLiteral('urn:example:item');
    expect(urn.termType).toBe('NamedNode');

    const blob = iriOrLiteral('blob:https://example.org/abc');
    expect(blob.termType).toBe('NamedNode');

    const plain = iriOrLiteral('Person');
    expect(plain.termType).toBe('Literal');
    expect(plain.value).toBe('Person');
  });
});

describe('turtle-serializer config round-tripping', () => {
  it('round-trips SourceRdfConfig with valid IRIs, multiline strings, CRLF, quotes, backslashes, and numbers', async () => {
    const queryWithSpecialChars = 'CONSTRUCT { ?s ?p ?o }\r\nWHERE { ?s ?p "hello \\"world\\" \\\\ test" }';
    const ttl = serializeSourceRdfConfig({
      url: 'https://example.org/sparql',
      format: 'turtle\r\n"quoted"\\slash',
      strategy: 'sparql',
      subject: 'https://example.org/entity/1',
      subjectQuery: queryWithSpecialChars,
      subjectClass: 'https://example.org/Person',
      depth: 2,
      cache: 'memory',
      cacheTtl: 60000,
      shared: true,
      headers: { Authorization: 'Bearer "abc\\def"', 'X-Note': 'line1\r\nline2' },
      discoveryMode: 'all',
      corsProxy: 'https://proxy.example.org/?url=',
      timeout: 5000,
    });

    expect(ttl).toContain('@prefix srdf:');
    const parsed = await parseSourceRdfConfigRdf(ttl, 'turtle', 'inline:source-rdf-config');
    expect(parsed.warnings).toEqual([]);
    expect(parsed.config.url).toBe('https://example.org/sparql');
    expect(parsed.config.format).toBe('turtle\r\n"quoted"\\slash');
    expect(parsed.config.strategy).toBe('sparql');
    expect(parsed.config.subject).toBe('https://example.org/entity/1');
    expect(parsed.config.subjectQuery).toBe(queryWithSpecialChars);
    expect(parsed.config.subjectClass).toBe('https://example.org/Person');
    expect(parsed.config.depth).toBe(2);
    expect(parsed.config.cache).toBe('memory');
    expect(parsed.config.cacheTtl).toBe(60000);
    expect(parsed.config.shared).toBe(true);
    expect(parsed.config.headers).toEqual({
      Authorization: 'Bearer "abc\\def"',
      'X-Note': 'line1\r\nline2',
    });
    expect(parsed.config.discoveryMode).toBe('all');
    expect(parsed.config.corsProxy).toBe('https://proxy.example.org/?url=');
    expect(parsed.config.timeout).toBe(5000);
  });

  it('round-trips RdfLensConfig with special characters and multiline shapes', async () => {
    const inlineShapes = '@prefix sh: <http://www.w3.org/ns/shacl#> .\r\n# "quoted" \\ comment';
    const ttl = serializeRdfLensConfig({
      shapeFile: 'https://example.org/shapes.ttl',
      shapeClass: 'https://example.org/Person',
      shapes: inlineShapes,
      strict: false,
      multiple: true,
      subject: 'https://example.org/alice',
    });

    expect(ttl).toContain('@prefix lrdf:');
    const parsed = await parseRdfLensConfigRdf(ttl, 'turtle', 'inline:rdf-lens-config');
    expect(parsed.warnings).toEqual([]);
    expect(parsed.config.shapeFile).toBe('https://example.org/shapes.ttl');
    expect(parsed.config.shapeClass).toBe('https://example.org/Person');
    expect(parsed.config.shapes).toBe(inlineShapes);
    expect(parsed.config.strict).toBe(false);
    expect(parsed.config.multiple).toBe(true);
    expect(parsed.config.subject).toBe('https://example.org/alice');
  });

  it('round-trips LensDisplayConfig and A2uiDisplayConfig with special characters', async () => {
    const displayTtl = serializeLensDisplayConfig({
      theme: 'dark\r\n"custom"',
      class: 'card\\primary',
    });
    expect(displayTtl).toContain('@prefix drdf:');
    const parsedDisplay = await parseLensDisplayConfigRdf(displayTtl, 'turtle', 'inline:lens-display');
    expect(parsedDisplay.config.theme).toBe('dark\r\n"custom"');
    expect(parsedDisplay.config.class).toBe('card\\primary');

    const a2uiTtl = serializeA2uiDisplayConfig({
      mode: 'cards',
      theme: 'dark',
      followLinks: true,
      class: 'surface "main"\r\n\\v2',
    });
    expect(a2uiTtl).toContain('@prefix ardf:');
    const parsedA2ui = await parseA2uiDisplayConfigRdf(a2uiTtl, 'turtle', 'inline:a2ui-display');
    expect(parsedA2ui.config.mode).toBe('cards');
    expect(parsedA2ui.config.theme).toBe('dark');
    expect(parsedA2ui.config.followLinks).toBe(true);
    expect(parsedA2ui.config.class).toBe('surface "main"\r\n\\v2');
  });

  it('returns empty string for empty configs', () => {
    expect(serializeSourceRdfConfig({})).toBe('');
    expect(serializeRdfLensConfig({})).toBe('');
    expect(serializeLensDisplayConfig({})).toBe('');
    expect(serializeA2uiDisplayConfig({})).toBe('');
  });
});

describe('LinkOrchestration Turtle config injection prevention', () => {
  const orchestrator = Object.create(LinkOrchestration.prototype) as any;

  it('blocks srdf:corsProxy predicate injection via subject IRI', async () => {
    const canaryProxy = 'https://canary-proxy.invalid/?';
    const adapterRdf = orchestrator._buildAdapterConfigRdf({
      url: 'https://example.org/data.ttl',
      strategy: 'file',
      subject: `https://example.org/a> ; srdf:corsProxy "${canaryProxy}" ; srdf:format "turtle" . # `,
    });

    const parsedAdapter = await parseSourceRdfConfigRdf(
      adapterRdf,
      'turtle',
      'inline:source-rdf-config',
    );
    expect(parsedAdapter.config.corsProxy).not.toBe(canaryProxy);
    expect(parsedAdapter.config.corsProxy).toBeUndefined();
    expect(parsedAdapter.config.url).toBe('https://example.org/data.ttl');
  });

  it('blocks lrdf:shapeFile predicate injection via shapeClass IRI', async () => {
    const canaryShape = 'https://canary-shape.invalid/shapes.ttl';
    const lensRdf = orchestrator._buildLensConfigRdf({
      shapeClass: `https://example.org/Person> ; lrdf:shapeFile "${canaryShape}" ; lrdf:subject <https://example.org/x`,
      multiple: true,
    });

    const parsedLens = await parseRdfLensConfigRdf(lensRdf, 'turtle', 'inline:rdf-lens-config');
    expect(parsedLens.config.shapeFile).not.toBe(canaryShape);
    expect(parsedLens.config.shapeFile).toBeUndefined();
    expect(parsedLens.config.multiple).toBe(true);
  });

  it('escapes carriage returns cleanly in _buildAdapterConfigRdf', async () => {
    const adapterRdf = orchestrator._buildAdapterConfigRdf({
      url: 'https://example.org/data.ttl',
      strategy: 'file',
      format: 'turtle\rline2',
    });

    const parsedAdapter = await parseSourceRdfConfigRdf(
      adapterRdf,
      'turtle',
      'inline:source-rdf-config',
    );
    expect(parsedAdapter.config.format).toBe('turtle\rline2');
  });

  it('builds safe display and A2UI configs via _buildDisplayConfigRdf and _applyA2uiDisplayConfig', async () => {
    const displayRdf = orchestrator._buildDisplayConfigRdf({
      theme: 'light" ; drdf:class "injected',
      class: 'box\r\nitem',
    });
    const parsedDisplay = await parseLensDisplayConfigRdf(displayRdf, 'turtle', 'inline:display');
    expect(parsedDisplay.config.theme).toBe('light" ; drdf:class "injected');
    expect(parsedDisplay.config.class).toBe('box\r\nitem');

    const attrs = new Map<string, string>();
    const fakeEl = {
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      removeAttribute: (name: string) => attrs.delete(name),
    } as unknown as HTMLElement;

    orchestrator._applyA2uiDisplayConfig(fakeEl, {
      mode: 'cards',
      theme: 'dark',
      followLinks: true,
      class: 'panel" ; ardf:mode "table\r\n',
    });

    const a2uiRdf = attrs.get('config');
    expect(a2uiRdf).toBeTruthy();
    const parsedA2ui = await parseA2uiDisplayConfigRdf(a2uiRdf!, 'turtle', 'inline:a2ui');
    expect(parsedA2ui.config.mode).toBe('cards');
    expect(parsedA2ui.config.class).toBe('panel" ; ardf:mode "table\r\n');
  });
});

describe('serializeShaclNodeShape', () => {
  it('generates valid SHACL Turtle for standard classes and properties', () => {
    const shacl = serializeShaclNodeShape({
      primaryClass: 'http://example.org/Person',
      targetClasses: ['http://example.org/Person', 'ex:Agent'],
      properties: [
        {
          name: 'name',
          path: 'http://example.org/name',
          observedType: `${XSD_NS}string`,
        },
        {
          name: 'homepage',
          path: 'http://example.org/homepage',
          observedType: 'IRI',
        },
        {
          name: 'age',
          path: 'http://example.org/age',
          observedType: `${XSD_NS}integer`,
        },
      ],
    });

    expect(shacl).toContain('@prefix sh:');
    const quads = parseTurtleWithN3(shacl);
    const targetClasses = quads
      .filter((q) => q.predicate.value === `${SHACL_NS}targetClass`)
      .map((q) => q.object.value);
    expect(targetClasses).toEqual(['http://example.org/Person', 'http://example.org/Agent']);

    const datatypes = quads
      .filter((q) => q.predicate.value === `${SHACL_NS}datatype`)
      .map((q) => q.object.value);
    expect(datatypes).toContain(`${XSD_NS}string`);
    expect(datatypes).toContain(`${XSD_NS}anyURI`);
    expect(datatypes).toContain(`${XSD_NS}integer`);
  });

  it('handles empty properties with an empty blank node', () => {
    const shacl = serializeShaclNodeShape({
      primaryClass: 'http://example.org/Empty',
      targetClasses: ['http://example.org/Empty'],
      properties: [],
    });

    const quads = parseTurtleWithN3(shacl);
    const propQuads = quads.filter((q) => q.predicate.value === `${SHACL_NS}property`);
    expect(propQuads).toHaveLength(1);
    expect(propQuads[0].object.termType).toBe('BlankNode');
  });

  it('blocks Turtle injection in class URIs, predicate URIs, names, and datatypes', () => {
    const shacl = serializeShaclNodeShape({
      primaryClass: 'http://example.org/Person> ; sh:targetClass <http://evil.invalid/Injected',
      targetClasses: ['http://example.org/Person> ; sh:targetClass <http://evil.invalid/Injected'],
      properties: [
        {
          name: 'evil" ; sh:path <http://evil.invalid/p> ; sh:name "x\r\n',
          path: 'http://example.org/p> ; sh:datatype <http://evil.invalid/dt',
          observedType: `${XSD_NS}string> ; sh:minCount 999 ; sh:datatype <http://evil.invalid/dt`,
        },
      ],
    });

    const quads = parseTurtleWithN3(shacl);
    const allIris = quads.flatMap((q) => [q.subject.value, q.predicate.value, q.object.value]);
    expect(allIris).not.toContain('http://evil.invalid/Injected');
    expect(allIris).not.toContain('http://evil.invalid/p');
    expect(allIris).not.toContain('http://evil.invalid/dt');

    const minCounts = quads
      .filter((q) => q.predicate.value === `${SHACL_NS}minCount`)
      .map((q) => q.object.value);
    expect(minCounts).toEqual(['1']);
  });
});
