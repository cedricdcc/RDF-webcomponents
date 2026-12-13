/**
 * @fileoverview An intuitive templating engine for the RDF web components.
 * @module rdf-webcomponents/core/template-engine
 *
 * The syntax is designed to read like a sentence:
 *
 *   Interpolation    {{ name }}                 {{ address.city }}   {{ tags[0] }}
 *   Pipes             {{ name | uppercase }}     {{ score | percent:100 }}
 *   Raw HTML          {{{ name }}}               (DOMPurify-sanitized, ui-* allowed)
 *   Loops             {{#each items as item}} … {{/each}}   (or {{#each items}} + {{this}})
 *   Loop context      {{@index}} {{@count}} {{@first}} {{@last}}
 *   Conditions        {{#if age >= 18}} … {{else}} … {{/if}}
 *   Negation          {{#unless role}} … {{/unless}}
 *
 * Compared with the legacy mustache-style engine this removes the ambiguous
 * constructs: no `{{#field}}...{{/field}}` blocks that double as
 * interpolations, no `${data.field}` alternative syntax, no `{{^field}}`
 * inverse sections (use `{{#unless field}}` instead).
 *
 * Legacy templates keep working: {@link renderAuto} transparently falls back
 * to the legacy engine when it detects legacy-only syntax.
 */

import DOMPurify from 'isomorphic-dompurify';
import { applyTemplatePipes, evaluateIfCondition } from '../components/template-pipes';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RenderOptions {
  /** Escape HTML special characters in interpolated values (default: true). */
  escape?: boolean;
}

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateError';
  }
}

type BlockKeyword = 'each' | 'if' | 'unless';

// ---------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------

/**
 * Resolve a dot-notation path (with optional `name[0]` indexing) against data.
 */
export function resolvePath(data: unknown, path: string): unknown {
  let current: unknown = data;

  for (const part of path.split('.').map((p) => p.trim()).filter(Boolean)) {
    if (current === null || current === undefined) return undefined;

    const indexed = part.match(/^([a-zA-Z0-9_$-]+)\[(\d+)\]$/);
    if (indexed) {
      const arrayValue = (current as Record<string, unknown>)[indexed[1]!];
      current = Array.isArray(arrayValue) ? arrayValue[Number(indexed[2])] : undefined;
    } else {
      current = (current as Record<string, unknown>)[part];
    }
  }

  return current;
}

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

type Token =
  | { kind: 'text'; value: string }
  | { kind: 'interp'; expr: string; raw: boolean }
  | { kind: 'open'; keyword: BlockKeyword; rest: string; rawTag: string }
  | { kind: 'else' }
  | { kind: 'close'; tag: string };

const TAG_RE = /\{\{\{([\s\S]*?)\}\}\}|\{\{([\s\S]*?)\}\}/g;

function isBlockKeyword(value: string): value is BlockKeyword {
  return value === 'each' || value === 'if' || value === 'unless';
}

function tokenize(template: string): Token[] {
  const tokens: Token[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  TAG_RE.lastIndex = 0;
  while ((match = TAG_RE.exec(template)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', value: template.slice(lastIndex, match.index) });
    }

    const raw = match[1] !== undefined;
    const inner = (raw ? match[1] : match[2]!).trim();

    if (raw) {
      tokens.push({ kind: 'interp', expr: inner, raw: true });
    } else if (inner === 'else') {
      tokens.push({ kind: 'else' });
    } else if (inner.startsWith('#')) {
      const keyword = inner.slice(1).trim().split(/\s+/)[0]!;
      if (!isBlockKeyword(keyword)) {
        throw new TemplateError(
          `Unknown template block "{{#${inner}}}". The intuitive syntax supports only {{#each}}, {{#if}} and {{#unless}}.`,
        );
      }
      tokens.push({
        kind: 'open',
        keyword,
        rest: inner.slice(1 + keyword.length).trim(),
        rawTag: inner,
      });
    } else if (inner.startsWith('/')) {
      tokens.push({ kind: 'close', tag: inner.slice(1).trim() });
    } else if (!inner) {
      throw new TemplateError('Empty template tag "{{}}" found.');
    } else {
      tokens.push({ kind: 'interp', expr: inner, raw: false });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < template.length) {
    tokens.push({ kind: 'text', value: template.slice(lastIndex) });
  }

  return tokens;
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

type Node =
  | { kind: 'text'; value: string }
  | { kind: 'interp'; expr: string; raw: boolean }
  | { kind: 'each'; path: string; alias: string | null; body: Node[] }
  | { kind: 'if'; condition: string; then: Node[]; otherwise: Node[] }
  | { kind: 'unless'; condition: string; body: Node[] };

interface OpenBlock {
  keyword: BlockKeyword;
  rawTag: string;
  body: Node[];
  /** Body of the {{else}} branch (only used by `if`). */
  elseBody?: Node[];
  /** Direct reference to the `if` node this block represents. */
  ifNode?: Extract<Node, { kind: 'if' }>;
}

function parseEachArgs(rest: string, rawTag: string): [string, string | undefined] {
  const asMatch = rest.match(/^(\S+)\s+as\s+([a-zA-Z_$][\w$-]*)$/);
  const plainMatch = rest.match(/^(\S+)$/);

  if (asMatch) return [asMatch[1]!, asMatch[2]];
  if (plainMatch) return [plainMatch[1]!, undefined];

  throw new TemplateError(
    `Invalid each tag "{{#${rawTag}}}". Use {{#each items as item}} or {{#each items}}.`,
  );
}

function parse(tokens: Token[]): Node[] {
  const root: Node[] = [];
  const stack: OpenBlock[] = [];

  const append = (node: Node) => {
    const top = stack[stack.length - 1];
    if (top) {
      (top.elseBody ?? top.body).push(node);
    } else {
      root.push(node);
    }
  };

  for (const token of tokens) {
    if (token.kind === 'text') {
      if (token.value) append({ kind: 'text', value: token.value });
      continue;
    }

    if (token.kind === 'interp') {
      append({ kind: 'interp', expr: token.expr, raw: token.raw });
      continue;
    }

    if (token.kind === 'else') {
      const top = stack[stack.length - 1];
      if (!top) {
        throw new TemplateError('{{else}} outside of an {{#if}} block.');
      }
      if (top.keyword !== 'if' || !top.ifNode) {
        throw new TemplateError('{{else}} is only supported inside {{#if}} blocks.');
      }
      top.elseBody = top.ifNode.otherwise;
      continue;
    }

    if (token.kind === 'open') {
      let body: Node[];
      if (token.keyword === 'each') {
        const [path, alias] = parseEachArgs(token.rest, token.rawTag);
        body = [];
        append({ kind: 'each', path, alias: alias ?? null, body });
      } else if (token.keyword === 'if') {
        if (!token.rest) {
          throw new TemplateError(`Missing condition in "{{#${token.rawTag}}}".`);
        }
        body = [];
        const ifNode: Extract<Node, { kind: 'if' }> = {
          kind: 'if',
          condition: token.rest,
          then: body,
          otherwise: [],
        };
        append(ifNode);
        stack.push({ keyword: 'if', rawTag: token.rawTag, body, ifNode });
        continue;
      } else {
        if (!token.rest) {
          throw new TemplateError(`Missing condition in "{{#${token.rawTag}}}".`);
        }
        body = [];
        append({ kind: 'unless', condition: token.rest, body });
      }
      stack.push({ keyword: token.keyword, rawTag: token.rawTag, body });
      continue;
    }

    // close tag
    const open = stack.pop();
    if (!open) {
      throw new TemplateError(`Unexpected closing tag "{{/${token.tag}}}" — no matching block.`);
    }
    if (open.keyword !== token.tag) {
      throw new TemplateError(
        `Mismatched closing tag "{{/${token.tag}}}" — expected "{{/${open.keyword}}}".`,
      );
    }
  }

  if (stack.length > 0) {
    const unclosed = stack.map((entry) => `{{#${entry.rawTag}}}`).join(', ');
    throw new TemplateError(`Unclosed template block(s): ${unclosed}.`);
  }

  return root;
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(str: string): string {
  return str.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}

function sanitizeRaw(html: string): string {
  return DOMPurify.sanitize(html, {
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: /^ui-/,
      attributeNameCheck: /^[a-z0-9-]+$/i,
      allowCustomizedBuiltInElements: true,
    },
  });
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value.map(formatValue).filter((v) => v.length > 0).join(', ');
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (obj.value !== undefined && obj.value !== null) return String(obj.value);
    if (obj.id !== undefined && obj.id !== null) return String(obj.id);
    return JSON.stringify(value);
  }
  return String(value);
}

interface Scope {
  data: unknown;
  /** Loop-local variables (@index, @count, aliases) that shadow root paths. */
  locals: Map<string, unknown>;
}

class Renderer {
  constructor(private options: RenderOptions = {}) {}

  render(nodes: Node[], scope: Scope): string {
    let out = '';
    for (const node of nodes) {
      out += this.renderNode(node, scope);
    }
    return out;
  }

  private renderNode(node: Node, scope: Scope): string {
    switch (node.kind) {
      case 'text':
        return node.value;
      case 'interp':
        return this.renderInterp(node, scope);
      case 'each':
        return this.renderEach(node, scope);
      case 'if':
        return this.renderIf(node, scope);
      case 'unless':
        return this.renderUnless(node, scope);
    }
  }

  private renderInterp(node: { expr: string; raw: boolean }, scope: Scope): string {
    const { expr, raw } = node;
    if (!expr) return '';

    const pipeSep = expr.indexOf('|');
    const exprPart = (pipeSep >= 0 ? expr.slice(0, pipeSep) : expr).trim();
    const pipeChain = pipeSep >= 0 ? expr.slice(pipeSep + 1) : '';

    let value: unknown = this.lookup(exprPart, scope);

    if (pipeChain.trim()) {
      value = applyTemplatePipes(value, pipeChain);
    }

    const text = formatValue(value);
    if (raw) return sanitizeRaw(text);
    if (this.options.escape === false) return text;
    return escapeHtml(text);
  }

  private lookup(expr: string, scope: Scope): unknown {
    if (!expr) return undefined;
    if (scope.locals.has(expr)) return scope.locals.get(expr);
    if (expr.startsWith('@')) return undefined;

    // Dot-notation paths whose first segment is a loop-local alias (e.g.
    // `item.name` inside {{#each items as item}}) must resolve through locals.
    const segments = expr.split('.').map((s) => s.trim()).filter(Boolean);
    const head = segments[0]!;
    if (scope.locals.has(head)) {
      // `alias` alone resolves to the local; `alias.rest` continues from it.
      return segments.length === 1
        ? scope.locals.get(head)
        : resolvePath(scope.locals.get(head), segments.slice(1).join('.'));
    }

    return resolvePath(scope.data, expr);
  }

  private renderEach(node: Extract<Node, { kind: 'each' }>, scope: Scope): string {
    const items = this.lookup(node.path, scope);
    if (!Array.isArray(items) || items.length === 0) return '';

    const count = items.length;
    let out = '';

    for (let index = 0; index < count; index++) {
      const locals = new Map<string, unknown>(scope.locals);
      locals.set('@index', String(index));
      locals.set('@count', String(count));
      locals.set('@first', index === 0);
      locals.set('@last', index === count - 1);

      const item = items[index];

      if (node.alias) {
        locals.set(node.alias, item);
      } else {
        locals.set('this', item);
      }

      // When iterating an object map, expose @key like the legacy engine.
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const [firstKey] = Object.keys(item);
        if (firstKey !== undefined) locals.set('@key', firstKey);
      }

      out += this.render(node.body, { data: item, locals });
    }

    return out;
  }

  private renderIf(node: Extract<Node, { kind: 'if' }>, scope: Scope): string {
    const passed = this.evalCondition(node.condition, scope);
    return this.render(passed ? node.then : node.otherwise, scope);
  }

  private renderUnless(node: Extract<Node, { kind: 'unless' }>, scope: Scope): string {
    return this.evalCondition(node.condition, scope) ? '' : this.render(node.body, scope);
  }

  private evalCondition(condition: string, scope: Scope): boolean {
    if (!condition) return false;
    return evaluateIfCondition(condition, (path) => this.lookup(path.trim(), scope));
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Render a template string against data using the intuitive syntax.
 *
 * @example
 * ```ts
 * renderTemplate('<h1>{{ name }}</h1>', { name: 'Alice' });
 * renderTemplate('{{#each items as item}}{{ item.name }}{{/each}}', { items: [...] });
 * ```
 */
export function renderTemplate(template: string, data: unknown, options: RenderOptions = {}): string {
  const nodes = parse(tokenize(template));
  return new Renderer(options).render(nodes, { data, locals: new Map() });
}

/**
 * Render one or many items with the same template. Array data renders once
 * per item (matching the legacy engine behaviour).
 */
export function renderAll(
  template: string,
  data: unknown | unknown[],
  options: RenderOptions = {},
): string {
  const items = Array.isArray(data) ? data : [data];
  return items.map((item) => renderTemplate(template, item, options)).join('');
}

// ---------------------------------------------------------------------------
// Legacy compatibility
// ---------------------------------------------------------------------------

/** Detect templates that rely on legacy-only syntax the intuitive engine drops. */
export function usesLegacySyntax(template: string): boolean {
  // {{^field}} inverse sections and ${data.field} interpolation are legacy-only.
  return /\{\{\^/.test(template) || /\$\{(?:data\.)?[a-zA-Z0-9_.[\]]+\}/.test(template);
}

/**
 * Render a template, choosing the engine automatically.
 *
 * Templates using only intuitive syntax render with the new engine. Templates
 * that contain legacy-only constructs are routed to the supplied legacy
 * renderer so existing templates keep working.
 */
export function renderAuto(
  template: string,
  data: unknown | unknown[],
  options: RenderOptions = {},
  legacyRender?: (template: string, data: unknown | unknown[]) => string,
): string {
  if (usesLegacySyntax(template) && legacyRender) {
    return legacyRender(template, data);
  }
  return renderAll(template, data, options);
}

export { parse, tokenize };
export type { Node as TemplateNode, Token as TemplateToken };