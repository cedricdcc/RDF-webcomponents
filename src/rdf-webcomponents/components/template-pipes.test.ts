import { describe, expect, it } from 'vitest';
import {
  applySinglePipe,
  applyTemplatePipes,
  evaluateIfCondition,
} from './template-pipes';

describe('template-pipes', () => {
  it('supports RDF URI pipes (compactUri, localName)', () => {
    expect(applyTemplatePipes('http://xmlns.com/foaf/0.1/Person', 'compactUri')).toBe(
      'foaf:Person',
    );
    expect(applyTemplatePipes('https://schema.org/Dataset', 'localName')).toBe('Dataset');
    expect(applyTemplatePipes('http://xmlns.com/foaf/0.1/knows', 'compactUri | localName')).toBe(
      'Knows',
    );
  });

  it('supports date and number formatting pipes via @ui-sdk/core', () => {
    const formattedDate = applyTemplatePipes('2026-05-06', 'formatDate');
    expect(formattedDate).toContain('2026');
    expect(applyTemplatePipes('2026', 'formatDate')).toBe('2026');
    expect(applyTemplatePipes('', 'formatDate')).toBe('');

    expect(applyTemplatePipes(12345, 'formatNumber')).toBe('12,345');
    expect(applyTemplatePipes(1500, 'formatNumber:compact')).toMatch(/1\.5K/i);
    expect(applyTemplatePipes(0.42, 'formatNumber:percent')).toContain('42%');
  });

  it('supports text & badge pipes (initials, uppercase, lowercase, capitalize, truncate)', () => {
    expect(applyTemplatePipes('Ada Lovelace', 'initials')).toBe('AL');
    expect(applyTemplatePipes('Researcher', 'initials')).toBe('RE');
    expect(applyTemplatePipes('', 'initials')).toBe('?');

    expect(applyTemplatePipes('hello', 'uppercase')).toBe('HELLO');
    expect(applyTemplatePipes('HELLO', 'lowercase')).toBe('hello');
    expect(applyTemplatePipes('semantic web', 'capitalize')).toBe('Semantic web');
    expect(applyTemplatePipes('A very long abstract about RDF graphs', 'truncate:11')).toBe(
      'A very long…',
    );
  });

  it('supports collection, default, and progress percent pipes', () => {
    expect(applyTemplatePipes(['RDF', 'SHACL', 'SPARQL'], 'join')).toBe('RDF, SHACL, SPARQL');
    expect(applyTemplatePipes(['RDF', 'SHACL'], 'join:·')).toBe('RDF·SHACL');
    expect(applyTemplatePipes(['a', 'b', 'c'], 'count')).toBe('3');
    expect(applyTemplatePipes('', 'count')).toBe('0');
    expect(applyTemplatePipes('single', 'count')).toBe('1');

    expect(applyTemplatePipes('', 'default:Untitled')).toBe('Untitled');
    expect(applyTemplatePipes([], 'default:None')).toBe('None');
    expect(applyTemplatePipes('Present', 'default:Untitled')).toBe('Present');

    expect(applyTemplatePipes(4, 'percent:5')).toBe('80');
    expect(applyTemplatePipes(150, 'percent:100')).toBe('100');
    expect(applyTemplatePipes('invalid', 'percent:10')).toBe('0');
  });

  it('chains multiple pipes in order', () => {
    expect(
      applyTemplatePipes('http://xmlns.com/foaf/0.1/person', 'localName | capitalize | truncate:6'),
    ).toBe('Person');
    expect(applySinglePipe('hello', 'unknownPipe')).toBe('hello');
  });

  it('evaluates #if truthiness and comparison operators', () => {
    const data: Record<string, unknown> = {
      role: 'Architect',
      score: 85,
      tags: ['RDF', 'Signposting', 'WRX'],
      emptyList: [],
      zero: 0,
    };
    const getVal = (path: string) => data[path];

    expect(evaluateIfCondition('role', getVal)).toBe(true);
    expect(evaluateIfCondition('emptyList', getVal)).toBe(false);
    expect(evaluateIfCondition('zero', getVal)).toBe(false);
    expect(evaluateIfCondition('eq role "Architect"', getVal)).toBe(true);
    expect(evaluateIfCondition('ne role "Intern"', getVal)).toBe(true);
    expect(evaluateIfCondition('gt score 80', getVal)).toBe(true);
    expect(evaluateIfCondition('lt score 90', getVal)).toBe(true);
    expect(evaluateIfCondition('gte score 85', getVal)).toBe(true);
    expect(evaluateIfCondition('lte score 85', getVal)).toBe(true);
    expect(evaluateIfCondition('contains tags "signposting"', getVal)).toBe(true);
    expect(evaluateIfCondition('contains role "arch"', getVal)).toBe(true);
  });
});
