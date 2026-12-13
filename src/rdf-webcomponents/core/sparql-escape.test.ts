import { describe, expect, it } from 'vitest';
import {
  clampCbdDepth,
  formatSparqlIri,
  formatSparqlLimit,
  formatSparqlString,
  MAX_CBD_DEPTH,
  MIN_CBD_DEPTH,
} from './sparql-escape';

describe('formatSparqlIri', () => {
  it('formats valid HTTP/HTTPS, URN, and Unicode IRIs', () => {
    expect(formatSparqlIri('https://example.org/resource/1')).toBe('<https://example.org/resource/1>');
    expect(formatSparqlIri('http://example.org/path?a=1&b=2#frag')).toBe('<http://example.org/path?a=1&b=2#frag>');
    expect(formatSparqlIri('urn:isbn:0451450523')).toBe('<urn:isbn:0451450523>');
    expect(formatSparqlIri('https://example.org/café')).toBe('<https://example.org/café>');
  });

  it('trims leading and trailing whitespace around valid IRIs', () => {
    expect(formatSparqlIri('  https://example.org/s1  ')).toBe('<https://example.org/s1>');
  });

  it('rejects empty or whitespace-only strings', () => {
    expect(() => formatSparqlIri('')).toThrow(/empty/i);
    expect(() => formatSparqlIri('   \t\n  ')).toThrow(/empty/i);
  });

  it('rejects IRIs containing forbidden SPARQL IRIREF characters', () => {
    const forbiddenInputs = [
      'http://example.org/C> . ?s ?p ?o } # CANARY',
      'http://example.org/<bad>',
      'http://example.org/"quote"',
      'http://example.org/{brace}',
      'http://example.org/a|b',
      'http://example.org/a^b',
      'http://example.org/a`b',
      'http://example.org/a\\b',
    ];

    for (const input of forbiddenInputs) {
      expect(() => formatSparqlIri(input), `expected to reject ${input}`).toThrow(/forbidden/i);
    }
  });

  it('rejects IRIs containing internal whitespace or control characters', () => {
    expect(() => formatSparqlIri('http://example.org/a b')).toThrow(/forbidden/i);
    expect(() => formatSparqlIri('http://example.org/a\nb')).toThrow(/forbidden/i);
    expect(() => formatSparqlIri('http://example.org/a\tb')).toThrow(/forbidden/i);
    expect(() => formatSparqlIri('http://example.org/a\u0000b')).toThrow(/forbidden/i);
    expect(() => formatSparqlIri('\u0000http://example.org/a')).toThrow(/forbidden/i);
    expect(() => formatSparqlIri('http://example.org/a\u001fb')).toThrow(/forbidden/i);
  });

  it('rejects inputs without a valid URI scheme or with malformed URI syntax', () => {
    expect(() => formatSparqlIri('example.org/resource')).toThrow(/scheme/i);
    expect(() => formatSparqlIri('/relative/path')).toThrow(/scheme/i);
    expect(() => formatSparqlIri('123://example.org')).toThrow(/scheme/i);
    expect(() => formatSparqlIri('http://')).toThrow(/malformed/i);
  });
});

describe('formatSparqlString', () => {
  it('wraps plain strings in double quotes', () => {
    expect(formatSparqlString('hello world')).toBe('"hello world"');
    expect(formatSparqlString('')).toBe('""');
  });

  it('escapes quotes, backslashes, and control whitespace per STRING_LITERAL2', () => {
    expect(formatSparqlString('x" . ?s ?p2 ?o2 # CANARY_VAL')).toBe(
      '"x\\" . ?s ?p2 ?o2 # CANARY_VAL"',
    );
    expect(formatSparqlString('a\\b"c\nd\re\tf\bg\fh')).toBe(
      '"a\\\\b\\"c\\nd\\re\\tf\\bg\\fh"',
    );
    expect(formatSparqlString('trailing\\')).toBe('"trailing\\\\"');
  });
});

describe('formatSparqlLimit', () => {
  it('returns empty string when limit is undefined', () => {
    expect(formatSparqlLimit(undefined)).toBe('');
  });

  it('formats positive safe integers', () => {
    expect(formatSparqlLimit(1)).toBe('LIMIT 1');
    expect(formatSparqlLimit(100)).toBe('LIMIT 100');
  });

  it('throws RangeError for zero, negative, non-integer, NaN, Infinity, or non-number values', () => {
    const invalidLimits: unknown[] = [
      0,
      -1,
      -100,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '10 } UNION { ?s ?p ?o',
    ];

    for (const value of invalidLimits) {
      expect(() => formatSparqlLimit(value as number), `expected RangeError for ${String(value)}`).toThrow(
        RangeError,
      );
    }
  });
});

describe('clampCbdDepth', () => {
  it('clamps depth to [MIN_CBD_DEPTH, MAX_CBD_DEPTH]', () => {
    expect(clampCbdDepth(3)).toBe(3);
    expect(clampCbdDepth(0)).toBe(MIN_CBD_DEPTH);
    expect(clampCbdDepth(-5)).toBe(MIN_CBD_DEPTH);
    expect(clampCbdDepth(50)).toBe(MAX_CBD_DEPTH);
    expect(clampCbdDepth(2.9)).toBe(2);
    expect(clampCbdDepth(Number.NaN)).toBe(2);
    expect(clampCbdDepth(Number.POSITIVE_INFINITY)).toBe(MAX_CBD_DEPTH);
    expect(clampCbdDepth(Number.NEGATIVE_INFINITY)).toBe(MIN_CBD_DEPTH);
  });
});
