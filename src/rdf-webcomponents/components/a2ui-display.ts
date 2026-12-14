/**
 * @fileoverview A2UI Display Web Component
 * @module rdf-webcomponents/components/a2ui-display
 *
 * <a2ui-display> synthesizes and renders adaptive A2UI + UI SDK interfaces
 * from either raw RDF quads (<source-rdf>), SHACL-extracted objects (<rdf-lens>),
 * or explicit A2UI protocol messages.
 */

import { LitElement, html, css, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import type {
  ActionPayload,
  MessageProcessor,
  SurfaceModel,
} from '@a2ui/web_core';
import type { WebComponentImplementation } from '@a2ui/web_core/universal';
import '@a2ui/lit';
import type {
  A2uiActionEvent,
  A2uiDisplayMode,
  A2uiDisplayProps,
  A2uiReadyEvent,
  ErrorEvent as RdfErrorEvent,
  IriNavigateEvent,
  RdfFormat,
  RenderCompleteEvent,
  SerializedQuad,
  ShapeProcessedEvent,
  TriplestoreReadyEvent,
  WrxDiscoveryMetadata,
} from '../types';
import {
  analyzeQuads,
  analyzeStructuredData,
  type RdfGraphAnalysis,
} from '../a2ui/rdf-analyzer';
import {
  synthesizeA2uiFromAnalysis,
  type A2uiV1Message,
} from '../a2ui/rdf-to-a2ui';
import { createRdfA2uiProcessor } from '../a2ui/catalog';
import {
  type A2uiDisplayConfig,
  parseA2uiDisplayConfigRdf,
  validateA2uiDisplayConfig,
} from './a2ui-display-config';
import { LiveRegionController } from '../core/a11y/live-region-controller';

export type HistoryEntry = {
  iri: string;
  label?: string;
};

@customElement('a2ui-display')
export class A2uiDisplay extends LitElement implements A2uiDisplayProps {
  static override styles = css`
    :host {
      display: block;
      --rdf-a2ui-surface: var(--rdf-surface, #ffffff);
      --rdf-a2ui-surface-subtle: var(--rdf-surface-subtle, #f8fafc);
      --rdf-a2ui-hover: var(--rdf-surface-hover, #f1f5f9);
      --rdf-a2ui-border: var(--rdf-border, #cbd5e1);
      --rdf-a2ui-fg: var(--rdf-fg, #0f172a);
      --rdf-a2ui-muted: var(--rdf-muted, #475569);
      --rdf-a2ui-accent: var(--rdf-accent, #0369a1);
      --rdf-a2ui-accent-border: var(--rdf-accent-border, #0284c7);
      --rdf-a2ui-link: var(--rdf-link, #0369a1);
      --rdf-a2ui-focus-ring: var(--rdf-focus-ring, #0369a1);
      --rdf-a2ui-badge-bg: var(--rdf-accent-subtle, #e0f2fe);
      --rdf-a2ui-badge-fg: var(--rdf-accent, #0369a1);
      --rdf-a2ui-chip-bg: #f0fdfa;
      --rdf-a2ui-chip-fg: #0f766e;
      --rdf-a2ui-chip-hover: #ccfbf1;
      --rdf-a2ui-primary-bg: #0f172a;
      --rdf-a2ui-primary-fg: #ffffff;
      --rdf-a2ui-error-bg: var(--rdf-error-bg, #fef2f2);
      --rdf-a2ui-error-fg: var(--rdf-error-fg, #b91c1c);
      --rdf-a2ui-error-border: var(--rdf-error-border, #fca5a5);
      --rdf-a2ui-avatar-bg: linear-gradient(135deg, #0369a1, #4338ca);
      --rdf-a2ui-rating-empty: var(--rdf-rating-empty, #64748b);
      --rdf-a2ui-rating-filled: var(--rdf-rating-filled, #b45309);
    }

    :host([theme='dark']) {
      --rdf-a2ui-surface: #0f172a;
      --rdf-a2ui-surface-subtle: #1e293b;
      --rdf-a2ui-hover: #334155;
      --rdf-a2ui-border: #475569;
      --rdf-a2ui-fg: #f8fafc;
      --rdf-a2ui-muted: #cbd5e1;
      --rdf-a2ui-accent: #38bdf8;
      --rdf-a2ui-accent-border: #38bdf8;
      --rdf-a2ui-link: #38bdf8;
      --rdf-a2ui-focus-ring: #38bdf8;
      --rdf-a2ui-badge-bg: #0c4a6e;
      --rdf-a2ui-badge-fg: #e0f2fe;
      --rdf-a2ui-chip-bg: #134e4a;
      --rdf-a2ui-chip-fg: #ccfbf1;
      --rdf-a2ui-chip-hover: #115e59;
      --rdf-a2ui-primary-bg: #38bdf8;
      --rdf-a2ui-primary-fg: #0f172a;
      --rdf-a2ui-error-bg: #450a0a;
      --rdf-a2ui-error-fg: #fecaca;
      --rdf-a2ui-error-border: #f87171;
      --rdf-a2ui-avatar-bg: linear-gradient(135deg, #0369a1, #4338ca);
      --rdf-a2ui-rating-empty: #94a3b8;
      --rdf-a2ui-rating-filled: #fbbf24;
    }

    :host([hidden]) {
      display: none;
    }

    .a2ui-shell {
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      color: var(--rdf-a2ui-fg);
    }

    .a2ui-loading {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 1rem;
      border-radius: 0.65rem;
      border: 1px solid var(--rdf-a2ui-border);
      background: var(--rdf-a2ui-surface-subtle);
      color: var(--rdf-a2ui-muted);
      font-size: 0.875rem;
    }

    .a2ui-error {
      padding: 1rem;
      border-radius: 0.65rem;
      border: 1px solid var(--rdf-a2ui-error-border);
      background: var(--rdf-a2ui-error-bg);
      color: var(--rdf-a2ui-error-fg);
      font-size: 0.85rem;
    }

    .a2ui-empty {
      padding: 1.25rem;
      border-radius: 0.65rem;
      border: 1px dashed var(--rdf-a2ui-border);
      color: var(--rdf-a2ui-muted);
      text-align: center;
      font-size: 0.85rem;
    }

    .a2ui-breadcrumbs {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.35rem;
      margin-bottom: 0.75rem;
      padding: 0.45rem 0.65rem;
      border-radius: 0.55rem;
      border: 1px solid var(--rdf-a2ui-border);
      background: var(--rdf-a2ui-surface-subtle);
      font-size: 0.76rem;
    }

    .a2ui-crumb-btn {
      border: 1px solid var(--rdf-a2ui-border);
      background: var(--rdf-a2ui-surface);
      color: var(--rdf-a2ui-fg);
      border-radius: 0.35rem;
      padding: 0.15rem 0.45rem;
      font-size: 0.74rem;
      cursor: pointer;
    }

    .a2ui-crumb-btn:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring);
      outline-offset: 2px;
    }

    .a2ui-crumb-btn[data-active='true'] {
      font-weight: 700;
      border-color: var(--rdf-a2ui-accent-border);
      color: var(--rdf-a2ui-accent);
    }
  `;

  @property({ type: String, reflect: true })
  mode: A2uiDisplayMode = 'auto';

  @property({ type: String, reflect: true })
  theme: 'light' | 'dark' | 'auto' = 'light';

  @property({ type: Boolean, reflect: true, attribute: 'follow-links' })
  followLinks = true;

  @property({ type: String, reflect: true })
  config = '';

  @state()
  private _surface: SurfaceModel<WebComponentImplementation> | undefined;

  @state()
  private _loading = false;

  @state()
  private _error: string | null = null;

  @state()
  private _history: HistoryEntry[] = [];

  private _processor: MessageProcessor<WebComponentImplementation> | null = null;
  private _analysis: RdfGraphAnalysis | null = null;
  private _messages: unknown[] = [];
  private _discovery: WrxDiscoveryMetadata | null = null;
  private _resolvedConfig: A2uiDisplayConfig = {};
  private _surfaceCounter = 0;
  private _customMessagesActive = false;
  private _liveRegion = new LiveRegionController(this);
  private _hasCompletedInitialUpdate = false;

  get loading(): boolean {
    return this._loading;
  }

  get error(): string | null {
    return this._error;
  }

  get analysis(): RdfGraphAnalysis | null {
    return this._analysis;
  }

  get a2uiMessages(): unknown[] {
    return this._messages;
  }

  get history(): HistoryEntry[] {
    return [...this._history];
  }

  get discovery(): WrxDiscoveryMetadata | null {
    return this._discovery;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('triplestore-loading', this._onSourceLoading as EventListener);
    this.addEventListener('triplestore-ready', this._onTriplestoreReady as EventListener);
    this.addEventListener('triplestore-error', this._onUpstreamError as EventListener);
    this.addEventListener('shape-loading', this._onSourceLoading as EventListener);
    this.addEventListener('shape-processed', this._onShapeProcessed as EventListener);
    this.addEventListener('shape-error', this._onUpstreamError as EventListener);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener('triplestore-loading', this._onSourceLoading as EventListener);
    this.removeEventListener('triplestore-ready', this._onTriplestoreReady as EventListener);
    this.removeEventListener('triplestore-error', this._onUpstreamError as EventListener);
    this.removeEventListener('shape-loading', this._onSourceLoading as EventListener);
    this.removeEventListener('shape-processed', this._onShapeProcessed as EventListener);
    this.removeEventListener('shape-error', this._onUpstreamError as EventListener);
    this._disposeProcessor();
  }

  protected override async firstUpdated(changed: PropertyValues): Promise<void> {
    super.firstUpdated(changed);
    await this._refreshConfig();
    this._hydrateFromExistingChildren();
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    if (!this._hasCompletedInitialUpdate) {
      this._hasCompletedInitialUpdate = true;
      return;
    }
    if (changed.has('config')) {
      void this._refreshConfig().then(() => {
        if (this._analysis && !this._customMessagesActive) {
          this._renderAnalysis(this._analysis);
        }
      });
    } else if (changed.has('mode') && this._analysis && !this._customMessagesActive) {
      this._renderAnalysis(this._analysis);
    }
  }

  setQuads(quads: SerializedQuad[], discovery?: WrxDiscoveryMetadata | null): void {
    this._customMessagesActive = false;
    this._discovery = discovery ?? null;
    this._error = null;
    this._setLoadingState(false);
    const analysis = analyzeQuads(quads);
    this._analysis = analysis;
    this._renderAnalysis(analysis);
  }

  setData(data: unknown, classHint?: string): void {
    this._customMessagesActive = false;
    this._error = null;
    this._setLoadingState(false);
    const analysis = analyzeStructuredData(data, classHint);
    this._analysis = analysis;
    this._renderAnalysis(analysis);
  }

  setA2uiMessages(messages: unknown[]): void {
    this._customMessagesActive = true;
    this._error = null;
    this._setLoadingState(false);
    this._applyMessages(messages);
  }

  resetToSynthesized(): void {
    this._customMessagesActive = false;
    if (this._analysis) {
      this._renderAnalysis(this._analysis);
    }
  }

  navigateToIri(iri: string, label?: string): void {
    const trimmed = iri.trim();
    if (!trimmed) return;

    const currentEntry = this._history[this._history.length - 1];
    if (!currentEntry || currentEntry.iri !== trimmed) {
      this._history = [...this._history, { iri: trimmed, label }];
    }

    const detail: IriNavigateEvent = {
      iri: trimmed,
      label,
      fromIri: currentEntry?.iri,
    };

    const navEvent = new CustomEvent<IriNavigateEvent>('iri-navigate', {
      detail,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    const proceed = this.dispatchEvent(navEvent);

    if (proceed && this.followLinks) {
      const sourceEl = this.querySelector('source-rdf');
      if (sourceEl) {
        sourceEl.setAttribute('url', trimmed);
      }
    }
  }

  navigateBack(): void {
    if (this._history.length < 2) return;
    const nextHistory = this._history.slice(0, -1);
    const target = nextHistory[nextHistory.length - 1];
    this._history = nextHistory;
    this.navigateToIri(target.iri, target.label);
  }

  override render() {
    const wrapperClass = ['a2ui-shell', this._resolvedConfig.class ?? ''].filter(Boolean).join(' ');

    return html`
      <div class=${wrapperClass} aria-busy=${this._loading ? 'true' : 'false'}>
        <div style="display:none">
          <slot></slot>
        </div>

        ${this._history.length > 1
          ? html`
              <nav class="a2ui-breadcrumbs" aria-label="Linked Data Navigation History">
                <button type="button" class="a2ui-crumb-btn" @click=${() => this.navigateBack()}>
                  ← Back
                </button>
                ${this._history.map(
                  (entry, index) => html`
                    ${index > 0 ? html`<span style="opacity:.45">/</span>` : nothing}
                    <button
                      type="button"
                      class="a2ui-crumb-btn"
                      data-active=${index === this._history.length - 1}
                      title=${entry.iri}
                      @click=${() => {
                        if (index < this._history.length - 1) {
                          this._history = this._history.slice(0, index + 1);
                          this.navigateToIri(entry.iri, entry.label);
                        }
                      }}
                    >
                      ${entry.label || entry.iri}
                    </button>
                  `,
                )}
              </nav>
            `
          : nothing}

        ${this._loading
          ? html`
              <slot name="loading">
                <div class="a2ui-loading">Discovering RDF &amp; synthesizing A2UI surface...</div>
              </slot>
            `
          : this._error
            ? html`
                <slot name="error">
                  <div class="a2ui-error">
                    <strong>A2UI Render Error:</strong> ${this._error}
                  </div>
                </slot>
              `
            : this._surface
              ? html`<a2ui-surface .surface=${this._surface}></a2ui-surface>`
              : html`<div class="a2ui-empty">Waiting for RDF quads or SHACL-extracted data...</div>`}
      </div>
    `;
  }

  private _hydrateFromExistingChildren(): void {
    const lensEl = this.querySelector('rdf-lens') as (HTMLElement & { data?: unknown }) | null;
    if (lensEl && lensEl.data) {
      this.setData(lensEl.data);
      return;
    }

    const sourceEl = this.querySelector('source-rdf') as
      | (HTMLElement & {
          quads?: SerializedQuad[];
          url?: string;
          discovery?: WrxDiscoveryMetadata | null;
        })
      | null;
    if (sourceEl && Array.isArray(sourceEl.quads) && sourceEl.quads.length > 0) {
      if (sourceEl.url && this._history.length === 0) {
        this._history = [{ iri: sourceEl.url, label: sourceEl.url }];
      }
      this.setQuads(sourceEl.quads, sourceEl.discovery);
    }
  }

  private _setLoadingState(loading: boolean): void {
    this._loading = loading;
    if (loading) {
      this.setAttribute('aria-busy', 'true');
    } else {
      this.removeAttribute('aria-busy');
    }
  }

  private _onSourceLoading = (): void => {
    this._setLoadingState(true);
    this._error = null;
    this._liveRegion.announcePolite('Discovering RDF and synthesizing A2UI surface...', {
      phase: 'loading',
    });
  };

  private _onUpstreamError = (event: Event): void => {
    const detail = (event as CustomEvent<RdfErrorEvent>).detail;
    this._setLoadingState(false);
    this._error = detail?.message ?? 'Upstream RDF source failed.';
    this._liveRegion.announceAssertive(`A2UI render error: ${this._error}`, {
      phase: 'error',
    });
  };

  private _onTriplestoreReady = (event: Event): void => {
    const detail = (event as CustomEvent<TriplestoreReadyEvent>).detail;
    const hasNestedLens = Boolean(this.querySelector('rdf-lens'));
    if (detail?.url) {
      const last = this._history[this._history.length - 1];
      if (!last || last.iri !== detail.url) {
        this._history = [...this._history, { iri: detail.url, label: detail.url }];
      }
    }
    this._discovery = detail?.discovery ?? null;

    if (hasNestedLens) {
      // Wait for <rdf-lens> to emit shape-processed
      return;
    }

    const target = event.target as (HTMLElement & { quads?: SerializedQuad[] }) | null;
    const sourceEl =
      target && target.tagName.toLowerCase() === 'source-rdf'
        ? target
        : (this.querySelector('source-rdf') as (HTMLElement & { quads?: SerializedQuad[] }) | null);

    if (sourceEl?.quads) {
      this.setQuads(sourceEl.quads, detail?.discovery);
    }
  };

  private _onShapeProcessed = (event: Event): void => {
    const detail = (event as CustomEvent<ShapeProcessedEvent>).detail;
    if (detail) {
      this.setData(detail.data, detail.shapeClass);
    }
  };

  private _renderAnalysis(analysis: RdfGraphAnalysis): void {
    const effectiveMode = this._resolvedConfig.mode ?? this.mode ?? 'auto';
    const maxItems = this._resolvedConfig.maxItems ?? 50;
    const surfaceId = `rdf-a2ui-${++this._surfaceCounter}`;
    const messages = synthesizeA2uiFromAnalysis(analysis, {
      mode: effectiveMode,
      surfaceId,
      maxItems,
    });
    this._applyMessages(messages);
  }

  private _applyMessages(messages: unknown[]): void {
    const start = Date.now();
    try {
      this._disposeProcessor();
      const processor = createRdfA2uiProcessor((action) => this._handleAction(action));
      this._processor = processor;

      const errors = processor.processMessagesWithErrors(messages);
      if (errors.length > 0) {
        throw new Error(`Invalid A2UI payload: ${JSON.stringify(errors[0])}`);
      }

      const firstSurface = Array.from(processor.getSurfaces().values())[0];
      if (!firstSurface) {
        throw new Error('A2UI messages did not create a surface.');
      }

      this._messages = messages;
      this._surface = firstSurface;
      this._error = null;
      this._setLoadingState(false);

      const readyDetail: A2uiReadyEvent = {
        surfaceId: firstSurface.id,
        entityCount: this._analysis?.entityCount ?? 0,
        tripleCount: this._analysis?.tripleCount ?? 0,
        types: this._analysis?.typeGroups.map((t) => t.typeCompact) ?? [],
        messages,
        duration: Date.now() - start,
      };

      if (this._customMessagesActive) {
        this._liveRegion.announcePolite('A2UI surface rendered.', { phase: 'ready' });
      } else if (readyDetail.entityCount === 0) {
        this._liveRegion.announcePolite('No RDF entities found.', { phase: 'empty' });
      } else {
        this._liveRegion.announcePolite(
          `Rendered ${readyDetail.entityCount} RDF ${readyDetail.entityCount === 1 ? 'entity' : 'entities'}.`,
          { phase: 'ready' },
        );
      }

      this._emitEvent('a2ui-ready', readyDetail);

      const renderDetail: RenderCompleteEvent = {
        html: '',
        data: this._analysis?.entities ?? [],
        duration: Date.now() - start,
      };
      this._emitEvent('render-complete', renderDetail);
    } catch (err) {
      this._error = err instanceof Error ? err.message : String(err);
      this._setLoadingState(false);
      this._liveRegion.announceAssertive(`A2UI render error: ${this._error}`, {
        phase: 'error',
      });
      this._emitEvent('render-error', {
        message: this._error,
        phase: 'render',
        error: err instanceof Error ? err : undefined,
      } satisfies RdfErrorEvent);
    }
  }

  private _handleAction(action: ActionPayload): void {
    const eventDetail: A2uiActionEvent = {
      surfaceId: action.surfaceId,
      name: action.name,
      context: action.context,
    };
    this._emitEvent('a2ui-action', eventDetail);

    if (action.name === 'dereferenceIri' && typeof action.context?.iri === 'string') {
      const label =
        typeof action.context.label === 'string' ? action.context.label : undefined;
      this.navigateToIri(action.context.iri, label);
    }
  }

  private _disposeProcessor(): void {
    if (this._processor) {
      this._processor.dispose();
      this._processor = null;
    }
    this._surface = undefined;
  }

  private async _refreshConfig(): Promise<void> {
    let rawConfig = this.config?.trim();
    let format: RdfFormat | undefined;

    if (!rawConfig) {
      const script = this.querySelector('script[data-a2ui-display-config="true"]');
      if (script?.textContent?.trim()) {
        rawConfig = script.textContent.trim();
        const type = script.getAttribute('type')?.toLowerCase() ?? '';
        if (type.includes('turtle') || type.includes('ttl')) format = 'turtle';
      }
    }

    if (!rawConfig) {
      this._resolvedConfig = {};
      return;
    }

    try {
      const parsed = await parseA2uiDisplayConfigRdf(rawConfig, format, 'inline-a2ui-config');
      const warnings = [
        ...parsed.warnings,
        ...validateA2uiDisplayConfig(parsed.config),
      ];
      for (const w of warnings) {
        console.warn(`[a2ui-display] ${w}`);
      }
      this._resolvedConfig = parsed.config;
      if (parsed.config.theme && !this.hasAttribute('theme')) {
        this.theme = parsed.config.theme;
      }
      if (typeof parsed.config.followLinks === 'boolean' && !this.hasAttribute('follow-links')) {
        this.followLinks = parsed.config.followLinks;
      }
    } catch (err) {
      this._error = err instanceof Error ? err.message : String(err);
      this._liveRegion.announceAssertive(`A2UI configuration error: ${this._error}`, {
        phase: 'error',
      });
    }
  }

  private _emitEvent(name: string, detail: unknown): void {
    this.dispatchEvent(
      new CustomEvent(name, {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'a2ui-display': A2uiDisplay;
  }

  interface GlobalEventHandlersEventMap {
    'a2ui-ready': CustomEvent<A2uiReadyEvent>;
    'a2ui-action': CustomEvent<A2uiActionEvent>;
    'iri-navigate': CustomEvent<IriNavigateEvent>;
  }
}
