import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

  it('strips javascript: URIs from org-card.html while preserving styles and safe markup', () => {
    const orgCardTemplate = readFileSync(
      join(process.cwd(), 'public/demo/org-card.html'),
      'utf8',
    );
    const data = { items: [{ name: 'Example Org', url: 'javascript:void(0)' }] };
    const rendered = engine.render(orgCardTemplate, data);

    expect(rendered).toContain('Example Org');
    expect(rendered).toContain('<style>');
    expect(rendered).toContain('.org-card');
    expect(rendered).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
  });

  it('strips mixed-case, entity-encoded, vbscript:, and unsafe data: URIs across URL attributes', () => {
    const template = `
      <a id="js" href="{{jsUrl}}">JS</a>
      <a id="mixed" href="{{mixedUrl}}">Mixed</a>
      <a id="entity-raw" href="{{{entityUrl}}}">Entity Raw</a>
      <a id="entity-literal" href="&#106;avascript:void(0)">Entity Literal</a>
      <a id="entity-escaped" href="{{entityUrl}}">Entity Escaped</a>
      <a id="vbs" href="{{vbsUrl}}">VBS</a>
      <a id="data" href="{{dataUrl}}">Data</a>
      <img id="img" src="{{jsUrl}}" />
      <form action="{{jsUrl}}"><button formaction="{{vbsUrl}}">Submit</button></form>
      <ui-accordion-item value="safe" onclick="alert(1)" href="{{jsUrl}}">Item</ui-accordion-item>
    `;
    const rendered = engine.render(template, {
      jsUrl: 'javascript:void(0)',
      mixedUrl: 'JaVaScRiPt:void(0)',
      entityUrl: '&#106;avascript:void(0)',
      vbsUrl: 'vbscript:msgbox(1)',
      dataUrl: 'data:text/html,<script>alert(1)</script>',
    });

    expect(rendered).not.toMatch(/\b(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data):/i);
    expect(rendered).not.toContain('&#106;avascript:');
    expect(rendered).not.toContain('onclick=');
    expect(rendered).toContain('<ui-accordion-item value="safe">Item</ui-accordion-item>');
  });

  it('preserves safe URL schemes and relative/fragment links in href attributes', () => {
    const template = `
      <a href="{{httpsUrl}}" target="_blank">HTTPS</a>
      <a href="{{httpUrl}}">HTTP</a>
      <a href="{{mailtoUrl}}">Mailto</a>
      <a href="{{relUrl}}">Relative</a>
      <a href="{{hashUrl}}">Fragment</a>
    `;
    const rendered = engine.render(template, {
      httpsUrl: 'https://example.org',
      httpUrl: 'http://example.org',
      mailtoUrl: 'mailto:user@example.org',
      relUrl: '/relative/path',
      hashUrl: '#section',
    });

    expect(rendered).toContain('href="https://example.org"');
    expect(rendered).toContain('target="_blank"');
    expect(rendered).toContain('href="http://example.org"');
    expect(rendered).toContain('href="mailto:user@example.org"');
    expect(rendered).toContain('href="/relative/path"');
    expect(rendered).toContain('href="#section"');
  });

  it('escapes HTML special characters in primitive {{this}} loop interpolation', () => {
    const marker = '<b data-canary="unescaped-this">tag</b>';
    const rendered = engine.render(
      '<div>{{#each tags}}<span data-val="{{this}}">{{this}}</span>{{/each}}</div>',
      { tags: [marker, `a & b 'single' "double"`] },
    );

    expect(rendered).not.toContain(marker);
    expect(rendered).toContain(
      '<span data-val="<b data-canary=&quot;unescaped-this&quot;>tag</b>">&lt;b data-canary="unescaped-this"&gt;tag&lt;/b&gt;</span>',
    );
    expect(rendered).toContain(
      '<span data-val="a &amp; b \'single\' &quot;double&quot;">a &amp; b \'single\' "double"</span>',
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
        '<div class="esc">&lt;img src=x onerror="alert(1)"&gt;&lt;ui-badge&gt;ok&lt;/ui-badge&gt;&lt;script&gt;alert(2)&lt;/script&gt;</div>',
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
