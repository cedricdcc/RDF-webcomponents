import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  validateTemplateAgainstJson,
  extractAvailableJsonProperties,
} from './template-validator';
import { GeminiClient, DEFAULT_MODEL_CANDIDATES } from './gemini-client';

if (!globalThis.localStorage) {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) || null,
    setItem: (key: string, val: string) => store.set(key, String(val)),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  } as any;
}

describe('template-validator', () => {
  const sampleJson = [
    {
      name: 'Alice Smith',
      role: 'Data Engineer',
      email: 'alice@example.org',
      age: 31,
      city: 'Brussels',
      address: {
        zip: '1000',
        country: 'Belgium',
      },
    },
  ];

  it('extracts available properties correctly from JSON array and nested objects', () => {
    const props = extractAvailableJsonProperties(sampleJson);
    expect(props.has('name')).toBe(true);
    expect(props.has('role')).toBe(true);
    expect(props.has('email')).toBe(true);
    expect(props.has('age')).toBe(true);
    expect(props.has('city')).toBe(true);
    expect(props.has('address')).toBe(true);
    expect(props.has('address.zip')).toBe(true);
    expect(props.has('items')).toBe(true);
  });

  it('validates a correct Mustache template successfully', () => {
    const validTemplate = `
      <div class="cards">
        {{#each items}}
        <article class="person-card">
          <h3>{{name}}</h3>
          {{#role}}<p>Role: {{role}}</p>{{/role}}
          {{#email}}<p><a href="mailto:{{email}}">{{email}}</a></p>{{/email}}
        </article>
        {{/each}}
      </div>
      <style>
        .cards { display: grid; }
      </style>
    `;

    const report = validateTemplateAgainstJson(validTemplate, sampleJson);
    expect(report.valid).toBe(true);
    expect(report.errors.length).toBe(0);
    expect(report.matchedProperties).toContain('name');
    expect(report.matchedProperties).toContain('role');
    expect(report.matchedProperties).toContain('email');
  });

  it('detects unclosed Mustache block tags', () => {
    const unclosedTemplate = `
      <div>
        {{#each items}}
          <h3>{{name}}</h3>
          {{#email}}
            <p>{{email}}</p>
        <!-- Missing closing tag for email -->
        {{/each}}
      </div>
    `;

    const report = validateTemplateAgainstJson(unclosedTemplate, sampleJson);
    expect(report.valid).toBe(false);
    expect(report.errors.some(e => e.type === 'unbalanced_tag')).toBe(true);
  });

  it('flags properties used in template that do not exist in JSON', () => {
    const templateWithUnknownField = `
      <div>
        {{#each items}}
          <h3>{{name}}</h3>
          <p>{{salary}}</p>
          <p>{{department}}</p>
        {{/each}}
      </div>
    `;

    const report = validateTemplateAgainstJson(templateWithUnknownField, sampleJson);
    expect(report.missingProperties).toContain('salary');
    expect(report.missingProperties).toContain('department');
    expect(report.warnings.length).toBeGreaterThan(0);
  });

  it('returns invalid if template is empty', () => {
    const report = validateTemplateAgainstJson('', sampleJson);
    expect(report.valid).toBe(false);
    expect(report.errors[0].type).toBe('syntax');
  });

  it('rejects <script> tags in templates', () => {
    const report = validateTemplateAgainstJson(
      '<div>{{name}}</div><script data-canary="1">alert(1)</script>',
      { name: 'Alice' },
    );
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.type === 'html' && e.tag === 'script')).toBe(true);
  });

  it('rejects inline event handlers on standard and void HTML elements', () => {
    const report = validateTemplateAgainstJson(
      '<div onclick="alert(1)"><img src="x" onerror="alert(2)">{{name}}</div>',
      { name: 'Alice' },
    );
    expect(report.valid).toBe(false);
    expect(report.errors.filter((e) => e.message.includes('inline event handler')).length).toBe(2);
  });

  it('rejects javascript: URIs in attributes', () => {
    const report = validateTemplateAgainstJson(
      '<a href="javascript:alert(1)">{{name}}</a>',
      { name: 'Alice' },
    );
    expect(report.valid).toBe(false);
    expect(report.errors.some((e) => e.message.includes('javascript:'))).toBe(true);
  });

  it('fails closed (valid: false) when an unexpected error occurs during validation', () => {
    const throwingTemplate = {
      trim: () => '<div>{{name}}</div>',
      toString: () => {
        throw new Error('simulated failure');
      },
      includes: () => {
        throw new Error('simulated failure');
      },
    } as unknown as string;

    const report = validateTemplateAgainstJson(throwingTemplate, { name: 'Alice' });
    expect(report.valid).toBe(false);
    expect(report.errors.length).toBeGreaterThan(0);
  });
});

describe('gemini-client fallback logic', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    GeminiClient.clearStoredApiKey();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('falls back to the next model when primary model returns 404', async () => {
    const statusEvents: any[] = [];
    const mockApiKey = 'test-api-key-12345';

    // Mock fetch: models list returns empty (to use defaults), gemini-2.0-flash returns 404, gemini-1.5-flash returns 200
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/models')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          text: async () => 'Not found',
        });
      }
      if (url.includes('gemini-2.0-flash')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          text: async () => JSON.stringify({ error: { message: 'models/gemini-2.0-flash not found' } }),
        });
      }
      if (url.includes('gemini-1.5-flash')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [{ text: '<article><h3>{{name}}</h3></article>' }],
                },
              },
            ],
          }),
        });
      }
      return Promise.reject(new Error('Unexpected URL'));
    });

    const result = await GeminiClient.generateWithFallback('Design a card', {
      apiKey: mockApiKey,
      model: 'gemini-2.0-flash',
      onStatusChange: update => statusEvents.push(update),
    });

    expect(result.modelUsed).toBe('gemini-1.5-flash');
    expect(result.fallbacksTriggered).toContain('gemini-1.5-flash');
    expect(result.text).toContain('<article><h3>{{name}}</h3></article>');

    // Check status events for fallback notification
    const fallbackUpdate = statusEvents.find(e => e.status === 'fallback');
    expect(fallbackUpdate).toBeDefined();
    expect(fallbackUpdate.model).toBe('gemini-1.5-flash');
    expect(fallbackUpdate.previousModel).toBe('gemini-2.0-flash');
  });

  it('seamlessly falls back to local synthesizer when all remote models return 404', async () => {
    const statusEvents: any[] = [];
    const mockApiKey = 'test-api-key-12345';
    const sampleData = [{ name: 'Alice Smith', email: 'alice@example.org', role: 'Staff Researcher' }];

    // Mock fetch: all remote calls return 404
    global.fetch = vi.fn().mockImplementation(() => {
      return Promise.resolve({
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ error: { message: 'Model not found for API version v1beta' } }),
      });
    });

    const result = await GeminiClient.generateWithFallback('Design a profile card', {
      apiKey: mockApiKey,
      localFallback: {
        jsonData: sampleData,
        archetype: 'card',
        prompt: 'Include email and role',
      },
      onStatusChange: update => statusEvents.push(update),
    });

    // Should succeed with the local template synthesizer
    expect(result.modelUsed).toContain('Local');
    expect(result.text).toContain('{{#each items}}');
    expect(result.text).toContain('{{name}}');
    expect(result.text).toContain('{{email}}');

    // Template must validate successfully against the data
    const validation = validateTemplateAgainstJson(result.text, sampleData);
    expect(validation.valid).toBe(true);
    expect(validation.matchedProperties).toContain('name');
  });

  it('sends the API key in the x-goog-api-key header instead of the URL query string', async () => {
    const canaryKey = 'CANARY_API_KEY_12345';
    const capturedRequests: Array<{ url: string; headers: Record<string, string> }> = [];

    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      capturedRequests.push({ url, headers });

      if (url.endsWith('/v1beta/models')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          text: async () => 'Not found',
        });
      }
      if (url.endsWith('/v1/models')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            models: [
              {
                name: 'models/gemini-2.0-flash',
                displayName: 'Gemini 2.0 Flash',
                supportedGenerationMethods: ['generateContent'],
              },
            ],
          }),
        });
      }
      if (url.includes('/v1beta/models/gemini-2.0-flash:generateContent')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          text: async () => JSON.stringify({ error: { message: 'Not found on v1beta' } }),
        });
      }
      if (url.includes('/v1/models/gemini-2.0-flash:generateContent')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [{ text: '<div>hello</div>' }],
                },
              },
            ],
          }),
        });
      }
      return Promise.reject(new Error(`Unexpected URL: ${url}`));
    });

    GeminiClient.clearStoredApiKey();
    const discovered = await GeminiClient.discoverModels(canaryKey);
    expect(discovered).toContain('gemini-2.0-flash');

    const result = await GeminiClient.generateWithFallback('hello', {
      apiKey: canaryKey,
      model: 'gemini-2.0-flash',
    });
    expect(result.text).toBe('<div>hello</div>');

    // Should have captured both v1beta and v1 calls for discoverModels and generateContent
    expect(capturedRequests.length).toBe(4);
    for (const req of capturedRequests) {
      const parsedUrl = new URL(req.url);
      expect(parsedUrl.searchParams.has('key')).toBe(false);
      expect(req.url).not.toContain(canaryKey);
      expect(req.headers['x-goog-api-key']).toBe(canaryKey);
    }
  });

  it('handles local storage operations safely', () => {
    GeminiClient.setStoredApiKey('my-secret-key');
    expect(GeminiClient.getStoredApiKey()).toBe('my-secret-key');
    GeminiClient.clearStoredApiKey();
    expect(GeminiClient.getStoredApiKey()).toBe('');
  });
});

describe('block-converter', () => {
  it('parses template with block annotations into VisualBlock array', async () => {
    const { parseTemplateToBlocks, blocksToTemplate } = await import('./block-converter');
    const annotatedHtml = `
      <div class="rdf-card-grid">
        {{#each items}}
        <article class="rdf-card-item">
          <!-- Block: name -->
          <h3 class="item-title">{{name}}</h3>

          <!-- Block: ? role -->
          {{#role}}<p><strong>Role:</strong> {{role}}</p>{{/role}}
        </article>
        {{/each}}
      </div>
    `;

    const blocks = parseTemplateToBlocks(annotatedHtml);
    expect(blocks.length).toBe(2);
    expect(blocks[0].name).toBe('name');
    expect(blocks[0].type).toBe('property');
    expect(blocks[1].name).toBe('role');
    expect(blocks[1].type).toBe('conditional');

    // Round-trip into template
    const compiled = blocksToTemplate(blocks, 'card');
    expect(compiled).toContain('<!-- Block: name -->');
    expect(compiled).toContain('<!-- Block: ? role -->');
    expect(compiled).toContain('{{#each items}}');
    expect(compiled).toContain('.rdf-card-grid');
  });

  it('validates #if/#else conditionals, @count, and pipe expressions', () => {
    const validTemplate = `
      <div data-total="{{@count}}">
        {{#each items}}
          <ui-avatar>{{name | initials}}</ui-avatar>
          {{#if gt age 30}}
            <span>{{role | uppercase}}</span>
          {{else}}
            <span>Junior</span>
          {{/if}}
        {{/each}}
      </div>
    `;
    const report = validateTemplateAgainstJson(validTemplate, [
      { name: 'Alice Smith', age: 31, role: 'Engineer' },
    ]);
    expect(report.valid).toBe(true);
    expect(report.errors.length).toBe(0);
    expect(report.matchedProperties).toContain('name');
    expect(report.matchedProperties).toContain('age');
    expect(report.matchedProperties).toContain('role');
  });
});

