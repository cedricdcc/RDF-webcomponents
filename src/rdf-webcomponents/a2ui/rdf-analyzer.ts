import type { SerializedQuad, SerializedTerm } from '../types';

export interface AnalyzedValue {
  value: string;
  compact: string;
  termType: SerializedTerm['termType'] | 'json';
  isIri: boolean;
  datatype?: string;
  language?: string;
}

export interface AnalyzedProperty {
  predicate: string;
  predicateCompact: string;
  label: string;
  values: AnalyzedValue[];
}

export interface AnalyzedIncomingLink {
  subjectId: string;
  subjectLabel: string;
  predicate: string;
  predicateCompact: string;
  predicateLabel: string;
}

export interface AnalyzedEntity {
  id: string;
  compactId: string;
  isIri: boolean;
  label: string;
  description?: string;
  types: Array<{ uri: string; compact: string; label: string }>;
  imageUrl?: string;
  primaryUrl?: string;
  dates: Array<{ predicate: string; label: string; value: string }>;
  numerics: Record<string, number>;
  properties: AnalyzedProperty[];
  outgoingLinks: Array<{ predicateLabel: string; targetId: string; targetLabel: string }>;
  incomingLinks: AnalyzedIncomingLink[];
}

export interface TypeGroupSummary {
  typeUri: string;
  typeCompact: string;
  label: string;
  count: number;
  entityIds: string[];
}

export interface NumericSeriesSummary {
  predicate: string;
  label: string;
  min: number;
  max: number;
  avg: number;
  points: Array<{ entityId: string; entityLabel: string; value: number }>;
}

export interface TimelineEventSummary {
  entityId: string;
  entityLabel: string;
  predicateLabel: string;
  date: string;
  sortKey: number;
}

export interface GalleryImageSummary {
  entityId: string;
  entityLabel: string;
  imageUrl: string;
  caption: string;
}

export interface RdfGraphAnalysis {
  tripleCount: number;
  entityCount: number;
  entities: AnalyzedEntity[];
  typeGroups: TypeGroupSummary[];
  numericSeries: NumericSeriesSummary[];
  timelineEvents: TimelineEventSummary[];
  galleryImages: GalleryImageSummary[];
  allPredicates: Array<{ predicate: string; compact: string; label: string; count: number }>;
  sourceKind: 'quads' | 'structured';
}

const PREFIX_MAP: Array<[string, string]> = [
  ['http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'rdf:'],
  ['http://www.w3.org/2000/01/rdf-schema#', 'rdfs:'],
  ['http://www.w3.org/2001/XMLSchema#', 'xsd:'],
  ['http://www.w3.org/2002/07/owl#', 'owl:'],
  ['https://schema.org/', 'schema:'],
  ['http://schema.org/', 'schema:'],
  ['http://xmlns.com/foaf/0.1/', 'foaf:'],
  ['http://purl.org/dc/terms/', 'dcterms:'],
  ['http://purl.org/dc/elements/1.1/', 'dc:'],
  ['http://www.w3.org/ns/dcat#', 'dcat:'],
  ['http://www.w3.org/2004/02/skos/core#', 'skos:'],
  ['http://www.w3.org/ns/prov#', 'prov:'],
  ['http://www.w3.org/ns/shacl#', 'sh:'],
  ['http://example.org/', 'ex:'],
  ['https://example.org/', 'ex:'],
  ['http://dbpedia.org/ontology/', 'dbo:'],
  ['http://dbpedia.org/resource/', 'dbr:'],
  ['http://www.wikidata.org/entity/', 'wd:'],
  ['http://www.wikidata.org/prop/direct/', 'wdt:'],
];

const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

const LABEL_PREDICATES = [
  'https://schema.org/name',
  'http://schema.org/name',
  'http://xmlns.com/foaf/0.1/name',
  'http://purl.org/dc/terms/title',
  'http://purl.org/dc/elements/1.1/title',
  'http://www.w3.org/2000/01/rdf-schema#label',
  'http://www.w3.org/2004/02/skos/core#prefLabel',
  'http://example.org/name',
  'http://example.org/title',
];

const DESCRIPTION_PREDICATES = [
  'https://schema.org/description',
  'http://schema.org/description',
  'http://purl.org/dc/terms/description',
  'http://purl.org/dc/elements/1.1/description',
  'http://www.w3.org/2000/01/rdf-schema#comment',
  'http://www.w3.org/2004/02/skos/core#definition',
  'http://example.org/description',
];

const IMAGE_PREDICATES = new Set([
  'https://schema.org/image',
  'http://schema.org/image',
  'https://schema.org/thumbnailUrl',
  'http://schema.org/thumbnailUrl',
  'https://schema.org/logo',
  'http://schema.org/logo',
  'http://xmlns.com/foaf/0.1/img',
  'http://xmlns.com/foaf/0.1/depiction',
  'http://example.org/image',
  'http://example.org/avatar',
]);

const URL_PREDICATES = new Set([
  'https://schema.org/url',
  'http://schema.org/url',
  'http://xmlns.com/foaf/0.1/homepage',
  'http://www.w3.org/ns/dcat#landingPage',
  'http://www.w3.org/ns/dcat#accessURL',
  'http://www.w3.org/ns/dcat#downloadURL',
  'http://example.org/url',
]);

const NUMERIC_DATATYPES = new Set([
  'http://www.w3.org/2001/XMLSchema#integer',
  'http://www.w3.org/2001/XMLSchema#int',
  'http://www.w3.org/2001/XMLSchema#long',
  'http://www.w3.org/2001/XMLSchema#decimal',
  'http://www.w3.org/2001/XMLSchema#double',
  'http://www.w3.org/2001/XMLSchema#float',
  'http://www.w3.org/2001/XMLSchema#nonNegativeInteger',
  'http://www.w3.org/2001/XMLSchema#positiveInteger',
]);

const DATE_DATATYPES = new Set([
  'http://www.w3.org/2001/XMLSchema#date',
  'http://www.w3.org/2001/XMLSchema#dateTime',
  'http://www.w3.org/2001/XMLSchema#gYear',
  'http://www.w3.org/2001/XMLSchema#gYearMonth',
]);

export function compactUri(uri: string): string {
  if (!uri) return '';
  for (const [prefix, alias] of PREFIX_MAP) {
    if (uri.startsWith(prefix)) {
      return `${alias}${uri.slice(prefix.length)}`;
    }
  }
  return uri;
}

export function extractLocalLabel(uriOrName: string): string {
  if (!uriOrName) return '';
  const hashIdx = uriOrName.lastIndexOf('#');
  const slashIdx = uriOrName.lastIndexOf('/');
  const colonIdx = uriOrName.lastIndexOf(':');
  const idx = Math.max(hashIdx, slashIdx);
  let raw = idx >= 0 && idx < uriOrName.length - 1 ? uriOrName.slice(idx + 1) : uriOrName;
  if (idx < 0 && colonIdx >= 0 && colonIdx < uriOrName.length - 1) {
    raw = uriOrName.slice(colonIdx + 1);
  }
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (m) => m.toUpperCase())
    .trim() || uriOrName;
}

function isLikelyImageUrl(value: string): boolean {
  if (value.startsWith('data:image/')) return true;
  return /\.(png|jpe?g|gif|webp|svg|avif)(\?.*)?$/i.test(value);
}

function parseNumericValue(term: SerializedTerm): number | null {
  if (term.termType !== 'Literal') return null;
  if (term.datatype && NUMERIC_DATATYPES.has(term.datatype)) {
    const n = Number(term.value);
    return Number.isFinite(n) ? n : null;
  }
  if (/^-?\d+(\.\d+)?$/.test(term.value.trim())) {
    const n = Number(term.value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseDateSortKey(predicate: string, term: SerializedTerm): number | null {
  if (term.termType !== 'Literal') return null;
  const val = term.value.trim();
  const hasDateType = Boolean(term.datatype && DATE_DATATYPES.has(term.datatype));
  const predLower = predicate.toLowerCase();
  const hasDatePred =
    predLower.includes('date') ||
    predLower.includes('issued') ||
    predLower.includes('created') ||
    predLower.includes('modified') ||
    predLower.includes('founded') ||
    predLower.includes('year');

  if (!hasDateType && !hasDatePred) {
    return null;
  }

  if (/^\d{4}$/.test(val)) {
    return Date.UTC(Number(val), 0, 1);
  }
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : null;
}

export function analyzeQuads(quads: SerializedQuad[]): RdfGraphAnalysis {
  const subjectQuads = new Map<string, SerializedQuad[]>();
  const predicateCounts = new Map<string, number>();

  for (const q of quads) {
    const subjId = q.subject.value;
    const list = subjectQuads.get(subjId);
    if (list) {
      list.push(q);
    } else {
      subjectQuads.set(subjId, [q]);
    }
    if (q.predicate.value !== RDF_TYPE) {
      predicateCounts.set(q.predicate.value, (predicateCounts.get(q.predicate.value) ?? 0) + 1);
    }
  }

  const entitiesMap = new Map<string, AnalyzedEntity>();

  for (const [subjId, sQuads] of subjectQuads.entries()) {
    const firstSubject = sQuads[0].subject;
    const isIri = firstSubject.termType === 'NamedNode';

    const types: AnalyzedEntity['types'] = [];
    const seenTypes = new Set<string>();
    const propMap = new Map<string, AnalyzedProperty>();
    const dates: AnalyzedEntity['dates'] = [];
    const numerics: Record<string, number> = {};
    const outgoingLinks: AnalyzedEntity['outgoingLinks'] = [];
    let imageUrl: string | undefined;
    let primaryUrl: string | undefined;

    for (const q of sQuads) {
      const pred = q.predicate.value;
      if (pred === RDF_TYPE) {
        const typeUri = q.object.value;
        if (!seenTypes.has(typeUri)) {
          seenTypes.add(typeUri);
          types.push({
            uri: typeUri,
            compact: compactUri(typeUri),
            label: extractLocalLabel(typeUri),
          });
        }
        continue;
      }

      const predCompact = compactUri(pred);
      const predLabel = extractLocalLabel(predCompact);
      const val: AnalyzedValue = {
        value: q.object.value,
        compact: q.object.termType === 'NamedNode' ? compactUri(q.object.value) : q.object.value,
        termType: q.object.termType,
        isIri: q.object.termType === 'NamedNode',
        datatype: q.object.datatype ? compactUri(q.object.datatype) : undefined,
        language: q.object.language,
      };

      const existingProp = propMap.get(pred);
      if (existingProp) {
        existingProp.values.push(val);
      } else {
        propMap.set(pred, {
          predicate: pred,
          predicateCompact: predCompact,
          label: predLabel,
          values: [val],
        });
      }

      if (!imageUrl && (IMAGE_PREDICATES.has(pred) || (val.isIri && isLikelyImageUrl(val.value)))) {
        imageUrl = val.value;
      }

      if (!primaryUrl && URL_PREDICATES.has(pred) && val.isIri) {
        primaryUrl = val.value;
      }

      const numVal = parseNumericValue(q.object);
      if (numVal !== null && !pred.toLowerCase().includes('year') && !pred.toLowerCase().includes('isbn')) {
        numerics[pred] = numVal;
      }

      const dateSort = parseDateSortKey(pred, q.object);
      if (dateSort !== null) {
        dates.push({
          predicate: pred,
          label: predLabel,
          value: q.object.value,
        });
      }

      if (q.object.termType === 'NamedNode' && !IMAGE_PREDICATES.has(pred)) {
        outgoingLinks.push({
          predicateLabel: predLabel,
          targetId: q.object.value,
          targetLabel: extractLocalLabel(compactUri(q.object.value)),
        });
      }
    }

    // Resolve best entity label
    let label = '';
    for (const candidate of LABEL_PREDICATES) {
      const found = propMap.get(candidate);
      if (found?.values[0]?.value) {
        label = found.values[0].value;
        break;
      }
    }
    if (!label) {
      for (const prop of propMap.values()) {
        const lower = prop.predicate.toLowerCase();
        if ((lower.endsWith('name') || lower.endsWith('title') || lower.endsWith('label')) && prop.values[0]) {
          label = prop.values[0].value;
          break;
        }
      }
    }
    if (!label) {
      label = isIri ? extractLocalLabel(compactUri(subjId)) : `Blank Node (${subjId})`;
    }

    let description: string | undefined;
    for (const candidate of DESCRIPTION_PREDICATES) {
      const found = propMap.get(candidate);
      if (found?.values[0]?.value) {
        description = found.values[0].value;
        break;
      }
    }

    const entity: AnalyzedEntity = {
      id: subjId,
      compactId: isIri ? compactUri(subjId) : `_:${subjId}`,
      isIri,
      label,
      description,
      types,
      imageUrl,
      primaryUrl,
      dates,
      numerics,
      properties: Array.from(propMap.values()),
      outgoingLinks,
      incomingLinks: [],
    };
    entitiesMap.set(subjId, entity);
  }

  // Enrich outgoing link labels and populate incomingLinks when target is in graph
  for (const source of entitiesMap.values()) {
    for (const link of source.outgoingLinks) {
      const target = entitiesMap.get(link.targetId);
      if (target) {
        link.targetLabel = target.label;
        target.incomingLinks.push({
          subjectId: source.id,
          subjectLabel: source.label,
          predicate: link.predicateLabel,
          predicateCompact: link.predicateLabel,
          predicateLabel: link.predicateLabel,
        });
      }
    }
  }

  const entities = Array.from(entitiesMap.values());
  return finalizeAnalysis(entities, quads.length, predicateCounts, 'quads');
}

export function analyzeStructuredData(data: unknown, classHint?: string): RdfGraphAnalysis {
  const items: Record<string, unknown>[] = Array.isArray(data)
    ? data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : data && typeof data === 'object'
      ? [data as Record<string, unknown>]
      : [];

  const predicateCounts = new Map<string, number>();
  const defaultTypeUri = classHint?.trim() || 'http://example.org/ExtractedItem';
  const defaultTypeCompact = compactUri(defaultTypeUri);
  const defaultTypeLabel = extractLocalLabel(defaultTypeCompact);

  const entities: AnalyzedEntity[] = items.map((item, index) => {
    const id =
      typeof item['@id'] === 'string'
        ? item['@id']
        : typeof item.id === 'string'
          ? item.id
          : `urn:lens-item:${index + 1}`;
    const isIri = /^https?:\/\/|^urn:/i.test(id) && !id.startsWith('urn:lens-item:');
    const properties: AnalyzedProperty[] = [];
    const dates: AnalyzedEntity['dates'] = [];
    const numerics: Record<string, number> = {};
    const outgoingLinks: AnalyzedEntity['outgoingLinks'] = [];
    let imageUrl: string | undefined;
    let primaryUrl: string | undefined;
    let label = '';
    let description: string | undefined;

    for (const [key, rawVal] of Object.entries(item)) {
      if (key === '@id' || key === '@type' || rawVal === undefined || rawVal === null) continue;
      const arr = Array.isArray(rawVal) ? rawVal : [rawVal];
      const predLabel = extractLocalLabel(key);
      predicateCounts.set(key, (predicateCounts.get(key) ?? 0) + arr.length);

      const values: AnalyzedValue[] = arr.map((v) => {
        const str = typeof v === 'object' ? JSON.stringify(v) : String(v);
        const valIsIri = typeof v === 'string' && /^https?:\/\//i.test(v);
        if (typeof v === 'number' && Number.isFinite(v) && !key.toLowerCase().includes('year')) {
          numerics[key] = v;
        } else if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) && !key.toLowerCase().includes('year')) {
          const parsed = Number(v.trim());
          if (Number.isFinite(parsed)) numerics[key] = parsed;
        }
        if (
          typeof v === 'string' &&
          (key.toLowerCase().includes('date') || key.toLowerCase().includes('year') || key.toLowerCase().includes('founded'))
        ) {
          dates.push({ predicate: key, label: predLabel, value: v });
        }
        if (!imageUrl && typeof v === 'string' && (key.toLowerCase().includes('image') || isLikelyImageUrl(v))) {
          imageUrl = v;
        }
        if (!primaryUrl && valIsIri && key.toLowerCase().includes('url')) {
          primaryUrl = v;
        }
        if (valIsIri) {
          outgoingLinks.push({ predicateLabel: predLabel, targetId: str, targetLabel: extractLocalLabel(str) });
        }
        return {
          value: str,
          compact: valIsIri ? compactUri(str) : str,
          termType: valIsIri ? 'NamedNode' : 'json',
          isIri: valIsIri,
        };
      });

      if (!label && ['name', 'title', 'label'].includes(key.toLowerCase()) && values[0]) {
        label = values[0].value;
      }
      if (!description && ['description', 'summary', 'comment'].includes(key.toLowerCase()) && values[0]) {
        description = values[0].value;
      }

      properties.push({
        predicate: key,
        predicateCompact: key,
        label: predLabel,
        values,
      });
    }

    if (!label) {
      label = properties[0]?.values[0]?.value || `Item ${index + 1}`;
    }

    return {
      id,
      compactId: compactUri(id),
      isIri,
      label,
      description,
      types: [{ uri: defaultTypeUri, compact: defaultTypeCompact, label: defaultTypeLabel }],
      imageUrl,
      primaryUrl,
      dates,
      numerics,
      properties,
      outgoingLinks,
      incomingLinks: [],
    };
  });

  const totalProps = entities.reduce((acc, e) => acc + e.properties.length, 0);
  return finalizeAnalysis(entities, totalProps, predicateCounts, 'structured');
}

function finalizeAnalysis(
  entities: AnalyzedEntity[],
  tripleCount: number,
  predicateCounts: Map<string, number>,
  sourceKind: 'quads' | 'structured',
): RdfGraphAnalysis {
  // Type groups
  const typeMap = new Map<string, TypeGroupSummary>();
  for (const entity of entities) {
    const entityTypes =
      entity.types.length > 0
        ? entity.types
        : [{ uri: 'urn:untyped', compact: 'Untyped', label: 'Untyped Resource' }];
    for (const t of entityTypes) {
      const existing = typeMap.get(t.uri);
      if (existing) {
        existing.count += 1;
        existing.entityIds.push(entity.id);
      } else {
        typeMap.set(t.uri, {
          typeUri: t.uri,
          typeCompact: t.compact,
          label: t.label,
          count: 1,
          entityIds: [entity.id],
        });
      }
    }
  }
  const typeGroups = Array.from(typeMap.values()).sort((a, b) => b.count - a.count);

  // Numeric series
  const numericMap = new Map<string, Array<{ entityId: string; entityLabel: string; value: number }>>();
  for (const entity of entities) {
    for (const [pred, num] of Object.entries(entity.numerics)) {
      const arr = numericMap.get(pred);
      if (arr) {
        arr.push({ entityId: entity.id, entityLabel: entity.label, value: num });
      } else {
        numericMap.set(pred, [{ entityId: entity.id, entityLabel: entity.label, value: num }]);
      }
    }
  }

  const numericSeries: NumericSeriesSummary[] = [];
  for (const [predicate, points] of numericMap.entries()) {
    if (points.length === 0) continue;
    const nums = points.map((p) => p.value);
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const avg = Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
    numericSeries.push({
      predicate,
      label: extractLocalLabel(compactUri(predicate)),
      min,
      max,
      avg,
      points,
    });
  }

  // Timeline events
  const timelineEvents: TimelineEventSummary[] = [];
  for (const entity of entities) {
    for (const d of entity.dates) {
      const sortKey = /^\d{4}$/.test(d.value.trim())
        ? Date.UTC(Number(d.value.trim()), 0, 1)
        : Date.parse(d.value);
      if (Number.isFinite(sortKey)) {
        timelineEvents.push({
          entityId: entity.id,
          entityLabel: entity.label,
          predicateLabel: d.label,
          date: d.value,
          sortKey,
        });
      }
    }
  }
  timelineEvents.sort((a, b) => a.sortKey - b.sortKey);

  // Gallery images
  const seenImages = new Set<string>();
  const galleryImages: GalleryImageSummary[] = [];
  for (const entity of entities) {
    if (entity.imageUrl && !seenImages.has(entity.imageUrl)) {
      seenImages.add(entity.imageUrl);
      galleryImages.push({
        entityId: entity.id,
        entityLabel: entity.label,
        imageUrl: entity.imageUrl,
        caption: entity.description || entity.label,
      });
    }
  }

  const allPredicates = Array.from(predicateCounts.entries())
    .map(([predicate, count]) => {
      const compact = compactUri(predicate);
      return { predicate, compact, label: extractLocalLabel(compact), count };
    })
    .sort((a, b) => b.count - a.count);

  return {
    tripleCount,
    entityCount: entities.length,
    entities,
    typeGroups,
    numericSeries,
    timelineEvents,
    galleryImages,
    allPredicates,
    sourceKind,
  };
}
