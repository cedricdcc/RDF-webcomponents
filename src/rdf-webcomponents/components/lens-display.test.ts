import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TemplateEngine, shouldShowLensDisplayEmptyState } from './lens-display';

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
      <pre class="json">{"a": {"b": 1}}</pre>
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

  describe('loadTemplate', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('deduplicates concurrent in-flight template fetches for the same URL and caches resolved output', async () => {
      const localEngine = new TemplateEngine();
      let resolveFetch!: (value: Response) => void;
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      );

      const p1 = localEngine.loadTemplate('https://example.org/card.html');
      const p2 = localEngine.loadTemplate('https://example.org/card.html');

      expect(fetchMock).toHaveBeenCalledTimes(1);

      resolveFetch(new Response('<article>{{name}}</article>', { status: 200 }));
      const [t1, t2] = await Promise.all([p1, p2]);

      expect(t1).toBe('<article>{{name}}</article>');
      expect(t2).toBe('<article>{{name}}</article>');

      // Subsequent call hits templateCache without another fetch
      const t3 = await localEngine.loadTemplate('https://example.org/card.html');
      expect(t3).toBe('<article>{{name}}</article>');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('clears failed in-flight promises so subsequent retries fetch again', async () => {
      const localEngine = new TemplateEngine();
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('Server Error', { status: 500, statusText: 'Internal Server Error' }))
        .mockResolvedValueOnce(new Response('<p>Recovered</p>', { status: 200 }));

      const p1 = localEngine.loadTemplate('https://example.org/flaky.html');
      const p2 = localEngine.loadTemplate('https://example.org/flaky.html');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      await expect(p1).rejects.toThrow(/Failed to load template: 500/);
      await expect(p2).rejects.toThrow(/Failed to load template: 500/);

      // Retry should issue a fresh fetch and succeed
      const recovered = await localEngine.loadTemplate('https://example.org/flaky.html');
      expect(recovered).toBe('<p>Recovered</p>');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('clearCache clears both cached templates and in-flight entries', async () => {
      const localEngine = new TemplateEngine();
      let resolveFirst!: (value: Response) => void;
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(
          () =>
            new Promise<Response>((resolve) => {
              resolveFirst = resolve;
            }),
        )
        .mockResolvedValueOnce(new Response('<p>Fresh</p>', { status: 200 }));

      const first = localEngine.loadTemplate('https://example.org/reset.html');
      localEngine.clearCache();

      const second = await localEngine.loadTemplate('https://example.org/reset.html');
      expect(second).toBe('<p>Fresh</p>');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      resolveFirst(new Response('<p>Stale</p>', { status: 200 }));
      await expect(first).resolves.toBe('<p>Stale</p>');
    });
  });

  describe('HTML sanitization', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('sanitizes remote templates loaded over localhost HTTP (strips iframe and script while keeping interpolation)', async () => {
      const inertTemplate =
        '<div data-canary="unsanitized-tpl"><iframe src="about:blank" data-canary="unsanitized-iframe"></iframe><script>window.__xss = true;</script><p>{{name}}</p></div>';

      const server = createServer((_, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(inertTemplate);
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const templateUrl = `http://127.0.0.1:${port}/template.html`;

      try {
        const localEngine = new TemplateEngine();
        const fetchedTemplate = await localEngine.loadTemplate(templateUrl);
        const renderedHtml = localEngine.render(fetchedTemplate, { name: 'Alice' });

        expect(renderedHtml).toContain('Alice');
        expect(renderedHtml).toContain('data-canary="unsanitized-tpl"');
        expect(renderedHtml).not.toContain('<iframe');
        expect(renderedHtml).not.toContain('unsanitized-iframe');
        expect(renderedHtml).not.toContain('<script');
        expect(renderedHtml).not.toContain('window.__xss');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('strips script, iframe, object, embed, on* handlers, and unsafe URI schemes from inline templates', () => {
      const maliciousTemplate = `
        <div onclick="alert(1)">
          <script>alert('xss')</script>
          <iframe src="https://evil.example/frame"></iframe>
          <object data="https://evil.example/obj"></object>
          <embed src="https://evil.example/embed">
          <img src="x" onerror="alert(2)">
          <a href="javascript:alert(3)" target="_blank">Bad JS Link</a>
          <a href="data:text/html,<script>alert(4)</script>">Bad Data Link</a>
          <ui-avatar onclick="alert(5)" ONMOUSEOVER="alert(6)" data-role="badge">{{name | initials}}</ui-avatar>
          <p>{{name}}</p>
        </div>
      `;

      const rendered = engine.render(maliciousTemplate, { name: 'Alice Smith' });

      expect(rendered).toContain('Alice Smith');
      expect(rendered).toContain('<ui-avatar data-role="badge">AS</ui-avatar>');
      expect(rendered).not.toContain('<script');
      expect(rendered).not.toContain('<iframe');
      expect(rendered).not.toContain('<object');
      expect(rendered).not.toContain('<embed');
      expect(rendered).not.toMatch(/\bonclick\s*=/i);
      expect(rendered).not.toMatch(/\bonerror\s*=/i);
      expect(rendered).not.toMatch(/\bonmouseover\s*=/i);
      expect(rendered).not.toContain('javascript:');
      expect(rendered).not.toContain('data:text/html');
    });

    it('strips on* event handlers from ui-* elements inside triple-brace interpolations', () => {
      const template = '{{{widget}}}';
      const rendered = engine.render(template, {
        widget: '<ui-button variant="primary" onclick="alert(1)" onfocus="alert(2)">Safe</ui-button>',
      });

      expect(rendered).toContain('<ui-button variant="primary">Safe</ui-button>');
      expect(rendered).not.toMatch(/\bonclick\s*=/i);
      expect(rendered).not.toMatch(/\bonfocus\s*=/i);
    });

    it('preserves leading and trailing <style> blocks, <ui-*> elements, and safe links', () => {
      const template = `
        <style>.lead { color: navy; }</style>
        <article class="person-card">
          <ui-avatar>{{name | initials}}</ui-avatar>
          <h3>{{name}}</h3>
          <a href="mailto:{{email}}" target="_blank" rel="noopener noreferrer">{{email}}</a>
        </article>
        <style>.person-card { border: 1px solid #e2e8f0; }</style>
      `;

      const rendered = engine.render(template, {
        name: 'Alice Smith',
        email: 'alice@example.org',
      });

      expect(rendered).toContain('<style>.lead { color: navy; }</style>');
      expect(rendered).toContain('<style>.person-card { border: 1px solid #e2e8f0; }</style>');
      expect(rendered).toContain('<ui-avatar>AS</ui-avatar>');
      expect(rendered).toContain('href="mailto:alice@example.org"');
      expect(rendered).toContain('target="_blank"');
    });
  });

  describe('loadTemplate URL scheme validation', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('rejects disallowed URL schemes without invoking fetch', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const localEngine = new TemplateEngine();

      const disallowedUrls = [
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'file:///etc/passwd',
        '  javascript:alert(1)',
        '',
        '   ',
      ];

      for (const badUrl of disallowedUrls) {
        await expect(localEngine.loadTemplate(badUrl)).rejects.toThrow();
      }

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('allows http:, https:, blob:, and relative template URLs', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        new Response('<p>{{name}}</p>', { status: 200 }),
      );
      const localEngine = new TemplateEngine();

      const allowedUrls = [
        'http://example.com/card.html',
        'https://example.com/card.html',
        'blob:https://example.com/550e8400-e29b-41d4-a716-446655440000',
        'person-card.html',
        './demo/person-card.html',
        '/demo/person-card.html',
      ];

      for (const url of allowedUrls) {
        const tpl = await localEngine.loadTemplate(url);
        expect(tpl).toBe('<p>{{name}}</p>');
      }

      expect(fetchSpy).toHaveBeenCalledTimes(allowedUrls.length);
    });
  });
});

describe('shouldShowLensDisplayEmptyState', () => {
  it('returns true when data is null or an empty array and no loading or error is active', () => {
    expect(shouldShowLensDisplayEmptyState(null, false, null, null)).toBe(true);
    expect(shouldShowLensDisplayEmptyState(undefined, false, null, null)).toBe(true);
    expect(shouldShowLensDisplayEmptyState([], false, null, null)).toBe(true);
  });

  it('returns false when data is populated', () => {
    expect(shouldShowLensDisplayEmptyState({ name: 'Alice' }, false, null, null)).toBe(false);
    expect(shouldShowLensDisplayEmptyState([{ name: 'Alice' }], false, null, null)).toBe(false);
  });

  it('returns false while loading or when an error or configError is active', () => {
    expect(shouldShowLensDisplayEmptyState(null, true, null, null)).toBe(false);
    expect(shouldShowLensDisplayEmptyState([], true, null, null)).toBe(false);
    expect(shouldShowLensDisplayEmptyState(null, false, 'Render failed', null)).toBe(false);
    expect(shouldShowLensDisplayEmptyState([], false, null, 'Invalid config')).toBe(false);
  });
});
