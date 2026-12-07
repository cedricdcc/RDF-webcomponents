import {
  Catalog,
  MessageProcessor,
  type ActionListener,
  type ComponentApi,
} from '@a2ui/web_core';
import type { WebComponentImplementation } from '@a2ui/web_core/universal';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import { RDF_A2UI_CATALOG_ID } from './rdf-to-a2ui';
import { RDF_CUSTOM_CATALOG_JSON } from './catalog-schema';
import {
  RdfEntityDetailElement,
  RdfEntityGridElement,
  RdfFacetedTableElement,
  RdfImageGalleryElement,
  RdfKpiStripElement,
  RdfMetricChartElement,
  RdfTimelineElement,
  RdfTypeTabsElement,
} from './ui-sdk-components';

const ELEMENT_BY_COMPONENT: Record<string, { tagName: string }> = {
  RdfKpiStrip: RdfKpiStripElement,
  RdfTypeTabs: RdfTypeTabsElement,
  RdfImageGallery: RdfImageGalleryElement,
  RdfMetricChart: RdfMetricChartElement,
  RdfTimeline: RdfTimelineElement,
  RdfEntityGrid: RdfEntityGridElement,
  RdfFacetedTable: RdfFacetedTableElement,
  RdfEntityDetail: RdfEntityDetailElement,
};

function toWebComponentImpl(
  element: { tagName: string },
  api: ComponentApi,
): WebComponentImplementation {
  return {
    ...(api as unknown as Record<string, unknown>),
    name: api.name,
    schema: api.schema,
    allowedParents: api.allowedParents,
    allowedChildren: api.allowedChildren,
    metadata: api.metadata,
    tagName: element.tagName,
    element: element as never,
  } as unknown as WebComponentImplementation;
}

let cachedCatalog: Catalog<WebComponentImplementation> | null = null;

export function getRdfA2uiCatalog(): Catalog<WebComponentImplementation> {
  if (cachedCatalog) {
    return cachedCatalog;
  }

  const parsedCustom = Catalog.fromJson(
    RDF_CUSTOM_CATALOG_JSON,
    '1.0',
    RDF_A2UI_CATALOG_ID,
  );

  const customImplementations: WebComponentImplementation[] = [];
  for (const [name, api] of parsedCustom.components.entries()) {
    const elementClass = ELEMENT_BY_COMPONENT[name];
    if (elementClass) {
      customImplementations.push(toWebComponentImpl(elementClass, api));
    }
  }

  const basicNames = Array.from(basicCatalog.components.keys());
  cachedCatalog = basicCatalog.derive({
    catalogId: RDF_A2UI_CATALOG_ID,
    components: [...basicNames, ...(customImplementations as never[])],
    instructions:
      'Use Column, Row, Text, Card, Button from basic catalog alongside RdfKpiStrip, RdfTypeTabs, RdfImageGallery, RdfMetricChart, RdfTimeline, RdfEntityGrid, RdfFacetedTable, and RdfEntityDetail.',
  }) as unknown as Catalog<WebComponentImplementation>;

  return cachedCatalog;
}

export function createRdfA2uiProcessor(
  onAction?: ActionListener,
): MessageProcessor<WebComponentImplementation> {
  const catalog = getRdfA2uiCatalog();
  return new MessageProcessor([catalog], onAction);
}
