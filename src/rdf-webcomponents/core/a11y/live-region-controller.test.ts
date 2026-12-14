import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import {
  LiveRegionController,
  resetLiveRegionManagerForTesting,
} from './live-region-controller';

class FakeElement {
  id = '';
  tagName: string;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  textContent = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get isConnected(): boolean {
    if (this.tagName === 'BODY') return true;
    let cur: FakeElement | null = this.parentNode;
    while (cur) {
      if (cur.tagName === 'BODY') return true;
      cur = cur.parentNode;
    }
    return false;
  }

  setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    if (name === 'id') return this.id || null;
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }

  querySelector(selector: string): FakeElement | null {
    const attrMatch = selector.match(/^\[([^=]+)="([^"]+)"\]$/);
    for (const child of this.children) {
      if (attrMatch && child.getAttribute(attrMatch[1]) === attrMatch[2]) {
        return child;
      }
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  findById(id: string): FakeElement | null {
    if (this.id === id) return this;
    for (const child of this.children) {
      const found = child.findById(id);
      if (found) return found;
    }
    return null;
  }
}

function createMockHost(closestRoot?: object): ReactiveControllerHost & {
  controllers: ReactiveController[];
  closest: (selector: string) => Element | null;
} {
  const controllers: ReactiveController[] = [];
  return {
    controllers,
    addController(controller: ReactiveController) {
      controllers.push(controller);
    },
    removeController(controller: ReactiveController) {
      const idx = controllers.indexOf(controller);
      if (idx >= 0) controllers.splice(idx, 1);
    },
    requestUpdate() {},
    updateComplete: Promise.resolve(true),
    closest: () => (closestRoot as Element | null) ?? null,
  };
}

describe('LiveRegionController', () => {
  let body: FakeElement;
  let rafQueue: Array<{ id: number; cb: () => void }>;
  let nextRafId: number;

  const flushFrames = () => {
    const pending = [...rafQueue];
    rafQueue = [];
    for (const item of pending) {
      item.cb();
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    body = new FakeElement('body');
    rafQueue = [];
    nextRafId = 1;

    vi.stubGlobal('document', {
      body,
      createElement: (tag: string) => new FakeElement(tag),
      getElementById: (id: string) => body.findById(id),
      addEventListener: vi.fn(),
    });

    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });

    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });

    resetLiveRegionManagerForTesting();
  });

  afterEach(() => {
    resetLiveRegionManagerForTesting();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('lazily mounts persistent polite and assertive live regions on document.body without display:none', () => {
    const host = createMockHost();
    const controller = new LiveRegionController(host);

    // Not mounted until hostConnected
    expect(body.children.length).toBe(0);

    controller.hostConnected();

    const container = body.findById('rdf-wc-live-regions');
    expect(container).not.toBeNull();
    const style = container?.getAttribute('style') ?? '';
    expect(style).not.toContain('display: none');
    expect(style).not.toContain('visibility: hidden');
    expect(style).toContain('clip: rect(0, 0, 0, 0)');

    const polite = container?.querySelector('[data-live-region="polite"]');
    const assertive = container?.querySelector('[data-live-region="assertive"]');

    expect(polite?.getAttribute('role')).toBe('status');
    expect(polite?.getAttribute('aria-live')).toBe('polite');
    expect(polite?.getAttribute('aria-atomic')).toBe('true');
    expect(polite?.textContent).toBe('');

    expect(assertive?.getAttribute('role')).toBe('alert');
    expect(assertive?.getAttribute('aria-live')).toBe('assertive');
    expect(assertive?.getAttribute('aria-atomic')).toBe('true');
    expect(assertive?.textContent).toBe('');
  });

  it('clears and re-assigns text on the next animation frame so identical messages re-trigger speech', () => {
    const host = createMockHost();
    const controller = new LiveRegionController(host, { politeCoalesceMs: 0 });
    controller.hostConnected();

    const polite = body.findById('rdf-wc-live-regions')?.querySelector('[data-live-region="polite"]');
    expect(polite).not.toBeNull();

    controller.announcePolite('Loaded 5 RDF triples.', { phase: 'ready' });
    expect(polite?.textContent).toBe('');
    flushFrames();
    expect(polite?.textContent).toBe('Loaded 5 RDF triples.');

    // Repeat identical message: must clear immediately, then re-populate on next frame
    controller.announcePolite('Loaded 5 RDF triples.', { phase: 'ready' });
    expect(polite?.textContent).toBe('');
    flushFrames();
    expect(polite?.textContent).toBe('Loaded 5 RDF triples.');
  });

  it('coalesces rapid polite transitions across nested pipeline components sharing a root', () => {
    const sharedPipelineRoot = new FakeElement('lens-display');
    const sourceHost = createMockHost(sharedPipelineRoot);
    const lensHost = createMockHost(sharedPipelineRoot);
    const displayHost = createMockHost(sharedPipelineRoot);

    const sourceCtrl = new LiveRegionController(sourceHost, { politeCoalesceMs: 50 });
    const lensCtrl = new LiveRegionController(lensHost, { politeCoalesceMs: 50 });
    const displayCtrl = new LiveRegionController(displayHost, { politeCoalesceMs: 50 });

    sourceCtrl.hostConnected();
    lensCtrl.hostConnected();
    displayCtrl.hostConnected();

    const polite = body.findById('rdf-wc-live-regions')?.querySelector('[data-live-region="polite"]');

    // Rapid pipeline completion cascade within 50ms window
    sourceCtrl.announcePolite('Loaded 12 RDF triples.', { phase: 'ready' });
    vi.advanceTimersByTime(10);
    lensCtrl.announcePolite('Extracted 3 RDF items.', { phase: 'ready' });
    vi.advanceTimersByTime(10);
    displayCtrl.announcePolite('Rendered 3 items.', { phase: 'ready' });

    // Before coalesce window expires, nothing committed yet
    expect(rafQueue.length).toBe(0);

    vi.advanceTimersByTime(50);
    expect(rafQueue.length).toBe(1);
    flushFrames();
    expect(polite?.textContent).toBe('Rendered 3 items.');
  });

  it('deduplicates rapid identical assertive errors within the same pipeline scope', () => {
    const sharedPipelineRoot = new FakeElement('a2ui-display');
    const sourceHost = createMockHost(sharedPipelineRoot);
    const displayHost = createMockHost(sharedPipelineRoot);

    const sourceCtrl = new LiveRegionController(sourceHost, { assertiveDedupeMs: 500 });
    const displayCtrl = new LiveRegionController(displayHost, { assertiveDedupeMs: 500 });

    sourceCtrl.hostConnected();
    displayCtrl.hostConnected();

    const assertive = body
      .findById('rdf-wc-live-regions')
      ?.querySelector('[data-live-region="assertive"]');

    sourceCtrl.announceAssertive('Network error: 500', { phase: 'error' });
    flushFrames();
    expect(assertive?.textContent).toBe('Network error: 500');

    // Duplicate error within 500ms should be ignored (textContent stays without re-queuing a frame)
    displayCtrl.announceAssertive('Network error: 500', { phase: 'error' });
    expect(rafQueue.length).toBe(0);

    // After dedupe window expires, the same error re-triggers via clear + next frame
    vi.advanceTimersByTime(600);
    displayCtrl.announceAssertive('Network error: 500', { phase: 'error' });
    expect(assertive?.textContent).toBe('');
    expect(rafQueue.length).toBe(1);
    flushFrames();
    expect(assertive?.textContent).toBe('Network error: 500');
  });
});
