/**
 * @fileoverview Shared light-DOM live-region controller for RDF Web Components.
 * @module rdf-webcomponents/core/a11y/live-region-controller
 *
 * Implements WCAG 2.2 SC 4.1.3 (Status Messages) using persistent light-DOM
 * polite (ARIA22) and assertive (ARIA19) regions mounted on `document.body`.
 * Zero React dependencies so standalone ES module bundles remain self-contained.
 */

import type { ReactiveController, ReactiveControllerHost } from 'lit';

export type LivePoliteness = 'polite' | 'assertive';

export type LiveAnnouncementPhase =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'filter'
  | 'error'
  | 'info';

export interface LiveAnnouncementOptions {
  politeness?: LivePoliteness;
  phase?: LiveAnnouncementPhase;
  /** Override the pipeline scope key used for coalescing/deduplication. */
  scope?: object | string;
  /** Coalesce window in ms for polite status messages within the same scope. */
  coalesceMs?: number;
  /** Deduplication window in ms for identical assertive messages. */
  dedupeMs?: number;
}

export interface LiveRegionControllerOptions {
  /** Custom scope resolver for grouping nested pipeline components. */
  resolveScope?: () => object | string | null;
  /** Default polite coalescing window in milliseconds. */
  politeCoalesceMs?: number;
  /** Default assertive deduplication window in milliseconds. */
  assertiveDedupeMs?: number;
}

interface PendingPoliteEntry {
  message: string;
  phase: LiveAnnouncementPhase;
  timer: ReturnType<typeof setTimeout>;
}

const HOST_ELEMENT_ID = 'rdf-wc-live-regions';
const DEFAULT_POLITE_COALESCE_MS = 50;
const DEFAULT_ASSERTIVE_DEDUPE_MS = 500;

const SR_ONLY_STYLE = [
  'position: absolute',
  'width: 1px',
  'height: 1px',
  'padding: 0',
  'margin: -1px',
  'overflow: hidden',
  'clip: rect(0, 0, 0, 0)',
  'white-space: nowrap',
  'border: 0',
].join('; ');

/**
 * Schedule a callback on the next animation frame, falling back to setTimeout
 * in non-browser or headless test environments without requestAnimationFrame.
 */
function scheduleNextFrame(callback: () => void): { cancel: () => void } {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback);
    return {
      cancel: () => {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(id);
        }
      },
    };
  }
  const id = setTimeout(callback, 0);
  return {
    cancel: () => clearTimeout(id),
  };
}

class LiveRegionManager {
  private _hostEl: HTMLElement | null = null;
  private _politeEl: HTMLElement | null = null;
  private _assertiveEl: HTMLElement | null = null;

  private _pendingPoliteByScope = new Map<object | string, PendingPoliteEntry>();
  private _lastPoliteByScope = new Map<object | string, { message: string; phase: LiveAnnouncementPhase; timestamp: number }>();
  private _lastAssertiveByScope = new Map<object | string, { message: string; timestamp: number }>();

  private _frameHandles: Record<LivePoliteness, { cancel: () => void } | null> = {
    polite: null,
    assertive: null,
  };

  private _domContentLoadedBound = false;

  /**
   * Lazily mounts persistent polite and assertive live-region containers
   * directly on `document.body` so Shadow DOM and `display: contents` hosts
   * never suppress NVDA, JAWS, or VoiceOver announcements.
   */
  ensureMounted(): boolean {
    if (typeof document === 'undefined') {
      return false;
    }

    if (this._hostEl && this._hostEl.isConnected && this._politeEl && this._assertiveEl) {
      return true;
    }

    if (!document.body) {
      if (!this._domContentLoadedBound && typeof document.addEventListener === 'function') {
        this._domContentLoadedBound = true;
        document.addEventListener(
          'DOMContentLoaded',
          () => {
            this._domContentLoadedBound = false;
            this.ensureMounted();
          },
          { once: true },
        );
      }
      return false;
    }

    const existing = document.getElementById(HOST_ELEMENT_ID);
    if (existing) {
      const existingPolite = existing.querySelector('[data-live-region="polite"]') as HTMLElement | null;
      const existingAssertive = existing.querySelector('[data-live-region="assertive"]') as HTMLElement | null;
      if (existingPolite && existingAssertive) {
        this._hostEl = existing;
        this._politeEl = existingPolite;
        this._assertiveEl = existingAssertive;
        return true;
      }
    }

    const host = document.createElement('div');
    host.id = HOST_ELEMENT_ID;
    host.setAttribute('data-rdf-live-regions', 'true');
    host.setAttribute('style', SR_ONLY_STYLE);

    const polite = document.createElement('div');
    polite.setAttribute('role', 'status');
    polite.setAttribute('aria-live', 'polite');
    polite.setAttribute('aria-atomic', 'true');
    polite.setAttribute('data-live-region', 'polite');

    const assertive = document.createElement('div');
    assertive.setAttribute('role', 'alert');
    assertive.setAttribute('aria-live', 'assertive');
    assertive.setAttribute('aria-atomic', 'true');
    assertive.setAttribute('data-live-region', 'assertive');

    host.appendChild(polite);
    host.appendChild(assertive);
    document.body.appendChild(host);

    this._hostEl = host;
    this._politeEl = polite;
    this._assertiveEl = assertive;
    return true;
  }

  announce(
    rawMessage: string,
    scope: object | string,
    options: LiveAnnouncementOptions = {},
  ): void {
    const message = rawMessage.trim();
    if (!message) {
      return;
    }

    if (!this.ensureMounted()) {
      return;
    }

    const politeness: LivePoliteness = options.politeness ?? 'polite';
    const phase: LiveAnnouncementPhase = options.phase ?? (politeness === 'assertive' ? 'error' : 'info');

    if (politeness === 'assertive') {
      const dedupeMs = options.dedupeMs ?? DEFAULT_ASSERTIVE_DEDUPE_MS;
      const now = Date.now();
      const prev = this._lastAssertiveByScope.get(scope);

      // Cancel any queued polite status for this scope since an error superseded it.
      const pendingPolite = this._pendingPoliteByScope.get(scope);
      if (pendingPolite) {
        clearTimeout(pendingPolite.timer);
        this._pendingPoliteByScope.delete(scope);
      }

      if (prev && prev.message === message && now - prev.timestamp < dedupeMs) {
        return;
      }

      this._lastAssertiveByScope.set(scope, { message, timestamp: now });
      this._commitToRegion('assertive', message);
      return;
    }

    // Polite announcements coalesce rapid transitions within the same pipeline scope.
    const coalesceMs = options.coalesceMs ?? DEFAULT_POLITE_COALESCE_MS;
    const existing = this._pendingPoliteByScope.get(scope);
    if (existing) {
      clearTimeout(existing.timer);
    }

    if (coalesceMs <= 0) {
      this._flushPolite(scope, message, phase);
      return;
    }

    const timer = setTimeout(() => {
      this._pendingPoliteByScope.delete(scope);
      this._flushPolite(scope, message, phase);
    }, coalesceMs);

    this._pendingPoliteByScope.set(scope, { message, phase, timer });
  }

  private _flushPolite(
    scope: object | string,
    message: string,
    phase: LiveAnnouncementPhase,
  ): void {
    const now = Date.now();
    const prev = this._lastPoliteByScope.get(scope);

    // Avoid announcing back-to-back duplicate loading messages within a short window
    // (e.g. child <source-rdf> and parent <rdf-lens> starting asynchronously).
    if (
      prev &&
      phase === 'loading' &&
      prev.phase === 'loading' &&
      now - prev.timestamp < DEFAULT_ASSERTIVE_DEDUPE_MS
    ) {
      return;
    }

    this._lastPoliteByScope.set(scope, { message, phase, timestamp: now });
    this._commitToRegion('polite', message);
  }

  /**
   * Clears the region first and writes the text on the next animation frame
   * so repeated identical announcements reliably re-trigger screen reader speech.
   */
  private _commitToRegion(politeness: LivePoliteness, message: string): void {
    const region = politeness === 'assertive' ? this._assertiveEl : this._politeEl;
    if (!region) {
      return;
    }

    const activeFrame = this._frameHandles[politeness];
    if (activeFrame) {
      activeFrame.cancel();
      this._frameHandles[politeness] = null;
    }

    region.textContent = '';

    this._frameHandles[politeness] = scheduleNextFrame(() => {
      this._frameHandles[politeness] = null;
      region.textContent = message;
    });
  }

  resetForTesting(): void {
    for (const entry of this._pendingPoliteByScope.values()) {
      clearTimeout(entry.timer);
    }
    this._pendingPoliteByScope.clear();
    this._lastPoliteByScope.clear();
    this._lastAssertiveByScope.clear();

    if (this._frameHandles.polite) {
      this._frameHandles.polite.cancel();
      this._frameHandles.polite = null;
    }
    if (this._frameHandles.assertive) {
      this._frameHandles.assertive.cancel();
      this._frameHandles.assertive = null;
    }

    if (this._hostEl && typeof this._hostEl.remove === 'function') {
      this._hostEl.remove();
    }
    this._hostEl = null;
    this._politeEl = null;
    this._assertiveEl = null;
    this._domContentLoadedBound = false;
  }
}

const sharedManager = new LiveRegionManager();

/**
 * Resolves the shared pipeline root element so nested `<source-rdf>`,
 * `<rdf-lens>`, `<lens-display>`, and `<a2ui-display>` components coalesce
 * into a single coherent announcement sequence.
 */
function resolveDefaultPipelineScope(host: ReactiveControllerHost): object {
  const maybeEl = host as unknown as {
    closest?: (selector: string) => Element | null;
  };
  if (typeof maybeEl?.closest === 'function') {
    const displayRoot = maybeEl.closest('lens-display, a2ui-display');
    if (displayRoot) {
      return displayRoot;
    }
    const lensRoot = maybeEl.closest('rdf-lens');
    if (lensRoot) {
      return lensRoot;
    }
  }
  return host;
}

/**
 * Lit ReactiveController that mounts and announces through the shared
 * light-DOM polite/assertive live-region containers.
 */
export class LiveRegionController implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: LiveRegionControllerOptions;

  constructor(host: ReactiveControllerHost, options: LiveRegionControllerOptions = {}) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  hostConnected(): void {
    sharedManager.ensureMounted();
  }

  hostDisconnected(): void {
    // Shared light-DOM live regions persist across component lifecycles.
  }

  announce(message: string, options: LiveAnnouncementOptions = {}): void {
    const scope =
      options.scope ??
      this._options.resolveScope?.() ??
      resolveDefaultPipelineScope(this._host);

    sharedManager.announce(message, scope, {
      ...options,
      coalesceMs: options.coalesceMs ?? this._options.politeCoalesceMs,
      dedupeMs: options.dedupeMs ?? this._options.assertiveDedupeMs,
    });
  }

  announcePolite(
    message: string,
    options: Omit<LiveAnnouncementOptions, 'politeness'> = {},
  ): void {
    this.announce(message, { ...options, politeness: 'polite' });
  }

  announceAssertive(
    message: string,
    options: Omit<LiveAnnouncementOptions, 'politeness'> = {},
  ): void {
    this.announce(message, { ...options, politeness: 'assertive' });
  }
}

export function ensureLiveRegionsMounted(): boolean {
  return sharedManager.ensureMounted();
}

export function resetLiveRegionManagerForTesting(): void {
  sharedManager.resetForTesting();
}
