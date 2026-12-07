import type { A2uiDisplayMode } from '../types';
import type { RdfGraphAnalysis } from './rdf-analyzer';

export const RDF_A2UI_CATALOG_ID = 'https://cedricdcc.github.io/RDF-webcomponents/a2ui/rdf-catalog/v1.json';

export type A2uiV1Message =
  | {
      version: '1.0';
      createSurface: {
        surfaceId: string;
        catalogId: string;
        sendDataModel?: boolean;
      };
    }
  | {
      version: '1.0';
      updateComponents: {
        surfaceId: string;
        components: Array<Record<string, unknown>>;
      };
    }
  | {
      version: '1.0';
      updateDataModel: {
        surfaceId: string;
        path?: string;
        value: unknown;
      };
    }
  | {
      version: '1.0';
      deleteSurface: {
        surfaceId: string;
      };
    };

export interface SynthesizeA2uiOptions {
  mode?: A2uiDisplayMode;
  surfaceId?: string;
  maxItems?: number;
  title?: string;
}

export function synthesizeA2uiFromAnalysis(
  analysis: RdfGraphAnalysis,
  options?: SynthesizeA2uiOptions,
): A2uiV1Message[] {
  const surfaceId = options?.surfaceId ?? 'rdf-a2ui-surface';
  const mode: A2uiDisplayMode = options?.mode ?? 'auto';
  const maxItems = options?.maxItems ?? 50;

  const entities = analysis.entities.slice(0, maxItems);
  const rootChildren: string[] = [];
  const components: Array<Record<string, unknown>> = [];

  // 1. Header text (standard @a2ui/web_core Text component)
  const headingText =
    options?.title ??
    `Semantic Surface — ${analysis.entityCount} ${analysis.entityCount === 1 ? 'entity' : 'entities'} (${analysis.tripleCount} ${analysis.sourceKind === 'structured' ? 'fields' : 'triples'})`;

  components.push({
    id: 'header_title',
    component: 'Text',
    text: headingText,
    variant: 'body',
  });
  rootChildren.push('header_title');

  // 2. KPI Strip (always shown unless compact with 0 entities)
  const kpis: Array<{ label: string; value: string; hint?: string }> = [
    { label: 'Entities', value: String(analysis.entityCount) },
    {
      label: analysis.sourceKind === 'structured' ? 'Properties' : 'Triples',
      value: String(analysis.tripleCount),
    },
    { label: 'RDF Types', value: String(analysis.typeGroups.length) },
  ];

  if (analysis.numericSeries.length > 0) {
    const primarySeries = analysis.numericSeries[0];
    kpis.push({
      label: `Avg ${primarySeries.label}`,
      value: String(primarySeries.avg),
      hint: `range ${primarySeries.min}–${primarySeries.max}`,
    });
  } else if (analysis.timelineEvents.length > 0) {
    kpis.push({
      label: 'Timeline Events',
      value: String(analysis.timelineEvents.length),
    });
  }

  if (mode !== 'compact') {
    components.push({
      id: 'kpi_strip',
      component: 'RdfKpiStrip',
      items: kpis,
    });
    rootChildren.push('kpi_strip');
  }

  // 3. Type Filter Tabs when >= 2 RDF types exist
  if (analysis.typeGroups.length >= 2) {
    components.push({
      id: 'type_tabs',
      component: 'RdfTypeTabs',
      selectedType: { path: '/ui/selectedType' },
      searchQuery: { path: '/ui/searchQuery' },
      types: analysis.typeGroups.map((t) => ({
        uri: t.typeUri,
        compact: t.typeCompact,
        label: t.label,
        count: t.count,
      })),
      action: {
        event: {
          name: 'selectType',
        },
      },
    });
    rootChildren.push('type_tabs');
  }

  // 4. Data-Aware Visuals in 'auto' mode
  if (mode === 'auto') {
    if (analysis.galleryImages.length > 0) {
      components.push({
        id: 'image_gallery',
        component: 'RdfImageGallery',
        title: 'Media & Depictions',
        images: analysis.galleryImages.slice(0, 12),
      });
      rootChildren.push('image_gallery');
    }

    if (analysis.numericSeries.length > 0) {
      components.push({
        id: 'metric_chart',
        component: 'RdfMetricChart',
        title: 'Numeric Metrics',
        series: analysis.numericSeries.slice(0, 4),
      });
      rootChildren.push('metric_chart');
    }

    if (analysis.timelineEvents.length > 0) {
      components.push({
        id: 'timeline_strip',
        component: 'RdfTimeline',
        title: 'Temporal Events',
        events: analysis.timelineEvents.slice(0, 16),
      });
      rootChildren.push('timeline_strip');
    }
  }

  // 5. Entity Cards Grid
  if (mode === 'auto' || mode === 'cards' || mode === 'compact') {
    components.push({
      id: 'entity_grid',
      component: 'RdfEntityGrid',
      compact: mode === 'compact',
      selectedType: { path: '/ui/selectedType' },
      searchQuery: { path: '/ui/searchQuery' },
      entitiesPath: '/rdf/entities',
    });
    rootChildren.push('entity_grid');
  }

  // 6. Faceted Collection Table when >= 2 entities (in auto or table mode)
  if (mode === 'table' || (mode === 'auto' && entities.length >= 2)) {
    components.push({
      id: 'faceted_table',
      component: 'RdfFacetedTable',
      title: 'Faceted Properties Table',
      selectedType: { path: '/ui/selectedType' },
      searchQuery: { path: '/ui/searchQuery' },
      entitiesPath: '/rdf/entities',
      predicates: analysis.allPredicates.slice(0, 8).map((p) => p.label),
    });
    rootChildren.push('faceted_table');
  }

  // 7. Interactive Detail Inspector (powered by UI SDK popover/drawer state)
  components.push({
    id: 'entity_detail',
    component: 'RdfEntityDetail',
    inspectedEntityId: { path: '/ui/inspectedEntityId' },
    entitiesPath: '/rdf/entities',
  });
  rootChildren.push('entity_detail');

  // Root Column layout (standard @a2ui/web_core Column component)
  components.unshift({
    id: 'root',
    component: 'Column',
    children: rootChildren,
    align: 'stretch',
  });

  const dataModelPayload = {
    ui: {
      selectedType: 'ALL',
      searchQuery: '',
      inspectedEntityId: '',
    },
    rdf: {
      tripleCount: analysis.tripleCount,
      entityCount: analysis.entityCount,
      types: analysis.typeGroups,
      entities,
    },
  };

  return [
    {
      version: '1.0',
      createSurface: {
        surfaceId,
        catalogId: RDF_A2UI_CATALOG_ID,
        sendDataModel: true,
      },
    },
    {
      version: '1.0',
      updateDataModel: {
        surfaceId,
        path: '/',
        value: dataModelPayload,
      },
    },
    {
      version: '1.0',
      updateComponents: {
        surfaceId,
        components,
      },
    },
  ];
}

export function summarizeAnalysisForLlm(analysis: RdfGraphAnalysis): Record<string, unknown> {
  return {
    tripleCount: analysis.tripleCount,
    entityCount: analysis.entityCount,
    types: analysis.typeGroups.map((t) => ({
      uri: t.typeUri,
      label: t.label,
      count: t.count,
    })),
    predicates: analysis.allPredicates.slice(0, 20),
    hasImages: analysis.galleryImages.length > 0,
    imageCount: analysis.galleryImages.length,
    hasTimeline: analysis.timelineEvents.length > 0,
    timelineCount: analysis.timelineEvents.length,
    numericSeries: analysis.numericSeries.map((s) => ({
      label: s.label,
      min: s.min,
      max: s.max,
      avg: s.avg,
      pointCount: s.points.length,
    })),
    sampleEntities: analysis.entities.slice(0, 8).map((e) => ({
      id: e.id,
      label: e.label,
      types: e.types.map((t) => t.label),
      properties: e.properties.slice(0, 8).map((p) => ({
        label: p.label,
        values: p.values.slice(0, 3).map((v) => v.value),
      })),
    })),
  };
}
