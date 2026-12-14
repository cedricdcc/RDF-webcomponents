import { describe, expect, it } from 'vitest';
import { synthesizeLocalTemplate } from './block-converter';
import {
  escapeHtml,
  evaluateMustacheTemplate,
  generatePreviewDocument,
  resolveAllowedBundleUrl,
} from './template-evaluator';

describe('template-evaluator', () => {
  const sampleData = [
    {
      name: 'Alice Smith',
      role: 'Data Engineer',
      email: 'alice@example.org',
      age: 31,
      city: 'Brussels',
    },
    {
      name: 'Bob Johnson',
      role: 'Architect',
      email: '',
      age: 42,
    },
  ];

  it('evaluates simple interpolation and conditionals in {{#each items}}', () => {
    const template = `
      <div class="cards">
        {{#each items}}
          <article>
            <h3>{{name}}</h3>
            {{#role}}<p class="role">{{role}}</p>{{/role}}
            {{#email}}<p class="email">{{email}}</p>{{/email}}
            {{^email}}<p class="no-email">No email provided</p>{{/email}}
          </article>
        {{/each}}
      </div>
    `;

    const rendered = evaluateMustacheTemplate(template, sampleData);

    expect(rendered).toContain('<h3>Alice Smith</h3>');
    expect(rendered).toContain('<p class="role">Data Engineer</p>');
    expect(rendered).toContain('<p class="email">alice@example.org</p>');

    expect(rendered).toContain('<h3>Bob Johnson</h3>');
    expect(rendered).toContain('<p class="role">Architect</p>');
    expect(rendered).toContain('<p class="no-email">No email provided</p>');
    expect(rendered).not.toContain('<p class="email">bob');
  });

  it('renders index correctly with {{@index}}', () => {
    const template = `{{#each items}}Item #{{@index}}: {{name}} | {{/each}}`;
    const rendered = evaluateMustacheTemplate(template, sampleData);
    expect(rendered).toBe('Item #0: Alice Smith | \nItem #1: Bob Johnson | ');
  });

  it('handles nested dot notation values', () => {
    const complexData = [
      {
        title: 'Project Alpha',
        details: {
          author: 'Charlie',
          stats: { views: 150 },
        },
      },
    ];

    const template = `{{#each items}}<h1>{{title}}</h1><p>Author: {{details.author}} (Views: {{details.stats.views}})</p>{{/each}}`;
    const rendered = evaluateMustacheTemplate(template, complexData);

    expect(rendered).toContain('Author: Charlie (Views: 150)');
  });

  it('handles empty template or missing data gracefully', () => {
    expect(evaluateMustacheTemplate('', sampleData)).toBe('');
    expect(evaluateMustacheTemplate('<h3>{{name}}</h3>', null)).toBe('<h3></h3>');
  });

  it('generates a complete HTML document with viewport and resets', () => {
    const doc = generatePreviewDocument('<div class="test">Hello World</div>');
    expect(doc).toContain('<!DOCTYPE html>');
    expect(doc).toContain('<meta name="viewport"');
    expect(doc).toContain('<div class="test">Hello World</div>');
  });

  it('evaluates pipes, #if/#else, @count, and ui-* bundle injection', () => {
    const template = `
      <p>Total: {{@count}}</p>
      {{#each items}}
        <ui-avatar>{{name | initials}}</ui-avatar>
        {{#if eq role "Architect"}}
          <span class="arch">{{role | uppercase}}</span>
        {{else}}
          <span class="other">{{role | truncate:4}}</span>
        {{/if}}
      {{/each}}
    `;
    const rendered = evaluateMustacheTemplate(template, sampleData);
    expect(rendered).toContain('<p>Total: 2</p>');
    expect(rendered).toContain('<ui-avatar>AS</ui-avatar>');
    expect(rendered).toContain('<span class="other">Data…</span>');
    expect(rendered).toContain('<span class="arch">ARCHITECT</span>');

    const doc = generatePreviewDocument('<ui-accordion></ui-accordion>', {
      bundleUrl: '/lens-display.js',
    });
    expect(doc).toContain('<script type="module" src="/lens-display.js"></script>');
    expect(doc).toContain('ui-accordion');
  });

  it('strips javascript: URIs from synthesized templates while preserving styles and widgets', () => {
    const testData = { items: [{ name: 'Example Org', url: 'javascript:void(0)' }] };
    const template = synthesizeLocalTemplate(testData.items, 'card');
    const rendered = evaluateMustacheTemplate(template, testData);

    expect(rendered).toContain('Example Org');
    expect(rendered).toContain('<style>');
    expect(rendered).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
  });

  it('strips mixed-case, entity-encoded, vbscript:, and unsafe data: URIs across URL attributes', () => {
    const template = `
      {{#each items}}
        <a href="{{jsUrl}}">JS</a>
        <a href="{{mixedUrl}}">Mixed</a>
        <a href="{{{entityUrl}}}">Entity Raw</a>
        <a href="&#106;avascript:void(0)">Entity Literal</a>
        <a href="{{vbsUrl}}">VBS</a>
        <a href="{{dataUrl}}">Data</a>
        <img src="{{jsUrl}}" />
        <form action="{{jsUrl}}"><button formaction="{{vbsUrl}}">Go</button></form>
        <ui-collapsible onclick="alert(1)"><ui-collapsible-panel hidden>Safe</ui-collapsible-panel></ui-collapsible>
      {{/each}}
    `;
    const rendered = evaluateMustacheTemplate(template, {
      items: [
        {
          jsUrl: 'javascript:void(0)',
          mixedUrl: 'JaVaScRiPt:void(0)',
          entityUrl: '&#106;avascript:void(0)',
          vbsUrl: 'vbscript:msgbox(1)',
          dataUrl: 'data:text/html,<script>alert(1)</script>',
        },
      ],
    });

    expect(rendered).not.toMatch(/\b(?:href|src|action|formaction)\s*=\s*["']?\s*(?:javascript|vbscript|data):/i);
    expect(rendered).not.toContain('&#106;avascript:');
    expect(rendered).not.toContain('onclick=');
    expect(rendered).toContain('<ui-collapsible>');
    expect(rendered).toContain('<ui-collapsible-panel hidden="">Safe</ui-collapsible-panel>');
  });

  it('preserves safe URLs in href attributes', () => {
    const template = `
      {{#each items}}
        <a href="{{httpsUrl}}" target="_blank">HTTPS</a>
        <a href="{{httpUrl}}">HTTP</a>
        <a href="{{mailtoUrl}}">Mailto</a>
        <a href="{{relUrl}}">Relative</a>
        <a href="{{hashUrl}}">Fragment</a>
      {{/each}}
    `;
    const rendered = evaluateMustacheTemplate(template, {
      items: [
        {
          httpsUrl: 'https://example.org',
          httpUrl: 'http://example.org',
          mailtoUrl: 'mailto:user@example.org',
          relUrl: '/relative/path',
          hashUrl: '#section',
        },
      ],
    });

    expect(rendered).toContain('href="https://example.org"');
    expect(rendered).toContain('target="_blank"');
    expect(rendered).toContain('href="http://example.org"');
    expect(rendered).toContain('href="mailto:user@example.org"');
    expect(rendered).toContain('href="/relative/path"');
    expect(rendered).toContain('href="#section"');
  });

  it('sanitizes triple-mustache HTML and strips active tags, event handlers, and javascript: URIs', () => {
    const template = `
      <style>.card { color: #1e293b; }</style>
      <div class="card">
        {{{bio}}}
        <ui-card variant="elevated" onclick="alert(1)">Safe Card</ui-card>
        <script data-canary="1">alert('xss')</script>
        <iframe src="https://evil.example"></iframe>
        <object data="https://evil.example/a.swf"></object>
      </div>
    `;
    const rendered = evaluateMustacheTemplate(template, {
      bio: '<p>Hello</p><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">click</a><script>alert(4)</script>',
    });

    // Preserves safe markup, <style>, and <ui-*> with safe attributes
    expect(rendered).toContain('<style>.card { color: #1e293b; }</style>');
    expect(rendered).toContain('<p>Hello</p>');
    expect(rendered).toContain('<ui-card variant="elevated">Safe Card</ui-card>');

    // Strips dangerous tags, event handlers (including on <ui-*>), and javascript: URIs
    expect(rendered).not.toContain('<script');
    expect(rendered).not.toContain('onerror');
    expect(rendered).not.toContain('onclick');
    expect(rendered).not.toContain('<iframe');
    expect(rendered).not.toContain('<object');
    expect(rendered).not.toContain('javascript:');
  });

  it('sanitizes renderedBodyHtml and emits a strict CSP header in generatePreviewDocument', () => {
    const docWithoutBundle = generatePreviewDocument(
      '<div>Safe</div><script>alert(1)</script><img src="x" onerror="alert(2)">',
    );
    expect(docWithoutBundle).toContain('http-equiv="Content-Security-Policy"');
    expect(docWithoutBundle).toContain("script-src &#039;none&#039;");
    expect(docWithoutBundle).not.toContain('<script');
    expect(docWithoutBundle).not.toContain('onerror');

    const docWithOriginBundle = generatePreviewDocument('<ui-badge>New</ui-badge>', {
      bundleUrl: '/RDF-webcomponents/lens-display.js',
      origin: 'https://example.github.io',
    });
    expect(docWithOriginBundle).toContain(
      '<script type="module" src="https://example.github.io/RDF-webcomponents/lens-display.js"></script>',
    );
    expect(docWithOriginBundle).toContain(
      'script-src https://example.github.io/RDF-webcomponents/lens-display.js',
    );
    expect(docWithOriginBundle).toContain('<ui-badge>New</ui-badge>');
  });

  it('validates bundleUrl against the local bundle allowlist', () => {
    expect(resolveAllowedBundleUrl('/lens-display.js')).toBe('/lens-display.js');
    expect(resolveAllowedBundleUrl('/RDF-webcomponents/rdf-webcomponents.js?v=1.0.0')).toBe(
      '/RDF-webcomponents/rdf-webcomponents.js?v=1.0.0',
    );
    expect(resolveAllowedBundleUrl('/lens-display.js', 'http://localhost:3000')).toBe(
      'http://localhost:3000/lens-display.js',
    );

    // Reject untrusted or malformed URLs
    expect(resolveAllowedBundleUrl('https://evil.example/lens-display.js')).toBeNull();
    expect(resolveAllowedBundleUrl('//evil.example/lens-display.js')).toBeNull();
    expect(resolveAllowedBundleUrl('/../etc/passwd')).toBeNull();
    expect(resolveAllowedBundleUrl('/arbitrary.js')).toBeNull();
    expect(resolveAllowedBundleUrl('javascript:alert(1)')).toBeNull();
  });

  it('escapes HTML special characters via escapeHtml', () => {
    expect(escapeHtml('<script>"\'&</script>')).toBe(
      '&lt;script&gt;&quot;&#039;&amp;&lt;/script&gt;',
    );
  });

  it('does not re-evaluate template expressions interpolated from data', () => {
    const template = `
      {{#each items}}
        <article>
          <h3>{{title}}</h3>
          {{#if show}}<p>{{note}}</p>{{/if}}
          <ul>{{#each tags}}<li>{{this}}</li>{{/each}}</ul>
          <div>{{{rich}}}</div>
        </article>
      {{/each}}
    `;
    const data = [
      {
        title: '{{secret}}',
        show: true,
        note: '{{{rawHtml}}}',
        tags: ['{{secret}}', '<em>tag</em>'],
        rich: '<p>{{secret}}</p>',
        secret: 'CANARY_PREVIEW_LEAK',
        rawHtml: '<span data-canary="preview-raw">RAW</span>',
      },
    ];

    const rendered = evaluateMustacheTemplate(template, data);
    expect(rendered).toContain('<h3>{{secret}}</h3>');
    expect(rendered).toContain('<p>{{{rawHtml}}}</p>');
    expect(rendered).toContain('<li>{{secret}}</li><li>&lt;em&gt;tag&lt;/em&gt;</li>');
    expect(rendered).toContain('<div><p>{{secret}}</p></div>');
    expect(rendered).not.toContain('CANARY_PREVIEW_LEAK');
    expect(rendered).not.toContain('data-canary="preview-raw"');
  });

  it('preserves static CSS and JSON braces in templates', () => {
    const template = `
      <style>@media (min-width: 600px) { .card { color: blue; }}</style>
      <p>{{name}}</p>
    `;
    const rendered = evaluateMustacheTemplate(template, { name: '{{literal}}' });
    expect(rendered).toContain('@media (min-width: 600px) { .card { color: blue; }}');
    expect(rendered).toContain('<p>{{literal}}</p>');
  });
});
