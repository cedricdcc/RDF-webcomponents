import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import * as evaluator from '@/lib/gemini/template-evaluator';
import { TemplateLivePreview } from './template-live-preview';

describe('TemplateLivePreview security', () => {
  it('never combines allow-same-origin and allow-scripts on the preview iframe', () => {
    const markupNoBundle = renderToStaticMarkup(
      React.createElement(TemplateLivePreview, {
        templateHtml: '<div>{{name}}</div>',
        jsonData: { name: 'Alice' },
      }),
    );

    expect(markupNoBundle).toContain('sandbox=""');
    expect(markupNoBundle).not.toContain('allow-same-origin');
    expect(markupNoBundle).not.toContain('allow-scripts');

    const markupWithBundle = renderToStaticMarkup(
      React.createElement(TemplateLivePreview, {
        templateHtml: '<ui-avatar>{{name}}</ui-avatar>',
        jsonData: { name: 'Alice' },
        bundleUrl: '/lens-display.js',
      }),
    );

    expect(markupWithBundle).toContain('sandbox="allow-scripts"');
    expect(markupWithBundle).not.toContain('allow-same-origin');
  });

  it('rejects untrusted bundleUrl and keeps sandbox empty', () => {
    const markup = renderToStaticMarkup(
      React.createElement(TemplateLivePreview, {
        templateHtml: '<div>{{name}}</div>',
        jsonData: { name: 'Alice' },
        bundleUrl: 'https://evil.example/payload.js',
      }),
    );

    expect(markup).toContain('sandbox=""');
    expect(markup).not.toContain('evil.example');
    expect(markup).not.toContain('allow-same-origin');
  });

  it('strips active script tags from rendered preview srcDoc', () => {
    const canaryHtml = '<span data-canary="raw-triple">x</span>';
    const renderedMarkup = renderToStaticMarkup(
      React.createElement(TemplateLivePreview, {
        templateHtml: '<div>{{{bio}}}</div><script data-canary="1">alert(1)</script>',
        jsonData: { bio: canaryHtml },
      }),
    );

    expect(renderedMarkup).not.toContain('allow-same-origin');
    expect(renderedMarkup).not.toContain('data-canary=&quot;1&quot;');
    expect(renderedMarkup).not.toContain('&lt;script');
    expect(renderedMarkup).toContain('Content-Security-Policy');
  });

  it('escapes err.message in the error fallback block', () => {
    const spy = vi.spyOn(evaluator, 'evaluateMustacheTemplate').mockImplementationOnce(() => {
      throw new Error('<img src=x onerror=alert(1)><b>boom</b>');
    });

    try {
      const renderedMarkup = renderToStaticMarkup(
        React.createElement(TemplateLivePreview, {
          templateHtml: '<div>{{name}}</div>',
          jsonData: { name: 'Alice' },
        }),
      );

      expect(renderedMarkup).toContain('Render Preview Error:');
      // In srcDoc attribute, escaped `&lt;img` is HTML-attribute-encoded as `&amp;lt;img`
      expect(renderedMarkup).toContain('&amp;lt;img');
      expect(renderedMarkup).not.toContain('&lt;img src=x onerror=');
    } finally {
      spy.mockRestore();
    }
  });
});
