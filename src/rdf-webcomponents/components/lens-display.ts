/**
 * @fileoverview Lens Display Web Component
 * @module rdf-webcomponents/components/lens-display
 * 
 * <lens-display> renders extracted data using HTML templates.
 * It receives data from a child <rdf-lens> component and renders
 * it using lit-html templates loaded from a URL.
 * 
 * @example
 * ```html
 * <lens-display template="person-card.html">
 *   <rdf-lens config='@prefix lrdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/rdf-lens.ttl#> .
 * [] a lrdf:RdfLensConfig ;
 *   lrdf:shapeFile "shapes.ttl" ;
 *   lrdf:shapeClass "Person" .'>
 *     <source-rdf url="data.ttl"></source-rdf>
 *   </rdf-lens>
 * </lens-display>
 * ```
 */

import { LitElement, html, css, unsafeCSS, svg, render, TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';
import { repeat } from 'lit/directives/repeat.js';
import { when } from 'lit/directives/when.js';
import { classMap } from 'lit/directives/class-map.js';
import { styleMap } from 'lit/directives/style-map.js';
import type { 
  LensDisplayProps,
  RenderCompleteEvent,
  ErrorEvent as RdfErrorEvent,
  RdfFormat,
} from '../types';
import {
  type LensDisplayConfig,
  parseLensDisplayConfigRdf,
  validateLensDisplayConfig,
} from './lens-display-config';
import { applyTemplatePipes, evaluateIfCondition } from './template-pipes';
import { registerUiSdkComponents } from './ui-sdk-runtime';
import { UI_SDK_THEME_CSS } from './ui-sdk-theme';
import { LiveRegionController } from '../core/a11y/live-region-controller';
import { sanitizeRenderedHtml } from './html-sanitizer';

/**
 * Determines whether `<lens-display>` should show its empty state slot.
 * Empty state is visible only when data is missing or an empty array and
 * no loading or error state is active.
 */
export function shouldShowLensDisplayEmptyState(
  data: unknown,
  loading: boolean,
  error: string | null,
  configError: string | null,
): boolean {
  const isEmpty = !data || (Array.isArray(data) && data.length === 0);
  return isEmpty && !loading && !error && !configError;
}

// Auto-register @ui-sdk/web components when running in a browser context
void registerUiSdkComponents();

/**
 * Allowed URL schemes for loading templates.
 * Relative URLs resolve against an http(s) base and are permitted.
 */
const ALLOWED_TEMPLATE_PROTOCOLS = new Set(['http:', 'https:', 'blob:']);

/**
 * Sanitizes rendered template HTML using the shared DOMPurify configuration.
 */
export function sanitizeTemplateHtml(renderedHtml: string): string {
  return sanitizeRenderedHtml(renderedHtml);
}

/**
 * Validates that a template URL uses an allowed scheme (http:, https:, blob:, or relative URL).
 */
function validateTemplateUrl(rawUrl: string): void {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Invalid template URL: URL must not be empty');
  }

  const base =
    typeof globalThis.location?.href === 'string' &&
    /^https?:/i.test(globalThis.location.href)
      ? globalThis.location.href
      : 'http://localhost/';

  let parsed: URL;
  try {
    parsed = new URL(trimmed, base);
  } catch {
    throw new Error(`Invalid template URL: "${rawUrl}"`);
  }

  if (!ALLOWED_TEMPLATE_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `Disallowed template URL scheme "${parsed.protocol}". Only http:, https:, blob:, and relative URLs are allowed.`,
    );
  }
}

/**
 * Helper to split dot-notated paths into segments.
 */
function splitPath(path: string): string[] {
  if (!path) return [];
  return path.split('.').map(p => p.trim()).filter(Boolean);
}

// ============================================================================
// Template Engine
// ============================================================================


/**
 * Simple template engine that supports:
 * - ${data.field} - value interpolation
 * - {{field}} - mustache-style interpolation
 * - Conditional rendering with data- attributes
 * - Loop rendering with template repetition
 */
export class TemplateEngine {
  private templateCache = new Map<string, string>();
  private inFlightTemplates = new Map<string, Promise<string>>();

  /**
   * Loads a template from a URL
   */
  async loadTemplate(url: string): Promise<string> {
    validateTemplateUrl(url);

    // Check cache
    const cached = this.templateCache.get(url);
    if (cached !== undefined) {
      return cached;
    }

    // Deduplicate concurrent in-flight fetches for the same URL
    const inFlight = this.inFlightTemplates.get(url);
    if (inFlight) {
      return inFlight;
    }

    const fetchPromise = (async () => {
      // Fetch template
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to load template: ${response.status} ${response.statusText}`);
      }

      const template = await response.text();
      this.templateCache.set(url, template);
      return template;
    })();

    this.inFlightTemplates.set(url, fetchPromise);

    try {
      return await fetchPromise;
    } finally {
      if (this.inFlightTemplates.get(url) === fetchPromise) {
        this.inFlightTemplates.delete(url);
      }
    }
  }

  /**
   * Renders a template with data
   */
  render(template: string, data: unknown | unknown[]): string {
    const items = Array.isArray(data) ? data : [data];
    const rendered = items.map(item => this.renderItem(template, item)).join('');
    return sanitizeRenderedHtml(rendered);
  }

  /**
   * Renders a single item using a single-pass scanner so interpolated data
   * never re-enters template parsing.
   */
  private renderItem(template: string, data: any, index = 0, count = 1): string {
    if (!template) return '';

    const parts: string[] = [];
    const tripleBraceRe = /\{\{\{([^}]+)\}\}\}/y;
    const eachOpenRe = /\{\{#each\s+([a-zA-Z0-9_.-]+)\}\}/y;
    const ifOpenRe = /\{\{#if\s+([^}]+?)\}\}/y;
    const sectionOpenRe = /\{\{#(?!each\b|if\b)([a-zA-Z0-9_.-]+)\}\}/y;
    const inverseOpenRe = /\{\{\^([a-zA-Z0-9_.-]+)\}\}/y;
    const mustacheExprRe = /\{\{([^#/][^}]*)\}\}/y;
    const dollarExprRe = /\$\{(?:data\.)?([^}]+)\}/y;

    let cursor = 0;

    while (cursor < template.length) {
      const nextBrace = template.indexOf('{{', cursor);
      const nextDollar = template.indexOf('${', cursor);
      let nextIdx = -1;
      if (nextBrace !== -1 && nextDollar !== -1) {
        nextIdx = Math.min(nextBrace, nextDollar);
      } else {
        nextIdx = nextBrace !== -1 ? nextBrace : nextDollar;
      }

      if (nextIdx === -1) {
        parts.push(template.slice(cursor));
        break;
      }

      if (nextIdx > cursor) {
        parts.push(template.slice(cursor, nextIdx));
        cursor = nextIdx;
      }

      // 1. Handle ${data.field} or ${field} interpolation
      if (template.startsWith('${', cursor)) {
        dollarExprRe.lastIndex = cursor;
        const dollarMatch = dollarExprRe.exec(template);
        if (dollarMatch) {
          const value = this.getNestedValue(data, dollarMatch[1]);
          parts.push(this.escapeHtml(this.formatTemplateValue(value)));
          cursor = dollarExprRe.lastIndex;
          continue;
        }
        parts.push(template[cursor]);
        cursor += 1;
        continue;
      }

      // 2. Handle {{{field}}} or {{{field | pipe}}} (unescaped, sanitized with <ui-*> allowed)
      if (template.startsWith('{{{', cursor)) {
        tripleBraceRe.lastIndex = cursor;
        const tripleMatch = tripleBraceRe.exec(template);
        if (tripleMatch) {
          const [rawPath, ...pipes] = tripleMatch[1].split('|');
          const trimmedPath = rawPath.trim();
          const value = trimmedPath === 'this' ? data : this.getNestedValue(data, trimmedPath);
          const rendered =
            pipes.length > 0 ? applyTemplatePipes(value, pipes.join('|')) : String(value ?? '');
          parts.push(sanitizeRenderedHtml(rendered));
          cursor = tripleBraceRe.lastIndex;
          continue;
        }
      }

      // 3. Handle balanced {{#each path}}...{{/each}} loops (supports nested loops)
      eachOpenRe.lastIndex = cursor;
      const eachMatch = eachOpenRe.exec(template);
      if (eachMatch) {
        const field = eachMatch[1].trim();
        const bodyStart = eachOpenRe.lastIndex;
        const close = this.findBalancedClose(
          template,
          bodyStart,
          /\{\{#each\s+[a-zA-Z0-9_.-]+\}\}/g,
          /\{\{\/each\}\}/g,
        );
        if (close) {
          const body = template.slice(bodyStart, close.closeStart);
          const items = this.getNestedValue(data, field);
          if (Array.isArray(items)) {
            const itemCount = items.length;
            for (let idx = 0; idx < itemCount; idx++) {
              parts.push(this.renderItem(body, items[idx], idx, itemCount));
            }
          }
          cursor = close.closeEnd;
          continue;
        }
        parts.push(eachMatch[0]);
        cursor = bodyStart;
        continue;
      }

      // 4. Handle balanced {{#if expr}}...{{else}}...{{/if}}
      ifOpenRe.lastIndex = cursor;
      const ifMatch = ifOpenRe.exec(template);
      if (ifMatch) {
        const expr = ifMatch[1];
        const bodyStart = ifOpenRe.lastIndex;
        const close = this.findBalancedClose(
          template,
          bodyStart,
          /\{\{#if\s+[^}]+?\}\}/g,
          /\{\{\/if\}\}/g,
        );
        if (close) {
          const body = template.slice(bodyStart, close.closeStart);
          const [trueBranch, falseBranch = ''] = this.splitTopLevelElse(body);
          const passed = evaluateIfCondition(expr, (p) => this.getNestedValue(data, p));
          parts.push(this.renderItem(passed ? trueBranch : falseBranch, data, index, count));
          cursor = close.closeEnd;
          continue;
        }
        parts.push(ifMatch[0]);
        cursor = bodyStart;
        continue;
      }

      // 5. Handle conditionals: {{#field}}...{{/field}}
      sectionOpenRe.lastIndex = cursor;
      const sectionMatch = sectionOpenRe.exec(template);
      if (sectionMatch) {
        const field = sectionMatch[1];
        const bodyStart = sectionOpenRe.lastIndex;
        const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const close = this.findBalancedClose(
          template,
          bodyStart,
          new RegExp(`\\{\\{[#\\^]${escapedField}\\}\\}`, 'g'),
          new RegExp(`\\{\\{\\/${escapedField}\\}\\}`, 'g'),
        );
        if (close) {
          const body = template.slice(bodyStart, close.closeStart);
          const value = this.getNestedValue(data, field);
          if (value && (Array.isArray(value) ? value.length > 0 : true)) {
            parts.push(this.renderItem(body, data, index, count));
          }
          cursor = close.closeEnd;
          continue;
        }
        parts.push(sectionMatch[0]);
        cursor = bodyStart;
        continue;
      }

      // 6. Handle inverse conditionals: {{^field}}...{{/field}}
      inverseOpenRe.lastIndex = cursor;
      const inverseMatch = inverseOpenRe.exec(template);
      if (inverseMatch) {
        const field = inverseMatch[1];
        const bodyStart = inverseOpenRe.lastIndex;
        const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const close = this.findBalancedClose(
          template,
          bodyStart,
          new RegExp(`\\{\\{[#\\^]${escapedField}\\}\\}`, 'g'),
          new RegExp(`\\{\\{\\/${escapedField}\\}\\}`, 'g'),
        );
        if (close) {
          const body = template.slice(bodyStart, close.closeStart);
          const value = this.getNestedValue(data, field);
          if (!value || (Array.isArray(value) && value.length === 0)) {
            parts.push(this.renderItem(body, data, index, count));
          }
          cursor = close.closeEnd;
          continue;
        }
        parts.push(inverseMatch[0]);
        cursor = bodyStart;
        continue;
      }

      // 7. Handle {{field}} or {{field | pipe}} interpolation
      mustacheExprRe.lastIndex = cursor;
      const exprMatch = mustacheExprRe.exec(template);
      if (exprMatch) {
        const [rawPath, ...pipes] = exprMatch[1].split('|');
        const trimmedPath = rawPath.trim();

        if (trimmedPath === '@index') {
          parts.push(String(index));
        } else if (trimmedPath === '@count') {
          parts.push(String(count));
        } else {
          const value = trimmedPath === 'this' ? data : this.getNestedValue(data, trimmedPath);
          if (pipes.length > 0) {
            parts.push(this.escapeHtml(applyTemplatePipes(value, pipes.join('|'))));
          } else if (value !== null && value !== undefined) {
            parts.push(this.escapeHtml(this.formatTemplateValue(value)));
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

  private findBalancedClose(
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

  private splitTopLevelElse(content: string): [string, string] {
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
        return [
          content.slice(0, match.index),
          content.slice(match.index + match[0].length),
        ];
      }
    }

    return [content, ''];
  }

  /**
   * Gets a nested value from an object
   */
  private getNestedValue(obj: unknown, path: string): unknown {
    const parts = splitPath(path);
    let current: any = obj;

    for (const part of parts) {
      if (current === null || current === undefined) {
        return undefined;
      }

      // Handle array access: items[0]
      const arrayMatch = part.match(/^(\w+)\[(\d+)\]$/);
      if (arrayMatch) {
        const [, arrayName, index] = arrayMatch;
        current = current[arrayName]?.[parseInt(index)];
      } else {
        current = current[part];
      }
    }

    return current;
  }

  private formatTemplateValue(value: any): string {
    if (value === null || value === undefined) {
      return '';
    }

    if (Array.isArray(value)) {
      return value
        .map((entry) => this.formatTemplateValue(entry))
        .filter((entry) => entry.length > 0)
        .join(', ');
    }

    if (typeof value === 'object') {
      if ('value' in value && value.value !== undefined && value.value !== null) {
        return String(value.value);
      }

      if ('id' in value && value.id !== undefined && value.id !== null) {
        return String(value.id);
      }

      return JSON.stringify(value);
    }

    // Sometimes RDF extractions provide arrays serialized as JSON strings.
    // Parse these defensively so templates render a readable list.
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return parsed
              .map((entry) => this.formatTemplateValue(entry))
              .filter((entry) => entry.length > 0)
              .join(', ');
          }
        } catch {
          // Ignore parse errors and fall back to raw string.
        }
      }
    }

    return String(value);
  }

  /**
   * Escapes HTML special characters
   */
  private escapeHtml(str: string): string {
    const htmlEntities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return str.replace(/[&<>"']/g, char => htmlEntities[char]);
  }

  /**
   * Clears the template cache
   */
  clearCache(): void {
    this.templateCache.clear();
    this.inFlightTemplates.clear();
  }
}

// ============================================================================
// Built-in Templates
// ============================================================================

/**
 * Default card template
 */
const DEFAULT_CARD_TEMPLATE = `
<article class="rdf-card">
  <dl class="rdf-card-content">
    {{#each _properties}}
    <div class="rdf-card-property">
      <dt class="rdf-card-key">{{@key}}</dt>
      <dd class="rdf-card-value">{{this}}</dd>
    </div>
    {{/each}}
  </dl>
</article>
`;

// ============================================================================
// Component Definition
// ============================================================================

/**
 * Lens Display Web Component
 * 
 * Renders extracted RDF data using HTML templates.
 */
@customElement('lens-display')
export class LensDisplay extends LitElement implements LensDisplayProps {
  // ===========================================================================
  // Static Properties
  // ===========================================================================

  static override styles = [
    unsafeCSS(UI_SDK_THEME_CSS),
    css`
    :host {
      display: block;
      --rdf-surface: var(--rdf-a2ui-surface, #ffffff);
      --rdf-surface-subtle: var(--rdf-a2ui-surface-subtle, #f8fafc);
      --rdf-border: var(--rdf-a2ui-border, #cbd5e1);
      --rdf-fg: var(--rdf-a2ui-fg, #0f172a);
      --rdf-muted: var(--rdf-a2ui-muted, #475569);
      --rdf-link: var(--rdf-a2ui-link, #0369a1);
      --rdf-focus-ring: var(--rdf-a2ui-focus-ring, #0369a1);
      --rdf-error-color: var(--rdf-error-fg, #b91c1c);
      --rdf-error-bg: var(--rdf-a2ui-error-bg, #fef2f2);
    }

    :host([theme='dark']) {
      --rdf-surface: #0f172a;
      --rdf-surface-subtle: #1e293b;
      --rdf-border: #475569;
      --rdf-fg: #f8fafc;
      --rdf-muted: #cbd5e1;
      --rdf-link: #38bdf8;
      --rdf-focus-ring: #38bdf8;
      --rdf-error-color: #fecaca;
      --rdf-error-bg: #450a0a;
    }
    
    :host([hidden]) {
      display: none;
    }
    
    /* Default styles */
    .rdf-container {
      font-family: system-ui, -apple-system, sans-serif;
      line-height: 1.5;
      color: var(--rdf-fg, #0f172a);
    }
    
    .rdf-loading {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      color: var(--rdf-loading-color, var(--rdf-muted, #475569));
    }
    
    .rdf-error {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      color: var(--rdf-error-color, #b91c1c);
      background: var(--rdf-error-bg, #fef2f2);
      border-radius: 4px;
    }
    
    .rdf-empty {
      text-align: center;
      padding: 2rem;
      color: var(--rdf-muted, #475569);
    }
    
    /* Card styles */
    .rdf-card {
      border: 1px solid var(--rdf-border, #cbd5e1);
      border-radius: 8px;
      padding: 1rem;
      margin-bottom: 1rem;
      background: var(--rdf-surface, #ffffff);
      color: var(--rdf-fg, #0f172a);
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    
    .rdf-card-title {
      margin: 0 0 1rem;
      font-size: 1.25rem;
      color: var(--rdf-fg, #0f172a);
    }
    
    .rdf-card-content {
      margin: 0;
    }
    
    .rdf-card-property {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
    
    .rdf-card-key {
      font-weight: 500;
      min-width: 120px;
    }
    
    .rdf-card-value {
      margin: 0;
    }
    
    /* List styles */
    .rdf-list {
      list-style: none;
      padding: 0;
      margin: 0;
    }
    
    .rdf-list-item {
      padding: 0.75rem;
      border-bottom: 1px solid var(--rdf-border, #e2e8f0);
    }
    
    .rdf-list-item:hover {
      background: var(--rdf-surface-subtle, #f8fafc);
    }
    
    /* Table styles */
    .rdf-table {
      width: 100%;
      border-collapse: collapse;
    }
    
    .rdf-table th,
    .rdf-table td {
      padding: 0.75rem;
      text-align: left;
      border-bottom: 1px solid var(--rdf-border, #e2e8f0);
    }
    
    .rdf-table th {
      background: var(--rdf-surface-subtle, #f8fafc);
      color: var(--rdf-fg, #0f172a);
      font-weight: 500;
    }
    
    /* Grid layout */
    .rdf-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 1rem;
    }
    
    /* Animation */
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(10px); }
      to { opacity: 1; transform: translateY(0); }
    }
    
    .rdf-animated {
      animation: fadeIn 0.3s ease-out;
    }
  `,
  ];

  // ===========================================================================
  // Properties
  // ===========================================================================

  /** URL to template file */
  @property({ type: String, reflect: true })
  template?: string;

  /** Inline RDF config content in the lens-display vocabulary (property-only, not attribute). */
  @property({ type: String, attribute: false })
  config = '';

  // ===========================================================================
  // Internal State
  // ===========================================================================

  @state()
  private _data: unknown | unknown[] | null = null;

  @state()
  private _renderedHtml: string = '';

  @state()
  private _templateContent: string = '';

  @state()
  private _loading = false;

  @state()
  private _error: string | null = null;

  @state()
  private _configError: string | null = null;

  private _resolvedConfig: LensDisplayConfig = {};
  private _hasCompletedInitialUpdate = false;

  private _engine = new TemplateEngine();

  private _liveRegion = new LiveRegionController(this);

  // ===========================================================================
  // Public API
  // ===========================================================================

  /** Returns the current data */
  get data(): unknown | unknown[] | null {
    return this._data;
  }

  /** Returns whether data is loading */
  get loading(): boolean {
    return this._loading;
  }

  /** Returns the current error */
  get error(): string | null {
    return this._error;
  }

  /** Sets the data to render */
  setData(data: unknown | unknown[]): void {
    this._data = data;
    this._renderData();
  }

  /** Reloads the template */
  async reloadTemplate(): Promise<void> {
    if (this.template) {
      await this._loadTemplate();
      if (this._data) {
        this._renderData();
      }
    }
  }

  // ===========================================================================
  // Lifecycle Methods
  // ===========================================================================

  protected override async firstUpdated(): Promise<void> {
    const previousConfig = this._resolvedConfig;
    await this._refreshConfiguration();
    if (
      previousConfig.theme !== this._resolvedConfig.theme ||
      previousConfig.class !== this._resolvedConfig.class
    ) {
      this.requestUpdate();
    }

    // Always initialize template content (custom template or the default template).
    await this._loadTemplate();

    // If data arrived before firstUpdated (possible with fast child updates),
    // render now that the template is initialized.
    if (this._data) {
      this._renderData();
    }
  }

  protected override async updated(changedProperties: Map<string, any>): Promise<void> {
    super.updated(changedProperties);

    if (!this._hasCompletedInitialUpdate) {
      this._hasCompletedInitialUpdate = true;
      return;
    }

    if (changedProperties.has('config')) {
      await this._refreshConfiguration();
      this.requestUpdate();
    }

    if (changedProperties.has('template')) {
      await this._loadTemplate();
      if (this._data) {
        this._renderData();
      }
    }

  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener('shape-processed', this._onShapeProcessed as EventListener);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void registerUiSdkComponents();
    // Attach as early as possible to avoid missing early child events.
    this.addEventListener('shape-processed', this._onShapeProcessed as EventListener);
  }

  // ===========================================================================
  // Rendering
  // ===========================================================================

  override render() {
    const containerClasses = {
      'rdf-container': true,
      [`rdf-theme-${this._resolvedConfig.theme}`]: !!this._resolvedConfig.theme,
      'rdf-animated': true,
    };

    if (this._resolvedConfig.class) {
      containerClasses[this._resolvedConfig.class] = true;
    }

    const hasError = Boolean(this._configError || this._error);
    const showEmpty = shouldShowLensDisplayEmptyState(
      this._data,
      this._loading,
      this._error,
      this._configError,
    );

    return html`
      <div class=${classMap(containerClasses)} aria-busy=${this._loading ? 'true' : 'false'}>
        <slot name="loading" ?hidden=${!this._loading}>
          ${this._loading ? html`
            <div class="rdf-loading">
              Rendering template...
            </div>
          ` : ''}
        </slot>
        
        <slot name="error" ?hidden=${!hasError}>
          ${hasError ? html`
            <div class="rdf-error">
              <strong>Render Error</strong>
              <p>${this._configError || this._error}</p>
            </div>
          ` : ''}
        </slot>
        
        <slot name="empty" ?hidden=${!showEmpty}>
          ${showEmpty ? html`
            <div class="rdf-empty">
              No data to display
            </div>
          ` : ''}
        </slot>
        
        ${this._renderedHtml ? unsafeHTML(this._renderedHtml) : ''}
        
        <slot ?hidden=${this._loading || hasError}></slot>
      </div>
    `;
  }

  // ===========================================================================
  // Private Methods
  // ===========================================================================

  private _setLoadingState(loading: boolean): void {
    this._loading = loading;
    if (loading) {
      this.setAttribute('aria-busy', 'true');
    } else {
      this.removeAttribute('aria-busy');
    }
  }

  private async _loadTemplate(): Promise<void> {
    if (!this.template) {
      // Use the single default key/value template
      this._templateContent = this._getDefaultTemplate();
      return;
    }

    this._setLoadingState(true);
    this._error = null;
    this._liveRegion.announcePolite('Rendering template...', { phase: 'loading' });

    try {
      this._templateContent = await this._engine.loadTemplate(this.template);
      this._setLoadingState(false);
      console.log(`[lens-display] template loaded from ${this.template} (${this._templateContent.length} chars)`);

      // Re-render when data is already available and template finishes loading.
      if (this._data) {
        this._renderData();
      }
      this.requestUpdate();
    } catch (error) {
      this._setLoadingState(false);
      this._error = error instanceof Error ? error.message : String(error);
      this._liveRegion.announceAssertive(`Render error: ${this._error}`, { phase: 'error' });
      this._emitEvent('render-error', {
        message: this._error,
        phase: 'render',
        error: error instanceof Error ? error : undefined,
      });
      this.requestUpdate();
    }
  }

  private _getDefaultTemplate(): string {
    return DEFAULT_CARD_TEMPLATE;
  }

  private async _refreshConfiguration(): Promise<void> {
    try {
      const resolved = await this._resolveConfig();
      const warnings = [...resolved.warnings, ...validateLensDisplayConfig(resolved.config)];

      for (const warning of warnings) {
        console.warn(`[lens-display] ${warning}`);
      }

      this._resolvedConfig = resolved.config;
      this._configError = null;
    } catch (error) {
      this._configError = error instanceof Error ? error.message : String(error);
      this._renderedHtml = '';
      this._liveRegion.announceAssertive(`Render configuration error: ${this._configError}`, {
        phase: 'error',
      });
      this._emitEvent('render-error', {
        message: this._configError,
        phase: 'config',
        error: error instanceof Error ? error : undefined,
      });
    }
  }

  private async _resolveConfig(): Promise<{
    config: LensDisplayConfig;
    warnings: string[];
    providedKeys: Set<string>;
  }> {
    if (this.config?.trim()) {
      return parseLensDisplayConfigRdf(this.config, undefined, 'inline-config-property');
    }

    const inline = this._readInlineConfigScript();
    if (inline) {
      return parseLensDisplayConfigRdf(inline.content, inline.format, 'inline-config-script');
    }

    return { config: {}, warnings: [], providedKeys: new Set<string>() };
  }

  private _readInlineConfigScript(): { content: string; format?: RdfFormat } | null {
    const script = this.querySelector('script[data-lens-display-config="true"][type]');
    if (!script || !script.textContent?.trim()) {
      return null;
    }

    const type = script.getAttribute('type')?.toLowerCase() ?? '';
    const content = script.textContent;

    if (type.includes('n-triples')) return { content, format: 'n-triples' };
    if (type.includes('n-quads')) return { content, format: 'n-quads' };
    if (type.includes('turtle') || type.includes('ttl')) return { content, format: 'turtle' };

    throw new Error(`Unsupported lens-display config script type '${type}'. Use text/turtle, application/n-triples, or application/n-quads.`);
  }

  private _renderData(): void {
    if (!this._data || (Array.isArray(this._data) && this._data.length === 0)) {
      this._renderedHtml = '';
      this._liveRegion.announcePolite('No data to display.', { phase: 'empty' });
      this.requestUpdate();
      return;
    }

    if (!this._templateContent) {
      console.warn('[lens-display] _renderData called but missing data or template',
        { hasData: !!this._data, templateLength: this._templateContent.length });
      return;
    }

    console.group('[lens-display] rendering');
    console.log('data:', this._data);

    const startTime = Date.now();

    try {
      // Prepare data for rendering
      let dataToRender: unknown;

      if (Array.isArray(this._data)) {
        const preparedItems = this._data.map(item => this._prepareItem(item));

        // Backward-compatible behavior for templates like person-card.html
        // that iterate over {{#each items}}.
        if (this._templateExpectsItemsArray()) {
          dataToRender = { items: preparedItems };
        } else {
          dataToRender = preparedItems;
        }
      } else {
        dataToRender = this._prepareItem(this._data);
      }

      console.log('[lens-display] dataToRender:', dataToRender);

      // Render the template
      this._renderedHtml = this._engine.render(this._templateContent, dataToRender);

      console.log(`[lens-display] rendered HTML length: ${this._renderedHtml.length} chars in ${Date.now() - startTime}ms`);
      console.groupEnd();

      // Emit completion event
      const eventDetail: RenderCompleteEvent = {
        html: this._renderedHtml,
        data: this._data,
        duration: Date.now() - startTime,
      };

      const itemCount = Array.isArray(this._data) ? this._data.length : 1;
      this._liveRegion.announcePolite(
        Array.isArray(this._data)
          ? `Rendered ${itemCount} ${itemCount === 1 ? 'item' : 'items'}.`
          : 'Content rendered.',
        { phase: 'ready' },
      );

      this._emitEvent('render-complete', eventDetail);
      this.requestUpdate();

    } catch (error) {
      console.error('[lens-display] render error:', error);
      console.groupEnd();
      this._error = error instanceof Error ? error.message : String(error);
      this._liveRegion.announceAssertive(`Render error: ${this._error}`, { phase: 'error' });
      this._emitEvent('render-error', {
        message: this._error,
        phase: 'render',
        error: error instanceof Error ? error : undefined,
      });
      this.requestUpdate();
    }
  }

  private _prepareItem(item: any): any {
    if (typeof item !== 'object' || item === null) {
      return item;
    }

    // Create a copy
    const prepared = { ...item };

    // Normalize common fields for templates that need to support
    // either single values or arrays (for example dcat:theme).
    if ('themes' in prepared) {
      const themes = (prepared as any).themes;
      const themeList = this._normalizeToStringArray(themes);
      if (themeList.length > 0) {
        (prepared as any).themesText = themeList.join(', ');
        (prepared as any).themesPillsHtml = themeList
          .map((theme) => `<span class="theme-tag">${this._escapeHtml(theme)}</span>`)
          .join('');
      }
    }

    // Add _properties array for default templates
    if (!prepared._properties) {
      prepared._properties = Object.entries(item)
        .filter(([key]) => !key.startsWith('_'))
        .map(([key, value]) => ({ '@key': key, 'this': value }));
    }

    return prepared;
  }

  private _normalizeToStringArray(value: unknown): string[] {
    if (value === null || value === undefined) {
      return [];
    }

    if (Array.isArray(value)) {
      return value.map((entry) => String(entry).trim()).filter((entry) => entry.length > 0);
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            return parsed.map((entry) => String(entry).trim()).filter((entry) => entry.length > 0);
          }
        } catch {
          // Fall through to plain string handling.
        }
      }
      return trimmed.length > 0 ? [trimmed] : [];
    }

    return [String(value)];
  }

  private _escapeHtml(value: string): string {
    const map: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return value.replace(/[&<>"']/g, (char) => map[char]);
  }

  private _templateExpectsItemsArray(): boolean {
    return /\{\{#each\s+items\}\}/.test(this._templateContent);
  }

  private _onShapeProcessed = (event: CustomEvent): void => {
    // event.detail.data is set explicitly by rdf-lens — use it directly.
    // Do NOT use event.target.data: in Shadow DOM, event.target is
    // retargeted to the host element and will never be the inner rdf-lens.
    const detail = event.detail as { data?: unknown; count?: number; shapeClass?: string };
    console.log('[lens-display] shape-processed received — detail:', detail);

    if (detail?.data !== undefined && detail.data !== null) {
      this._data = detail.data;
      console.log('[lens-display] data set from event.detail.data:',
        Array.isArray(this._data) ? `array[${(this._data as unknown[]).length}]` : typeof this._data,
        '| templateContent length:', this._templateContent.length);
      this._renderData();
    } else {
      console.warn('[lens-display] shape-processed received but event.detail.data is empty:', detail);
    }
  };

  private _emitEvent(eventName: string, detail: any): void {
    const event = new CustomEvent(eventName, {
      detail,
      bubbles: true,
      composed: true,
    });
    this.dispatchEvent(event);
  }
}

// ============================================================================
// Type Declarations
// ============================================================================

declare global {
  interface HTMLElementTagNameMap {
    'lens-display': LensDisplay;
  }
  
  interface GlobalEventHandlersEventMap {
    'render-complete': CustomEvent<RenderCompleteEvent>;
    'render-error': CustomEvent<RdfErrorEvent>;
  }
}
