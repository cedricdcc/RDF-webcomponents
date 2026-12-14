import { html, nothing, css, type PropertyValues } from 'lit';
import { A2uiLitElement } from '@a2ui/lit';
import { effect, getValue, type ComponentContext } from '@a2ui/web_core';
import { createTypeahead, isTypeaheadKey, labelOf } from '@ui-sdk/core';
import { fuzzyScore } from '@ui-sdk/core/text-match';
import '@ui-sdk/web/tabs';
import '@ui-sdk/web/dialog';
import type {
  AnalyzedEntity,
  GalleryImageSummary,
  NumericSeriesSummary,
  TimelineEventSummary,
} from './rdf-analyzer';
import { LiveRegionController } from '../core/a11y/live-region-controller';

function getCtx(el: A2uiLitElement): ComponentContext | undefined {
  return el.node?.context ?? el.context;
}

function getDataModelValue<T>(el: A2uiLitElement, path: string, fallback: T): T {
  const dm = getCtx(el)?.dataContext?.dataModel;
  if (!dm) return fallback;
  try {
    const val = dm.get<T>(path);
    return val === undefined ? fallback : val;
  } catch {
    return fallback;
  }
}

function setDataModelValue(el: A2uiLitElement, path: string, value: unknown): void {
  const dm = getCtx(el)?.dataContext?.dataModel;
  if (!dm) return;
  try {
    dm.set(path, value);
  } catch {
    // Ignore invalid paths
  }
}

function dispatchSurfaceAction(
  el: A2uiLitElement,
  name: string,
  context: Record<string, unknown>,
): void {
  const ctx = getCtx(el);
  if (ctx) {
    void ctx.dispatchAction({
      event: {
        name,
        context,
      },
    });
  }
}

function filterEntities(
  entities: AnalyzedEntity[],
  selectedType: string,
  searchQuery: string,
): AnalyzedEntity[] {
  let list = entities;
  if (selectedType && selectedType !== 'ALL') {
    list = list.filter((e) => {
      if (e.types.length === 0) return selectedType === 'urn:untyped';
      return e.types.some((t) => t.uri === selectedType);
    });
  }

  const query = searchQuery.trim();
  if (!query) return list;

  return list
    .map((entity) => {
      const haystack = [
        entity.label,
        entity.compactId,
        entity.description ?? '',
        ...entity.types.map((t) => t.label),
        ...entity.properties.flatMap((p) => [p.label, ...p.values.map((v) => v.value)]),
      ].join(' ');
      const directMatch = haystack.toLowerCase().includes(query.toLowerCase());
      const score = fuzzyScore(query, entity.label);
      return { entity, score: directMatch ? Math.max(score, 1) : score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.entity);
}

abstract class RdfReactiveElement extends A2uiLitElement {
  private _signalCleanup?: () => void;

  protected abstract watchedPaths(): string[];

  override connectedCallback(): void {
    super.connectedCallback();
    this._subscribeDataSignals();
  }

  protected override updated(changed: PropertyValues): void {
    super.updated(changed);
    if (changed.has('node') || changed.has('context')) {
      this._subscribeDataSignals();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._signalCleanup?.();
    this._signalCleanup = undefined;
  }

  private _subscribeDataSignals(): void {
    this._signalCleanup?.();
    this._signalCleanup = undefined;
    const dm = getCtx(this)?.dataContext?.dataModel;
    if (!dm) return;

    const paths = this.watchedPaths();
    this._signalCleanup = effect(() => {
      for (const path of paths) {
        getValue(dm.getSignal(path));
      }
      this.requestUpdate();
    });
  }
}

// ============================================================================
// 1. RdfKpiStrip
// ============================================================================
export class RdfKpiStripElement extends A2uiLitElement {
  static tagName = 'rdf-a2ui-kpi-strip';
  static override styles = css`
    .rdf-kpi-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
      gap: 0.75rem;
      margin: 0.25rem 0 0.75rem;
    }
    .rdf-kpi-card {
      background: var(--rdf-a2ui-surface, #ffffff);
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.65rem;
      padding: 0.75rem 0.9rem;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .rdf-kpi-label {
      font-size: 0.72rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--rdf-a2ui-muted, #64748b);
    }
    .rdf-kpi-value {
      font-size: 1.35rem;
      font-weight: 700;
      color: var(--rdf-a2ui-fg, #0f172a);
      line-height: 1.2;
    }
    .rdf-kpi-hint {
      font-size: 0.72rem;
      color: var(--rdf-a2ui-muted, #64748b);
    }
  `;

  override render() {
    const props = (this.controller?.props ?? {}) as {
      items?: Array<{ label: string; value: string; hint?: string }>;
    };
    const items = Array.isArray(props.items) ? props.items : [];
    if (items.length === 0) return nothing;

    return html`
      <div class="rdf-kpi-strip" role="region" aria-label="RDF Summary Metrics">
        ${items.map(
          (item) => html`
            <div class="rdf-kpi-card">
              <span class="rdf-kpi-label">${item.label}</span>
              <span class="rdf-kpi-value">${item.value}</span>
              ${item.hint ? html`<span class="rdf-kpi-hint">${item.hint}</span>` : nothing}
            </div>
          `,
        )}
      </div>
    `;
  }
}

// ============================================================================
// 2. RdfTypeTabs (powered by @ui-sdk/web/tabs + @ui-sdk/core fuzzyScore)
// ============================================================================
export class RdfTypeTabsElement extends RdfReactiveElement {
  static tagName = 'rdf-a2ui-type-tabs';
  static override styles = css`
    .rdf-type-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      margin-bottom: 0.75rem;
      padding: 0.6rem 0.75rem;
      border-radius: 0.65rem;
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      background: var(--rdf-a2ui-surface-subtle, #f8fafc);
    }
    .rdf-tabs-list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .rdf-tab-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.35rem 0.7rem;
      border-radius: 9999px;
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      background: var(--rdf-a2ui-surface, #ffffff);
      color: var(--rdf-a2ui-fg, #334155);
      font-size: 0.78rem;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .rdf-tab-btn:hover {
      border-color: #0284c7;
    }
    ui-tabs-tab[data-selected] .rdf-tab-btn,
    .rdf-tab-btn[aria-selected='true'] {
      background: #0f172a;
      color: #ffffff;
      border-color: #0f172a;
    }
    .rdf-tab-count {
      font-size: 0.7rem;
      opacity: 0.8;
      padding: 0.05rem 0.35rem;
      border-radius: 9999px;
      background: rgba(148, 163, 184, 0.2);
    }
    .rdf-search-input {
      min-width: 210px;
      padding: 0.4rem 0.7rem;
      border-radius: 0.5rem;
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      background: var(--rdf-a2ui-surface, #ffffff);
      color: var(--rdf-a2ui-fg, #0f172a);
      font-size: 0.82rem;
    }
  `;

  protected watchedPaths(): string[] {
    return ['/ui/selectedType', '/ui/searchQuery'];
  }

  private _onTabChange = (event: Event) => {
    const detail = (event as CustomEvent<{ value?: string }>).detail;
    const nextType = detail?.value ?? 'ALL';
    setDataModelValue(this, '/ui/selectedType', nextType);
    dispatchSurfaceAction(this, 'selectType', { typeUri: nextType });
  };

  override render() {
    const props = (this.controller?.props ?? {}) as {
      types?: Array<{ uri: string; compact: string; label: string; count: number }>;
    };
    const types = Array.isArray(props.types) ? props.types : [];
    const selectedType = getDataModelValue<string>(this, '/ui/selectedType', 'ALL');
    const searchQuery = getDataModelValue<string>(this, '/ui/searchQuery', '');
    const totalCount = types.reduce((sum, t) => sum + t.count, 0);

    return html`
      <div class="rdf-type-bar">
        <ui-tabs value=${selectedType} @valuechange=${this._onTabChange}>
          <ui-tabs-list class="rdf-tabs-list" aria-label="Filter by RDF Type">
            <ui-tabs-tab value="ALL">
              <button type="button" class="rdf-tab-btn" aria-selected=${selectedType === 'ALL'}>
                <span>All</span>
                <span class="rdf-tab-count">${totalCount}</span>
              </button>
            </ui-tabs-tab>
            ${types.map(
              (t) => html`
                <ui-tabs-tab value=${t.uri}>
                  <button
                    type="button"
                    class="rdf-tab-btn"
                    title=${t.compact}
                    aria-selected=${selectedType === t.uri}
                  >
                    <span>${t.label}</span>
                    <span class="rdf-tab-count">${t.count}</span>
                  </button>
                </ui-tabs-tab>
              `,
            )}
          </ui-tabs-list>
        </ui-tabs>

        <input
          type="search"
          class="rdf-search-input"
          placeholder="Filter entities or properties..."
          aria-label="Filter entities"
          .value=${searchQuery}
          @input=${(e: Event) => {
            const val = (e.target as HTMLInputElement).value;
            setDataModelValue(this, '/ui/searchQuery', val);
          }}
        />
      </div>
    `;
  }
}

// ============================================================================
// 3. RdfImageGallery
// ============================================================================
export class RdfImageGalleryElement extends A2uiLitElement {
  static tagName = 'rdf-a2ui-image-gallery';
  static override styles = css`
    .rdf-gallery {
      margin: 0.5rem 0 0.9rem;
    }
    .rdf-section-title {
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--rdf-a2ui-muted, #64748b);
      margin: 0 0 0.5rem;
    }
    .rdf-gallery-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 0.65rem;
    }
    .rdf-gallery-item {
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.6rem;
      overflow: hidden;
      background: var(--rdf-a2ui-surface, #ffffff);
      cursor: pointer;
      text-align: left;
      padding: 0;
    }
    .rdf-gallery-item img {
      width: 100%;
      height: 96px;
      object-fit: cover;
      display: block;
      background: #f1f5f9;
    }
    .rdf-gallery-caption {
      padding: 0.4rem 0.55rem;
      font-size: 0.76rem;
      font-weight: 600;
      color: var(--rdf-a2ui-fg, #0f172a);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `;

  override render() {
    const props = (this.controller?.props ?? {}) as {
      title?: string;
      images?: GalleryImageSummary[];
    };
    const images = Array.isArray(props.images) ? props.images : [];
    if (images.length === 0) return nothing;

    return html`
      <section class="rdf-gallery" aria-label="Media Gallery">
        <h4 class="rdf-section-title">${props.title ?? 'Media & Depictions'}</h4>
        <div class="rdf-gallery-grid">
          ${images.map(
            (img) => html`
              <button
                type="button"
                class="rdf-gallery-item"
                @click=${() => {
                  setDataModelValue(this, '/ui/inspectedEntityId', img.entityId);
                  dispatchSurfaceAction(this, 'inspectEntity', { entityId: img.entityId });
                }}
              >
                <img src=${img.imageUrl} alt=${img.entityLabel} loading="lazy" />
                <div class="rdf-gallery-caption">${img.entityLabel}</div>
              </button>
            `,
          )}
        </div>
      </section>
    `;
  }
}

// ============================================================================
// 4. RdfMetricChart
// ============================================================================
export class RdfMetricChartElement extends A2uiLitElement {
  static tagName = 'rdf-a2ui-metric-chart';
  static override styles = css`
    .rdf-chart-wrap {
      margin: 0.5rem 0 0.9rem;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 0.75rem;
    }
    .rdf-chart-card {
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.65rem;
      padding: 0.75rem 0.9rem;
      background: var(--rdf-a2ui-surface, #ffffff);
    }
    .rdf-chart-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-bottom: 0.5rem;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--rdf-a2ui-fg, #0f172a);
    }
    .rdf-chart-stats {
      font-size: 0.7rem;
      color: var(--rdf-a2ui-muted, #64748b);
      font-weight: 500;
    }
    .rdf-bar-row {
      display: grid;
      grid-template-columns: minmax(70px, 110px) 1fr auto;
      gap: 0.5rem;
      align-items: center;
      margin: 0.3rem 0;
      font-size: 0.75rem;
    }
    .rdf-bar-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--rdf-a2ui-fg, #334155);
    }
    .rdf-bar-track {
      height: 8px;
      border-radius: 9999px;
      background: #e2e8f0;
      overflow: hidden;
    }
    .rdf-bar-fill {
      height: 100%;
      border-radius: 9999px;
      background: linear-gradient(90deg, #0284c7, #14b8a6);
    }
    .rdf-bar-num {
      font-variant-numeric: tabular-nums;
      font-weight: 600;
      color: var(--rdf-a2ui-fg, #0f172a);
    }
  `;

  override render() {
    const props = (this.controller?.props ?? {}) as {
      series?: NumericSeriesSummary[];
    };
    const series = Array.isArray(props.series) ? props.series : [];
    if (series.length === 0) return nothing;

    return html`
      <div class="rdf-chart-wrap" role="region" aria-label="Numeric Distributions">
        ${series.map((s) => {
          const denom = s.max > 0 ? s.max : 1;
          return html`
            <div class="rdf-chart-card">
              <div class="rdf-chart-head">
                <span>${s.label}</span>
                <span class="rdf-chart-stats">min ${s.min} · avg ${s.avg} · max ${s.max}</span>
              </div>
              ${s.points.slice(0, 6).map((p) => {
                const pct = Math.max(4, Math.min(100, Math.round((p.value / denom) * 100)));
                return html`
                  <div class="rdf-bar-row">
                    <span class="rdf-bar-label" title=${p.entityLabel}>${p.entityLabel}</span>
                    <div class="rdf-bar-track">
                      <div class="rdf-bar-fill" style="width:${pct}%"></div>
                    </div>
                    <span class="rdf-bar-num">${p.value}</span>
                  </div>
                `;
              })}
            </div>
          `;
        })}
      </div>
    `;
  }
}

// ============================================================================
// 5. RdfTimeline
// ============================================================================
export class RdfTimelineElement extends A2uiLitElement {
  static tagName = 'rdf-a2ui-timeline';
  static override styles = css`
    .rdf-timeline {
      margin: 0.4rem 0 0.9rem;
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.65rem;
      padding: 0.75rem 0.9rem;
      background: var(--rdf-a2ui-surface, #ffffff);
    }
    .rdf-timeline-title {
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--rdf-a2ui-muted, #475569);
      margin: 0 0 0.55rem;
    }
    .rdf-timeline-track {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .rdf-timeline-chip {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      padding: 0.35rem 0.65rem;
      border-radius: 0.5rem;
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      background: var(--rdf-a2ui-surface-subtle, #f8fafc);
      font-size: 0.76rem;
      cursor: pointer;
      color: var(--rdf-a2ui-fg, #0f172a);
    }
    .rdf-timeline-chip:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring, #0369a1);
      outline-offset: 2px;
    }
    .rdf-timeline-date {
      font-family: ui-monospace, monospace;
      font-weight: 700;
      color: var(--rdf-a2ui-accent, #0369a1);
    }
    .rdf-timeline-predicate {
      color: var(--rdf-a2ui-muted, #475569);
    }
  `;

  override render() {
    const props = (this.controller?.props ?? {}) as {
      title?: string;
      events?: TimelineEventSummary[];
    };
    const events = Array.isArray(props.events) ? props.events : [];
    if (events.length === 0) return nothing;

    return html`
      <section class="rdf-timeline" aria-label="Temporal Timeline">
        <h4 class="rdf-timeline-title">${props.title ?? 'Temporal Events'}</h4>
        <div class="rdf-timeline-track">
          ${events.map(
            (ev) => html`
              <button
                type="button"
                class="rdf-timeline-chip"
                @click=${() => {
                  setDataModelValue(this, '/ui/inspectedEntityId', ev.entityId);
                  dispatchSurfaceAction(this, 'inspectEntity', { entityId: ev.entityId });
                }}
              >
                <span class="rdf-timeline-date">${ev.date}</span>
                <span>${ev.entityLabel}</span>
                <span class="rdf-timeline-predicate">(${ev.predicateLabel})</span>
              </button>
            `,
          )}
        </div>
      </section>
    `;
  }
}

// ============================================================================
// 6. RdfEntityGrid (uses @ui-sdk/core createTypeahead + keyboard navigation)
// ============================================================================
export class RdfEntityGridElement extends RdfReactiveElement {
  static tagName = 'rdf-a2ui-entity-grid';
  static override styles = css`
    .rdf-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 0.85rem;
      margin: 0.4rem 0 1rem;
    }
    .rdf-card {
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.75rem;
      padding: 0.9rem;
      background: var(--rdf-a2ui-surface, #ffffff);
      color: var(--rdf-a2ui-fg, #0f172a);
      display: flex;
      flex-direction: column;
      gap: 0.55rem;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
      outline: none;
    }
    .rdf-card:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring, #0369a1);
      outline-offset: 2px;
      border-color: var(--rdf-a2ui-accent-border, #0284c7);
      box-shadow: 0 4px 14px rgba(2, 132, 199, 0.12);
    }
    .rdf-card:hover {
      border-color: var(--rdf-a2ui-accent-border, #0284c7);
      box-shadow: 0 4px 14px rgba(2, 132, 199, 0.12);
    }
    .rdf-card-head {
      display: flex;
      align-items: flex-start;
      gap: 0.65rem;
    }
    .rdf-avatar {
      width: 42px;
      height: 42px;
      border-radius: 0.5rem;
      object-fit: cover;
      flex-shrink: 0;
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      background: var(--rdf-a2ui-surface-subtle, #f1f5f9);
    }
    .rdf-card-title {
      margin: 0;
      font-size: 0.95rem;
      font-weight: 700;
      line-height: 1.25;
      color: var(--rdf-a2ui-fg, #0f172a);
    }
    .rdf-card-id {
      font-family: ui-monospace, monospace;
      font-size: 0.7rem;
      color: var(--rdf-a2ui-muted, #475569);
      word-break: break-all;
    }
    .rdf-badges {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
    }
    .rdf-type-badge {
      display: inline-block;
      padding: 0.12rem 0.48rem;
      border-radius: 9999px;
      font-size: 0.7rem;
      font-weight: 600;
      background: var(--rdf-a2ui-badge-bg, #e0f2fe);
      color: var(--rdf-a2ui-badge-fg, #0369a1);
    }
    .rdf-card-desc {
      margin: 0;
      font-size: 0.8rem;
      color: var(--rdf-a2ui-muted, #475569);
      line-height: 1.4;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .rdf-prop-list {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.78rem;
      border-top: 1px solid var(--rdf-a2ui-border, #f1f5f9);
      padding-top: 0.5rem;
    }
    .rdf-prop-row {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      align-items: baseline;
    }
    .rdf-prop-key {
      color: var(--rdf-a2ui-muted, #475569);
      font-weight: 600;
      flex-shrink: 0;
    }
    .rdf-prop-val {
      text-align: right;
      word-break: break-word;
    }
    .rdf-iri-btn {
      border: none;
      background: var(--rdf-a2ui-chip-bg, #f0fdfa);
      color: var(--rdf-a2ui-chip-fg, #0f766e);
      border-radius: 0.35rem;
      padding: 0.1rem 0.38rem;
      font-size: 0.72rem;
      font-family: ui-monospace, monospace;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .rdf-iri-btn:hover {
      background: var(--rdf-a2ui-chip-hover, #ccfbf1);
    }
    .rdf-iri-btn:focus-visible,
    .rdf-btn-secondary:focus-visible,
    .rdf-btn-primary:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring, #0369a1);
      outline-offset: 2px;
    }
    .rdf-card-actions {
      margin-top: auto;
      padding-top: 0.45rem;
      display: flex;
      justify-content: space-between;
      gap: 0.4rem;
    }
    .rdf-btn-secondary,
    .rdf-btn-primary {
      font-size: 0.75rem;
      font-weight: 600;
      padding: 0.3rem 0.6rem;
      border-radius: 0.45rem;
      cursor: pointer;
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      background: var(--rdf-a2ui-surface, #ffffff);
      color: var(--rdf-a2ui-fg, #0f172a);
    }
    .rdf-btn-primary {
      background: var(--rdf-a2ui-primary-bg, #0f172a);
      border-color: var(--rdf-a2ui-primary-bg, #0f172a);
      color: var(--rdf-a2ui-primary-fg, #ffffff);
    }
    .rdf-empty {
      padding: 1.25rem;
      border: 1px dashed var(--rdf-a2ui-border, #cbd5e1);
      border-radius: 0.65rem;
      text-align: center;
      color: var(--rdf-a2ui-muted, #475569);
      font-size: 0.85rem;
    }
  `;

  private _typeahead = createTypeahead(700);
  private _focusedIndex = 0;
  private _liveRegion = new LiveRegionController(this);
  private _lastFilterKey: string | null = null;

  protected watchedPaths(): string[] {
    return ['/rdf/entities', '/ui/selectedType', '/ui/searchQuery'];
  }

  private _handleGridKeydown = (e: KeyboardEvent) => {
    const cards = Array.from(this.querySelectorAll<HTMLElement>('.rdf-card'));
    if (cards.length === 0) return;

    const current = Math.max(
      0,
      cards.findIndex((c) => c === document.activeElement),
    );

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (current + 1) % cards.length;
      this._focusedIndex = next;
      cards[next].focus();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = (current - 1 + cards.length) % cards.length;
      this._focusedIndex = prev;
      cards[prev].focus();
      return;
    }
    if (isTypeaheadKey(e)) {
      const idx = this._typeahead(
        e.key,
        cards.map((c) => labelOf(c)),
        current,
      );
      if (idx !== -1) {
        e.preventDefault();
        this._focusedIndex = idx;
        cards[idx].focus();
      }
    }
  };

  override render() {
    const props = (this.controller?.props ?? {}) as {
      compact?: boolean;
      entitiesPath?: string;
    };
    const allEntities = getDataModelValue<AnalyzedEntity[]>(
      this,
      props.entitiesPath ?? '/rdf/entities',
      [],
    );
    const selectedType = getDataModelValue<string>(this, '/ui/selectedType', 'ALL');
    const searchQuery = getDataModelValue<string>(this, '/ui/searchQuery', '');
    const visible = filterEntities(allEntities, selectedType, searchQuery);

    const filterKey = `${selectedType}||${searchQuery}`;
    if (this._lastFilterKey !== null && this._lastFilterKey !== filterKey) {
      if (visible.length === 0) {
        this._liveRegion.announcePolite('No RDF entities match the active filter.', {
          phase: 'filter',
        });
      } else {
        this._liveRegion.announcePolite(
          `Showing ${visible.length} of ${allEntities.length} RDF ${visible.length === 1 ? 'entity' : 'entities'}.`,
          { phase: 'filter' },
        );
      }
    }
    this._lastFilterKey = filterKey;

    if (visible.length === 0) {
      return html`<div class="rdf-empty" role="status">No RDF entities match the active filter.</div>`;
    }

    const maxProps = props.compact ? 3 : 5;

    return html`
      <div
        class="rdf-grid"
        role="list"
        aria-label="RDF Entities"
        @keydown=${this._handleGridKeydown}
      >
        ${visible.map((entity, index) => {
          const shownProps = entity.properties
            .filter(
              (p) =>
                !p.predicate.endsWith('/name') &&
                !p.predicate.endsWith('#name') &&
                !p.predicate.endsWith('/description'),
            )
            .slice(0, maxProps);

          return html`
            <article
              class="rdf-card"
              role="listitem"
              tabindex=${index === this._focusedIndex ? '0' : '-1'}
              aria-label=${entity.label}
            >
              <div class="rdf-card-head">
                ${entity.imageUrl
                  ? html`<img class="rdf-avatar" src=${entity.imageUrl} alt=${entity.label} />`
                  : nothing}
                <div>
                  <h3 class="rdf-card-title">${entity.label}</h3>
                  <div class="rdf-card-id">${entity.compactId}</div>
                </div>
              </div>

              ${entity.types.length > 0
                ? html`
                    <div class="rdf-badges">
                      ${entity.types.map(
                        (t) => html`<span class="rdf-type-badge" title=${t.uri}>${t.label}</span>`,
                      )}
                    </div>
                  `
                : nothing}
              ${entity.description
                ? html`<p class="rdf-card-desc">${entity.description}</p>`
                : nothing}

              <div class="rdf-prop-list">
                ${shownProps.map(
                  (prop) => html`
                    <div class="rdf-prop-row">
                      <span class="rdf-prop-key">${prop.label}</span>
                      <span class="rdf-prop-val">
                        ${prop.values.slice(0, 2).map((val) =>
                          val.isIri
                            ? html`
                                <button
                                  type="button"
                                  class="rdf-iri-btn"
                                  title="Follow URI: ${val.value}"
                                  @click=${() =>
                                    dispatchSurfaceAction(this, 'dereferenceIri', {
                                      iri: val.value,
                                      label: val.compact,
                                      fromIri: entity.id,
                                    })}
                                >
                                  ${val.compact}
                                </button>
                              `
                            : html`<span>${val.value}</span>`,
                        )}
                      </span>
                    </div>
                  `,
                )}
              </div>

              <div class="rdf-card-actions">
                <button
                  type="button"
                  class="rdf-btn-secondary"
                  @click=${() => {
                    setDataModelValue(this, '/ui/inspectedEntityId', entity.id);
                    dispatchSurfaceAction(this, 'inspectEntity', { entityId: entity.id });
                  }}
                >
                  Inspect (${entity.properties.length})
                </button>
                ${entity.isIri
                  ? html`
                      <button
                        type="button"
                        class="rdf-btn-primary"
                        @click=${() =>
                          dispatchSurfaceAction(this, 'dereferenceIri', {
                            iri: entity.id,
                            label: entity.label,
                          })}
                      >
                        Follow URI →
                      </button>
                    `
                  : nothing}
              </div>
            </article>
          `;
        })}
      </div>
    `;
  }
}

// ============================================================================
// 7. RdfFacetedTable
// ============================================================================
export class RdfFacetedTableElement extends RdfReactiveElement {
  static tagName = 'rdf-a2ui-faceted-table';
  static override styles = css`
    .rdf-table-card {
      border: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      border-radius: 0.75rem;
      background: var(--rdf-a2ui-surface, #ffffff);
      overflow: hidden;
      margin: 0.5rem 0 1rem;
    }
    .rdf-table-header {
      padding: 0.65rem 0.9rem;
      border-bottom: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--rdf-a2ui-fg, #0f172a);
    }
    .rdf-table-scroll {
      overflow-x: auto;
    }
    table.rdf-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.78rem;
    }
    .rdf-table th,
    .rdf-table td {
      padding: 0.55rem 0.75rem;
      border-bottom: 1px solid var(--rdf-a2ui-border, #f1f5f9);
      text-align: left;
      vertical-align: top;
    }
    .rdf-table th {
      background: var(--rdf-a2ui-surface-subtle, #f8fafc);
      font-weight: 600;
      color: var(--rdf-a2ui-muted, #475569);
      white-space: nowrap;
    }
    .rdf-table tr:hover td {
      background: var(--rdf-a2ui-hover, #f1f5f9);
    }
    .rdf-link-btn {
      border: none;
      background: transparent;
      color: var(--rdf-a2ui-link, #0369a1);
      font-weight: 600;
      cursor: pointer;
      padding: 0;
      text-align: left;
      text-decoration: underline;
      text-underline-offset: 3px;
    }
    .rdf-link-btn:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring, #0369a1);
      outline-offset: 2px;
      border-radius: 2px;
    }
  `;

  protected watchedPaths(): string[] {
    return ['/rdf/entities', '/ui/selectedType', '/ui/searchQuery'];
  }

  override render() {
    const props = (this.controller?.props ?? {}) as {
      title?: string;
      entitiesPath?: string;
      predicates?: string[];
    };
    const allEntities = getDataModelValue<AnalyzedEntity[]>(
      this,
      props.entitiesPath ?? '/rdf/entities',
      [],
    );
    const selectedType = getDataModelValue<string>(this, '/ui/selectedType', 'ALL');
    const searchQuery = getDataModelValue<string>(this, '/ui/searchQuery', '');
    const visible = filterEntities(allEntities, selectedType, searchQuery);
    if (visible.length === 0) return nothing;

    const columnLabels =
      Array.isArray(props.predicates) && props.predicates.length > 0
        ? props.predicates.slice(0, 6)
        : Array.from(
            new Set(visible.flatMap((e) => e.properties.map((p) => p.label))),
          ).slice(0, 6);

    return html`
      <div class="rdf-table-card">
        <div class="rdf-table-header">
          <span>${props.title ?? 'Faceted Properties Table'}</span>
          <span style="font-weight:500;color:var(--rdf-a2ui-muted, #475569)">${visible.length} rows</span>
        </div>
        <div class="rdf-table-scroll">
          <table class="rdf-table">
            <thead>
              <tr>
                <th>Entity</th>
                <th>Types</th>
                ${columnLabels.map((col) => html`<th>${col}</th>`)}
              </tr>
            </thead>
            <tbody>
              ${visible.map((entity) => {
                const byLabel = new Map<string, string>();
                for (const p of entity.properties) {
                  byLabel.set(p.label, p.values.map((v) => v.compact).join(', '));
                }
                return html`
                  <tr>
                    <td>
                      <button
                        type="button"
                        class="rdf-link-btn"
                        @click=${() => {
                          setDataModelValue(this, '/ui/inspectedEntityId', entity.id);
                          dispatchSurfaceAction(this, 'inspectEntity', { entityId: entity.id });
                        }}
                      >
                        ${entity.label}
                      </button>
                    </td>
                    <td>${entity.types.map((t) => t.label).join(', ') || 'Resource'}</td>
                    ${columnLabels.map(
                      (col) => html`<td>${byLabel.get(col) ?? '—'}</td>`,
                    )}
                  </tr>
                `;
              })}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }
}

// ============================================================================
// 8. RdfEntityDetail (uses @ui-sdk/web/dialog for accessible modal inspection)
// ============================================================================
export class RdfEntityDetailElement extends RdfReactiveElement {
  static tagName = 'rdf-a2ui-entity-detail';
  static override styles = css`
    ui-dialog-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.52);
      z-index: 9998;
    }
    ui-dialog-content {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: min(640px, 92vw);
      max-height: 82vh;
      overflow-y: auto;
      background: var(--rdf-a2ui-surface, #ffffff);
      color: var(--rdf-a2ui-fg, #0f172a);
      border-radius: 0.85rem;
      padding: 1.25rem;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.25);
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      z-index: 9999;
    }
    .rdf-detail-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .rdf-detail-close {
      border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
      background: var(--rdf-a2ui-surface-subtle, #f8fafc);
      color: var(--rdf-a2ui-fg, #0f172a);
      border-radius: 0.45rem;
      padding: 0.3rem 0.65rem;
      font-size: 0.78rem;
      cursor: pointer;
    }
    .rdf-detail-close:focus-visible,
    .rdf-detail-iri:focus-visible {
      outline: 2px solid var(--rdf-a2ui-focus-ring, #0369a1);
      outline-offset: 2px;
    }
    .rdf-detail-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.8rem;
      margin-top: 0.5rem;
    }
    .rdf-detail-table th,
    .rdf-detail-table td {
      padding: 0.45rem 0.5rem;
      border-bottom: 1px solid var(--rdf-a2ui-border, #e2e8f0);
      text-align: left;
      vertical-align: top;
    }
    .rdf-detail-iri {
      border: none;
      background: var(--rdf-a2ui-chip-bg, #ecfeff);
      color: var(--rdf-a2ui-chip-fg, #0e7490);
      border-radius: 0.35rem;
      padding: 0.15rem 0.4rem;
      font-family: ui-monospace, monospace;
      font-size: 0.75rem;
      cursor: pointer;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
  `;

  protected watchedPaths(): string[] {
    return ['/ui/inspectedEntityId', '/rdf/entities'];
  }

  private _close = () => {
    setDataModelValue(this, '/ui/inspectedEntityId', '');
  };

  override render() {
    const props = (this.controller?.props ?? {}) as {
      entitiesPath?: string;
    };
    const inspectedId = getDataModelValue<string>(this, '/ui/inspectedEntityId', '');
    if (!inspectedId) return nothing;

    const allEntities = getDataModelValue<AnalyzedEntity[]>(
      this,
      props.entitiesPath ?? '/rdf/entities',
      [],
    );
    const entity = allEntities.find((e) => e.id === inspectedId);
    if (!entity) return nothing;

    return html`
      <ui-dialog
        open
        @openchange=${(e: Event) => {
          const detail = (e as CustomEvent<{ open?: boolean }>).detail;
          if (detail && detail.open === false) {
            this._close();
          }
        }}
      >
        <ui-dialog-backdrop></ui-dialog-backdrop>
        <ui-dialog-content>
          <div class="rdf-detail-head">
            <div>
              <ui-dialog-title style="font-size:1.1rem;font-weight:700;display:block">
                ${entity.label}
              </ui-dialog-title>
              <ui-dialog-description
                style="font-family:ui-monospace,monospace;font-size:0.75rem;color:var(--rdf-a2ui-muted, #475569);display:block;margin-top:0.2rem;word-break:break-all"
              >
                ${entity.id}
              </ui-dialog-description>
            </div>
            <ui-dialog-close>
              <button type="button" class="rdf-detail-close" @click=${this._close}>Close</button>
            </ui-dialog-close>
          </div>

          ${entity.isIri
            ? html`
                <div style="margin-bottom:0.75rem">
                  <button
                    type="button"
                    class="rdf-detail-iri"
                    @click=${() => {
                      this._close();
                      dispatchSurfaceAction(this, 'dereferenceIri', {
                        iri: entity.id,
                        label: entity.label,
                      });
                    }}
                  >
                    Dereference &amp; Follow URI via wrx →
                  </button>
                </div>
              `
            : nothing}

          <table class="rdf-detail-table">
            <thead>
              <tr>
                <th>Predicate</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody>
              ${entity.properties.map(
                (p) => html`
                  <tr>
                    <td style="font-weight:600;color:var(--rdf-a2ui-muted, #475569)">${p.predicateCompact}</td>
                    <td>
                      ${p.values.map((v) =>
                        v.isIri
                          ? html`
                              <button
                                type="button"
                                class="rdf-detail-iri"
                                style="margin:0.1rem 0.2rem 0.1rem 0"
                                @click=${() => {
                                  this._close();
                                  dispatchSurfaceAction(this, 'dereferenceIri', {
                                    iri: v.value,
                                    label: v.compact,
                                    fromIri: entity.id,
                                  });
                                }}
                              >
                                ${v.compact}
                              </button>
                            `
                          : html`<div>${v.value}</div>`,
                      )}
                    </td>
                  </tr>
                `,
              )}
            </tbody>
          </table>

          ${entity.incomingLinks.length > 0
            ? html`
                <div style="margin-top:0.9rem">
                  <strong style="font-size:0.78rem;color:var(--rdf-a2ui-muted, #475569)">Incoming Links</strong>
                  <div style="display:flex;flex-wrap:wrap;gap:0.4rem;margin-top:0.35rem">
                    ${entity.incomingLinks.map(
                      (inc) => html`
                        <button
                          type="button"
                          class="rdf-detail-iri"
                          @click=${() => setDataModelValue(this, '/ui/inspectedEntityId', inc.subjectId)}
                        >
                          ← ${inc.subjectLabel} (${inc.predicateLabel})
                        </button>
                      `,
                    )}
                  </div>
                </div>
              `
            : nothing}
        </ui-dialog-content>
      </ui-dialog>
    `;
  }
}
