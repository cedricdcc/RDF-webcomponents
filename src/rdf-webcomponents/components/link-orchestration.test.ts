// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkOrchestration } from './link-orchestration';

if (!customElements.get('link-orchestration')) {
  customElements.define('link-orchestration', LinkOrchestration);
}

type OrchestratorConfig = NonNullable<LinkOrchestration['config']>;

function createLink(
  href: string,
  options: { text?: string; className?: string; innerHTML?: string; attrs?: Record<string, string> } = {},
): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = href;
  if (options.innerHTML !== undefined) {
    link.innerHTML = options.innerHTML;
  } else {
    link.textContent = options.text ?? href;
  }
  if (options.className) {
    link.className = options.className;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      link.setAttribute(key, value);
    }
  }
  return link;
}

function createOrchestrator(
  parent: HTMLElement,
  config: OrchestratorConfig,
  options: { stubPipeline?: boolean } = {},
): {
  orchestrator: LinkOrchestration;
  matchedByLink: Map<HTMLAnchorElement, string>;
} {
  const orchestrator = document.createElement('link-orchestration') as LinkOrchestration;
  const matchedByLink = new Map<HTMLAnchorElement, string>();

  if (options.stubPipeline !== false) {
    vi.spyOn(
      orchestrator as unknown as {
        _processMatch: (link: HTMLAnchorElement, rule: { id: string }) => Promise<void>;
      },
      '_processMatch',
    ).mockImplementation(async (link, rule) => {
      matchedByLink.set(link, rule.id);
    });
  }

  orchestrator.config = config;
  parent.appendChild(orchestrator);
  return { orchestrator, matchedByLink };
}

describe('LinkOrchestration', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('enforces first-match-wins ordering and skips disabled or incomplete rules', async () => {
    const link = createLink('https://data.example.org/resource/1.ttl', { className: 'rdf-link' });
    document.body.appendChild(link);

    const { orchestrator, matchedByLink } = createOrchestrator(document.head, {
      rules: [
        {
          id: 'disabled-rule',
          enabled: false,
          match: { id: 'm0', css: 'a.rdf-link' },
        },
        {
          id: 'disabled-match',
          match: { id: 'm1', enabled: false, css: 'a.rdf-link' },
        },
        {
          id: 'missing-match',
        },
        {
          id: 'first-valid',
          match: { id: 'm2', css: 'a.rdf-link' },
        },
        {
          id: 'second-valid',
          match: { id: 'm3', hostEquals: 'data.example.org' },
        },
      ],
    });

    await orchestrator.loadConfig();

    expect(matchedByLink.get(link)).toBe('first-valid');
  });

  it('supports all match predicates (css, xpath, parentCss, urlPattern, urlRegex, hostEquals, pathStartsWith, contentType)', async () => {
    const cssLink = createLink('https://other.test/a', { className: 'special-css' });
    const xpathLink = createLink('https://other.test/b', { attrs: { 'data-kind': 'xpath-target' } });

    const section = document.createElement('section');
    section.className = 'rdf-container';
    const parentCssLink = createLink('https://other.test/c');
    section.appendChild(parentCssLink);

    const globLink = createLink('https://files.example.org/pub/doc-42.ttl');
    const regexLink = createLink('https://regex.example.org/entity/9876');
    const hostPathLink = createLink('https://api.example.org/v2/items/1');
    const imageLink = createLink('https://media.example.org/pic', {
      innerHTML: '<img src="thumb.png" alt="thumb" />',
    });
    const textLink = createLink('https://media.example.org/doc', { text: 'Plain text' });
    const overrideLink = createLink('https://override.example.org/doc', { text: 'Overridden' });

    document.body.append(
      cssLink,
      xpathLink,
      section,
      globLink,
      regexLink,
      hostPathLink,
      imageLink,
      textLink,
      overrideLink,
    );

    const { orchestrator, matchedByLink } = createOrchestrator(document.head, {
      maxConcurrentPipelines: 20,
      rules: [
        { id: 'css-rule', match: { id: 'm-css', css: 'a.special-css' } },
        { id: 'xpath-rule', match: { id: 'm-xpath', xpath: '//a[@data-kind="xpath-target"]' } },
        { id: 'parent-css-rule', match: { id: 'm-parent', parentCss: 'section.rdf-container' } },
        { id: 'glob-rule', match: { id: 'm-glob', urlPattern: 'https://files.example.org/pub/*.ttl' } },
        { id: 'regex-rule', match: { id: 'm-regex', urlRegex: '/entity/\\d+$' } },
        {
          id: 'host-path-rule',
          match: { id: 'm-hp', hostEquals: 'api.example.org', pathStartsWith: '/v2/' },
        },
        {
          id: 'image-rule',
          match: { id: 'm-img', hostEquals: 'media.example.org', contentType: 'image' },
        },
        {
          id: 'text-rule',
          match: { id: 'm-txt', hostEquals: 'media.example.org', contentType: 'text' },
        },
        {
          id: 'override-rule',
          overrideContentType: 'image',
          match: { id: 'm-ovr', hostEquals: 'override.example.org', contentType: 'image' },
        },
      ],
    });

    await orchestrator.loadConfig();

    expect(matchedByLink.get(cssLink)).toBe('css-rule');
    expect(matchedByLink.get(xpathLink)).toBe('xpath-rule');
    expect(matchedByLink.get(parentCssLink)).toBe('parent-css-rule');
    expect(matchedByLink.get(globLink)).toBe('glob-rule');
    expect(matchedByLink.get(regexLink)).toBe('regex-rule');
    expect(matchedByLink.get(hostPathLink)).toBe('host-path-rule');
    expect(matchedByLink.get(imageLink)).toBe('image-rule');
    expect(matchedByLink.get(textLink)).toBe('text-rule');
    expect(matchedByLink.get(overrideLink)).toBe('override-rule');
  });

  it('handles invalid urlRegex, xpath, css, and parentCss quietly without aborting loadConfig or later rules', async () => {
    const link = createLink('https://fallback.example.org/item.ttl');
    document.body.appendChild(link);

    const errors: unknown[] = [];
    const { orchestrator, matchedByLink } = createOrchestrator(document.head, {
      rules: [
        { id: 'bad-regex', match: { id: 'm1', urlRegex: '[unclosed(' } },
        { id: 'bad-xpath', match: { id: 'm2', xpath: '//a[[[invalid' } },
        { id: 'bad-css', match: { id: 'm3', css: 'a[===' } },
        { id: 'bad-parent-css', match: { id: 'm4', parentCss: 'div[===' } },
        { id: 'valid-fallback', match: { id: 'm5', hostEquals: 'fallback.example.org' } },
      ],
    });
    orchestrator.addEventListener('orchestrator-link-error', (event) => errors.push(event));

    await orchestrator.loadConfig();

    expect(errors).toHaveLength(0);
    expect(matchedByLink.get(link)).toBe('valid-fallback');
  });

  it('respects body-orchestrator ownership when both global and body orchestrators exist', async () => {
    const globalLink = createLink('https://shared.example.org/global');
    const bodyLink = createLink('https://shared.example.org/scoped');

    const bodyOrchestrator = document.createElement('link-orchestration') as LinkOrchestration;
    const bodyMatches = new Map<HTMLAnchorElement, string>();
    vi.spyOn(
      bodyOrchestrator as unknown as {
        _processMatch: (link: HTMLAnchorElement, rule: { id: string }) => Promise<void>;
      },
      '_processMatch',
    ).mockImplementation(async (link, rule) => {
      bodyMatches.set(link, rule.id);
    });
    bodyOrchestrator.appendChild(bodyLink);
    bodyOrchestrator.config = {
      rules: [{ id: 'body-rule', match: { id: 'mb', hostEquals: 'shared.example.org' } }],
    };

    document.body.append(globalLink, bodyOrchestrator);

    const { orchestrator: globalOrchestrator, matchedByLink: globalMatches } = createOrchestrator(
      document.head,
      {
        rules: [{ id: 'global-rule', match: { id: 'mg', hostEquals: 'shared.example.org' } }],
      },
    );

    await Promise.all([globalOrchestrator.loadConfig(), bodyOrchestrator.loadConfig()]);

    expect(globalMatches.get(globalLink)).toBe('global-rule');
    expect(globalMatches.has(bodyLink)).toBe(false);
    expect(bodyMatches.get(bodyLink)).toBe('body-rule');
    expect(bodyMatches.has(globalLink)).toBe(false);
  });

  it('picks up dynamic DOM mutations with fresh scan caches via MutationObserver', async () => {
    const initialLink = createLink('https://dyn.example.org/1', { attrs: { 'data-dyn': 'yes' } });
    document.body.appendChild(initialLink);

    const { orchestrator, matchedByLink } = createOrchestrator(document.head, {
      debounceMs: 10,
      rules: [{ id: 'dyn-xpath', match: { id: 'md', xpath: '//a[@data-dyn="yes"]' } }],
    });

    await orchestrator.loadConfig();
    expect(matchedByLink.get(initialLink)).toBe('dyn-xpath');

    const addedLink = createLink('https://dyn.example.org/2', { attrs: { 'data-dyn': 'yes' } });
    document.body.appendChild(addedLink);

    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(matchedByLink.get(addedLink)).toBe('dyn-xpath');
  });

  it('rolls back committed links excluded from candidates when rules change', async () => {
    const container = document.createElement('div');
    const link = createLink('https://rollback.example.org/resource.ttl');
    container.appendChild(link);
    document.body.appendChild(container);

    const { orchestrator } = createOrchestrator(
      document.head,
      {
        allowRecursive: false,
        rules: [{ id: 'rule-a', match: { id: 'ma', hostEquals: 'rollback.example.org' } }],
      },
      { stubPipeline: false },
    );

    // Stub _awaitPipeline so _processMatch commits the pipeline synchronously in JSDOM
    vi.spyOn(
      orchestrator as unknown as { _awaitPipeline: (display: HTMLElement) => Promise<void> },
      '_awaitPipeline',
    ).mockResolvedValue(undefined);

    const rollbacks: Array<{ ruleId: string; href: string }> = [];
    orchestrator.addEventListener('orchestrator-link-rollback', (event) => {
      rollbacks.push((event as CustomEvent<{ ruleId: string; href: string }>).detail);
    });

    await orchestrator.loadConfig();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Link should now be committed inside data-orchestrated-instance="true"
    expect(link.closest('[data-orchestrated-instance="true"]')).not.toBeNull();
    expect(link.hidden).toBe(true);
    expect(link.getAttribute('data-orchestrator-state')).toBe('ready');

    // Update config so rule-a no longer matches; committed link is excluded from candidates
    // when allowRecursive is false, yet must still be rolled back.
    orchestrator.config = {
      allowRecursive: false,
      rules: [{ id: 'rule-b', match: { id: 'mb', hostEquals: 'different.example.org' } }],
    };
    await orchestrator.loadConfig();

    expect(rollbacks).toHaveLength(1);
    expect(rollbacks[0]?.ruleId).toBe('rule-a');
    expect(link.closest('[data-orchestrated-instance="true"]')).toBeNull();
    expect(link.hidden).toBe(false);
    expect(link.parentNode).toBe(container);
    expect(link.getAttribute('data-orchestrator-state')).toBe('rolled-back');
  });

  it('does not regress to per-link or per-rule querySelectorAll, document.evaluate, RegExp, or URL calls during refresh()', async () => {
    const linkCount = 50;
    const container = document.createElement('div');
    for (let i = 0; i < linkCount; i += 1) {
      container.appendChild(createLink(`https://perf.example.org/items/item-${i}.ttl`));
    }
    document.body.appendChild(container);

    const rules: OrchestratorConfig['rules'] = [
      {
        id: 'bad-xpath-rule',
        match: { id: 'm-bad-xpath', xpath: '//a[[[invalid' },
      },
      {
        id: 'xpath-rule',
        match: { id: 'm-xpath', xpath: '//a[contains(@href, "never-matches")]' },
      },
      ...Array.from({ length: 6 }, (_, idx) => ({
        id: `miss-rule-${idx}`,
        match: {
          id: `m-miss-${idx}`,
          urlPattern: 'https://perf.example.org/items/item-*.ttl',
          urlRegex: `item-\\d+\\.ttl$`,
          hostEquals: 'perf.example.org',
          pathStartsWith: `/items/no-match-${idx}`,
        },
      })),
      {
        id: 'final-match',
        match: {
          id: 'm-final',
          urlPattern: 'https://perf.example.org/items/item-*.ttl',
          urlRegex: 'item-\\d+\\.ttl$',
          hostEquals: 'perf.example.org',
          pathStartsWith: '/items/',
        },
      },
    ];

    const { orchestrator } = createOrchestrator(document.head, {
      maxConcurrentPipelines: linkCount,
      rules,
    });
    await orchestrator.loadConfig();

    let scanMatched = 0;
    const onComplete = (event: Event) => {
      scanMatched = (event as CustomEvent<{ matched: number }>).detail.matched;
    };
    orchestrator.addEventListener('orchestrator-scan-complete', onComplete);

    const qsaSpy = vi.spyOn(document, 'querySelectorAll');
    const evalSpy = vi.spyOn(document, 'evaluate');

    let regExpCalls = 0;
    const OrigRegExp = globalThis.RegExp;
    globalThis.RegExp = new Proxy(OrigRegExp, {
      construct(target, args, newTarget) {
        regExpCalls += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        regExpCalls += 1;
        return Reflect.apply(target, thisArg, args);
      },
    });

    let urlCalls = 0;
    const OrigURL = globalThis.URL;
    globalThis.URL = new Proxy(OrigURL, {
      construct(target, args, newTarget) {
        urlCalls += 1;
        return Reflect.construct(target, args, newTarget);
      },
    });

    try {
      await orchestrator.refresh();
    } finally {
      orchestrator.removeEventListener('orchestrator-scan-complete', onComplete);
      globalThis.RegExp = OrigRegExp;
      globalThis.URL = OrigURL;
    }

    expect(scanMatched).toBe(linkCount);
    // 1 query for 'a[href]' + 1 hoisted query for 'body link-orchestration'
    expect(qsaSpy).toHaveBeenCalledTimes(2);
    // 1 call per distinct XPath expression (1 invalid + 1 valid), NOT 2 * 50
    expect(evalSpy).toHaveBeenCalledTimes(2);
    // All urlPattern and urlRegex rules were precompiled in loadConfig()
    expect(regExpCalls).toBe(0);
    // At most 1 URL parse per link across all 7 rules checking hostEquals + pathStartsWith
    expect(urlCalls).toBe(linkCount);
  });
});
