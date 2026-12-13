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
import { renderTemplate, usesLegacySyntax } from '../core/template-engine';
import { registerUiSdkComponents } from './ui-sdk-runtime';
import { UI_SDK_THEME_CSS } from './ui-sdk-theme';
import DOMPurify from 'isomorphic-dompurify';

// Auto-register @ui-sdk/web components when running in a browser context
void registerUiSdkComponents();

/**
 * Allowed URL schemes for loading templates.
 * Relative URLs resolve against an http(s) base and are permitted.
 */
const ALLOWED_TEMPLATE_PROTOCOLS = new Set(['http:', 'https:', 'blob:']);

/**
 * Shared DOMPurify configuration for sanitizing rendered template HTML.
 * Preserves Shadow-DOM-scoped <style> blocks and <ui-*> custom elements while
 * stripping active content (<script>, <iframe>, <object>, <embed>, on* handlers,
 * and unsafe URI schemes).
 */
const TEMPLATE_SANITIZE_CONFIG = {
  ADD_TAGS: ['style'],
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
  FORCE_BODY: true,
  CUSTOM_ELEMENT_HANDLING: {
    tagNameCheck: /^ui-[a-z0-9-]+$/,
    attributeNameCheck: /^(?!on|(?:formaction|srcdoc|dynsrc|lowsrc|ping|is)$)[a-z0-9-]+$/i,
    allowCustomizedBuiltInElements: false,
  },
};

/**
 * Sanitizes rendered template HTML using the shared DOMPurify configuration.
 */
export function sanitizeTemplateHtml(renderedHtml: string): string {
  return DOMPurify.sanitize(renderedHtml, TEMPLATE_SANITIZE_CONFIG);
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

  /**
   * Loads a template from a URL
   */
  async loadTemplate(url: string): Promise<string> {
    validateTemplateUrl(url);

    // Check cache
    const cached = this.templateCache.get(url);
    if (cached) {
      return cached;
    }

    // Fetch template
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to load template: ${response.status} ${response.statusText}`);
    }

    const template = await response.text();
    this.templateCache.set(url, template);
    return template;
  }

  /**
   * Renders a template with data
   */
  render(template: string, data: unknown | unknown[]): string {
    const items = Array.isArray(data) ? data : [data];

    const rendered = items.map(item => this.renderItem(template, item)).join('');
    return sanitizeTemplateHtml(rendered);
  }

  /**
   * Renders a single item
   */
  private renderItem(template: string, data: any, index = 0, count = 1): string {
    let result = template;

    // 1. Handle balanced {{#each path}}...{{/each}} loops (supports nested loops)
    result = this.replaceBalancedTag(
      result,
      /\{\{#each\s+([a-zA-Z0-9_.-]+)\}\}/g,
      /\{\{\/each\}\}/g,
      (field, content) => {
        const items = this.getNestedValue(data, field.trim());
        if (!Array.isArray(items)) return '';
        const itemCount = items.length;
        return items
          .map((item, idx) => {
            let itemContent = content;
            itemContent = itemContent.replace(/\{\{@index\}\}/g, String(idx));
            itemContent = itemContent.replace(/\{\{@count\}\}/g, String(itemCount));

            if (typeof item !== 'object' || item === null) {
              // Support {{{this}}}, {{{this | pipe}}}, {{this | pipe}}, and {{this}} for primitive items
              itemContent = itemContent.replace(
                /\{\{\{\s*this(?:\s*\|\s*([^}]+))?\s*\}\}\}|(?<!\{)\{\{\s*this(?:\s*\|\s*([^}]+))?\s*\}\}(?!\})/g,
                (match, triplePipe, doublePipe) => {
                  if (match.startsWith('{{{')) {
                    const rendered = triplePipe
                      ? applyTemplatePipes(item, triplePipe)
                      : String(item ?? '');
                    return this.sanitizeHtml(rendered);
                  }
                  if (doublePipe) {
                    return this.escapeHtml(applyTemplatePipes(item, doublePipe));
                  }
                  return this.escapeHtml(this.formatTemplateValue(item));
                },
              );
            }

            if (typeof item === 'object' && item !== null) {
              itemContent = this.renderItem(itemContent, item, idx, itemCount);
            }
            return itemContent;
          })
          .join('');
      },
    );

    // 2. Handle balanced {{#if expr}}...{{else}}...{{/if}}
    result = this.replaceBalancedTag(
      result,
      /\{\{#if\s+([^}]+?)\}\}/g,
      /\{\{\/if\}\}/g,
      (expr, content) => {
        const [trueBranch, falseBranch = ''] = this.splitTopLevelElse(content);
        const passed = evaluateIfCondition(expr, (p) => this.getNestedValue(data, p));
        return this.renderItem(passed ? trueBranch : falseBranch, data, index, count);
      },
    );

    // 3. Handle conditionals: {{#field}}...{{/field}}
    result = this.replaceBalancedTag(
      result,
      /\{\{#(?!each\b|if\b)([a-zA-Z0-9_.-]+)\}\}/g,
      null,
      (field, content) => {
        const value = this.getNestedValue(data, field);
        if (value && (Array.isArray(value) ? value.length > 0 : true)) {
          return this.renderItem(content, data, index, count);
        }
        return '';
      },
      (field) => new RegExp(`\\{\\{\\/${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\}\\}`, 'g'),
    );

    // 4. Handle inverse conditionals: {{^field}}...{{/field}}
    result = result.replace(/\{\{\^([a-zA-Z0-9_.-]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, field, content) => {
      const value = this.getNestedValue(data, field);
      if (!value || (Array.isArray(value) && value.length === 0)) {
        return this.renderItem(content, data, index, count);
      }
      return '';
    });

    // 5. Handle ${data.field} interpolation
    result = result.replace(/\$\{(?:data\.)?([^}]+)\}/g, (_, path) => {
      const value = this.getNestedValue(data, path);
      return this.escapeHtml(this.formatTemplateValue(value));
    });

    // 6. Handle {{{field}}} or {{{field | pipe}}} (unescaped, sanitized with <ui-*> allowed)
    result = result.replace(/\{\{\{([^}]+)\}\}\}/g, (_, expr) => {
      const [rawPath, ...pipes] = expr.split('|');
      const trimmedPath = rawPath.trim();
      const value = trimmedPath === 'this' ? data : this.getNestedValue(data, trimmedPath);
      const rendered =
        pipes.length > 0 ? applyTemplatePipes(value, pipes.join('|')) : String(value ?? '');
      return this.sanitizeHtml(rendered);
    });

    // 7. Handle {{field}} or {{field | pipe}} interpolation
    result = result.replace(/\{\{([^#/][^}]*)\}\}/g, (_, expr) => {
      const [rawPath, ...pipes] = expr.split('|');
      const trimmedPath = rawPath.trim();

      if (trimmedPath === '@index') {
        return String(index);
      }
      if (trimmedPath === '@count') {
        return String(count);
      }

      const value = trimmedPath === 'this' ? data : this.getNestedValue(data, trimmedPath);

      if (pipes.length > 0) {
        return this.escapeHtml(applyTemplatePipes(value, pipes.join('|')));
      }

      if (value === null || value === undefined) {
        return '';
      }
      return this.escapeHtml(this.formatTemplateValue(value));
    });

    return result;
  }

  private replaceBalancedTag(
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

      // Scan forward counting nested open tags matching the same family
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
   * Sanitizes HTML while preserving <ui-*> custom elements
   */
  private sanitizeHtml(html: string): string {
    return DOMPurify.sanitize(html, {
      CUSTOM_ELEMENT_HANDLING: {
        tagNameCheck: /^ui-[a-z0-9-]+$/,
        attributeNameCheck: /^(?!on|(?:formaction|srcdoc|dynsrc|lowsrc|ping|is)$)[a-z0-9-]+$/i,
        allowCustomizedBuiltInElements: false,
      },
    });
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
    }
    
    :host([hidden]) {
      display: none;
    }
    
    /* Default styles */
    .rdf-container {
      font-family: system-ui, -apple-system, sans-serif;
      line-height: 1.5;
      color: #333;
    }
    
    .rdf-loading {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      color: var(--rdf-loading-color, #666);
    }
    
    .rdf-error {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      color: var(--rdf-error-color, #c00);
      background: var(--rdf-error-bg, #fee);
      border-radius: 4px;
    }
    
    .rdf-empty {
      text-align: center;
      padding: 2rem;
      color: #999;
    }
    
    /* Card styles */
    .rdf-card {
      border: 1px solid #e0e0e0;
      border-radius: 8px;
      padding: 1rem;
      margin-bottom: 1rem;
      background: #fff;
      box-shadow: 0 2px 4px rgba(0,0,0,0.1);
    }
    
    .rdf-card-title {
      margin: 0 0 1rem;
      font-size: 1.25rem;
      color: #333;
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
      border-bottom: 1px solid #eee;
    }
    
    .rdf-list-item:hover {
      background: #f5f5f5;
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
      border-bottom: 1px solid #eee;
    }
    
    .rdf-table th {
      background: #f5f5f5;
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

  private _engine = new TemplateEngine();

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
    await this._refreshConfiguration();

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

    return html`
      <div class=${classMap(containerClasses)}>
        <slot name="loading" ?hidden=${!this._loading}>
          ${this._loading ? html`
            <div class="rdf-loading">
              Rendering template...
            </div>
          ` : ''}
        </slot>
        
        <slot name="error" ?hidden=${!(this._configError || this._error)}>
          ${(this._configError || this._error) ? html`
            <div class="rdf-error">
              <strong>Render Error</strong>
              <p>${this._configError || this._error}</p>
            </div>
          ` : ''}
        </slot>
        
        <slot name="empty" ?hidden=${!this._data || (Array.isArray(this._data) && this._data.length === 0)}>
          ${(!this._data || (Array.isArray(this._data) && this._data.length === 0)) && !this._loading && !this._error ? html`
            <div class="rdf-empty">
              No data to display
            </div>
          ` : ''}
        </slot>
        
        ${this._renderedHtml ? unsafeHTML(this._renderedHtml) : ''}
        
        <slot ?hidden=${this._loading || !!(this._configError || this._error)}></slot>
      </div>
    `;
  }

  // ===========================================================================
  // Private Methods
  // ===========================================================================

  private async _loadTemplate(): Promise<void> {
    if (!this.template) {
      // Use the single default key/value template
      this._templateContent = this._getDefaultTemplate();
      return;
    }

    this._loading = true;
    this._error = null;

    try {
      this._templateContent = await this._engine.loadTemplate(this.template);
      this._loading = false;
      console.log(`[lens-display] template loaded from ${this.template} (${this._templateContent.length} chars)`);

      // Re-render when data is already available and template finishes loading.
      if (this._data) {
        this._renderData();
      }
      this.requestUpdate();
    } catch (error) {
      this._loading = false;
      this._error = error instanceof Error ? error.message : String(error);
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
    if (!this._data || !this._templateContent) {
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

      // Render the template. Intuitive-syntax templates use the new engine;
      // legacy-syntax templates ({{#field}}, {{^field}}, ${data.field}) fall
      // back to the legacy engine so existing templates keep working.
      this._renderedHtml = this._renderTemplateContent(this._templateContent, dataToRender);

      console.log(`[lens-display] rendered HTML length: ${this._renderedHtml.length} chars in ${Date.now() - startTime}ms`);
      console.groupEnd();

      // Emit completion event
      const eventDetail: RenderCompleteEvent = {
        html: this._renderedHtml,
        data: this._data,
        duration: Date.now() - startTime,
      };

      this._emitEvent('render-complete', eventDetail);
      this.requestUpdate();

    } catch (error) {
      console.error('[lens-display] render error:', error);
      console.groupEnd();
      this._error = error instanceof Error ? error.message : String(error);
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
    return /\{\{#each\s+items(\s|as|\}\})/.test(this._templateContent);
  }

  /**
   * Renders template content with the appropriate engine.
   * Intuitive-syntax templates use the new engine in core/template-engine;
   * templates with legacy-only syntax fall back to the legacy engine.
   */
  private _renderTemplateContent(template: string, data: unknown): string {
    if (usesLegacySyntax(template) || this._templateHasLegacyBlocks(template)) {
      return this._engine.render(template, data);
    }
    return renderTemplate(template, data);
  }

  /** Detects legacy presence blocks like {{#field}}...{{/field}}. */
  private _templateHasLegacyBlocks(template: string): boolean {
    const blockRe = /\{\{#([a-zA-Z_$][\w$-]*)\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = blockRe.exec(template)) !== null) {
      const keyword = match[1]!;
      if (keyword !== 'each' && keyword !== 'if' && keyword !== 'unless') {
        return true;
      }
    }
    return false;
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
