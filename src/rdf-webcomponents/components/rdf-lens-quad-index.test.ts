import { describe, expect, it, vi, beforeEach } from 'vitest';
import { DataFactory, Parser } from 'n3';
import type { Quad, Term } from '@rdfjs/types';
import {
  buildSubjectQuadIndex,
  canUseForwardSubgraph,
  collectReachableQuads,
} from '../core/quad-index';

const recordedExecuteCalls: Array<{
  lensKey: string;
  id: Term;
  quads: Quad[];
}> = [];

vi.mock('rdf-lens', async (importOriginal) => {
  const actual = await importOriginal<typeof import('rdf-lens')>();
  return {
    ...actual,
    extractShapes: (shapeQuads: Quad[], apply?: any, customClasses?: any) => {
      const extracted = actual.extractShapes(shapeQuads, apply, customClasses);
      const wrappedLenses: Record<string, any> = {};
      for (const [key, lens] of Object.entries(extracted.lenses)) {
        wrappedLenses[key] = new Proxy(lens as any, {
          get(target, prop, receiver) {
            if (prop === 'execute') {
              return (container: { id: Term; quads: Quad[] }, ctx?: any) => {
                recordedExecuteCalls.push({
                  lensKey: key,
                  id: container.id,
                  quads: container.quads,
                });
                return target.execute(container, ctx);
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
      }
      return {
        ...extracted,
        lenses: wrappedLenses,
      };
    },
  };
});

import { extractShapes } from 'rdf-lens';
import { RdfLens } from './rdf-lens';
import type { SerializedQuad } from '../types';

const { namedNode, blankNode, literal, quad } = DataFactory;

function parseTurtle(ttl: string): Quad[] {
  return new Parser().parse(ttl);
}

function serializeQuads(quads: Quad[]): SerializedQuad[] {
  const serializeTerm = (term: any) => ({
    termType: term.termType,
    value: term.value,
    datatype: term.datatype?.value,
    language: term.language,
  });

  return quads.map((q) => ({
    subject: serializeTerm(q.subject),
    predicate: serializeTerm(q.predicate),
    object: serializeTerm(q.object),
    graph: q.graph ? serializeTerm(q.graph) : undefined,
  }));
}

function executeWithStrategy(
  shapeQuads: Quad[],
  dataQuads: Quad[],
  classUri: string,
  subjects: Term[],
  indexed: boolean
): unknown[] {
  const shapes = extractShapes(shapeQuads);
  const lens = shapes.lenses[classUri];
  expect(lens).toBeDefined();

  const useForward = indexed && canUseForwardSubgraph(shapeQuads);
  const index = useForward ? buildSubjectQuadIndex(dataQuads) : null;

  return subjects.map((subject) => {
    const quads = index ? collectReachableQuads(subject, index) : dataQuads;
    return lens.execute({ id: subject, quads });
  });
}

describe('quad-index helpers', () => {
  beforeEach(() => {
    recordedExecuteCalls.length = 0;
  });

  it('preserves quad order per subject and separates NamedNode vs BlankNode with identical values', () => {
    const q1 = quad(namedNode('same-id'), namedNode('http://example.org/p'), literal('first'));
    const q2 = quad(blankNode('same-id'), namedNode('http://example.org/p'), literal('blank'));
    const q3 = quad(namedNode('same-id'), namedNode('http://example.org/p'), literal('second'));

    const index = buildSubjectQuadIndex([q1, q2, q3]);

    expect(index.get('NamedNode:same-id')).toEqual([q1, q3]);
    expect(index.get('BlankNode:same-id')).toEqual([q2]);
    expect(collectReachableQuads(namedNode('same-id'), index)).toEqual([q1, q3]);
    expect(collectReachableQuads(blankNode('same-id'), index)).toEqual([q2]);
  });

  it('returns empty array for unknown roots and deduplicates diamond/cyclic traversals', () => {
    const a = namedNode('http://example.org/a');
    const b = namedNode('http://example.org/b');
    const c = namedNode('http://example.org/c');
    const d = namedNode('http://example.org/d');
    const link = namedNode('http://example.org/link');

    const quads = [
      quad(a, link, b),
      quad(a, link, c),
      quad(b, link, d),
      quad(c, link, d),
      quad(d, link, a),
    ];

    const index = buildSubjectQuadIndex(quads);
    const reachable = collectReachableQuads(a, index);

    expect(reachable).toHaveLength(5);
    expect(new Set(reachable).size).toBe(5);
    expect(collectReachableQuads(namedNode('http://example.org/missing'), index)).toEqual([]);
  });

  it('matches full-graph output on flat multi-subject shapes', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:PersonShape a sh:NodeShape ;
        sh:targetClass ex:Person ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ex:age ;
          sh:name "age" ;
          sh:datatype xsd:integer ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:p1 a ex:Person ; ex:name "Alice" ; ex:age 30 .
      ex:p2 a ex:Person ; ex:name "Bob" ; ex:age 25 .
      ex:p3 a ex:Person ; ex:name "Carol" ; ex:age 42 .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [
      namedNode('http://example.org/p1'),
      namedNode('http://example.org/p2'),
      namedNode('http://example.org/p3'),
    ];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(true);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([
      { name: 'Alice', age: 30 },
      { name: 'Bob', age: 25 },
      { name: 'Carol', age: 42 },
    ]);
  });

  it('matches full-graph output on nested sh:class objects and blank nodes', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:PersonShape a sh:NodeShape ;
        sh:targetClass ex:Person ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ex:address ;
          sh:name "address" ;
          sh:class ex:Address ;
          sh:maxCount 1 ;
        ] .

      ex:AddressShape a sh:NodeShape ;
        sh:targetClass ex:Address ;
        sh:property [
          sh:path ex:city ;
          sh:name "city" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ex:geo ;
          sh:name "geo" ;
          sh:class ex:Geo ;
          sh:maxCount 1 ;
        ] .

      ex:GeoShape a sh:NodeShape ;
        sh:targetClass ex:Geo ;
        sh:property [
          sh:path ex:lat ;
          sh:name "lat" ;
          sh:datatype xsd:double ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:alice a ex:Person ;
        ex:name "Alice" ;
        ex:address [
          a ex:Address ;
          ex:city "Ghent" ;
          ex:geo [
            a ex:Geo ;
            ex:lat 51.05 ;
          ] ;
        ] .

      ex:bob a ex:Person ;
        ex:name "Bob" ;
        ex:address ex:bobAddress .

      ex:bobAddress a ex:Address ;
        ex:city "Ostend" ;
        ex:geo [
          a ex:Geo ;
          ex:lat 51.23 ;
        ] .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [
      namedNode('http://example.org/alice'),
      namedNode('http://example.org/bob'),
    ];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(true);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([
      { name: 'Alice', address: { city: 'Ghent', geo: { lat: 51.05 } } },
      { name: 'Bob', address: { city: 'Ostend', geo: { lat: 51.23 } } },
    ]);
  });

  it('matches full-graph output on RDF lists (rdf:first / rdf:rest)', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:PlaylistShape a sh:NodeShape ;
        sh:targetClass ex:Playlist ;
        sh:property [
          sh:path ex:title ;
          sh:name "title" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ex:tracks ;
          sh:name "tracks" ;
          sh:datatype xsd:string ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:pl1 a ex:Playlist ;
        ex:title "Morning" ;
        ex:tracks ( "Track 1" "Track 2" "Track 3" ) .

      ex:pl2 a ex:Playlist ;
        ex:title "Evening" ;
        ex:tracks ( "Track A" "Track B" ) .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [
      namedNode('http://example.org/pl1'),
      namedNode('http://example.org/pl2'),
    ];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(true);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Playlist', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Playlist', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([
      { title: 'Morning', tracks: ['Track 1', 'Track 2', 'Track 3'] },
      { title: 'Evening', tracks: ['Track A', 'Track B'] },
    ]);
  });

  it('handles cyclic links without infinite recursion and matches full-graph output', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:PersonShape a sh:NodeShape ;
        sh:targetClass ex:Person ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ( ex:knows ex:name ) ;
          sh:name "friendName" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:alice a ex:Person ;
        ex:name "Alice" ;
        ex:knows ex:bob .

      ex:bob a ex:Person ;
        ex:name "Bob" ;
        ex:knows ex:alice .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [
      namedNode('http://example.org/alice'),
      namedNode('http://example.org/bob'),
    ];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(true);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Person', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([
      { name: 'Alice', friendName: 'Bob' },
      { name: 'Bob', friendName: 'Alice' },
    ]);
  });

  it('matches full-graph output when leaf values use rdfl:EnvVariable', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:ConfigShape a sh:NodeShape ;
        sh:targetClass ex:Config ;
        sh:property [
          sh:path ex:endpoint ;
          sh:name "endpoint" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .
      @prefix rdfl: <https://w3id.org/rdf-lens/ontology#> .

      ex:cfg1 a ex:Config ;
        ex:endpoint [
          a rdfl:EnvVariable ;
          rdfl:envKey "RDF_LENS_QUAD_INDEX_TEST_ENDPOINT" ;
          rdfl:envDefault "https://default.example.org/sparql" ;
        ] .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [namedNode('http://example.org/cfg1')];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(true);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Config', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Config', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([{ endpoint: 'https://default.example.org/sparql' }]);
  });

  it('falls back to full graph for sh:inversePath shapes', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:OrgShape a sh:NodeShape ;
        sh:targetClass ex:Organization ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path [ sh:inversePath ex:worksFor ] ;
          sh:name "members" ;
          sh:class ex:Person ;
        ] .

      ex:PersonShape a sh:NodeShape ;
        sh:targetClass ex:Person ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:org1 a ex:Organization ;
        ex:name "VLIZ" .

      ex:alice a ex:Person ;
        ex:name "Alice" ;
        ex:worksFor ex:org1 .

      ex:bob a ex:Person ;
        ex:name "Bob" ;
        ex:worksFor ex:org1 .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);
    const subjects = [namedNode('http://example.org/org1')];

    expect(canUseForwardSubgraph(shapeQuads)).toBe(false);
    const fullResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Organization', subjects, false);
    const indexedResults = executeWithStrategy(shapeQuads, dataQuads, 'http://example.org/Organization', subjects, true);

    expect(indexedResults).toEqual(fullResults);
    expect(indexedResults).toEqual([
      {
        name: 'VLIZ',
        members: [{ name: 'Alice' }, { name: 'Bob' }],
      },
    ]);
  });

  it('falls back to full graph for rdfl:Context shapes', () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix rdfl: <https://w3id.org/rdf-lens/ontology#> .
      @prefix ex: <http://example.org/> .

      ex:ContextShape a sh:NodeShape ;
        sh:targetClass ex:Item ;
        sh:property [
          sh:path ex:ctx ;
          sh:name "ctx" ;
          sh:class rdfl:Context ;
          sh:maxCount 1 ;
        ] .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    expect(canUseForwardSubgraph(shapeQuads)).toBe(false);
  });

  it('passes only each subject reachable quad slice to lens.execute in RdfLens._executeLens', async () => {
    const shapesTtl = `
      @prefix sh: <http://www.w3.org/ns/shacl#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      @prefix ex: <http://example.org/> .

      ex:PersonShape a sh:NodeShape ;
        sh:targetClass ex:Person ;
        sh:property [
          sh:path ex:name ;
          sh:name "name" ;
          sh:datatype xsd:string ;
          sh:maxCount 1 ;
        ] ;
        sh:property [
          sh:path ex:age ;
          sh:name "age" ;
          sh:datatype xsd:integer ;
          sh:maxCount 1 ;
        ] .
    `;

    const dataTtl = `
      @prefix ex: <http://example.org/> .

      ex:p1 a ex:Person ; ex:name "Alice" ; ex:age 30 .
      ex:p2 a ex:Person ; ex:name "Bob" ; ex:age 25 .
      ex:p3 a ex:Person ; ex:name "Carol" ; ex:age 42 .
    `;

    const shapeQuads = parseTurtle(shapesTtl);
    const dataQuads = parseTurtle(dataTtl);

    const component = Object.create(RdfLens.prototype) as any;
    component._shapeQuads = serializeQuads(shapeQuads);
    component._quads = serializeQuads(dataQuads);
    component._resolvedConfig = {
      shapeClass: 'http://example.org/Person',
      multiple: true,
      strict: false,
    };

    const output = await component._executeLens();

    expect(output.count).toBe(3);
    expect(output.data).toEqual([
      { name: 'Alice', age: 30 },
      { name: 'Bob', age: 25 },
      { name: 'Carol', age: 42 },
    ]);

    const personCalls = recordedExecuteCalls.filter(
      (call) => call.lensKey === 'http://example.org/Person'
    );
    expect(personCalls).toHaveLength(3);

    for (const call of personCalls) {
      // Full dataset has 9 quads (3 subjects * 3 quads); each subject slice must only have its own 3 quads.
      expect(call.quads.length).toBe(3);
      expect(call.quads.length).toBeLessThan(dataQuads.length);
      expect(call.quads.every((q) => q.subject.value === call.id.value)).toBe(true);
    }
  });
});
