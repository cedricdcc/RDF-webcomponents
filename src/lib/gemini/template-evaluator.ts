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

function findBalancedClose(
  template: string,
  bodyStart: number,
  openRegex: RegExp,
  closeRegex: RegExp,
): { closeStart: number; closeEnd: number } | null {
  let depth = 1;
  let cursor = bodyStart;

  while (depth > 0) {
    openRegex.lastIndex = cursor;
    closeRegex.lastIndex = cursor;
    const nextOpen = openRegex.exec(template);
    const nextClose = closeRegex.exec(template);

    if (!nextClose) return null;

    if (nextOpen && nextOpen.index < nextClose.index) {
      depth += 1;
      cursor = nextOpen.index + nextOpen[0].length;
    } else {
      depth -= 1;
      if (depth === 0) {
        return {
          closeStart: nextClose.index,
          closeEnd: nextClose.index + nextClose[0].length,
        };
      }
      cursor = nextClose.index + nextClose[0].length;
    }
  }

  return null;
}

interface RootRenderOptions {
  isRoot?: boolean;
  rootItems?: any[];
}

/**
 * Render a single data item through a template using a single-pass scanner
 * so interpolated data never re-enters template parsing.
 */
function renderItem(
  template: string,
  data: any,
  index = 0,
  count = 1,
  rootOptions?: RootRenderOptions,
): string {
  if (!template) return '';

  const parts: string[] = [];
  const tripleBraceRe = /\{\{\{([^}]+)\}\}\}/y;
  const eachOpenRe = /\{\{#each\s+([a-zA-Z0-9_.-]+)\}\}/y;
  const ifOpenRe = /\{\{#if\s+([^}]+?)\}\}/y;
  const sectionOpenRe = /\{\{#(?!each\b|if\b)([a-zA-Z0-9_.-]+)\}\}/y;
  const inverseOpenRe = /\{\{\^([a-zA-Z0-9_.-]+)\}\}/y;
  const mustacheExprRe = /\{\{([^#/][^}]*)\}\}/y;

  let cursor = 0;

  while (cursor < template.length) {
    const nextIdx = template.indexOf('{{', cursor);
    if (nextIdx === -1) {
      parts.push(template.slice(cursor));
      break;
    }

    if (nextIdx > cursor) {
      parts.push(template.slice(cursor, nextIdx));
      cursor = nextIdx;
    }

    // 1. Handle triple-mustache interpolation: {{{field}}} or {{{field | pipe}}} (sanitized)
    if (template.startsWith('{{{', cursor)) {
      tripleBraceRe.lastIndex = cursor;
      const tripleMatch = tripleBraceRe.exec(template);
      if (tripleMatch) {
        const [rawField, ...pipes] = tripleMatch[1].split('|');
        const trimmed = rawField.trim();
        const val = trimmed === 'this' ? data : getNestedValue(data, trimmed);
        const rendered =
          pipes.length > 0
            ? applyTemplatePipes(val, pipes.join('|'))
            : val !== undefined && val !== null
              ? String(val)
              : '';
        parts.push(sanitizeTemplateHtml(rendered, { allowStyleTag: false }));
        cursor = tripleBraceRe.lastIndex;
        continue;
      }
    }

    // 2. Handle loops: {{#each field}}...{{/each}}
    eachOpenRe.lastIndex = cursor;
    const eachMatch = eachOpenRe.exec(template);
    if (eachMatch) {
      const field = eachMatch[1].trim();
      const bodyStart = eachOpenRe.lastIndex;
      const close = findBalancedClose(
        template,
        bodyStart,
        /\{\{#each\s+[a-zA-Z0-9_.-]+\}\}/g,
        /\{\{\/each\}\}/g,
      );
      if (close) {
        const inner = template.slice(bodyStart, close.closeStart);
        if (rootOptions?.isRoot && field === 'items') {
          const rootItems = rootOptions.rootItems ?? [];
          if (rootItems.length === 0) {
            parts.push('<p class="rdf-empty-note">No items found to render</p>');
          } else {
            parts.push(
              rootItems.map((item, idx) => renderItem(inner, item, idx, rootItems.length)).join('\n'),
            );
          }
        } else {
          const arr = getNestedValue(data, field);
          if (Array.isArray(arr) && arr.length > 0) {
            const len = arr.length;
            for (let idx = 0; idx < len; idx++) {
              parts.push(renderItem(inner, arr[idx], idx, len));
            }
          }
        }
        cursor = close.closeEnd;
        continue;
      }
      parts.push(eachMatch[0]);
      cursor = bodyStart;
      continue;
    }

    // 3. Handle {{#if expr}}...{{else}}...{{/if}}
    ifOpenRe.lastIndex = cursor;
    const ifMatch = ifOpenRe.exec(template);
    if (ifMatch) {
      const expr = ifMatch[1];
      const bodyStart = ifOpenRe.lastIndex;
      const close = findBalancedClose(
        template,
        bodyStart,
        /\{\{#if\s+[^}]+?\}\}/g,
        /\{\{\/if\}\}/g,
      );
      if (close) {
        const inner = template.slice(bodyStart, close.closeStart);
        const [trueBranch, falseBranch] = splitTopLevelElse(inner);
        const passed = evaluateIfCondition(expr, (p) => getNestedValue(data, p));
        parts.push(renderItem(passed ? trueBranch : falseBranch, data, index, count, rootOptions));
        cursor = close.closeEnd;
        continue;
      }
      parts.push(ifMatch[0]);
      cursor = bodyStart;
      continue;
    }

    // 4. Handle conditionals: {{#field}}...{{/field}}
    sectionOpenRe.lastIndex = cursor;
    const sectionMatch = sectionOpenRe.exec(template);
    if (sectionMatch) {
      const field = sectionMatch[1];
      const bodyStart = sectionOpenRe.lastIndex;
      const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const close = findBalancedClose(
        template,
        bodyStart,
        new RegExp(`\\{\\{[#\\^]${escapedField}\\}\\}`, 'g'),
        new RegExp(`\\{\\{\\/${escapedField}\\}\\}`, 'g'),
      );
      if (close) {
        const inner = template.slice(bodyStart, close.closeStart);
        const val = getNestedValue(data, field);
        const isTruthy =
          val !== undefined &&
          val !== null &&
          val !== false &&
          val !== '' &&
          !(Array.isArray(val) && val.length === 0);
        if (isTruthy) {
          parts.push(renderItem(inner, data, index, count, rootOptions));
        }
        cursor = close.closeEnd;
        continue;
      }
      parts.push(sectionMatch[0]);
      cursor = bodyStart;
      continue;
    }

    // 5. Handle inverse conditionals: {{^field}}...{{/field}}
    inverseOpenRe.lastIndex = cursor;
    const inverseMatch = inverseOpenRe.exec(template);
    if (inverseMatch) {
      const field = inverseMatch[1];
      const bodyStart = inverseOpenRe.lastIndex;
      const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const close = findBalancedClose(
        template,
        bodyStart,
        new RegExp(`\\{\\{[#\\^]${escapedField}\\}\\}`, 'g'),
        new RegExp(`\\{\\{\\/${escapedField}\\}\\}`, 'g'),
      );
      if (close) {
        const inner = template.slice(bodyStart, close.closeStart);
        const val = getNestedValue(data, field);
        const isFalsy =
          val === undefined ||
          val === null ||
          val === false ||
          val === '' ||
          (Array.isArray(val) && val.length === 0);
        if (isFalsy) {
          parts.push(renderItem(inner, data, index, count, rootOptions));
        }
        cursor = close.closeEnd;
        continue;
      }
      parts.push(inverseMatch[0]);
      cursor = bodyStart;
      continue;
    }

    // 6. Handle simple interpolation: {{field}} or {{field | pipe}}
    mustacheExprRe.lastIndex = cursor;
    const exprMatch = mustacheExprRe.exec(template);
    if (exprMatch) {
      const [rawField, ...pipes] = exprMatch[1].split('|');
      const trimmed = rawField.trim();
      if (trimmed === '@index') {
        parts.push(String(index));
      } else if (trimmed === '@count') {
        parts.push(String(count));
      } else if (!trimmed.startsWith('^') && trimmed !== 'else') {
        const val = trimmed === 'this' ? data : getNestedValue(data, trimmed);
        if (pipes.length > 0) {
          parts.push(escapeHtml(applyTemplatePipes(val, pipes.join('|'))));
        } else if (trimmed === 'this') {
          if (typeof data !== 'object' && val !== undefined && val !== null) {
            parts.push(escapeHtml(String(val)));
          }
        } else if (val !== undefined && val !== null) {
          parts.push(escapeHtml(String(val)));
        }
      }
      cursor = mustacheExprRe.lastIndex;
      continue;
    }

    // Unmatched or literal braces: preserve character and continue scanning
    parts.push(template[cursor]);
    cursor += 1;
  }

  return parts.join('');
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

  const rendered = renderItem(templateHtml, rootContext, 0, items.length, {
    isRoot: true,
    rootItems: items,
  });
  return sanitizeTemplateHtml(rendered, { allowStyleTag: true });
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
