import { Catalog, MessageProcessor, type ComponentApi } from '@a2ui/web_core';
import { basicCatalog } from '@a2ui/web_core/catalogs/basic/v1';
import { RDF_A2UI_CATALOG_ID } from './rdf-to-a2ui';

export const RDF_CUSTOM_CATALOG_JSON = {
  protocolVersion: '1.0',
  catalogId: RDF_A2UI_CATALOG_ID,
  title: 'RDF Web Components A2UI Catalog',
  components: {
    RdfKpiStrip: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              value: { type: 'string' },
              hint: { type: 'string' },
            },
            required: ['label', 'value'],
          },
        },
      },
      required: ['items'],
    },
    RdfTypeTabs: {
      type: 'object',
      properties: {
        selectedType: { $ref: 'common_types.json#/$defs/DynamicString' },
        searchQuery: { $ref: 'common_types.json#/$defs/DynamicString' },
        types: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              uri: { type: 'string' },
              compact: { type: 'string' },
              label: { type: 'string' },
              count: { type: 'number' },
            },
            required: ['uri', 'label', 'count'],
          },
        },
        action: { type: 'object' },
      },
      required: ['types'],
    },
    RdfImageGallery: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        images: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              entityId: { type: 'string' },
              entityLabel: { type: 'string' },
              imageUrl: { type: 'string' },
              caption: { type: 'string' },
            },
            required: ['entityId', 'entityLabel', 'imageUrl'],
          },
        },
      },
      required: ['images'],
    },
    RdfMetricChart: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        series: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              predicate: { type: 'string' },
              label: { type: 'string' },
              min: { type: 'number' },
              max: { type: 'number' },
              avg: { type: 'number' },
              points: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    entityId: { type: 'string' },
                    entityLabel: { type: 'string' },
                    value: { type: 'number' },
                  },
                },
              },
            },
            required: ['label', 'points'],
          },
        },
      },
      required: ['series'],
    },
    RdfTimeline: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        events: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              entityId: { type: 'string' },
              entityLabel: { type: 'string' },
              predicateLabel: { type: 'string' },
              date: { type: 'string' },
              sortKey: { type: 'number' },
            },
            required: ['entityId', 'entityLabel', 'date'],
          },
        },
      },
      required: ['events'],
    },
    RdfEntityGrid: {
      type: 'object',
      properties: {
        compact: { type: 'boolean' },
        selectedType: { $ref: 'common_types.json#/$defs/DynamicString' },
        searchQuery: { $ref: 'common_types.json#/$defs/DynamicString' },
        entitiesPath: { type: 'string' },
      },
    },
    RdfFacetedTable: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        selectedType: { $ref: 'common_types.json#/$defs/DynamicString' },
        searchQuery: { $ref: 'common_types.json#/$defs/DynamicString' },
        entitiesPath: { type: 'string' },
        predicates: {
          type: 'array',
          items: { type: 'string' },
        },
      },
    },
    RdfEntityDetail: {
      type: 'object',
      properties: {
        inspectedEntityId: { $ref: 'common_types.json#/$defs/DynamicString' },
        entitiesPath: { type: 'string' },
      },
    },
  },
};

let cachedSchemaCatalog: Catalog<ComponentApi> | null = null;

export function getRdfA2uiSchemaCatalog(): Catalog<ComponentApi> {
  if (cachedSchemaCatalog) {
    return cachedSchemaCatalog;
  }

  const parsedCustom = Catalog.fromJson(
    RDF_CUSTOM_CATALOG_JSON,
    '1.0',
    RDF_A2UI_CATALOG_ID,
  );

  const basicNames = Array.from(basicCatalog.components.keys());
  const customApis = Array.from(parsedCustom.components.values());
  cachedSchemaCatalog = basicCatalog.derive({
    catalogId: RDF_A2UI_CATALOG_ID,
    components: [...basicNames, ...(customApis as never[])],
    instructions:
      'Use Column, Row, Text, Card, Button from basic catalog alongside RdfKpiStrip, RdfTypeTabs, RdfImageGallery, RdfMetricChart, RdfTimeline, RdfEntityGrid, RdfFacetedTable, and RdfEntityDetail.',
  }) as unknown as Catalog<ComponentApi>;

  return cachedSchemaCatalog;
}

export function validateA2uiMessagesAgainstCatalog(messages: unknown): {
  valid: boolean;
  errors: string[];
} {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { valid: false, errors: ['A2UI payload must be a non-empty JSON array of messages.'] };
  }

  const catalog = getRdfA2uiSchemaCatalog();
  const processor = new MessageProcessor([catalog]);
  try {
    const errs = processor.processMessagesWithErrors(messages);
    if (errs.length > 0) {
      return {
        valid: false,
        errors: errs.map((e) => JSON.stringify(e)),
      };
    }
    if (processor.getSurfaces().size === 0) {
      return {
        valid: false,
        errors: ['No A2UI surface was created (missing createSurface message).'],
      };
    }
    return { valid: true, errors: [] };
  } catch (err) {
    return {
      valid: false,
      errors: [err instanceof Error ? err.message : String(err)],
    };
  } finally {
    processor.dispose();
  }
}
