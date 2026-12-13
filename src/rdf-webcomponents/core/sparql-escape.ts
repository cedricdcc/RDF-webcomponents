/**
 * @fileoverview Shared SPARQL 1.1 term serialization and validation helpers.
 * @module rdf-webcomponents/core/sparql-escape
 */

/**
 * Characters forbidden inside a SPARQL 1.1 IRIREF production:
 * IRIREF ::= '<' ([^<>"{}|^`\]-[#x00-#x20])* '>'
 * Also rejects DEL (#x7F) and any Unicode whitespace.
 */
const FORBIDDEN_IRI_CHARS = /[\u0000-\u0020\u007F<>"{}|^`\\]|\s/;

/**
 * RFC 3986 URI scheme prefix: ALPHA *( ALPHA / DIGIT / "+" / "-" / "." ) ":"
 */
const URI_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/;

const SPARQL_STRING_ESCAPE_MAP: Record<string, string> = {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\b': '\\b',
  '\f': '\\f',
};

export const MIN_CBD_DEPTH = 1;
export const MAX_CBD_DEPTH = 10;

/**
 * Validates and formats an IRI as a SPARQL 1.1 IRIREF (`<...>`).
 *
 * Trims surrounding whitespace, then rejects empty strings, control characters
 * (`\u0000-\u0020`, `\u007F`), internal whitespace, forbidden IRIREF characters
 * (`<`, `>`, `"`, `{`, `}`, `|`, `^`, `` ` ``, `\`), and inputs without a valid
 * URI scheme.
 */
export function formatSparqlIri(iri: string): string {
  if (typeof iri !== 'string') {
    throw new Error('Invalid SPARQL IRI: value must be a string');
  }

  const trimmed = iri.trim();
  if (!trimmed) {
    throw new Error('Invalid SPARQL IRI: value must not be empty');
  }

  if (FORBIDDEN_IRI_CHARS.test(trimmed)) {
    throw new Error(`Invalid SPARQL IRI: contains forbidden characters: ${JSON.stringify(trimmed)}`);
  }

  if (!URI_SCHEME_PATTERN.test(trimmed)) {
    throw new Error(`Invalid SPARQL IRI: missing or invalid URI scheme: ${JSON.stringify(trimmed)}`);
  }

  try {
    // Validate overall URI/IRI syntax without mutating the original IRI representation.
    new URL(trimmed);
  } catch {
    throw new Error(`Invalid SPARQL IRI: malformed URI: ${JSON.stringify(trimmed)}`);
  }

  return `<${trimmed}>`;
}

/**
 * Escapes and formats a string as a SPARQL 1.1 `STRING_LITERAL2` (`"..."`).
 *
 * Escapes `\`, `"`, `\n`, `\r`, `\t`, `\b`, and `\f` in a single pass.
 */
export function formatSparqlString(value: string): string {
  if (typeof value !== 'string') {
    throw new TypeError('Invalid SPARQL string literal: value must be a string');
  }

  const escaped = value.replace(/[\\"\n\r\t\b\f]/g, (ch) => SPARQL_STRING_ESCAPE_MAP[ch]);
  return `"${escaped}"`;
}

/**
 * Validates and formats an optional SPARQL `LIMIT` clause.
 *
 * Returns an empty string when `limit` is `undefined`. Throws a `RangeError`
 * for non-integer, zero, negative, `NaN`, or non-finite values.
 */
export function formatSparqlLimit(limit?: number): string {
  if (limit === undefined) {
    return '';
  }

  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit <= 0) {
    throw new RangeError(`Invalid SPARQL LIMIT value: ${String(limit)}. Expected a positive safe integer.`);
  }

  return `LIMIT ${limit}`;
}

/**
 * Clamps a CBD traversal depth to a safe bounded positive integer (`[1, 10]`).
 */
export function clampCbdDepth(depth: number, defaultDepth = 2): number {
  if (typeof depth !== 'number' || Number.isNaN(depth)) {
    return defaultDepth;
  }

  if (!Number.isFinite(depth)) {
    return depth > 0 ? MAX_CBD_DEPTH : MIN_CBD_DEPTH;
  }

  return Math.min(MAX_CBD_DEPTH, Math.max(MIN_CBD_DEPTH, Math.floor(depth)));
}
