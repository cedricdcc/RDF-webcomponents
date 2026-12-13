/**
 * Utility to evaluate Mustache-style templates against JSON data for live preview.
 * Matches the syntax and semantics of <lens-display>'s TemplateEngine:
 * - {{#each items}}...{{/each}} (including nested loops & {{@index}} / {{@count}})
 * - {{#if expr}}...{{else}}...{{/if}}
 * - {{#field}}...{{/field}} and {{^field}}...{{/field}}
 * - {{field | pipe}} and {{{field | pipe}}}
 * - Dot notation for nested properties (e.g. {{address.city}})
 */

import DOMPurify from 'isomorphic-dompurify';
import { applyTemplatePipes, evaluateIfCondition } from '../../rdf-webcomponents/components/template-pipes';
import { UI_SDK_THEME_CSS } from '../../rdf-webcomponents/components/ui-sdk-theme';

const ALLOWED_LOCAL_BUNDLE_REGEX =
  /^\/(?:[a-zA-Z0-9_-]+\/)?(?:lens-display|rdf-webcomponents|a2ui-display|link-orchestration|rdf-lens|source-rdf)\.js(?:\?v=[a-zA-Z0-9._-]+)?$/;

const FORBIDDEN_PREVIEW_TAGS = [
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
];

const CUSTOM_ELEMENT_HANDLING = {
  tagNameCheck: /^ui-/,
  attributeNameCheck: /^(?!on)[a-z0-9-]+$/i,
  allowCustomizedBuiltInElements: true,
};

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Sanitizes HTML fragments for template preview rendering.
 * Allows safe HTML and <ui-*> custom elements (without on* event handlers),
 * optionally preserving <style> blocks for template layouts, while stripping
 * <script>, event handlers, <iframe>, <object>, and javascript: URIs.
 */
export function sanitizeTemplateHtml(
  html: string,
  options?: { allowStyleTag?: boolean },
): string {
  if (!html) return '';
  const allowStyleTag = options?.allowStyleTag ?? true;
  return DOMPurify.sanitize(html, {
    FORCE_BODY: true,
    ADD_TAGS: allowStyleTag ? ['style'] : [],
    FORBID_TAGS: allowStyleTag
      ? FORBIDDEN_PREVIEW_TAGS
      : [...FORBIDDEN_PREVIEW_TAGS, 'style'],
    FORBID_ATTR: ['srcdoc'],
    CUSTOM_ELEMENT_HANDLING,
  });
}

/**
 * Validates bundleUrl against an allowlist of local webcomponent bundle paths
 * and optionally resolves it against an http(s) origin for opaque-origin iframes.
 */
export function resolveAllowedBundleUrl(
  bundleUrl?: string,
  origin?: string,
): string | null {
  if (!bundleUrl || typeof bundleUrl !== 'string') return null;
  const trimmed = bundleUrl.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('//')) {
    return null;
  }

  let localPath: string | null = null;
  if (ALLOWED_LOCAL_BUNDLE_REGEX.test(trimmed)) {
    localPath = trimmed;
  } else if (origin && origin !== 'null') {
    try {
      const parsed = new URL(trimmed);
      const parsedOrigin = new URL(origin);
      if (
        parsed.origin === parsedOrigin.origin &&
        (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      ) {
        const candidate = `${parsed.pathname}${parsed.search}`;
        if (ALLOWED_LOCAL_BUNDLE_REGEX.test(candidate)) {
          localPath = candidate;
        }
      }
    } catch {
      return null;
    }
  }

  if (!localPath) return null;

  if (origin && origin !== 'null') {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:') {
        return new URL(localPath, parsedOrigin.origin).href;
      }
    } catch {
      return null;
    }
  }

  return localPath;
}

function getNestedValue(obj: any, path: string): any {
  if (obj === null || obj === undefined) return undefined;
  if (!path || path.trim() === '') return undefined;

  const parts = path.split('.').map((p) => p.trim()).filter(Boolean);
  let current = obj;

  for (const part of parts) {
    if (current === null || current === undefined) return undefined;

    const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
    if (arrayMatch) {
      const [, arrayName, index] = arrayMatch;
      current = current[arrayName]?.[parseInt(index, 10)];
    } else {
      current = current[part];
    }
  }

  return current;
}

function splitTopLevelElse(content: string): [string, string] {
  let depth = 0;
  const tokenRegex = /\{\{(#if\s+[^}]+?|\/if|else)\}\}/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(content)) !== null) {
    const token = match[1].trim();
    if (token.startsWith('#if')) {
      depth += 1;
    } else if (token === '/if') {
      depth = Math.max(0, depth - 1);
    } else if (token === 'else' && depth === 0) {
      return [content.slice(0, match.index), content.slice(match.index + match[0].length)];
    }
  }

  return [content, ''];
}

function replaceBalancedTag(
  input: string,
  openRegex: RegExp,
  closeRegex: RegExp | null,
  handler: (capturedArg: string, body: string) => string,
  makeCloseRegex?: (capturedArg: string) => RegExp,
): string {
  let output = input;
  let safety = 0;

  while (safety++ < 200) {
    openRegex.lastIndex = 0;
    const openMatch = openRegex.exec(output);
    if (!openMatch) break;

    const arg = openMatch[1];
    const bodyStart = openMatch.index + openMatch[0].length;
    const activeClose = makeCloseRegex ? makeCloseRegex(arg) : closeRegex!;

    let depth = 1;
    let cursor = bodyStart;
    let closeStart = -1;
    let closeEnd = -1;

    while (depth > 0) {
      openRegex.lastIndex = cursor;
      activeClose.lastIndex = cursor;
      const nextOpen = openRegex.exec(output);
      const nextClose = activeClose.exec(output);
      if (!nextClose) break;

      if (nextOpen && nextOpen.index < nextClose.index) {
        if (!makeCloseRegex || nextOpen[1] === arg) {
          depth += 1;
        }
        cursor = nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        if (depth === 0) {
          closeStart = nextClose.index;
          closeEnd = nextClose.index + nextClose[0].length;
        } else {
          cursor = nextClose.index + nextClose[0].length;
        }
      }
    }

    if (closeStart === -1) break;
    const body = output.slice(bodyStart, closeStart);
    const replaced = handler(arg, body);
    output = output.slice(0, openMatch.index) + replaced + output.slice(closeEnd);
  }

  return output;
}

/**
 * Render a single data item through a template.
 */
function renderItem(template: string, data: any, index = 0, count = 1): string {
  if (!template) return '';
  let result = template;

  // 1. Handle inner loops: {{#each field}}...{{/each}}
  result = replaceBalancedTag(
    result,
    /\{\{#each\s+([a-zA-Z0-9_.-]+)\}\}/g,
    /\{\{\/each\}\}/g,
    (field, inner) => {
      const arr = getNestedValue(data, field.trim());
      if (Array.isArray(arr) && arr.length > 0) {
        const len = arr.length;
        return arr
          .map((item, idx) => {
            let itemBody = inner
              .replace(/\{\{@index\}\}/g, String(idx))
              .replace(/\{\{@count\}\}/g, String(len));
            if (typeof item === 'object' && item !== null) {
              return renderItem(itemBody, item, idx, len);
            }
            itemBody = itemBody.replace(/\{\{this\s*\|\s*([^}]+)\}\}/g, (_, pipes) =>
              escapeHtml(applyTemplatePipes(item, pipes)),
            );
            return itemBody.replace(/\{\{this\}\}/g, escapeHtml(String(item)));
          })
          .join('');
      }
      return '';
    },
  );

  // 2. Handle {{#if expr}}...{{else}}...{{/if}}
  result = replaceBalancedTag(
    result,
    /\{\{#if\s+([^}]+?)\}\}/g,
    /\{\{\/if\}\}/g,
    (expr, inner) => {
      const [trueBranch, falseBranch] = splitTopLevelElse(inner);
      const passed = evaluateIfCondition(expr, (p) => getNestedValue(data, p));
      return renderItem(passed ? trueBranch : falseBranch, data, index, count);
    },
  );

  // 3. Handle conditionals: {{#field}}...{{/field}}
  result = replaceBalancedTag(
    result,
    /\{\{#(?!each\b|if\b)([a-zA-Z0-9_.-]+)\}\}/g,
    null,
    (field, inner) => {
      const val = getNestedValue(data, field);
      const isTruthy =
        val !== undefined &&
        val !== null &&
        val !== false &&
        val !== '' &&
        !(Array.isArray(val) && val.length === 0);
      return isTruthy ? renderItem(inner, data, index, count) : '';
    },
    (field) => new RegExp(`\\{\\{\\/${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'),
  );

  // 4. Handle inverse conditionals: {{^field}}...{{/field}}
  result = result.replace(/\{\{\^([a-zA-Z0-9_.-]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, field, inner) => {
    const val = getNestedValue(data, field);
    const isFalsy =
      val === undefined ||
      val === null ||
      val === false ||
      val === '' ||
      (Array.isArray(val) && val.length === 0);
    return isFalsy ? renderItem(inner, data, index, count) : '';
  });

  // 5. Handle triple-mustache interpolation: {{{field}}} or {{{field | pipe}}} (sanitized)
  result = result.replace(/\{\{\{([^}]+)\}\}\}/g, (_, expr) => {
    const [rawField, ...pipes] = expr.split('|');
    const trimmed = rawField.trim();
    const val = trimmed === 'this' ? data : getNestedValue(data, trimmed);
    const rendered =
      pipes.length > 0
        ? applyTemplatePipes(val, pipes.join('|'))
        : val !== undefined && val !== null
          ? String(val)
          : '';
    return sanitizeTemplateHtml(rendered, { allowStyleTag: false });
  });

  // 6. Handle simple interpolation: {{field}} or {{field | pipe}}
  result = result.replace(/\{\{([^#/][^}]*)\}\}/g, (_, expr) => {
    const [rawField, ...pipes] = expr.split('|');
    const trimmed = rawField.trim();
    if (trimmed === '@index') return String(index);
    if (trimmed === '@count') return String(count);
    if (trimmed.startsWith('^') || trimmed === 'else') return '';

    const val = trimmed === 'this' ? data : getNestedValue(data, trimmed);
    if (pipes.length > 0) {
      return escapeHtml(applyTemplatePipes(val, pipes.join('|')));
    }
    if (trimmed === 'this') return '';
    return val !== undefined && val !== null ? escapeHtml(String(val)) : '';
  });

  return result;
}

/**
 * Main evaluation function. Takes a Mustache template and JSON data (object or array)
 * and returns the rendered HTML string ready for display.
 */
export function evaluateMustacheTemplate(templateHtml: string, jsonData: any): string {
  if (!templateHtml || !templateHtml.trim()) {
    return '';
  }

  let items: any[] = [];
  let rootContext: any = {};

  if (Array.isArray(jsonData)) {
    items = jsonData;
    rootContext = { items, ...(jsonData[0] || {}) };
  } else if (jsonData && typeof jsonData === 'object') {
    if (Array.isArray(jsonData.items)) {
      items = jsonData.items;
      rootContext = jsonData;
    } else {
      items = [jsonData];
      rootContext = { items: [jsonData], ...jsonData };
    }
  } else {
    items = [{ value: String(jsonData) }];
    rootContext = { items };
  }

  let result = templateHtml;

  const loopRegex = /\{\{#each\s+items\}\}/;
  if (loopRegex.test(result)) {
    result = replaceBalancedTag(
      result,
      /\{\{#each\s+(items)\}\}/g,
      /\{\{\/each\}\}/g,
      (_field, inner) => {
        if (items.length === 0) {
          return '<p class="rdf-empty-note">No items found to render</p>';
        }
        return items.map((item, idx) => renderItem(inner, item, idx, items.length)).join('\n');
      },
    );
  }

  result = renderItem(result, rootContext, 0, items.length);
  return sanitizeTemplateHtml(result, { allowStyleTag: true });
}

/**
 * Generates an isolated HTML document string suitable for an iframe srcDoc.
 * Injects a strict Content Security Policy, responsive viewport, base typography,
 * UI SDK component theme CSS, and optional allowlisted module bundle script for
 * interactive <ui-*> elements.
 */
export function generatePreviewDocument(
  renderedBodyHtml: string,
  options?: { bundleUrl?: string; origin?: string },
): string {
  const resolvedBundleUrl = resolveAllowedBundleUrl(options?.bundleUrl, options?.origin);
  const scriptTag = resolvedBundleUrl
    ? `<script type="module" src="${escapeHtml(resolvedBundleUrl)}"></script>`
    : '';

  const scriptSrc = resolvedBundleUrl
    ? resolvedBundleUrl.startsWith('http://') || resolvedBundleUrl.startsWith('https://')
      ? resolvedBundleUrl
      : "'self'"
    : "'none'";

  const cspContent = [
    "default-src 'none'",
    `script-src ${scriptSrc}`,
    "style-src 'unsafe-inline'",
    'img-src https: http: data: blob:',
    'font-src https: data:',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const sanitizedBodyHtml = sanitizeTemplateHtml(renderedBodyHtml, { allowStyleTag: true });

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(cspContent)}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${scriptTag}
  <style>
    *, *::before, *::after {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      padding: 1rem;
      background-color: #f8fafc;
      color: #1e293b;
      min-height: 100%;
      -webkit-font-smoothing: antialiased;
    }
    .rdf-empty-note {
      text-align: center;
      padding: 2rem;
      color: #94a3b8;
      font-style: italic;
      font-size: 0.875rem;
    }
    ${UI_SDK_THEME_CSS}
    ::-webkit-scrollbar {
      width: 6px;
      height: 6px;
    }
    ::-webkit-scrollbar-track {
      background: #f1f5f9;
    }
    ::-webkit-scrollbar-thumb {
      background: #cbd5e1;
      border-radius: 3px;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: #94a3b8;
    }
  </style>
</head>
<body>
  ${sanitizedBodyHtml}
</body>
</html>`;
}
