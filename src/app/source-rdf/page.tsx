'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useLiveAnnouncer } from '@/components/a11y/live-announcer';
import Script from 'next/script';
import Link from 'next/link';
import { ArrowLeft, Database, Copy, Check, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DataSourceStrategy, WrxDiscoveryMetadata, WrxDiscoveryMode } from '@/rdf-webcomponents/types';

const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() ?? '';
const basePath = rawBasePath
  ? rawBasePath.startsWith('/')
    ? rawBasePath
    : `/${rawBasePath}`
  : '';

const withBasePath = (path: string) => `${basePath}${path}`;
const WEB_COMPONENTS_VERSION = '20260506-new';

type DemoSourceRdfElement = HTMLElement & {
  url?: string;
  strategy?: DataSourceStrategy;
  discoveryMode?: WrxDiscoveryMode;
  corsProxy?: string;
  quads?: unknown[];
  quadCount?: number;
  discovery?: WrxDiscoveryMetadata | null;
  reload?: () => Promise<void>;
};

interface AttributeDoc {
  name: string;
  type: string;
  required: boolean;
  default?: string;
  description: string;
}

const formats = [
  { name: 'Turtle', ext: '.ttl', mime: 'text/turtle' },
  { name: 'N-Triples', ext: '.nt', mime: 'application/n-triples' },
  { name: 'N-Quads', ext: '.nq', mime: 'application/n-quads' },
  { name: 'RDF/XML', ext: '.rdf', mime: 'application/rdf+xml' },
  { name: 'JSON-LD', ext: '.jsonld', mime: 'application/ld+json' },
  { name: 'SPARQL', ext: '-', mime: 'application/sparql-results+json' },
];

const strategies = [
  { name: 'wrx', description: 'Cascading Web Resource Exchange discovery (Content Negotiation → HTTP Link headers / Signposting → HTML meta & embedded JSON-LD/RDFa/script RDF → Linksets) with PROV-O trace' },
  { name: 'file', description: 'Load static RDF files from URLs (falls back to wrx discovery when non-RDF HTML or Signposting is returned)' },
  { name: 'sparql', description: 'Run SPARQL DESCRIBE/CONSTRUCT query strategies' },
  { name: 'cbd', description: 'Extract Concise Bounded Description' },
];

const attributes: AttributeDoc[] = [
  { name: 'url', type: 'string', required: false, description: 'Optional data URL override (takes precedence over srdf:url in config).' },
  { name: 'config', type: 'string', required: false, description: 'Inline RDF config in source-rdf vocabulary (Turtle, JSON-LD, RDF/XML, N-Triples, N-Quads).' },
  { name: 'strategy', type: "'file' | 'wrx' | 'sparql' | 'cbd'", required: false, default: 'file', description: 'Data fetching strategy override.' },
  { name: 'discovery-mode', type: "'first' | 'all'", required: false, default: 'first', description: 'wrx discovery mode: stop at first stage hit (first) or aggregate all stages (all).' },
  { name: 'cors-proxy', type: 'string', required: false, description: 'Optional CORS proxy URL prefix for cross-origin wrx discovery.' },
  { name: 'timeout', type: 'number', required: false, description: 'Request timeout in milliseconds.' },
];

const configProperties = [
  { name: 'srdf:url', type: 'IRI or string', required: true, description: 'Source URL or SPARQL endpoint URL.' },
  { name: 'srdf:format', type: 'string', required: false, description: 'RDF format hint: turtle, json-ld, rdf-xml, n-triples, n-quads.' },
  { name: 'srdf:strategy', type: 'string', required: false, description: 'Strategy: file, wrx, sparql, cbd. Defaults to file.' },
  { name: 'srdf:discoveryMode', type: 'string', required: false, description: 'wrx discovery mode: first or all. Defaults to first.' },
  { name: 'srdf:corsProxy', type: 'string', required: false, description: 'Optional CORS proxy URL prefix used by wrx.' },
  { name: 'srdf:timeout', type: 'integer', required: false, description: 'Network request timeout in milliseconds.' },
  { name: 'srdf:subject', type: 'IRI or string', required: false, description: 'Subject selector (required by cbd, optional for sparql).' },
  { name: 'srdf:subjectQuery', type: 'string', required: false, description: 'SPARQL DESCRIBE/CONSTRUCT query returning triples.' },
  { name: 'srdf:subjectClass', type: 'IRI or string', required: false, description: 'Class selector for sparql strategy.' },
  { name: 'srdf:depth', type: 'integer', required: false, description: 'CBD depth. Default: 2.' },
  { name: 'srdf:cache', type: 'string', required: false, description: 'Cache strategy: none, memory, localStorage, indexedDB.' },
  { name: 'srdf:cacheTtl', type: 'integer', required: false, description: 'Cache TTL in seconds.' },
  { name: 'srdf:shared', type: 'boolean', required: false, description: 'Whether to use shared cache.' },
  { name: 'srdf:headers', type: 'string', required: false, description: 'JSON object string for HTTP headers.' },
];

const events = [
  { name: 'triplestore-ready', detail: '{ quadCount, url, fromCache, duration, discovery? }', description: 'Data loaded successfully (includes wrx discovery trace, linkRelations, and provenanceTurtle when wrx runs)' },
  { name: 'triplestore-error', detail: '{ message, phase, error }', description: 'Error loading data' },
  { name: 'triplestore-loading', detail: '{ phase }', description: 'Loading started' },
];

const examples = {
  wrx: `<!-- Discover RDF from a FAIR Signposting or HTML page using wrx -->
<source-rdf
  url="/demo/wrx-signposting.html"
  strategy="wrx"
  discovery-mode="all"
></source-rdf>

<!-- Or via RDF Config -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://example.org/resource> ;
  srdf:strategy "wrx" ;
  srdf:discoveryMode "all" ;
  srdf:corsProxy "https://corsproxy.io/?" .'></source-rdf>`,

  static: `<!-- Load a static Turtle file with inline RDF config -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://example.org/data.ttl> ;
  srdf:format "turtle" ;
  srdf:cache "indexedDB" ;
  srdf:shared true .'></source-rdf>`,

  sparql: `<!-- Query SPARQL endpoint for all instances of a class -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://dbpedia.org/sparql> ;
  srdf:strategy "sparql" ;
  srdf:subjectClass <http://dbpedia.org/ontology/Person> ;
  srdf:cache "memory" ;
  srdf:cacheTtl 300 .'></source-rdf>`,

  cbd: `<!-- Extract CBD for a specific subject -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://dbpedia.org/sparql> ;
  srdf:strategy "cbd" ;
  srdf:subject <http://dbpedia.org/resource/Albert_Einstein> ;
  srdf:depth 3 .'></source-rdf>`,

  query: `<!-- Use custom SPARQL CONSTRUCT query returning triples -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://query.wikidata.org/sparql> ;
  srdf:strategy "sparql" ;
  srdf:subjectQuery "CONSTRUCT { ?s ?p ?o } WHERE { ?s wdt:P31 wd:Q5 . ?s ?p ?o } LIMIT 50" .'></source-rdf>`,

  config: `<!-- Config from inline script instead of config attribute -->
<source-rdf>
  <script type="text/turtle">
    @prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
    [] a srdf:SourceRdfConfig ;
      srdf:url <https://example.org/data.ttl> ;
      srdf:strategy "file" .
  </script>
</source-rdf>`,

  headers: `<!-- Use RDF config headers for authenticated requests -->
<source-rdf config='@prefix srdf: <https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#> .
[] a srdf:SourceRdfConfig ;
  srdf:url <https://protected.example.org/data.ttl> ;
  srdf:headers "{\\"Authorization\\":\\"Bearer token123\\"}" .'></source-rdf>`,
};

export default function SourceRdfDocs() {
  const [copied, setCopied] = useState<string | null>(null);
  const [bundleLoaded, setBundleLoaded] = useState(false);
  const [bundleError, setBundleError] = useState(false);
  const [demoUri, setDemoUri] = useState(withBasePath('/demo/wrx-signposting.html'));
  const [demoStrategy, setDemoStrategy] = useState<'wrx' | 'file'>('wrx');
  const [demoDiscoveryMode, setDemoDiscoveryMode] = useState<WrxDiscoveryMode>('all');
  const [demoCorsProxy, setDemoCorsProxy] = useState('');
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [demoQuadCount, setDemoQuadCount] = useState(0);
  const [demoQuads, setDemoQuads] = useState<unknown[]>([]);
  const [demoDiscovery, setDemoDiscovery] = useState<WrxDiscoveryMetadata | null>(null);
  const [demoHasRun, setDemoHasRun] = useState(false);
  const sourceDemoRef = useRef<DemoSourceRdfElement | null>(null);
  const { announcePolite, announceAssertive } = useLiveAnnouncer();

  const demoPresets = [
    { label: 'FAIR Signposting HTML', uri: withBasePath('/demo/wrx-signposting.html'), strategy: 'wrx' as const },
    { label: 'Research Dataset Turtle', uri: withBasePath('/demo/research-dataset.ttl'), strategy: 'wrx' as const },
    { label: 'People Turtle', uri: withBasePath('/demo/people.ttl'), strategy: 'file' as const },
  ];

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopied(id);
    announcePolite(`Copied ${id} example to clipboard.`);
    setTimeout(() => setCopied(null), 2000);
  };

  useEffect(() => {
    if (!bundleLoaded || !sourceDemoRef.current) {
      return;
    }

    const adapter = sourceDemoRef.current;

    const onLoading = () => {
      setDemoLoading(true);
      setDemoError(null);
    };

    const onReady = (event: Event) => {
      const detail = (event as CustomEvent<{ quadCount?: number; discovery?: WrxDiscoveryMetadata }>).detail;
      setDemoLoading(false);
      setDemoError(null);
      setDemoHasRun(true);
      setDemoQuadCount(detail?.quadCount ?? adapter.quadCount ?? adapter.quads?.length ?? 0);
      setDemoQuads(adapter.quads ?? []);
      setDemoDiscovery(detail?.discovery ?? adapter.discovery ?? null);
    };

    const onError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail;
      const message = detail.message ?? 'Unable to load RDF data from this URI.';
      setDemoLoading(false);
      setDemoError(message);
      setDemoQuadCount(0);
      setDemoQuads([]);
      setDemoDiscovery(null);
      setDemoHasRun(true);
      announceAssertive(`Source RDF error: ${message}`);
    };

    adapter.addEventListener('triplestore-loading', onLoading);
    adapter.addEventListener('triplestore-ready', onReady);
    adapter.addEventListener('triplestore-error', onError);

    return () => {
      adapter.removeEventListener('triplestore-loading', onLoading);
      adapter.removeEventListener('triplestore-ready', onReady);
      adapter.removeEventListener('triplestore-error', onError);
    };
  }, [bundleLoaded, announceAssertive]);

  const runDemo = async (overrideUri?: string, overrideStrategy?: 'wrx' | 'file') => {
    const trimmed = (overrideUri ?? demoUri).trim();
    const strategyToUse = overrideStrategy ?? demoStrategy;
    if (!trimmed || !sourceDemoRef.current) {
      return;
    }

    setDemoLoading(true);
    setDemoError(null);
    setDemoQuadCount(0);
    setDemoQuads([]);
    setDemoDiscovery(null);
    setDemoHasRun(false);

    const adapter = sourceDemoRef.current;
    const sameConfig =
      adapter.url === trimmed &&
      (adapter.strategy ?? 'file') === strategyToUse &&
      (adapter.discoveryMode ?? 'first') === demoDiscoveryMode &&
      (adapter.corsProxy ?? '') === demoCorsProxy.trim();

    if (sameConfig) {
      if (typeof adapter.reload === 'function') {
        await adapter.reload();
      }
      return;
    }

    adapter.setAttribute('strategy', strategyToUse);
    adapter.setAttribute('discovery-mode', demoDiscoveryMode);
    if (demoCorsProxy.trim()) {
      adapter.setAttribute('cors-proxy', demoCorsProxy.trim());
    } else {
      adapter.removeAttribute('cors-proxy');
    }
    adapter.setAttribute('url', trimmed);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-slate-100 dark:from-slate-950 dark:to-slate-900">
      <Script
        type="module"
        src={withBasePath(`/rdf-webcomponents.js?v=${WEB_COMPONENTS_VERSION}`)}
        strategy="afterInteractive"
        onLoad={() => setBundleLoaded(true)}
        onError={() => {
          setBundleError(true);
          announceAssertive('Failed to load rdf-webcomponents.js bundle.');
        }}
      />
      <header className="border-b bg-white/80 dark:bg-slate-900/80 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto px-4 py-4">
          <div className="flex items-center gap-4">
            <Link href="/">
              <Button variant="ghost" size="sm">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
            </Link>
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center">
                <Database className="h-6 w-6 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  &lt;source-rdf&gt;
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  RDF Data Fetching Component
                </p>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="grid lg:grid-cols-4 gap-8">
          {/* Sidebar */}
          <div className="lg:col-span-1">
            <Card className="sticky top-24">
              <CardHeader>
                <CardTitle className="text-sm">On this page</CardTitle>
              </CardHeader>
              <CardContent className="text-sm space-y-2">
                <a href="#overview" className="block text-blue-600 hover:underline">Overview</a>
                <a href="#formats" className="block text-slate-600 hover:text-slate-900">Supported Formats</a>
                <a href="#strategies" className="block text-slate-600 hover:text-slate-900">Data Strategies</a>
                <a href="#attributes" className="block text-slate-600 hover:text-slate-900">Attributes</a>
                <a href="#events" className="block text-slate-600 hover:text-slate-900">Events</a>
                <a href="#demo" className="block text-slate-600 hover:text-slate-900">URI Demo</a>
                <a href="#examples" className="block text-slate-600 hover:text-slate-900">Examples</a>
                <a href="#api" className="block text-slate-600 hover:text-slate-900">JavaScript API</a>
              </CardContent>
            </Card>
          </div>

          {/* Content */}
          <div className="lg:col-span-3 space-y-8">
            {/* Overview */}
            <Card id="overview">
              <CardHeader>
                <CardTitle>Overview</CardTitle>
                <CardDescription>
                  The source-rdf component fetches and parses RDF data from various sources
                </CardDescription>
              </CardHeader>
              <CardContent className="prose dark:prose-invert max-w-none">
                <p>
                  <code>&lt;source-rdf&gt;</code> is the foundation of the RDF Web Components stack. 
                  It handles fetching RDF data from URLs or SPARQL endpoints and parsing it into a 
                  triplestore that can be consumed by child components. The public element API is intentionally small:
                  only <code>url</code> and <code>config</code> attributes are supported, while strategy-specific options
                  live inside RDF config.
                </p>
                <h3 className="text-lg font-semibold mt-6">Key Features</h3>
                <ul className="list-disc list-inside space-y-1">
                  <li>Auto-detection of RDF formats</li>
                  <li>Multiple caching strategies</li>
                  <li>SPARQL endpoint integration</li>
                  <li>CBD (Concise Bounded Description) extraction</li>
                  <li>Shared global cache for cross-component reuse</li>
                </ul>
              </CardContent>
            </Card>

            {/* Supported Formats */}
            <Card id="formats">
              <CardHeader>
                <CardTitle>Supported Formats</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid sm:grid-cols-2 gap-4">
                  {formats.map(format => (
                    <div key={format.name} className="flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800 rounded-lg">
                      <div>
                        <span className="font-medium">{format.name}</span>
                        <span className="text-sm text-slate-500 ml-2">{format.ext}</span>
                      </div>
                      <code className="text-xs bg-slate-200 dark:bg-slate-700 px-2 py-1 rounded">
                        {format.mime}
                      </code>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Strategies */}
            <Card id="strategies">
              <CardHeader>
                <CardTitle>Data Strategies</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {strategies.map(strategy => (
                    <div key={strategy.name} className="p-4 border rounded-lg">
                      <code className="text-blue-600 font-mono">{strategy.name}</code>
                      <p className="text-slate-600 dark:text-slate-400 mt-1">{strategy.description}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Attributes */}
            <Card id="attributes">
              <CardHeader>
                <CardTitle>Attributes</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-2 font-medium">Attribute</th>
                        <th className="text-left py-2 font-medium">Type</th>
                        <th className="text-left py-2 font-medium">Default</th>
                        <th className="text-left py-2 font-medium">Description</th>
                      </tr>
                    </thead>
                    <tbody>
                      {attributes.map(attr => (
                        <tr key={attr.name} className="border-b">
                          <td className="py-2">
                            <code className="text-blue-600">{attr.name}</code>
                            {attr.required && <span className="text-red-500 ml-1">*</span>}
                          </td>
                          <td className="py-2 text-slate-600">{attr.type}</td>
                          <td className="py-2 text-slate-500">{attr.default || '-'}</td>
                          <td className="py-2 text-slate-600">{attr.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-6 overflow-x-auto">
                  <h4 className="mb-2 font-medium">RDF Config Properties</h4>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-2 font-medium">Property</th>
                        <th className="text-left py-2 font-medium">Type</th>
                        <th className="text-left py-2 font-medium">Required</th>
                        <th className="text-left py-2 font-medium">Description</th>
                      </tr>
                    </thead>
                    <tbody>
                      {configProperties.map(prop => (
                        <tr key={prop.name} className="border-b">
                          <td className="py-2"><code className="text-blue-600">{prop.name}</code></td>
                          <td className="py-2 text-slate-600">{prop.type}</td>
                          <td className="py-2 text-slate-500">{prop.required ? 'yes' : 'no'}</td>
                          <td className="py-2 text-slate-600">{prop.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            {/* Events */}
            <Card id="events">
              <CardHeader>
                <CardTitle>Events</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {events.map(event => (
                    <div key={event.name} className="p-4 border rounded-lg">
                      <code className="text-green-600 font-mono">{event.name}</code>
                      <p className="text-slate-600 dark:text-slate-400 mt-1">{event.description}</p>
                      <pre className="text-xs bg-slate-100 dark:bg-slate-800 p-2 rounded mt-2 overflow-x-auto">
                        {event.detail}
                      </pre>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card id="demo">
              <CardHeader>
                <CardTitle>Try It With Your Own URI</CardTitle>
                <CardDescription>
                  Enter an RDF or Signposting URI and inspect quads plus the cascading <code>wrx</code> discovery trace from <code>&lt;source-rdf&gt;</code>.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <source-rdf ref={sourceDemoRef} hidden></source-rdf>

                <div className="flex flex-wrap gap-2">
                  {demoPresets.map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!bundleLoaded || bundleError || demoLoading}
                      onClick={() => {
                        setDemoUri(preset.uri);
                        setDemoStrategy(preset.strategy);
                        void runDemo(preset.uri, preset.strategy);
                      }}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>

                <div className="flex flex-col gap-3 sm:flex-row">
                  <Input
                    value={demoUri}
                    onChange={(event) => setDemoUri(event.target.value)}
                    placeholder="https://example.org/resource or /demo/wrx-signposting.html"
                    aria-label="RDF URI"
                  />
                  <Button
                    onClick={() => void runDemo()}
                    disabled={!bundleLoaded || bundleError || demoLoading || !demoUri.trim()}
                  >
                    {demoLoading ? 'Loading...' : 'Discover & Load'}
                  </Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Strategy
                    </label>
                    <select
                      value={demoStrategy}
                      onChange={(event) => setDemoStrategy(event.target.value as 'wrx' | 'file')}
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="wrx">wrx (Cascading Discovery)</option>
                      <option value="file">file (Static + wrx fallback)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      wrx Discovery Mode
                    </label>
                    <select
                      value={demoDiscoveryMode}
                      onChange={(event) => setDemoDiscoveryMode(event.target.value as WrxDiscoveryMode)}
                      className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="all">all (aggregate all stages)</option>
                      <option value="first">first (stop at first hit)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      CORS Proxy (optional)
                    </label>
                    <Input
                      value={demoCorsProxy}
                      onChange={(event) => setDemoCorsProxy(event.target.value)}
                      placeholder="https://corsproxy.io/?"
                      aria-label="CORS Proxy URL"
                    />
                  </div>
                </div>

                {bundleError ? (
                  <Alert variant="destructive" className="py-2">
                    <AlertDescription className="text-sm">
                      Failed to load <code>rdf-webcomponents.js</code>. Rebuild it and refresh this page.
                    </AlertDescription>
                  </Alert>
                ) : !bundleLoaded ? (
                  <p className="text-sm text-slate-500">Loading web component bundle...</p>
                ) : null}

                {demoError && (
                  <Alert variant="destructive" className="border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    <AlertDescription className="text-sm text-red-700">{demoError}</AlertDescription>
                  </Alert>
                )}

                {!demoError && !demoLoading && demoHasRun && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                      <span>
                        Loaded <span className="font-semibold text-slate-900 dark:text-white">{demoQuadCount}</span> quads
                      </span>
                      {demoDiscovery && (
                        <>
                          <Badge variant="outline">
                            stage: {demoDiscovery.matchedStage || 'direct'}
                          </Badge>
                          <Badge variant="outline">
                            mode: {demoDiscovery.mode}
                          </Badge>
                          <Badge variant="outline">
                            links: {demoDiscovery.linkRelations.length}
                          </Badge>
                        </>
                      )}
                    </div>

                    <Tabs defaultValue="quads">
                      <TabsList className="flex-wrap">
                        <TabsTrigger value="quads">Quads ({demoQuads.length})</TabsTrigger>
                        <TabsTrigger value="cascade">wrx Cascade &amp; Links</TabsTrigger>
                        <TabsTrigger value="provenance">PROV-O Provenance</TabsTrigger>
                      </TabsList>

                      <TabsContent value="quads">
                        {demoQuads.length > 0 ? (
                          <ScrollArea className="h-[280px] rounded-lg border bg-slate-950 p-4">
                            <pre className="text-xs text-slate-100 whitespace-pre-wrap break-all">
                              {JSON.stringify(demoQuads, null, 2)}
                            </pre>
                          </ScrollArea>
                        ) : (
                          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                            Request succeeded but no quads were returned.
                          </div>
                        )}
                      </TabsContent>

                      <TabsContent value="cascade">
                        {demoDiscovery ? (
                          <div className="space-y-3">
                            <div className="space-y-2">
                              {demoDiscovery.trace.map((step, index) => (
                                <div
                                  key={`${step.stage}-${step.source}-${index}`}
                                  className="rounded-md border bg-slate-50 p-3 text-xs dark:bg-slate-900"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold">
                                      Stage {step.stage}: {step.label}
                                    </span>
                                    <Badge variant={step.found ? 'default' : 'secondary'}>
                                      {step.found ? `${step.hits.length} hit(s)` : 'no hit'}
                                    </Badge>
                                  </div>
                                  {step.hits.length > 0 && (
                                    <ul className="mt-2 space-y-1 text-slate-600 dark:text-slate-400">
                                      {step.hits.map((hit, hitIdx) => (
                                        <li key={hitIdx} className="break-all">
                                          <code>[{hit.format}]</code> {hit.url} ({hit.chars} chars)
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              ))}
                            </div>

                            {demoDiscovery.linkRelations.length > 0 && (
                              <div className="rounded-md border p-3 text-xs">
                                <p className="mb-2 font-semibold">Discovered Link Relations</p>
                                <ul className="space-y-1 text-slate-600 dark:text-slate-400">
                                  {demoDiscovery.linkRelations.map((link, idx) => (
                                    <li key={idx} className="break-all">
                                      <Badge variant="outline" className="mr-2">{link.rel}</Badge>
                                      {link.href}
                                      {link.type ? ` (${link.type})` : ''}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                            No wrx trace metadata recorded for this request.
                          </div>
                        )}
                      </TabsContent>

                      <TabsContent value="provenance">
                        {demoDiscovery?.provenanceTurtle ? (
                          <ScrollArea className="h-[280px] rounded-lg border bg-slate-950 p-4">
                            <pre className="text-xs text-slate-100 whitespace-pre-wrap break-all">
                              {demoDiscovery.provenanceTurtle}
                            </pre>
                          </ScrollArea>
                        ) : (
                          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                            No PROV-O provenance Turtle was emitted for this request.
                          </div>
                        )}
                      </TabsContent>
                    </Tabs>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Examples */}
            <Card id="examples">
              <CardHeader>
                <CardTitle>Examples</CardTitle>
              </CardHeader>
              <CardContent>
                <Tabs defaultValue="wrx">
                  <TabsList className="mb-4 flex-wrap">
                    <TabsTrigger value="wrx">wrx Discovery</TabsTrigger>
                    <TabsTrigger value="static">Static File</TabsTrigger>
                    <TabsTrigger value="sparql">SPARQL</TabsTrigger>
                    <TabsTrigger value="cbd">CBD</TabsTrigger>
                    <TabsTrigger value="query">Custom Query</TabsTrigger>
                    <TabsTrigger value="config">RDF Config</TabsTrigger>
                    <TabsTrigger value="headers">Headers</TabsTrigger>
                  </TabsList>

                  {Object.entries(examples).map(([key, code]) => (
                    <TabsContent key={key} value={key}>
                      <div className="relative">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="absolute top-2 right-2"
                          onClick={() => copyToClipboard(code, key)}
                        >
                          {copied === key ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        </Button>
                        <pre className="text-sm bg-slate-900 text-slate-100 p-4 rounded-lg overflow-x-auto">
                          {code}
                        </pre>
                      </div>
                    </TabsContent>
                  ))}
                </Tabs>
              </CardContent>
            </Card>

            {/* JavaScript API */}
            <Card id="api">
              <CardHeader>
                <CardTitle>JavaScript API</CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[300px]">
                  <pre className="text-sm bg-slate-900 text-slate-100 p-4 rounded-lg">
{`// Get component reference
const adapter = document.querySelector('source-rdf');

// Access properties
console.log(adapter.quads);         // SerializedQuad[]
console.log(adapter.quadCount);     // number
console.log(adapter.loading);       // boolean
console.log(adapter.error);         // string | null
console.log(adapter.cacheKey);      // string
console.log(adapter.discovery);     // WrxDiscoveryMetadata | null
console.log(adapter.trace);         // WrxTraceStep[]
console.log(adapter.linkRelations); // WrxLinkRelation[]
console.log(adapter.provenance);    // string (PROV-O Turtle)

// Methods
await adapter.reload();          // Reload data from URL
await adapter.refresh();         // Clear cache and reload

// Listen for events
adapter.addEventListener('triplestore-ready', (e) => {
  console.log('Loaded', e.detail.quadCount, 'quads');
  console.log('From cache:', e.detail.fromCache);
  console.log('Duration:', e.detail.duration, 'ms');
  console.log('wrx trace:', e.detail.discovery?.trace);
});

adapter.addEventListener('triplestore-error', (e) => {
  console.error('Error:', e.detail.message);
  console.error('Phase:', e.detail.phase);
});`}
                  </pre>
                </ScrollArea>
              </CardContent>
            </Card>

            {/* Navigation */}
            <div className="flex justify-between">
              <Link href="/">
                <Button variant="outline">
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Back to Overview
                </Button>
              </Link>
              <Link href="/lens">
                <Button>
                  Next: rdf-lens
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
