/**
 * @fileoverview Subject-based quad indexing for multi-subject rdf-lens extraction
 * @module rdf-webcomponents/core/quad-index
 *
 * Pre-indexes a quad array by subject once per extraction run so each subject
 * can be passed only its forward-reachable subgraph instead of the full dataset.
 */

import type { Quad, Term } from '@rdfjs/types';

export const SHACL_INVERSE_PATH = 'http://www.w3.org/ns/shacl#inversePath';
export const RDFL_CONTEXT = 'https://w3id.org/rdf-lens/ontology#Context';

/**
 * Computes a collision-free key for an RDF term combining termType and value.
 */
function termKey(term: Term): string {
  return `${term.termType}:${term.value}`;
}

/**
 * Groups quads by subject term key (`${term.termType}:${term.value}`) while
 * preserving original quad order within each subject bucket.
 */
export function buildSubjectQuadIndex(quads: readonly Quad[]): Map<string, Quad[]> {
  const index = new Map<string, Quad[]>();

  for (const quad of quads) {
    const key = termKey(quad.subject);
    let bucket = index.get(key);
    if (!bucket) {
      bucket = [];
      index.set(key, bucket);
    }
    bucket.push(quad);
  }

  return index;
}

/**
 * Returns `false` when `shapeQuads` references `sh:inversePath` or `rdfl:Context`,
 * which require incoming-edge lookups or the full dataset context respectively.
 */
export function canUseForwardSubgraph(shapeQuads: readonly Quad[]): boolean {
  for (const quad of shapeQuads) {
    if (
      quad.predicate.value === SHACL_INVERSE_PATH ||
      quad.object.value === SHACL_INVERSE_PATH ||
      quad.subject.value === SHACL_INVERSE_PATH ||
      quad.predicate.value === RDFL_CONTEXT ||
      quad.object.value === RDFL_CONTEXT ||
      quad.subject.value === RDFL_CONTEXT
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Runs a visited-set breadth-first traversal from `root` over `NamedNode` and
 * `BlankNode` objects to collect all forward-reachable quads without duplicates.
 */
export function collectReachableQuads(
  root: Term,
  index: ReadonlyMap<string, Quad[]>
): Quad[] {
  const visited = new Set<string>([termKey(root)]);
  const queue: Term[] = [root];
  const reachable: Quad[] = [];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];
    const outgoing = index.get(termKey(current));
    if (!outgoing) {
      continue;
    }

    for (const quad of outgoing) {
      reachable.push(quad);

      const obj = quad.object;
      if (obj.termType === 'NamedNode' || obj.termType === 'BlankNode') {
        const objKey = termKey(obj);
        if (!visited.has(objKey)) {
          visited.add(objKey);
          queue.push(obj);
        }
      }
    }
  }

  return reachable;
}
