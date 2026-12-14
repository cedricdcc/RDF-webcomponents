import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveAnnouncerDispatcher } from './live-announcer';

describe('useLiveAnnouncer / createLiveAnnouncerDispatcher', () => {
  let politeNode: { textContent: string | null };
  let assertiveNode: { textContent: string | null };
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
    politeNode = { textContent: '' };
    assertiveNode = { textContent: '' };
    rafQueue = [];
    nextRafId = 1;

    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });

    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('updates polite and assertive DOM targets on the next animation frame', () => {
    const dispatcher = createLiveAnnouncerDispatcher(() => ({
      polite: politeNode,
      assertive: assertiveNode,
    }));

    dispatcher.announcePolite('Copied standalone HTML to clipboard.');
    expect(politeNode.textContent).toBe('');
    flushFrames();
    expect(politeNode.textContent).toBe('Copied standalone HTML to clipboard.');

    dispatcher.announceAssertive('Failed to load rdf-webcomponents.js bundle.');
    expect(assertiveNode.textContent).toBe('');
    flushFrames();
    expect(assertiveNode.textContent).toBe('Failed to load rdf-webcomponents.js bundle.');
  });

  it('clears and re-assigns repeated identical announcements on the next frame', () => {
    const dispatcher = createLiveAnnouncerDispatcher(() => ({
      polite: politeNode,
      assertive: assertiveNode,
    }));

    dispatcher.announcePolite('Copied to clipboard.');
    flushFrames();
    expect(politeNode.textContent).toBe('Copied to clipboard.');

    dispatcher.announcePolite('Copied to clipboard.');
    expect(politeNode.textContent).toBe('');
    flushFrames();
    expect(politeNode.textContent).toBe('Copied to clipboard.');
  });

  it('cancels pending frame when superseded by a newer announcement of the same politeness', () => {
    const dispatcher = createLiveAnnouncerDispatcher(() => ({
      polite: politeNode,
      assertive: assertiveNode,
    }));

    dispatcher.announcePolite('Step 1');
    dispatcher.announcePolite('Step 2');

    expect(rafQueue.length).toBe(1);
    flushFrames();
    expect(politeNode.textContent).toBe('Step 2');
  });
});
