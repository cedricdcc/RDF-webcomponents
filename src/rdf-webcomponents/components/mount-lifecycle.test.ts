// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  parseRdfLensConfigSpy,
  parseLensDisplayConfigSpy,
  parseA2uiDisplayConfigSpy,
  fetchRdfWithWrxSpy,
} = vi.hoisted(() => ({
  parseRdfLensConfigSpy: vi.fn(),
  parseLensDisplayConfigSpy: vi.fn(),
  parseA2uiDisplayConfigSpy: vi.fn(),
  fetchRdfWithWrxSpy: vi.fn(),
}));

vi.mock('./source-rdf-fetch', async () => {
  const actual = await vi.importActual<typeof import('./source-rdf-fetch')>('./source-rdf-fetch');
  return {
    ...actual,
    fetchRdfWithWrx: (...args: Parameters<typeof actual.fetchRdfWithWrx>) =>
      fetchRdfWithWrxSpy.getMockImplementation()
        ? fetchRdfWithWrxSpy(...args)
        : actual.fetchRdfWithWrx(...args),
  };
});

vi.mock('./rdf-lens-config', async () => {
  const actual = await vi.importActual<typeof import('./rdf-lens-config')>('./rdf-lens-config');
  return {
    ...actual,
    parseRdfLensConfigRdf: (...args: Parameters<typeof actual.parseRdfLensConfigRdf>) => {
      parseRdfLensConfigSpy(...args);
      return actual.parseRdfLensConfigRdf(...args);
    },
  };
});

vi.mock('./lens-display-config', async () => {
  const actual = await vi.importActual<typeof import('./lens-display-config')>('./lens-display-config');
  return {
    ...actual,
    parseLensDisplayConfigRdf: (...args: Parameters<typeof actual.parseLensDisplayConfigRdf>) => {
      parseLensDisplayConfigSpy(...args);
      return actual.parseLensDisplayConfigRdf(...args);
    },
  };
});

vi.mock('./a2ui-display-config', async () => {
  const actual = await vi.importActual<typeof import('./a2ui-display-config')>('./a2ui-display-config');
  return {
    ...actual,
    parseA2uiDisplayConfigRdf: (...args: Parameters<typeof actual.parseA2uiDisplayConfigRdf>) => {
      parseA2uiDisplayConfigSpy(...args);
      return actual.parseA2uiDisplayConfigRdf(...args);
    },
  };
});

import './source-rdf';
import './rdf-lens';
import './lens-display';
import './a2ui-display';
import type { SourceRdf } from './source-rdf';
import type { RdfLens } from './rdf-lens';
import type { LensDisplay } from './lens-display';
import type { A2uiDisplay } from './a2ui-display';

const SAMPLE_SHAPES_TTL = `
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix ex: <https://example.org/> .
ex:PersonShape a sh:NodeShape ;
  sh:targetClass ex:Person .
`;

function makeRdfLensConfig(shapeFile: string): string {
  return `
    @prefix lrdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/rdf-lens.ttl#> .
    [] a lrdf:RdfLensConfig ;
      lrdf:shapeFile "${shapeFile}" ;
      lrdf:shapeClass <https://example.org/Person> .
  `;
}

function makeLensDisplayConfig(theme: string, className: string): string {
  return `
    @prefix drdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/lens-display.ttl#> .
    [] a drdf:LensDisplayConfig ;
      drdf:theme "${theme}" ;
      drdf:class "${className}" .
  `;
}

function makeA2uiDisplayConfig(className: string, mode = 'table'): string {
  return `
    @prefix ardf: <https://cedricdcc.github.io/RDF-webcomponents/ns/a2ui-display.ttl#> .
    [] a ardf:A2uiDisplayConfig ;
      ardf:class "${className}" ;
      ardf:mode "${mode}" .
  `;
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 25));
}

describe('Web component mount lifecycle guards', () => {
  beforeEach(() => {
    parseRdfLensConfigSpy.mockClear();
    parseLensDisplayConfigSpy.mockClear();
    parseA2uiDisplayConfigSpy.mockClear();
    fetchRdfWithWrxSpy.mockReset();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  describe('rdf-lens', () => {
    it('fetches shapes and parses config only once on initial mount, and re-fetches on post-mount config update', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        new Response(SAMPLE_SHAPES_TTL, { status: 200 }),
      );

      const el = document.createElement('rdf-lens') as RdfLens;
      const loadedEvents: CustomEvent[] = [];
      el.addEventListener('shapes-loaded', (e) => loadedEvents.push(e as CustomEvent));
      el.setAttribute('config', makeRdfLensConfig('https://example.org/shapes-v1.ttl'));

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();

      expect(parseRdfLensConfigSpy).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('https://example.org/shapes-v1.ttl');
      expect(loadedEvents).toHaveLength(1);

      // Post-mount reactive update should trigger a new fetch and parse
      el.config = makeRdfLensConfig('https://example.org/shapes-v2.ttl');
      await el.updateComplete;
      await flushMicrotasks();

      expect(parseRdfLensConfigSpy).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith('https://example.org/shapes-v2.ttl');
      expect(loadedEvents).toHaveLength(2);
    });

    it('resolves inline <script data-rdf-lens-config="true"> once on mount when config attribute is empty', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        new Response(SAMPLE_SHAPES_TTL, { status: 200 }),
      );

      const el = document.createElement('rdf-lens') as RdfLens;
      const script = document.createElement('script');
      script.type = 'text/turtle';
      script.setAttribute('data-rdf-lens-config', 'true');
      script.textContent = makeRdfLensConfig('https://example.org/inline-shapes.ttl');
      el.appendChild(script);

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();

      expect(parseRdfLensConfigSpy).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('https://example.org/inline-shapes.ttl');
    });
  });

  describe('lens-display', () => {
    it('fetches template and parses config only once on initial mount, and reacts to post-mount updates', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('v1')) {
          return new Response('<div class="v1">{{name}}</div>', { status: 200 });
        }
        return new Response('<div class="v2">{{name}}</div>', { status: 200 });
      });

      const el = document.createElement('lens-display') as LensDisplay;
      el.template = 'https://example.org/template-v1.html';
      el.config = makeLensDisplayConfig('dark', 'custom-card');

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();
      await el.updateComplete;

      expect(parseLensDisplayConfigSpy).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('https://example.org/template-v1.html');

      const container = el.shadowRoot?.querySelector('.rdf-container');
      expect(container?.classList.contains('rdf-theme-dark')).toBe(true);
      expect(container?.classList.contains('custom-card')).toBe(true);

      el.setData({ name: 'Alice' });
      await el.updateComplete;
      expect(el.shadowRoot?.innerHTML).toContain('<div class="v1">Alice</div>');

      // Post-mount reactive updates
      el.template = 'https://example.org/template-v2.html';
      el.config = makeLensDisplayConfig('light', 'updated-card');
      await el.updateComplete;
      await flushMicrotasks();
      await el.updateComplete;

      expect(parseLensDisplayConfigSpy).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith('https://example.org/template-v2.html');

      const updatedContainer = el.shadowRoot?.querySelector('.rdf-container');
      expect(updatedContainer?.classList.contains('rdf-theme-light')).toBe(true);
      expect(updatedContainer?.classList.contains('updated-card')).toBe(true);
      expect(el.shadowRoot?.innerHTML).toContain('<div class="v2">Alice</div>');
    });

    it('renders theme/class and initializes default card template when template is unset and config is inline <script>', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch');

      const el = document.createElement('lens-display') as LensDisplay;
      const script = document.createElement('script');
      script.type = 'text/turtle';
      script.setAttribute('data-lens-display-config', 'true');
      script.textContent = makeLensDisplayConfig('ocean', 'inline-styled');
      el.appendChild(script);

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();
      await el.updateComplete;

      expect(parseLensDisplayConfigSpy).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();

      const container = el.shadowRoot?.querySelector('.rdf-container');
      expect(container?.classList.contains('rdf-theme-ocean')).toBe(true);
      expect(container?.classList.contains('inline-styled')).toBe(true);

      // Default card template should be initialized and render data without a custom template URL
      el.setData({ name: 'Ada Lovelace' });
      await el.updateComplete;
      expect(el.shadowRoot?.innerHTML).toContain('rdf-card');
      expect(el.shadowRoot?.innerHTML).toContain('Ada Lovelace');
    });
  });

  describe('a2ui-display', () => {
    it('parses config only once on initial mount and re-parses on post-mount config update', async () => {
      const el = document.createElement('a2ui-display') as A2uiDisplay;
      el.setAttribute('config', makeA2uiDisplayConfig('surface-v1', 'table'));

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();

      expect(parseA2uiDisplayConfigSpy).toHaveBeenCalledTimes(1);
      expect(el.error).toBeNull();

      el.setData({ name: 'Ada' });
      await el.updateComplete;
      expect(el.shadowRoot?.querySelector('.a2ui-shell')?.classList.contains('surface-v1')).toBe(true);

      // Post-mount reactive update
      el.config = makeA2uiDisplayConfig('surface-v2', 'cards');
      await el.updateComplete;
      await flushMicrotasks();
      await el.updateComplete;

      expect(parseA2uiDisplayConfigSpy).toHaveBeenCalledTimes(2);
      expect(el.shadowRoot?.querySelector('.a2ui-shell')?.classList.contains('surface-v2')).toBe(true);
    });

    it('resolves inline <script data-a2ui-display-config="true"> once on mount when config attribute is empty', async () => {
      const el = document.createElement('a2ui-display') as A2uiDisplay;
      const script = document.createElement('script');
      script.type = 'text/turtle';
      script.setAttribute('data-a2ui-display-config', 'true');
      script.textContent = makeA2uiDisplayConfig('inline-surface', 'compact');
      el.appendChild(script);

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();

      expect(parseA2uiDisplayConfigSpy).toHaveBeenCalledTimes(1);
      expect(el.error).toBeNull();

      el.setData({ name: 'Ada' });
      await el.updateComplete;
      expect(el.shadowRoot?.querySelector('.a2ui-shell')?.classList.contains('inline-surface')).toBe(true);
    });
  });

  describe('source-rdf', () => {
    it('parses JSON-LD wrx hit even when srdf:format is set to turtle', async () => {
      fetchRdfWithWrxSpy.mockResolvedValue({
        hits: [
          {
            content: JSON.stringify({
              '@context': {
                Dataset: 'https://schema.org/Dataset',
                name: 'https://schema.org/name',
              },
              '@id': 'https://example.org/ds',
              '@type': 'Dataset',
              name: 'Signposting Dataset',
            }),
            url: 'https://example.org/page.html',
            contentType: 'application/ld+json',
            format: 'application/ld+json',
            source: 'embedded-script',
          },
        ],
        discovery: {
          mode: 'all',
          matchedStage: 'Stage 3: HTML Signposting',
          conceptualUri: 'https://example.org/page.html',
          trace: [],
          provenanceTurtle: '',
          linkRelations: [],
          hits: [],
          logs: [],
          usedFallback: false,
        },
      });

      const el = document.createElement('source-rdf') as SourceRdf;
      const readyEvents: CustomEvent[] = [];
      el.addEventListener('triplestore-ready', (e) => readyEvents.push(e as CustomEvent));
      el.config = `
        @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
        [] a srdf:SourceRdfConfig ;
          srdf:url <https://example.org/page.html> ;
          srdf:strategy "wrx" ;
          srdf:format "turtle" .
      `;

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();

      expect(fetchRdfWithWrxSpy).toHaveBeenCalledTimes(1);
      expect(el.error).toBeNull();
      expect(el.quadCount).toBeGreaterThan(0);
      expect(readyEvents).toHaveLength(1);
    });

    it('fetches once on initial mount and ignores stale out-of-order responses', async () => {
      let resolveFirst!: (val: any) => void;
      const firstPromise = new Promise((resolve) => {
        resolveFirst = resolve;
      });

      fetchRdfWithWrxSpy
        .mockImplementationOnce(() => firstPromise)
        .mockImplementationOnce(async () => ({
          hits: [
            {
              content: '<https://example.org/new> <https://example.org/name> "New" .',
              url: 'https://example.org/new.nt',
              contentType: 'application/n-triples',
              source: 'direct-fetch',
            },
          ],
          discovery: {
            mode: 'first',
            matchedStage: 'Stage 1',
            conceptualUri: 'https://example.org/new.nt',
            trace: [],
            provenanceTurtle: '',
            linkRelations: [],
            hits: [],
            logs: [],
            usedFallback: false,
          },
        }));

      const el = document.createElement('source-rdf') as SourceRdf;
      const readyEvents: CustomEvent[] = [];
      el.addEventListener('triplestore-ready', (e) => readyEvents.push(e as CustomEvent));
      el.url = 'https://example.org/old.nt';
      el.strategy = 'file';

      document.body.appendChild(el);
      await el.updateComplete;
      await flushMicrotasks();
      expect(fetchRdfWithWrxSpy).toHaveBeenCalledTimes(1);

      // Trigger newer request while first is still pending
      el.url = 'https://example.org/new.nt';
      await el.updateComplete;
      await flushMicrotasks();
      expect(fetchRdfWithWrxSpy).toHaveBeenCalledTimes(2);
      expect(el.quads.some((q) => q.subject.value === 'https://example.org/new')).toBe(true);

      // Now resolve the stale first request; it must be ignored
      resolveFirst({
        hits: [
          {
            content: '<https://example.org/old> <https://example.org/name> "Old" .',
            url: 'https://example.org/old.nt',
            contentType: 'application/n-triples',
            source: 'direct-fetch',
          },
        ],
        discovery: {
          mode: 'first',
          matchedStage: 'Stage 1',
          conceptualUri: 'https://example.org/old.nt',
          trace: [],
          provenanceTurtle: '',
          linkRelations: [],
          hits: [],
          logs: [],
          usedFallback: false,
        },
      });
      await flushMicrotasks();

      expect(readyEvents).toHaveLength(1);
      expect(el.quads.some((q) => q.subject.value === 'https://example.org/new')).toBe(true);
      expect(el.quads.some((q) => q.subject.value === 'https://example.org/old')).toBe(false);
    });
  });
});
