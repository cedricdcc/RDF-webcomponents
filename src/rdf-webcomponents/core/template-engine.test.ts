import { describe, expect, it } from 'vitest';
import {
  renderTemplate,
  renderAll,
  renderAuto,
  resolvePath,
  usesLegacySyntax,
  TemplateError,
} from './template-engine';

describe('template-engine (intuitive syntax)', () => {
  describe('interpolation', () => {
    it('renders simple values', () => {
      expect(renderTemplate('Hello {{name}}!', { name: 'Alice' })).toBe('Hello Alice!');
    });

    it('tolerates whitespace inside tags', () => {
      expect(renderTemplate('Hello {{ name }}!', { name: 'Alice' })).toBe('Hello Alice!');
    });

    it('renders nested dot-notation paths', () => {
      const data = { address: { street: '123 Main St', city: 'Wonderland' } };
      expect(renderTemplate('{{address.street}}, {{address.city}}', data)).toBe(
        '123 Main St, Wonderland',
      );
    });

    it('renders bracket indexing', () => {
      const data = { users: [{ name: 'Alice' }, { name: 'Bob' }] };
      expect(renderTemplate('{{users[0].name}} and {{users[1].name}}', data)).toBe('Alice and Bob');
    });

    it('escapes HTML in interpolated values by default', () => {
      expect(renderTemplate('{{bio}}', { bio: '<script>alert(1)</script>' })).toBe(
        '&lt;script&gt;alert(1)&lt;/script&gt;',
      );
    });

    it('renders empty string for missing values', () => {
      expect(renderTemplate('[{{missing}}]', {})).toBe('[]');
    });
  });

  describe('pipes', () => {
    it('applies a single pipe', () => {
      expect(renderTemplate('{{name | uppercase}}', { name: 'alice' })).toBe('ALICE');
    });

    it('chains pipes', () => {
      expect(
        renderTemplate('{{type | compactUri | localName}}', {
          type: 'http://xmlns.com/foaf/0.1/Person',
        }),
      ).toContain('Person');
    });

    it('applies pipes with arguments', () => {
      expect(renderTemplate('{{name | truncate:2}}', { name: 'abcdef' })).toBe('ab…');
    });
  });

  describe('loops', () => {
    it('supports {{#each items as item}}', () => {
      const data = { items: [{ name: 'Alice' }, { name: 'Bob' }] };
      expect(renderTemplate('{{#each items as item}}{{item.name}},{{/each}}', data)).toBe(
        'Alice,Bob,',
      );
    });

    it('supports bare {{#each items}} with {{this}}', () => {
      const data = { tags: ['rdf', 'wrx'] };
      expect(renderTemplate('{{#each tags}}{{this | uppercase}},{{/each}}', data)).toBe('RDF,WRX,');
    });

    it('exposes @index, @count, @first and @last', () => {
      const data = { items: ['a', 'b', 'c'] };
      const out = renderTemplate(
        '{{#each items as item}}{{@index}}/{{@count}}{{#if @first}}[first]{{/if}}{{#if @last}}[last]{{/if}};{{/each}}',
        data,
      );
      expect(out).toBe('0/3[first];1/3;2/3[last];');
    });

    it('renders nothing for empty or missing arrays', () => {
      expect(renderTemplate('{{#each items as item}}{{item}}{{/each}}', { items: [] })).toBe('');
      expect(renderTemplate('{{#each items as item}}{{item}}{{/each}}', {})).toBe('');
    });

    it('supports nested loops', () => {
      const data = {
        groups: [
          { name: 'G1', members: ['a', 'b'] },
          { name: 'G2', members: ['c'] },
        ],
      };
      const out = renderTemplate(
        '{{#each groups as group}}{{group.name}}:{{#each group.members as member}}[{{member}}]{{/each}}{{/each}}',
        data,
      );
      expect(out).toBe('G1:[a][b]G2:[c]');
    });

    it('renders an array of items once per item with renderAll', () => {
      expect(renderAll('{{name}}', [{ name: 'Alice' }, { name: 'Bob' }])).toBe('AliceBob');
    });
  });

  describe('conditionals', () => {
    it('supports {{#if}}/{{else}}', () => {
      const template = '{{#if gt score 80}}High{{else}}Low{{/if}}';
      expect(renderTemplate(template, { score: 90 })).toBe('High');
      expect(renderTemplate(template, { score: 50 })).toBe('Low');
    });

    it('supports truthiness conditions', () => {
      const template = '{{#if role}}Has role{{/if}}';
      expect(renderTemplate(template, { role: 'Architect' })).toBe('Has role');
      expect(renderTemplate(template, {})).toBe('');
    });

    it('supports {{#unless}}', () => {
      const template = '{{#unless role}}No role given{{/unless}}';
      expect(renderTemplate(template, {})).toBe('No role given');
      expect(renderTemplate(template, { role: 'Admin' })).toBe('');
    });

    it('supports nested if blocks with else', () => {
      const template =
        '{{#if a}}A{{else}}{{#if b}}B{{else}}C{{/if}}{{/if}}';
      expect(renderTemplate(template, { a: false, b: true })).toBe('B');
      expect(renderTemplate(template, { a: false, b: false })).toBe('C');
      expect(renderTemplate(template, { a: true, b: false })).toBe('A');
    });
  });

  describe('raw interpolation', () => {
    it('sanitizes triple-brace HTML but keeps ui-* elements', () => {
      const template = '{{{widget}}}';
      const data = {
        widget: '<ui-tabs default-value="a"><ui-tabs-panel value="a">Safe</ui-tabs-panel></ui-tabs><script>evil()</script>',
      };
      const out = renderTemplate(template, data);
      expect(out).toContain('<ui-tabs');
      expect(out).toContain('Safe');
      expect(out).not.toContain('<script>');
    });
  });

  describe('error handling', () => {
    it('throws on unknown block types', () => {
      expect(() => renderTemplate('{{#field}}x{{/field}}', {})).toThrow(TemplateError);
    });

    it('throws on unclosed blocks', () => {
      expect(() => renderTemplate('{{#each items as item}}', {})).toThrow(/Unclosed/);
    });

    it('throws on mismatched closing tags', () => {
      expect(() => renderTemplate('{{#if a}}x{{/each}}', {})).toThrow(/Mismatched/);
    });

    it('throws on unexpected closing tags', () => {
      expect(() => renderTemplate('x{{/each}}', {})).toThrow(/Unexpected closing/);
    });

    it('throws on malformed each tags', () => {
      expect(() => renderTemplate('{{#each}}', {})).toThrow(/Invalid each tag/);
    });
  });

  describe('legacy compatibility', () => {
    it('detects legacy-only syntax', () => {
      expect(usesLegacySyntax('{{^field}}x{{/field}}')).toBe(true);
      expect(usesLegacySyntax('${data.name}')).toBe(true);
      expect(usesLegacySyntax('{{name}}')).toBe(false);
      expect(usesLegacySyntax('{{#each items as item}}{{item}}{{/each}}')).toBe(false);
    });

    it('routes legacy templates to the legacy renderer when provided', () => {
      const legacyRender = (template: string) => `legacy:${template}`;
      expect(renderAuto('{{^x}}y{{/x}}', {}, {}, legacyRender)).toBe('legacy:{{^x}}y{{/x}}');
      expect(renderAuto('${data.name}', {}, {}, legacyRender)).toBe('legacy:${data.name}');
    });

    it('uses the new engine for intuitive templates', () => {
      const legacyRender = () => 'should-not-be-used';
      expect(renderAuto('{{name}}', { name: 'Alice' }, {}, legacyRender)).toBe('Alice');
    });
  });

  describe('resolvePath', () => {
    it('resolves nested paths and indices', () => {
      const data = { a: { b: [{ c: 1 }] } };
      expect(resolvePath(data, 'a.b[0].c')).toBe(1);
      expect(resolvePath(data, 'a.b[1].c')).toBeUndefined();
      expect(resolvePath(data, 'missing.deep')).toBeUndefined();
    });
  });
});