import { DataFactory, Writer } from 'n3';
import type { Literal, NamedNode, Quad_Object } from '@rdfjs/types';

export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const XSD_NS = 'http://www.w3.org/2001/XMLSchema#';
export const SHACL_NS = 'http://www.w3.org/ns/shacl#';
export const EXAMPLE_NS = 'http://example.org/';

export const SOURCE_RDF_NS = 'https://cedricdcc.github.io/RDF-webcomponents/ns/source-rdf.ttl#';
export const RDF_LENS_NS = 'https://cedricdcc.github.io/RDF-webcomponents/ns/rdf-lens.ttl#';
export const LENS_DISPLAY_NS = 'https://cedricdcc.github.io/RDF-webcomponents/ns/lens-display.ttl#';
export const A2UI_DISPLAY_NS = 'https://cedricdcc.github.io/RDF-webcomponents/ns/a2ui-display.ttl#';

/**
 * Characters forbidden inside W3C Turtle 1.1 IRIREF (`<...>`):
 * ASCII control characters and space (U+0000..U+0020) plus `< > " { } | ^ ` \`.
 */
const FORBIDDEN_IRI_CHARS = /[\u0000-\u0020<>"{}|^`\\]/;
const DEFAULT_IRI_SCHEME = /^(https?|urn|blob):/i;

export type SourceRdfConfigInput = {
  url?: string;
  format?: string;
  strategy?: string;
  subject?: string;
  subjectQuery?: string;
  subjectClass?: string;
  depth?: number;
  cache?: string;
  cacheTtl?: number;
  shared?: boolean;
  headers?: Record<string, string>;
  discoveryMode?: string;
  corsProxy?: string;
  timeout?: number;
};

export type RdfLensConfigInput = {
  shapeFile?: string;
  shapeClass?: string;
  shapes?: string;
  strict?: boolean;
  multiple?: boolean;
  subject?: string;
};

export type LensDisplayConfigInput = {
  theme?: string;
  class?: string;
};

export type A2uiDisplayConfigInput = {
  mode?: string;
  theme?: string;
  followLinks?: boolean;
  class?: string;
  maxItems?: number;
};

export type ShaclPropertyInput = {
  name: string;
  path: string;
  observedType?: string;
  minCount?: number;
  maxCount?: number;
};

export type ShaclNodeShapeInput = {
  primaryClass: string;
  targetClasses: string[];
  properties: ShaclPropertyInput[];
};

/**
 * Validates that a string is a syntactically legal W3C Turtle IRIREF value.
 */
export function isValidTurtleIri(value: string): boolean {
  return value.length > 0 && !FORBIDDEN_IRI_CHARS.test(value);
}

/**
 * Asserts that `value` is a valid Turtle IRI, throwing a descriptive error otherwise.
 */
export function assertValidTurtleIri(value: string): string {
  if (!isValidTurtleIri(value)) {
    throw new Error(
      `Invalid Turtle IRI: contains forbidden IRIREF characters or is empty (${JSON.stringify(value)})`,
    );
  }
  return value;
}

/**
 * Creates an RDF/JS NamedNode after validating the IRI against W3C Turtle IRIREF rules.
 */
export function safeNamedNode(iri: string): NamedNode {
  return DataFactory.namedNode(assertValidTurtleIri(iri));
}

/**
 * Converts a string value into a validated NamedNode if it has an allowed IRI scheme
 * and passes W3C Turtle IRIREF validation; otherwise safely falls back to a string Literal.
 */
export function iriOrLiteral(
  value: string,
  options?: { schemes?: RegExp },
): NamedNode | Literal {
  const schemes = options?.schemes ?? DEFAULT_IRI_SCHEME;
  if (schemes.test(value) && isValidTurtleIri(value)) {
    return DataFactory.namedNode(value);
  }
  return DataFactory.literal(value);
}

export function booleanLiteral(value: boolean): Literal {
  return DataFactory.literal(
    value ? 'true' : 'false',
    DataFactory.namedNode(`${XSD_NS}boolean`),
  );
}

export function numberLiteral(value: number): Literal {
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric literal for Turtle serialization: ${String(value)}`);
  }
  const datatype = Number.isInteger(value) ? `${XSD_NS}integer` : `${XSD_NS}double`;
  return DataFactory.literal(String(value), DataFactory.namedNode(datatype));
}

/**
 * Serializes quads written via `N3.Writer` synchronously into a Turtle string.
 */
export function serializeTurtle(
  prefixes: Record<string, string>,
  write: (writer: Writer, df: typeof DataFactory) => void,
): string {
  const writer = new Writer({ prefixes });
  write(writer, DataFactory);

  let serialized = '';
  let writeError: Error | null = null;
  writer.end((error, result) => {
    if (error) {
      writeError = error;
      return;
    }
    serialized = result;
  });

  if (writeError) {
    throw writeError;
  }

  return serialized.trim();
}

export function serializeSourceRdfConfig(config: SourceRdfConfigInput): string {
  const entries: Array<[string, Quad_Object]> = [];

  if (config.url) entries.push(['url', iriOrLiteral(config.url)]);
  if (config.format) entries.push(['format', DataFactory.literal(config.format)]);
  if (config.strategy) entries.push(['strategy', DataFactory.literal(config.strategy)]);
  if (config.subject) entries.push(['subject', iriOrLiteral(config.subject)]);
  if (config.subjectQuery) entries.push(['subjectQuery', DataFactory.literal(config.subjectQuery)]);
  if (config.subjectClass) entries.push(['subjectClass', iriOrLiteral(config.subjectClass)]);
  if (typeof config.depth === 'number' && Number.isFinite(config.depth)) {
    entries.push(['depth', numberLiteral(config.depth)]);
  }
  if (config.cache) entries.push(['cache', DataFactory.literal(config.cache)]);
  if (typeof config.cacheTtl === 'number' && Number.isFinite(config.cacheTtl)) {
    entries.push(['cacheTtl', numberLiteral(config.cacheTtl)]);
  }
  if (typeof config.shared === 'boolean') entries.push(['shared', booleanLiteral(config.shared)]);
  if (config.headers) entries.push(['headers', DataFactory.literal(JSON.stringify(config.headers))]);
  if (config.discoveryMode) entries.push(['discoveryMode', DataFactory.literal(config.discoveryMode)]);
  if (config.corsProxy) entries.push(['corsProxy', DataFactory.literal(config.corsProxy)]);
  if (typeof config.timeout === 'number' && Number.isFinite(config.timeout)) {
    entries.push(['timeout', numberLiteral(config.timeout)]);
  }

  if (entries.length === 0) {
    return '';
  }

  return serializeTurtle({ srdf: SOURCE_RDF_NS }, (writer, df) => {
    const subject = df.blankNode();
    writer.addQuad(subject, df.namedNode(RDF_TYPE), df.namedNode(`${SOURCE_RDF_NS}SourceRdfConfig`));
    for (const [key, object] of entries) {
      writer.addQuad(subject, df.namedNode(`${SOURCE_RDF_NS}${key}`), object);
    }
  });
}

export function serializeRdfLensConfig(config: RdfLensConfigInput): string {
  const entries: Array<[string, Quad_Object]> = [];

  if (config.shapeFile) entries.push(['shapeFile', iriOrLiteral(config.shapeFile)]);
  if (config.shapeClass) entries.push(['shapeClass', iriOrLiteral(config.shapeClass)]);
  if (config.shapes) entries.push(['shapes', DataFactory.literal(config.shapes)]);
  if (typeof config.strict === 'boolean') entries.push(['strict', booleanLiteral(config.strict)]);
  if (typeof config.multiple === 'boolean') entries.push(['multiple', booleanLiteral(config.multiple)]);
  if (config.subject) entries.push(['subject', iriOrLiteral(config.subject)]);

  if (entries.length === 0) {
    return '';
  }

  return serializeTurtle({ lrdf: RDF_LENS_NS }, (writer, df) => {
    const subject = df.blankNode();
    writer.addQuad(subject, df.namedNode(RDF_TYPE), df.namedNode(`${RDF_LENS_NS}RdfLensConfig`));
    for (const [key, object] of entries) {
      writer.addQuad(subject, df.namedNode(`${RDF_LENS_NS}${key}`), object);
    }
  });
}

export function serializeLensDisplayConfig(config: LensDisplayConfigInput): string {
  const entries: Array<[string, Quad_Object]> = [];

  if (config.theme) entries.push(['theme', DataFactory.literal(config.theme)]);
  if (config.class) entries.push(['class', DataFactory.literal(config.class)]);

  if (entries.length === 0) {
    return '';
  }

  return serializeTurtle({ drdf: LENS_DISPLAY_NS }, (writer, df) => {
    const subject = df.blankNode();
    writer.addQuad(subject, df.namedNode(RDF_TYPE), df.namedNode(`${LENS_DISPLAY_NS}LensDisplayConfig`));
    for (const [key, object] of entries) {
      writer.addQuad(subject, df.namedNode(`${LENS_DISPLAY_NS}${key}`), object);
    }
  });
}

export function serializeA2uiDisplayConfig(config: A2uiDisplayConfigInput): string {
  const entries: Array<[string, Quad_Object]> = [];

  if (config.mode) entries.push(['mode', DataFactory.literal(config.mode)]);
  if (config.theme) entries.push(['theme', DataFactory.literal(config.theme)]);
  if (typeof config.followLinks === 'boolean') {
    entries.push(['followLinks', booleanLiteral(config.followLinks)]);
  }
  if (config.class) entries.push(['class', DataFactory.literal(config.class)]);
  if (typeof config.maxItems === 'number' && Number.isFinite(config.maxItems)) {
    entries.push(['maxItems', numberLiteral(config.maxItems)]);
  }

  if (entries.length === 0) {
    return '';
  }

  return serializeTurtle({ ardf: A2UI_DISPLAY_NS }, (writer, df) => {
    const subject = df.blankNode();
    writer.addQuad(subject, df.namedNode(RDF_TYPE), df.namedNode(`${A2UI_DISPLAY_NS}A2uiDisplayConfig`));
    for (const [key, object] of entries) {
      writer.addQuad(subject, df.namedNode(`${A2UI_DISPLAY_NS}${key}`), object);
    }
  });
}

const SHACL_PREFIXES: Record<string, string> = {
  sh: SHACL_NS,
  ex: EXAMPLE_NS,
  xsd: XSD_NS,
};

function expandShaclTerm(value: string): NamedNode | Literal {
  const trimmed = value.trim();
  const prefixMatch = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(trimmed);
  if (prefixMatch) {
    const [, prefix, local] = prefixMatch;
    const ns = SHACL_PREFIXES[prefix];
    if (ns) {
      const expanded = `${ns}${local}`;
      if (isValidTurtleIri(expanded)) {
        return DataFactory.namedNode(expanded);
      }
    }
  }
  return iriOrLiteral(trimmed);
}

export function serializeShaclNodeShape(input: ShaclNodeShapeInput): string {
  const rawLocalName = input.primaryClass.split(/[#/]/).pop() || 'Shape';
  const safeLocalName = rawLocalName.replace(/[^A-Za-z0-9_-]/g, '') || 'Shape';
  const shapeNode = safeNamedNode(`${EXAMPLE_NS}${safeLocalName}Shape`);
  const classes = input.targetClasses.length > 0 ? input.targetClasses : [input.primaryClass];

  return serializeTurtle(SHACL_PREFIXES, (writer, df) => {
    writer.addQuad(shapeNode, df.namedNode(RDF_TYPE), df.namedNode(`${SHACL_NS}NodeShape`));

    for (const clazz of classes) {
      writer.addQuad(shapeNode, df.namedNode(`${SHACL_NS}targetClass`), expandShaclTerm(clazz));
    }

    if (input.properties.length === 0) {
      writer.addQuad(shapeNode, df.namedNode(`${SHACL_NS}property`), writer.blank([]));
      return;
    }

    for (const prop of input.properties) {
      const observedType = prop.observedType ?? '';
      let datatypeNode: NamedNode;
      if (observedType.startsWith(XSD_NS) && isValidTurtleIri(observedType)) {
        datatypeNode = df.namedNode(observedType);
      } else if (observedType === 'IRI') {
        datatypeNode = df.namedNode(`${XSD_NS}anyURI`);
      } else {
        datatypeNode = df.namedNode(`${XSD_NS}string`);
      }

      const minCount = prop.minCount ?? 1;
      const maxCount = prop.maxCount ?? 1;

      writer.addQuad(
        shapeNode,
        df.namedNode(`${SHACL_NS}property`),
        writer.blank([
          {
            predicate: df.namedNode(`${SHACL_NS}name`),
            object: df.literal(prop.name),
          },
          {
            predicate: df.namedNode(`${SHACL_NS}path`),
            object: expandShaclTerm(prop.path),
          },
          {
            predicate: df.namedNode(`${SHACL_NS}datatype`),
            object: datatypeNode,
          },
          {
            predicate: df.namedNode(`${SHACL_NS}minCount`),
            object: numberLiteral(minCount),
          },
          {
            predicate: df.namedNode(`${SHACL_NS}maxCount`),
            object: numberLiteral(maxCount),
          },
        ]),
      );
    }
  });
}
