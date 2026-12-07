import { describe, expect, it } from 'vitest';
import type { SerializedQuad } from '../types';
import { analyzeQuads, analyzeStructuredData } from './rdf-analyzer';
import { synthesizeA2uiFromAnalysis } from './rdf-to-a2ui';
import { validateA2uiMessagesAgainstCatalog } from './catalog-schema';

const SAMPLE_QUADS: SerializedQuad[] = [
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type' },
    object: { termType: 'NamedNode', value: 'http://www.w3.org/ns/dcat#Dataset' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'http://purl.org/dc/terms/title' },
    object: { termType: 'Literal', value: 'Radical Transparency Observatory' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'http://purl.org/dc/terms/issued' },
    object: {
      termType: 'Literal',
      value: '2026-06-15',
      datatype: 'http://www.w3.org/2001/XMLSchema#date',
    },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'https://schema.org/image' },
    object: { termType: 'NamedNode', value: 'https://example.org/cover.svg' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'http://example.org/downloads' },
    object: {
      termType: 'Literal',
      value: '1420',
      datatype: 'http://www.w3.org/2001/XMLSchema#integer',
    },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/dataset/1' },
    predicate: { termType: 'NamedNode', value: 'https://schema.org/author' },
    object: { termType: 'NamedNode', value: 'https://example.org/person/alice' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/person/alice' },
    predicate: { termType: 'NamedNode', value: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type' },
    object: { termType: 'NamedNode', value: 'https://schema.org/Person' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/person/alice' },
    predicate: { termType: 'NamedNode', value: 'https://schema.org/name' },
    object: { termType: 'Literal', value: 'Alice Researcher' },
  },
  {
    subject: { termType: 'NamedNode', value: 'https://example.org/person/alice' },
    predicate: { termType: 'NamedNode', value: 'http://example.org/downloads' },
    object: {
      termType: 'Literal',
      value: '890',
      datatype: 'http://www.w3.org/2001/XMLSchema#integer',
    },
  },
];

describe('rdf-analyzer & rdf-to-a2ui', () => {
  it('detects multi-type entities, images, dates, numerics, and incoming links from quads', () => {
    const analysis = analyzeQuads(SAMPLE_QUADS);
    expect(analysis.entityCount).toBe(2);
    expect(analysis.tripleCount).toBe(SAMPLE_QUADS.length);
    expect(analysis.typeGroups).toHaveLength(2);
    expect(analysis.galleryImages).toHaveLength(1);
    expect(analysis.timelineEvents).toHaveLength(1);
    expect(analysis.numericSeries).toHaveLength(1);
    expect(analysis.numericSeries[0].avg).toBe(1155);

    const alice = analysis.entities.find((e) => e.id === 'https://example.org/person/alice');
    expect(alice?.incomingLinks).toHaveLength(1);
    expect(alice?.incomingLinks[0].subjectLabel).toBe('Radical Transparency Observatory');
  });

  it('synthesizes valid v1.0 A2UI messages verified by @a2ui/web_core MessageProcessor', () => {
    const analysis = analyzeQuads(SAMPLE_QUADS);
    const messages = synthesizeA2uiFromAnalysis(analysis, { mode: 'auto' });

    const validation = validateA2uiMessagesAgainstCatalog(messages);
    expect(validation.errors).toEqual([]);
    expect(validation.valid).toBe(true);

    const updateMsg = messages.find((m) => 'updateComponents' in m);
    expect(updateMsg).toBeDefined();
    if (updateMsg && 'updateComponents' in updateMsg) {
      const types = updateMsg.updateComponents.components.map((c) => c.component);
      expect(types).toContain('Column');
      expect(types).toContain('RdfKpiStrip');
      expect(types).toContain('RdfTypeTabs');
      expect(types).toContain('RdfImageGallery');
      expect(types).toContain('RdfMetricChart');
      expect(types).toContain('RdfTimeline');
      expect(types).toContain('RdfEntityGrid');
      expect(types).toContain('RdfFacetedTable');
      expect(types).toContain('RdfEntityDetail');
    }
  });

  it('supports SHACL-shaped structured data from <rdf-lens>', () => {
    const analysis = analyzeStructuredData(
      [
        { name: 'Book One', year: '2024', citations: 42 },
        { name: 'Book Two', year: '2025', citations: 108 },
      ],
      'http://example.org/Book',
    );
    expect(analysis.sourceKind).toBe('structured');
    expect(analysis.entityCount).toBe(2);
    expect(analysis.timelineEvents).toHaveLength(2);
    expect(analysis.numericSeries).toHaveLength(1);

    const messages = synthesizeA2uiFromAnalysis(analysis, { mode: 'table' });
    const validation = validateA2uiMessagesAgainstCatalog(messages);
    expect(validation.errors).toEqual([]);
    expect(validation.valid).toBe(true);
  });

  it('rejects invalid A2UI payloads cleanly', () => {
    const res = validateA2uiMessagesAgainstCatalog([{ bad: 'payload' }]);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});
