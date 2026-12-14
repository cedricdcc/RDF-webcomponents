'use client';

import Link from 'next/link';
import Script from 'next/script';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Parser as N3Parser } from 'n3';
import {
  ArrowLeft,
  Compass,
  Copy,
  Check,
  Download,
  ExternalLink,
  GitBranch,
  Key,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Table as TableIcon,
  Code2,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLiveAnnouncer } from '@/components/a11y/live-announcer';
import {
  GeminiClient,
  DEFAULT_MODEL_CANDIDATES,
  type GeminiStatusUpdate,
} from '@/lib/gemini/gemini-client';
import { generateA2uiWithGemini } from '@/lib/gemini/a2ui-generator';
import { compactUri, type RdfGraphAnalysis } from '@/rdf-webcomponents/a2ui/rdf-analyzer';
import { validateA2uiMessagesAgainstCatalog } from '@/rdf-webcomponents/a2ui/catalog-schema';
import { serializeRdfLensConfig } from '@/rdf-webcomponents/core/turtle-serializer';
import type {
  A2uiDisplayMode,
  A2uiReadyEvent,
  IriNavigateEvent,
  SerializedQuad,
  TriplestoreReadyEvent,
  WrxDiscoveryMetadata,
  WrxDiscoveryMode,
} from '@/rdf-webcomponents/types';

const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() ?? '';
const basePath = rawBasePath
  ? rawBasePath.startsWith('/')
    ? rawBasePath
    : `/${rawBasePath}`
  : '';
const withBasePath = (path: string) => `${basePath}${path}`;
const WEB_COMPONENTS_VERSION = '20261214-1';

type SourceRdfElement = HTMLElement & {
  url?: string;
  quads?: SerializedQuad[];
  discovery?: WrxDiscoveryMetadata | null;
  reload?: () => Promise<void>;
};

type A2uiDisplayElement = HTMLElement & {
  analysis?: RdfGraphAnalysis | null;
  a2uiMessages?: unknown[];
  setA2uiMessages?: (messages: unknown[]) => void;
  resetToSynthesized?: () => void;
};

type PresetItem = {
  id: string;
  label: string;
  uri: string;
  badge: string;
  kind: 'local' | 'web';
  defaultMode?: WrxDiscoveryMode;
  shapeFile?: string;
  shapeClass?: string;
};

const PRESETS: PresetItem[] = [
  {
    id: 'fair-html',
    label: 'FAIR Signposting HTML',
    uri: withBasePath('/demo/wrx-signposting.html'),
    badge: 'HTML + JSON-LD + Link',
    kind: 'local',
    defaultMode: 'all',
  },
  {
    id: 'research-graph',
    label: 'Multi-Type Research Graph',
    uri: withBasePath('/demo/research-dataset.ttl'),
    badge: 'Types + Images + Dates + Metrics',
    kind: 'local',
    defaultMode: 'all',
  },
  {
    id: 'people',
    label: 'People Dataset',
    uri: withBasePath('/demo/people.ttl'),
    badge: 'Turtle',
    kind: 'local',
    shapeFile: withBasePath('/demo/shapes.ttl'),
    shapeClass: 'http://example.org/Person',
  },
  {
    id: 'books',
    label: 'Books Dataset',
    uri: withBasePath('/demo/books.ttl'),
    badge: 'Turtle',
    kind: 'local',
    shapeFile: withBasePath('/demo/book-shapes.ttl'),
    shapeClass: 'http://example.org/Book',
  },
  {
    id: 'orgs',
    label: 'Organisations',
    uri: withBasePath('/demo/organisations.ttl'),
    badge: 'Turtle',
    kind: 'local',
    shapeFile: withBasePath('/demo/org-shapes.ttl'),
    shapeClass: 'http://example.org/Organisation',
  },
  {
    id: 'w3c-rdf',
    label: 'W3C RDF Schema',
    uri: 'https://www.w3.org/1999/02/22-rdf-syntax-ns#',
    badge: 'Live Web (Conneg)',
    kind: 'web',
    defaultMode: 'first',
  },
  {
    id: 'rtn',
    label: 'Radical Transparency',
    uri: 'https://radical-transparency.net/',
    badge: 'Live Web (Signposting)',
    kind: 'web',
    defaultMode: 'all',
  },
  {
    id: 'wikidata-q42',
    label: 'Wikidata Q42',
    uri: 'https://www.wikidata.org/wiki/Special:EntityData/Q42.ttl',
    badge: 'Live Web (Turtle)',
    kind: 'web',
    defaultMode: 'first',
  },
];

function buildProvSummary(provenanceTurtle: string): {
  jsonLd: string;
  activities: Array<{ id: string; label: string }>;
  entities: Array<{ id: string }>;
} {
  if (!provenanceTurtle.trim()) {
    return { jsonLd: '{}', activities: [], entities: [] };
  }
  try {
    const parser = new N3Parser();
    const quads = parser.parse(provenanceTurtle);
    const activities: Array<{ id: string; label: string }> = [];
    const entities = new Set<string>();
    const bySubject = new Map<string, Record<string, unknown>>();

    for (const q of quads) {
      const s = q.subject.value;
      const p = q.predicate.value;
      const o = q.object.value;
      if (!bySubject.has(s)) {
        bySubject.set(s, { '@id': s });
      }
      const node = bySubject.get(s)!;
      const key = compactUri(p);
      const val = q.object.termType === 'NamedNode' ? { '@id': o } : o;
      if (key in node) {
        const prev = node[key];
        node[key] = Array.isArray(prev) ? [...prev, val] : [prev, val];
      } else {
        node[key] = val;
      }

      if (p === 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type') {
        if (o === 'http://www.w3.org/ns/prov#Activity') {
          activities.push({ id: s, label: s });
        } else if (o === 'http://www.w3.org/ns/prov#Entity') {
          entities.add(s);
        }
      }
      if (p === 'http://www.w3.org/2000/01/rdf-schema#label') {
        const existing = activities.find((a) => a.id === s);
        if (existing) existing.label = o;
      }
    }

    return {
      jsonLd: JSON.stringify(
        {
          '@context': {
            prov: 'http://www.w3.org/ns/prov#',
            rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
            xsd: 'http://www.w3.org/2001/XMLSchema#',
          },
          '@graph': Array.from(bySubject.values()),
        },
        null,
        2,
      ),
      activities,
      entities: Array.from(entities).map((id) => ({ id })),
    };
  } catch {
    return { jsonLd: '{}', activities: [], entities: [] };
  }
}

export default function WrxA2uiPlaygroundPage() {
  const [bundleLoaded, setBundleLoaded] = useState(false);
  const [bundleError, setBundleError] = useState(false);

  const [uriInput, setUriInput] = useState(PRESETS[0].uri);
  const [activeUrl, setActiveUrl] = useState(PRESETS[0].uri);
  const [discoveryMode, setDiscoveryMode] = useState<WrxDiscoveryMode>('all');
  const [corsProxy, setCorsProxy] = useState('');
  const [showCorsProxy, setShowCorsProxy] = useState(false);

  const [pipelineMode, setPipelineMode] = useState<'direct' | 'lens'>('direct');
  const [shapeFile, setShapeFile] = useState(withBasePath('/demo/shapes.ttl'));
  const [shapeClass, setShapeClass] = useState('http://example.org/Person');
  const [displayMode, setDisplayMode] = useState<A2uiDisplayMode>('auto');

  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ iri: string; label: string }>>([
    { iri: PRESETS[0].uri, label: PRESETS[0].label },
  ]);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [quads, setQuads] = useState<SerializedQuad[]>([]);
  const [discovery, setDiscovery] = useState<WrxDiscoveryMetadata | null>(null);
  const [analysis, setAnalysis] = useState<RdfGraphAnalysis | null>(null);
  const [a2uiMessages, setA2uiMessages] = useState<unknown[]>([]);
  const [a2uiJsonText, setA2uiJsonText] = useState('[]');
  const [a2uiJsonError, setA2uiJsonError] = useState<string | null>(null);
  const [isCustomA2ui, setIsCustomA2ui] = useState(false);

  // Triples search
  const [tripleQuery, setTripleQuery] = useState('');

  // Gemini BYOK AI Refine state
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [geminiKey, setGeminiKey] = useState(() =>
    typeof window !== 'undefined' ? GeminiClient.getStoredApiKey() : '',
  );
  const [geminiModel, setGeminiModel] = useState(DEFAULT_MODEL_CANDIDATES[0]);
  const [aiPrompt, setAiPrompt] = useState(
    'Highlight key entities with a KPI strip, searchable faceted table, and entity cards.',
  );
  const [aiStatus, setAiStatus] = useState<GeminiStatusUpdate | null>(null);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);

  // Copy states
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const { announcePolite, announceAssertive } = useLiveAnnouncer();

  const sourceRef = useRef<SourceRdfElement | null>(null);
  const a2uiRef = useRef<A2uiDisplayElement | null>(null);

  const bundleUrl = useMemo(
    () => `${withBasePath('/rdf-webcomponents.js')}?v=${WEB_COMPONENTS_VERSION}`,
    [],
  );

  useEffect(() => {
    let active = true;
    if (typeof window !== 'undefined' && 'customElements' in window) {
      if (customElements.get('a2ui-display')) {
        queueMicrotask(() => {
          if (active) setBundleLoaded(true);
        });
      } else {
        void customElements.whenDefined('a2ui-display').then(() => {
          if (active) setBundleLoaded(true);
        });
      }
    }
    return () => {
      active = false;
    };
  }, []);

  const navigateToUri = useCallback((nextUri: string, label?: string) => {
    const trimmed = nextUri.trim();
    if (!trimmed) return;
    setUriInput(trimmed);
    setActiveUrl(trimmed);
    setIsCustomA2ui(false);
    setErrorMsg(null);
    setBreadcrumbs((prev) => {
      const last = prev[prev.length - 1];
      if (last?.iri === trimmed) return prev;
      return [...prev, { iri: trimmed, label: label || trimmed }];
    });
  }, []);

  // Wire Web Component events
  useEffect(() => {
    if (!bundleLoaded || !a2uiRef.current) return;
    const displayEl = a2uiRef.current;

    const onLoading = () => {
      setLoading(true);
      setErrorMsg(null);
    };

    const onTriplestoreReady = (event: Event) => {
      const detail = (event as CustomEvent<TriplestoreReadyEvent>).detail;
      const srcEl = sourceRef.current;
      setLoading(false);
      setErrorMsg(null);
      setDurationMs(detail?.duration ?? null);
      setQuads(srcEl?.quads ?? []);
      setDiscovery(detail?.discovery ?? srcEl?.discovery ?? null);
    };

    const onTriplestoreError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      const message = detail?.message ?? 'Failed to fetch or parse RDF.';
      setLoading(false);
      setErrorMsg(message);
      announceAssertive(`Discovery error: ${message}`);
    };

    const onA2uiReady = (event: Event) => {
      const detail = (event as CustomEvent<A2uiReadyEvent>).detail;
      const msgs = detail?.messages ?? displayEl.a2uiMessages ?? [];
      setA2uiMessages(msgs);
      setA2uiJsonText(JSON.stringify(msgs, null, 2));
      setA2uiJsonError(null);
      setAnalysis(displayEl.analysis ?? null);
    };

    const onIriNavigate = (event: Event) => {
      event.preventDefault();
      const detail = (event as CustomEvent<IriNavigateEvent>).detail;
      if (detail?.iri) {
        navigateToUri(detail.iri, detail.label);
      }
    };

    displayEl.addEventListener('triplestore-loading', onLoading);
    displayEl.addEventListener('triplestore-ready', onTriplestoreReady);
    displayEl.addEventListener('triplestore-error', onTriplestoreError);
    displayEl.addEventListener('a2ui-ready', onA2uiReady);
    displayEl.addEventListener('iri-navigate', onIriNavigate);

    return () => {
      displayEl.removeEventListener('triplestore-loading', onLoading);
      displayEl.removeEventListener('triplestore-ready', onTriplestoreReady);
      displayEl.removeEventListener('triplestore-error', onTriplestoreError);
      displayEl.removeEventListener('a2ui-ready', onA2uiReady);
      displayEl.removeEventListener('iri-navigate', onIriNavigate);
    };
  }, [bundleLoaded, pipelineMode, navigateToUri]);

  const handleRunDiscovery = () => {
    const trimmed = uriInput.trim();
    if (!trimmed) return;
    if (trimmed === activeUrl && sourceRef.current?.reload) {
      void sourceRef.current.reload();
      return;
    }
    navigateToUri(trimmed);
  };

  const handleSelectPreset = (preset: PresetItem) => {
    if (preset.defaultMode) setDiscoveryMode(preset.defaultMode);
    if (preset.shapeFile) setShapeFile(preset.shapeFile);
    if (preset.shapeClass) setShapeClass(preset.shapeClass);
    setBreadcrumbs([{ iri: preset.uri, label: preset.label }]);
    setUriInput(preset.uri);
    setActiveUrl(preset.uri);
    setIsCustomA2ui(false);
    setErrorMsg(null);
  };

  const handleApplyManualA2ui = () => {
    try {
      const parsed = JSON.parse(a2uiJsonText);
      const validation = validateA2uiMessagesAgainstCatalog(parsed);
      if (!validation.valid) {
        const message = validation.errors[0] || 'Invalid A2UI payload.';
        setA2uiJsonError(message);
        announceAssertive(`Validation error: ${message}`);
        return;
      }
      setA2uiJsonError(null);
      setIsCustomA2ui(true);
      a2uiRef.current?.setA2uiMessages?.(parsed);
      announcePolite('Applied custom A2UI JSON layout.');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid JSON.';
      setA2uiJsonError(message);
      announceAssertive(`JSON validation error: ${message}`);
    }
  };

  const handleResetToAuto = () => {
    setIsCustomA2ui(false);
    setAiFeedback(null);
    setA2uiJsonError(null);
    a2uiRef.current?.resetToSynthesized?.();
    announcePolite('Reset A2UI layout to automatic synthesis.');
  };

  const handleAiRefine = async () => {
    if (!analysis) return;
    setAiGenerating(true);
    setAiFeedback(null);
    announcePolite('Generating AI-refined A2UI layout...');
    if (geminiKey.trim()) {
      GeminiClient.setStoredApiKey(geminiKey.trim());
    }

    const result = await generateA2uiWithGemini({
      analysis,
      currentMessages: a2uiMessages,
      userPrompt: aiPrompt,
      apiKey: geminiKey.trim() || undefined,
      model: geminiModel,
      onStatusChange: (status) => setAiStatus(status),
    });

    setAiGenerating(false);
    setIsCustomA2ui(!result.usedFallback);
    a2uiRef.current?.setA2uiMessages?.(result.messages);

    if (result.usedFallback && result.validationErrors.length > 0) {
      const feedback = `Fell back to deterministic synthesis (${result.validationErrors[0]})`;
      setAiFeedback(feedback);
      announcePolite(feedback);
    } else if (result.usedFallback) {
      const feedback = `Synthesized locally using ${result.modelUsed}.`;
      setAiFeedback(feedback);
      announcePolite(feedback);
    } else {
      const feedback = `Applied AI-refined A2UI surface via ${result.modelUsed}.`;
      setAiFeedback(feedback);
      announcePolite(feedback);
    }
  };

  const lensConfigRdf = useMemo(() => {
    return serializeRdfLensConfig({
      shapeFile: shapeFile.trim(),
      shapeClass: shapeClass.trim(),
      multiple: true,
    });
  }, [shapeFile, shapeClass]);

  const provSummary = useMemo(
    () => buildProvSummary(discovery?.provenanceTurtle ?? ''),
    [discovery?.provenanceTurtle],
  );

  const filteredQuads = useMemo(() => {
    const q = tripleQuery.trim().toLowerCase();
    if (!q) return quads.slice(0, 200);
    return quads
      .filter(
        (item) =>
          item.subject.value.toLowerCase().includes(q) ||
          item.predicate.value.toLowerCase().includes(q) ||
          item.object.value.toLowerCase().includes(q),
      )
      .slice(0, 200);
  }, [quads, tripleQuery]);

  const standaloneHtmlSnippet = useMemo(() => {
    const sourceAttrs = [
      `url="${activeUrl}"`,
      `strategy="wrx"`,
      `discovery-mode="${discoveryMode}"`,
      corsProxy.trim() ? `cors-proxy="${corsProxy.trim()}"` : '',
    ]
      .filter(Boolean)
      .join('\n      ');

    const inner =
      pipelineMode === 'lens'
        ? `  <rdf-lens config='${lensConfigRdf}'>\n    <source-rdf\n      ${sourceAttrs}\n    ></source-rdf>\n  </rdf-lens>`
        : `  <source-rdf\n    ${sourceAttrs}\n  ></source-rdf>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>WRX + A2UI RDF View</title>
  <script type="module" src="${bundleUrl}"></script>
</head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#f8fafc;">
  <a2ui-display mode="${displayMode}" follow-links>
${inner}
  </a2ui-display>
</body>
</html>`;
  }, [activeUrl, discoveryMode, corsProxy, pipelineMode, lensConfigRdf, bundleUrl, displayMode]);

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      announcePolite(
        id === 'html'
          ? 'Copied standalone HTML to clipboard.'
          : id === 'a2ui-json'
            ? 'Copied A2UI JSON to clipboard.'
            : 'Copied to clipboard.',
      );
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      announceAssertive('Failed to copy to clipboard.');
    }
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-sky-50/40 to-teal-50/40 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <Script
        type="module"
        src={bundleUrl}
        strategy="afterInteractive"
        onLoad={() => setBundleLoaded(true)}
        onError={() => {
          setBundleError(true);
          announceAssertive(`Failed to load ${bundleUrl}.`);
        }}
      />

      <header className="border-b bg-white/85 dark:bg-slate-900/85 backdrop-blur-sm sticky top-0 z-40">
        <div className="container mx-auto px-4 py-3.5 flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" asChild>
            <Link href="/">
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Home
            </Link>
          </Button>
          <div className="h-10 w-10 rounded-lg bg-gradient-to-br from-sky-600 to-teal-600 flex items-center justify-center shrink-0">
            <Compass className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                WRX + A2UI + UI SDK Playground
              </h1>
              <Badge variant="secondary" className="text-xs">
                &lt;a2ui-display&gt;
              </Badge>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cascading URI-to-RDF discovery via <code>wrx</code> → adaptive semantic UI via A2UI v1.0 &amp; Vercel UI SDK
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/demo">
                3-Step Wizard
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/playground">
                Orchestration
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-6 space-y-6">
        {bundleError && (
          <Alert variant="destructive" className="border-red-300 bg-red-50 text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <AlertDescription className="text-sm text-red-700">
              Failed to load <code>{bundleUrl}</code>. Run <code>npm run build:webcomponents</code>.
            </AlertDescription>
          </Alert>
        )}

        {/* Top URI & wrx Control Bar */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">1. URI Discovery &amp; Pipeline Controls</CardTitle>
                <CardDescription>
                  Enter any local demo or external URI. <code>&lt;source-rdf&gt;</code> runs <code>wrx</code> cascading discovery and feeds <code>&lt;a2ui-display&gt;</code>.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {discovery?.matchedStage && (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                    Stage: {discovery.matchedStage}
                  </Badge>
                )}
                {durationMs !== null && (
                  <Badge variant="outline">{durationMs} ms</Badge>
                )}
                <Badge variant="outline">{quads.length} triples</Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <FormField label="Resource URI" srOnlyLabel className="flex-1 min-w-[260px]">
                <Input
                  value={uriInput}
                  onChange={(e) => setUriInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRunDiscovery();
                  }}
                  placeholder="Enter URI (e.g. /demo/wrx-signposting.html or https://...)"
                  className="font-mono text-xs"
                />
              </FormField>
              <Button onClick={handleRunDiscovery} disabled={!bundleLoaded || loading} className="gap-1.5">
                {loading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Discover &amp; Render
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowCorsProxy((v) => !v)}
              >
                {showCorsProxy ? 'Hide CORS Proxy' : 'CORS Proxy'}
              </Button>
            </div>

            {showCorsProxy && (
              <FormField
                label={
                  <>
                    Optional CORS Proxy Prefix or <code>{'{url}'}</code> Template (for cross-origin live web URIs)
                  </>
                }
                className="rounded-lg border bg-slate-50 dark:bg-slate-900 p-3 space-y-1.5"
                labelClassName="block text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                <Input
                  value={corsProxy}
                  onChange={(e) => setCorsProxy(e.target.value)}
                  placeholder="e.g. https://corsproxy.io/?url= or https://my-proxy.example.com/?url={url}"
                  className="font-mono text-xs"
                />
              </FormField>
            )}

            {/* Presets */}
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-xs font-semibold text-muted-text mr-1">Presets:</span>
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                    activeUrl === preset.uri
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-600 dark:border-sky-600'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
                  }`}
                >
                  <span>{preset.label}</span>
                  <span
                    className={`text-[10px] ${
                      activeUrl === preset.uri
                        ? 'text-slate-200 dark:text-sky-100'
                        : 'text-muted-text'
                    }`}
                  >
                    ({preset.badge})
                  </span>
                </button>
              ))}
            </div>

            {/* Strategy / Pipeline / Mode toggles */}
            <div className="grid sm:grid-cols-3 gap-3 pt-1">
              <div className="rounded-lg border p-2.5 bg-white/70 dark:bg-slate-900/60 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  wrx Discovery Mode
                </div>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={discoveryMode === 'first' ? 'default' : 'outline'}
                    className="flex-1 h-7 text-xs"
                    onClick={() => setDiscoveryMode('first')}
                  >
                    First-Hit (extractRDF)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={discoveryMode === 'all' ? 'default' : 'outline'}
                    className="flex-1 h-7 text-xs"
                    onClick={() => setDiscoveryMode('all')}
                  >
                    Exhaustive (all)
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border p-2.5 bg-white/70 dark:bg-slate-900/60 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Pipeline Mode
                </div>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={pipelineMode === 'direct' ? 'default' : 'outline'}
                    className="flex-1 h-7 text-xs"
                    onClick={() => setPipelineMode('direct')}
                  >
                    Direct Triples
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={pipelineMode === 'lens' ? 'default' : 'outline'}
                    className="flex-1 h-7 text-xs"
                    onClick={() => setPipelineMode('lens')}
                  >
                    SHACL Lens
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border p-2.5 bg-white/70 dark:bg-slate-900/60 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  A2UI Display Mode
                </div>
                <div className="flex gap-1">
                  {(['auto', 'cards', 'table', 'compact'] as A2uiDisplayMode[]).map((m) => (
                    <Button
                      key={m}
                      type="button"
                      size="sm"
                      variant={displayMode === m ? 'default' : 'outline'}
                      className="flex-1 h-7 text-xs capitalize px-1.5"
                      onClick={() => setDisplayMode(m)}
                    >
                      {m}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            {pipelineMode === 'lens' && (
              <div className="grid sm:grid-cols-2 gap-2 rounded-lg border p-3 bg-slate-50 dark:bg-slate-900">
                <FormField
                  label="SHACL Shape File"
                  labelClassName="text-[11px] font-semibold text-slate-500"
                >
                  <Input
                    value={shapeFile}
                    onChange={(e) => setShapeFile(e.target.value)}
                    className="h-8 font-mono text-xs mt-1"
                  />
                </FormField>
                <FormField
                  label="Target Class URI"
                  labelClassName="text-[11px] font-semibold text-slate-500"
                >
                  <Input
                    value={shapeClass}
                    onChange={(e) => setShapeClass(e.target.value)}
                    className="h-8 font-mono text-xs mt-1"
                  />
                </FormField>
              </div>
            )}

            {/* Follow-Your-Nose Breadcrumbs */}
            {breadcrumbs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs pt-1 border-t">
                <span className="font-semibold text-slate-500 flex items-center gap-1">
                  <GitBranch className="h-3.5 w-3.5" />
                  Trail:
                </span>
                {breadcrumbs.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() => {
                      const next = breadcrumbs.slice(0, -1);
                      const prev = next[next.length - 1];
                      setBreadcrumbs(next);
                      setUriInput(prev.iri);
                      setActiveUrl(prev.iri);
                    }}
                  >
                    ← Back
                  </Button>
                )}
                {breadcrumbs.map((b, i) => (
                  <button
                    key={`${b.iri}-${i}`}
                    type="button"
                    onClick={() => {
                      setBreadcrumbs(breadcrumbs.slice(0, i + 1));
                      setUriInput(b.iri);
                      setActiveUrl(b.iri);
                    }}
                    className={`rounded px-2 py-0.5 border font-mono text-[11px] ${
                      i === breadcrumbs.length - 1
                        ? 'bg-sky-50 border-sky-300 text-sky-800 font-semibold'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                    title={b.iri}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Primary Adaptive A2UI Surface */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <span>2. Adaptive A2UI + UI SDK Surface</span>
                  {isCustomA2ui && (
                    <Badge className="bg-violet-600 text-white text-xs">Custom / AI Active</Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  Rendered live by <code>&lt;a2ui-display&gt;</code> using <code>@a2ui/web_core</code>, <code>@a2ui/lit</code>, and <code>@ui-sdk/web</code> / <code>@ui-sdk/core</code>.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                {isCustomA2ui && (
                  <Button variant="outline" size="sm" onClick={handleResetToAuto} className="gap-1.5">
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset to Auto
                  </Button>
                )}
                <Button
                  variant={showAiPanel ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setShowAiPanel((v) => !v)}
                  className="gap-1.5"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  AI Refine (BYOK Gemini)
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {showAiPanel && (
              <div className="rounded-xl border border-violet-200 bg-violet-50/60 dark:bg-violet-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-violet-950 dark:text-violet-100 flex items-center gap-1.5">
                    <Sparkles className="h-4 w-4 text-violet-600" />
                    Refine A2UI Component Tree with Gemini
                  </div>
                  {aiStatus && (
                    <Badge variant="outline" className="text-xs">
                      {aiStatus.status}: {aiStatus.model}
                    </Badge>
                  )}
                </div>

                <div className="grid sm:grid-cols-3 gap-2">
                  <div className="flex items-center gap-1.5">
                    <Key aria-hidden="true" className="h-4 w-4 text-slate-400 shrink-0" />
                    <FormField label="Gemini API key" srOnlyLabel className="flex-1">
                      <Input
                        type="password"
                        value={geminiKey}
                        onChange={(e) => setGeminiKey(e.target.value)}
                        placeholder="Gemini API key (optional — falls back locally)"
                        className="h-8 text-xs"
                      />
                    </FormField>
                  </div>
                  <FormField label="Gemini model" srOnlyLabel>
                    <select
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      className="h-8 w-full rounded-md border bg-white dark:bg-slate-900 px-2 text-xs"
                    >
                      {DEFAULT_MODEL_CANDIDATES.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleAiRefine}
                    disabled={aiGenerating || !analysis}
                    className="h-8 gap-1.5"
                  >
                    {aiGenerating ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    Generate A2UI Layout
                  </Button>
                </div>

                <FormField label="AI layout refinement prompt" srOnlyLabel>
                  <Input
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Describe how to organize the RDF entities..."
                    className="text-xs bg-white dark:bg-slate-900"
                  />
                </FormField>

                {aiFeedback && (
                  <div className="text-xs text-violet-800 dark:text-violet-200 flex items-center gap-1.5">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    {aiFeedback}
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <Alert variant="destructive" className="border-red-200 bg-red-50 p-3 text-xs text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <AlertDescription className="text-xs text-red-700">{errorMsg}</AlertDescription>
              </Alert>
            )}

            {bundleLoaded ? (
              <a2ui-display
                key={pipelineMode}
                ref={a2uiRef as never}
                mode={displayMode}
                theme="light"
                follow-links
              >
                {pipelineMode === 'lens' ? (
                  <rdf-lens config={lensConfigRdf}>
                    <source-rdf
                      ref={sourceRef as never}
                      url={activeUrl}
                      strategy="wrx"
                      discovery-mode={discoveryMode}
                      cors-proxy={corsProxy}
                    ></source-rdf>
                  </rdf-lens>
                ) : (
                  <source-rdf
                    ref={sourceRef as never}
                    url={activeUrl}
                    strategy="wrx"
                    discovery-mode={discoveryMode}
                    cors-proxy={corsProxy}
                  ></source-rdf>
                )}
              </a2ui-display>
            ) : (
              <div className="p-8 text-center text-sm text-slate-500">
                Loading RDF Web Components bundle...
              </div>
            )}
          </CardContent>
        </Card>

        {/* 5-Tab Inspector Workbench */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">3. Discovery, Provenance &amp; Protocol Workbench</CardTitle>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="discovery" className="w-full">
              <TabsList className="flex flex-wrap h-auto gap-1 justify-start">
                <TabsTrigger value="discovery">Discovery &amp; Signposting</TabsTrigger>
                <TabsTrigger value="provenance">PROV-O Provenance</TabsTrigger>
                <TabsTrigger value="triples">Triples Explorer ({quads.length})</TabsTrigger>
                <TabsTrigger value="a2ui">A2UI Protocol Debugger</TabsTrigger>
                <TabsTrigger value="export">Export &amp; Embed</TabsTrigger>
              </TabsList>

              {/* Tab 1: wrx Trace & Signposting */}
              <TabsContent value="discovery" className="space-y-4 pt-3">
                <div className="grid md:grid-cols-4 gap-3">
                  {[1, 2, 3, 4].map((stageNum) => {
                    const step = discovery?.trace.find((t) => t.stage === stageNum);
                    const found = Boolean(step?.found);
                    return (
                      <div
                        key={stageNum}
                        className={`rounded-lg border p-3 ${
                          found
                            ? 'border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/20'
                            : 'border-slate-200 bg-slate-50/60 dark:bg-slate-900/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-xs font-bold">Stage {stageNum}</span>
                          <Badge variant={found ? 'default' : 'outline'} className="text-[10px]">
                            {found ? `${step?.hits.length ?? 1} hit(s)` : step ? 'No hit' : 'Skipped'}
                          </Badge>
                        </div>
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {step?.label ??
                            [
                              'Direct Content Negotiation',
                              'HTTP Link Headers & Linkset',
                              'FAIR HTML Signposting',
                              'Domain & Sitemap Discovery',
                            ][stageNum - 1]}
                        </div>
                        {step?.standard && (
                          <div className="text-[11px] text-slate-500 mt-1">{step.standard}</div>
                        )}
                        {step?.hits?.map((h, i) => (
                          <div key={i} className="text-[11px] font-mono text-emerald-700 mt-1 break-all">
                            {h.format} · {h.chars} chars
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>

                {/* Link Relations */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Harvested Signposting &amp; Link Relations ({discovery?.linkRelations.length ?? 0})
                  </h4>
                  {discovery && discovery.linkRelations.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-900">
                          <tr>
                            <th className="p-2 text-left">rel</th>
                            <th className="p-2 text-left">href</th>
                            <th className="p-2 text-left">type</th>
                            <th className="p-2 text-left">origin</th>
                          </tr>
                        </thead>
                        <tbody>
                          {discovery.linkRelations.map((rel, i) => (
                            <tr key={i} className="border-t">
                              <td className="p-2 font-mono font-semibold">{rel.rel}</td>
                              <td className="p-2 font-mono">
                                <button
                                  type="button"
                                  className="text-sky-700 underline text-left break-all"
                                  onClick={() => navigateToUri(rel.href, rel.title || rel.rel)}
                                >
                                  {rel.href}
                                </button>
                              </td>
                              <td className="p-2">{rel.type ?? '—'}</td>
                              <td className="p-2">{rel.origin ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      No HTML/HTTP link relations harvested for this resource.
                    </p>
                  )}
                </div>

                {/* Live wrx logs */}
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    wrx Pipeline Logs ({discovery?.logs.length ?? 0})
                  </h4>
                  <pre
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions"
                    aria-label="wrx Pipeline Logs"
                    className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] max-h-48 overflow-y-auto"
                  >
                    {discovery?.logs.length
                      ? discovery.logs
                          .map((l) => `[${l.level.toUpperCase()}] ${l.msg}`)
                          .join('\n')
                      : 'No wrx logs recorded yet.'}
                  </pre>
                </div>
              </TabsContent>

              {/* Tab 2: PROV-O Provenance */}
              <TabsContent value="provenance" className="space-y-4 pt-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">Activities: {provSummary.activities.length}</Badge>
                  <Badge variant="outline">Entities: {provSummary.entities.length}</Badge>
                  <Badge variant="outline">
                    Conceptual URI: {discovery?.conceptualUri ?? activeUrl}
                  </Badge>
                </div>
                {provSummary.activities.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {provSummary.activities.map((act) => (
                      <Badge key={act.id} variant="secondary" className="text-xs">
                        {act.label}
                      </Badge>
                    ))}
                  </div>
                )}
                <div className="grid lg:grid-cols-2 gap-4">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                      PROV-O Turtle
                    </h4>
                    <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] max-h-80 overflow-auto">
                      {discovery?.provenanceTurtle || '# No PROV-O provenance emitted for this run.'}
                    </pre>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                      Structured PROV-O JSON-LD
                    </h4>
                    <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-[11px] max-h-80 overflow-auto">
                      {provSummary.jsonLd}
                    </pre>
                  </div>
                </div>
              </TabsContent>

              {/* Tab 3: Triples Explorer */}
              <TabsContent value="triples" className="space-y-3 pt-3">
                <div className="flex items-center gap-2">
                  <Search aria-hidden="true" className="h-4 w-4 text-slate-400" />
                  <FormField label="Filter triples" srOnlyLabel className="flex-1">
                    <Input
                      value={tripleQuery}
                      onChange={(e) => setTripleQuery(e.target.value)}
                      placeholder="Filter triples by subject, predicate, or object..."
                      className="h-8 text-xs"
                    />
                  </FormField>
                  <Badge variant="outline" className="shrink-0">
                    Showing {filteredQuads.length} / {quads.length}
                  </Badge>
                </div>
                <div className="overflow-x-auto rounded-lg border max-h-96 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0">
                      <tr>
                        <th className="p-2 text-left">Subject</th>
                        <th className="p-2 text-left">Predicate</th>
                        <th className="p-2 text-left">Object</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredQuads.map((q, idx) => (
                        <tr key={idx} className="border-t">
                          <td className="p-2 font-mono">
                            {q.subject.termType === 'NamedNode' ? (
                              <button
                                type="button"
                                className="text-sky-700 underline text-left break-all"
                                onClick={() => navigateToUri(q.subject.value)}
                              >
                                {compactUri(q.subject.value)}
                              </button>
                            ) : (
                              <span>_:{q.subject.value}</span>
                            )}
                          </td>
                          <td className="p-2 font-mono text-slate-600">{compactUri(q.predicate.value)}</td>
                          <td className="p-2 font-mono break-all">
                            {q.object.termType === 'NamedNode' ? (
                              <button
                                type="button"
                                className="text-teal-700 underline text-left"
                                onClick={() => navigateToUri(q.object.value)}
                              >
                                {compactUri(q.object.value)}
                              </button>
                            ) : (
                              <span>
                                &quot;{q.object.value}&quot;
                                {q.object.language ? `@${q.object.language}` : ''}
                                {q.object.datatype ? `^^${compactUri(q.object.datatype)}` : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </TabsContent>

              {/* Tab 4: A2UI Protocol Debugger */}
              <TabsContent value="a2ui" className="space-y-3 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-500">
                    Inspect or edit the live A2UI v1.0 JSON surface messages (validated against the RDF + Basic catalog).
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={handleResetToAuto}>
                      Reset to Auto
                    </Button>
                    <Button size="sm" onClick={handleApplyManualA2ui}>
                      Apply A2UI JSON
                    </Button>
                  </div>
                </div>
                {a2uiJsonError && (
                  <Alert variant="destructive" className="rounded border-red-200 bg-red-50 p-2 text-xs text-red-700">
                    <AlertDescription className="text-xs text-red-700">{a2uiJsonError}</AlertDescription>
                  </Alert>
                )}
                <Textarea
                  value={a2uiJsonText}
                  onChange={(e) => setA2uiJsonText(e.target.value)}
                  className="font-mono text-xs min-h-[320px]"
                />
              </TabsContent>

              {/* Tab 5: Export & Embed */}
              <TabsContent value="export" className="space-y-4 pt-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(standaloneHtmlSnippet, 'html')}
                    className="gap-1.5"
                  >
                    {copiedId === 'html' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    Copy Standalone HTML
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => downloadFile(standaloneHtmlSnippet, 'wrx-a2ui-demo.html', 'text/html')}
                    className="gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download HTML
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(JSON.stringify(a2uiMessages, null, 2), 'a2ui-json')}
                    className="gap-1.5"
                  >
                    {copiedId === 'a2ui-json' ? <Check className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
                    Copy A2UI JSON
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      downloadFile(
                        JSON.stringify(a2uiMessages, null, 2),
                        'rdf-surface.a2ui.json',
                        'application/json',
                      )
                    }
                    className="gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download A2UI JSON
                  </Button>
                </div>
                <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 text-xs overflow-auto max-h-80">
                  {standaloneHtmlSnippet}
                </pre>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
