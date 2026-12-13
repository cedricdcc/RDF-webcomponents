import { describe, expect, it } from 'vitest';
import { TemplateEngine } from './lens-display';

describe('TemplateEngine', () => {
  const engine = new TemplateEngine();

  it('renders simple value interpolation', () => {
    const template = 'Hello {{name}}!';
    const data = { name: 'Alice' };
    expect(engine.render(template, data)).toBe('Hello Alice!');
  });

  it('renders nested values with dot-notation', () => {
    const template = 'Address: {{address.street}}, {{address.city}}';
    const data = {
      address: {
        street: '123 Main St',
        city: 'Wonderland',
      },
    };
    expect(engine.render(template, data)).toBe('Address: 123 Main St, Wonderland');
  });

  it('renders array indexing with bracket notation', () => {
    const template = 'First user: {{users[0].name}} ({{users[0].role}}), Second user: {{users[1].name}}';
    const data = {
      users: [
        { name: 'Alice', role: 'Admin' },
        { name: 'Bob', role: 'User' },
      ],
    };
    expect(engine.render(template, data)).toBe('First user: Alice (Admin), Second user: Bob');
  });

  it('renders simple array loops using each', () => {
    const template = 'Users: {{#each users}}{{name}} ({{@index}}), {{/each}}';
    const data = {
      users: [
        { name: 'Alice' },
        { name: 'Bob' },
      ],
    };
    expect(engine.render(template, data)).toBe('Users: Alice (0), Bob (1), ');
  });

  it('handles undefined/null values gracefully without throwing', () => {
    const template = 'Name: {{name}}, Nested: {{profile.age}}, Array: {{items[0]}}';
    const data = {
      profile: null,
    };
    expect(engine.render(template, data)).toBe('Name: , Nested: , Array: ');
  });

  it('supports pipes, #if/#else conditionals, @count, nested #each, and ui-* elements', () => {
    const template = `
      <div data-total="{{items | count}}">
        {{#each items}}
          <ui-accordion-item data-count="{{@count}}" data-index="{{@index}}">
            <ui-avatar>{{name | initials}}</ui-avatar>
            <span>{{type | compactUri | localName}}</span>
            <span>{{published | formatDate}}</span>
            {{#if gt score 80}}
              <ui-rating value="{{score | percent:100}}"></ui-rating>
            {{else}}
              <span>Standard</span>
            {{/if}}
            <ul>{{#each tags}}<li>{{this | uppercase}}</li>{{/each}}</ul>
          </ui-accordion-item>
        {{/each}}
      </div>
    `;
    const data = {
      items: [
        {
          name: 'Alice Smith',
          type: 'http://xmlns.com/foaf/0.1/Person',
          published: '2026-05-06',
          score: 90,
          tags: ['rdf', 'wrx'],
        },
        {
          name: 'Bob',
          type: 'https://schema.org/Dataset',
          published: '2025-01-15',
          score: 50,
          tags: [],
        },
      ],
    };

    const rendered = engine.render(template, data);
    expect(rendered).toContain('data-total="2"');
    expect(rendered).toContain('data-count="2" data-index="0"');
    expect(rendered).toContain('<ui-avatar>AS</ui-avatar>');
    expect(rendered).toContain('<span>Person</span>');
    expect(rendered).toContain('2026');
    expect(rendered).toContain('<ui-rating value="90"></ui-rating>');
    expect(rendered).toContain('<li>RDF</li><li>WRX</li>');
    expect(rendered).toContain('<span>Standard</span>');
  });

  it('preserves ui-* custom elements inside triple-brace sanitized HTML', () => {
    const template = '{{{richWidget}}}';
    const data = {
      richWidget: '<ui-tabs default-value="a"><ui-tabs-panel value="a" class="panel" data-panel="a">Safe</ui-tabs-panel></ui-tabs>',
    };
    const rendered = engine.render(template, data);
    expect(rendered).toContain('<ui-tabs');
    expect(rendered).toContain('default-value="a"');
    expect(rendered).toContain('<ui-tabs-panel');
    expect(rendered).toContain('value="a"');
    expect(rendered).toContain('class="panel"');
    expect(rendered).toContain('data-panel="a"');
    expect(rendered).toContain('Safe');
  });

  it('does not re-evaluate template expressions interpolated via ${data.field}', () => {
    const out1 = engine.render('<div>${data.publicTitle}</div>', {
      publicTitle: '{{internalNote}}',
      internalNote: 'CANARY_HIDDEN_FIELD',
    });
    expect(out1).toBe('<div>{{internalNote}}</div>');
    expect(out1).not.toContain('CANARY_HIDDEN_FIELD');

    const out2 = engine.render('<div>${data.publicTitle}</div>', {
      publicTitle: '{{{richField}}}',
      richField: '<span data-canary="inert-html">CANARY_HTML</span>',
    });
    expect(out2).toBe('<div>{{{richField}}}</div>');
    expect(out2).not.toContain('<span data-canary="inert-html">');

    const out3 = engine.render('<div>${data.publicTitle}</div>', {
      publicTitle: '${data.internalNote}',
      internalNote: 'CANARY_DOLLAR_LEAK',
    });
    expect(out3).toBe('<div>${data.internalNote}</div>');
    expect(out3).not.toContain('CANARY_DOLLAR_LEAK');
  });

  it('does not re-evaluate template expressions inside {{#each}} and HTML-escapes primitive {{this}}', () => {
    const out = engine.render('<ul>{{#each tags}}<li>{{this}}</li>{{/each}}</ul>', {
      tags: ['{{internalNote}}', '{{{rawHtml}}}', '${data.internalNote}', '<b>bold</b>'],
      internalNote: 'CANARY_EACH_LEAK',
      rawHtml: '<span data-canary="raw">RAW</span>',
    });
    expect(out).toBe(
      '<ul><li>{{internalNote}}</li><li>{{{rawHtml}}}</li><li>${data.internalNote}</li><li>&lt;b&gt;bold&lt;/b&gt;</li></ul>',
    );
    expect(out).not.toContain('CANARY_EACH_LEAK');
    expect(out).not.toContain('data-canary="raw"');

    const objOut = engine.render('<ul>{{#each items}}<li>{{title}}</li>{{/each}}</ul>', {
      items: [{ title: '{{secret}}', secret: 'CANARY_OBJ_LEAK' }],
      secret: 'CANARY_OUTER_LEAK',
    });
    expect(objOut).toBe('<ul><li>{{secret}}</li></ul>');
    expect(objOut).not.toContain('CANARY_OBJ_LEAK');
    expect(objOut).not.toContain('CANARY_OUTER_LEAK');
  });

  it('does not re-evaluate template expressions inside {{#if}}, {{#field}}, {{^field}}, and {{{field}}}', () => {
    const ifOut = engine.render(
      '{{#if show}}<span>{{msg}}</span>{{else}}<span>{{fallback}}</span>{{/if}}',
      {
        show: true,
        msg: '{{secret}} {{{raw}}} ${data.secret}',
        fallback: 'none',
        secret: 'CANARY_IF_LEAK',
        raw: '<div data-canary="if-raw">RAW</div>',
      },
    );
    expect(ifOut).toBe('<span>{{secret}} {{{raw}}} ${data.secret}</span>');
    expect(ifOut).not.toContain('CANARY_IF_LEAK');
    expect(ifOut).not.toContain('data-canary="if-raw"');

    const sectionOut = engine.render(
      '{{#hasNote}}<p>{{note}}</p>{{/hasNote}}{{^missing}}<p>{{fallback}}</p>{{/missing}}',
      {
        hasNote: true,
        note: '{{secret}}',
        missing: '',
        fallback: '${data.secret}',
        secret: 'CANARY_SECTION_LEAK',
      },
    );
    expect(sectionOut).toBe('<p>{{secret}}</p><p>${data.secret}</p>');
    expect(sectionOut).not.toContain('CANARY_SECTION_LEAK');

    const tripleOut = engine.render('<div>{{{rich}}}</div>', {
      rich: '<p>{{secret}} ${data.secret}</p>',
      secret: 'CANARY_TRIPLE_LEAK',
    });
    expect(tripleOut).toBe('<div><p>{{secret}} ${data.secret}</p></div>');
    expect(tripleOut).not.toContain('CANARY_TRIPLE_LEAK');
  });

  it('preserves literal unmatched braces in static CSS, JSON snippets, and unclosed tags', () => {
    const template = `
      <style>@media (min-width: 600px) { .card { color: red; }}</style>
      <script type="application/json">{"a": {"b": 1}}</script>
      <p>{{name}}</p>
      <span>{{unclosed</span>
      <span>{{{unclosedTriple</span>
      <span>\${unclosedDollar</span>
    `;
    const rendered = engine.render(template, { name: '{{literal}}' });
    expect(rendered).toContain('@media (min-width: 600px) { .card { color: red; }}');
    expect(rendered).toContain('{"a": {"b": 1}}');
    expect(rendered).toContain('<p>{{literal}}</p>');
    expect(rendered).toContain('<span>{{unclosed</span>');
    expect(rendered).toContain('<span>{{{unclosedTriple</span>');
    expect(rendered).toContain('<span>${unclosedDollar</span>');
  });

  it('escapes HTML special characters in primitive {{this}} loop interpolation', () => {
    const marker = '<b data-canary="unescaped-this">tag</b>';
    const rendered = engine.render(
      '<div>{{#each tags}}<span>{{this}}</span>{{/each}}</div>',
      { tags: [marker, `a & b 'single' "double"`] },
    );

    expect(rendered).not.toContain(marker);
    expect(rendered).toContain(
      '<span>&lt;b data-canary=&quot;unescaped-this&quot;&gt;tag&lt;/b&gt;</span>',
    );
    expect(rendered).toContain(
      '<span>a &amp; b &#39;single&#39; &quot;double&quot;</span>',
    );
  });

  it('handles whitespace inside {{ this }}, $ replacement patterns, null/undefined, and pipes in primitive loops', () => {
    const rendered = engine.render(
      '{{#each tags}}[{{ this }}|{{ this | uppercase }}]{{/each}}',
      { tags: ["$& $' $` $$", null, undefined, '<tag>'] },
    );

    expect(rendered).toBe(
      "[$&amp; $&#39; $` $$|$&amp; $&#39; $` $$][|][|][&lt;tag&gt;|&lt;TAG&gt;]",
    );
  });

  it('sanitizes triple-brace {{{this}}} in primitive loops without breaking double-brace escaping', () => {
    const rendered = engine.render(
      '{{#each items}}<div class="raw">{{{this}}}</div><div class="esc">{{this}}</div>{{/each}}',
      {
        items: [
          '<img src=x onerror="alert(1)"><ui-badge>ok</ui-badge><script>alert(2)</script>',
        ],
      },
    );

    expect(rendered).toBe(
      '<div class="raw"><img src="x"><ui-badge>ok</ui-badge></div>' +
        '<div class="esc">&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;ui-badge&gt;ok&lt;/ui-badge&gt;&lt;script&gt;alert(2)&lt;/script&gt;</div>',
    );
  });

  it('strips inline event handlers from ui-* custom elements in triple-brace HTML', () => {
    const rendered = engine.render('<div>{{{description}}}</div>', {
      description: '<ui-box tabindex="0" onfocus="void(0)" data-canary="dp-bypass">hi</ui-box>',
    });
    expect(rendered).toBe('<div><ui-box tabindex="0" data-canary="dp-bypass">hi</ui-box></div>');
    expect(/\bonfocus\s*=/i.test(rendered)).toBe(false);

    const mixedHandlers = engine.render('{{{widget}}}', {
      widget:
        '<ui-tabs default-value="a" ONFOCUS="alert(1)" OnClick="alert(2)" onerror="alert(3)" onanimationstart="alert(4)">' +
        '<ui-tabs-panel value="a" class="tab-panel" data-id="1" onclick="alert(5)">Safe</ui-tabs-panel>' +
        '</ui-tabs>',
    });
    expect(/\bon(?:focus|click|error|animationstart)\s*=/i.test(mixedHandlers)).toBe(false);
    expect(mixedHandlers).toContain('default-value="a"');
    expect(mixedHandlers).toContain('value="a"');
    expect(mixedHandlers).toContain('class="tab-panel"');
    expect(mixedHandlers).toContain('data-id="1"');
    expect(mixedHandlers).toContain('Safe');
  });

  it('disallows customized built-in elements and unsafe attributes in triple-brace HTML', () => {
    const rendered = engine.render('{{{content}}}', {
      content:
        '<div is="ui-box" onfocus="alert(1)">Built-in</div>' +
        '<ui-box srcdoc="<script>alert(1)</script>" formaction="javascript:alert(1)" href="javascript:alert(1)">Safe</ui-box>',
    });
    expect(rendered).not.toContain('is="ui-box"');
    expect(/\bonfocus\s*=/i.test(rendered)).toBe(false);
    expect(/\bsrcdoc\s*=/i.test(rendered)).toBe(false);
    expect(/\bformaction\s*=/i.test(rendered)).toBe(false);
    expect(/javascript:/i.test(rendered)).toBe(false);
    expect(rendered).toContain('Built-in');
    expect(rendered).toContain('<ui-box>Safe</ui-box>');
  });
});
