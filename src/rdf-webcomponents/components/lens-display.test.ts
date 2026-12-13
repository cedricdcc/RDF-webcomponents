import { afterEach, describe, expect, it, vi } from 'vitest';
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
});
