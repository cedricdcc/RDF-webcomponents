import { describe, expect, it } from 'vitest';
import { evaluateMustacheTemplate, generatePreviewDocument } from './template-evaluator';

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
