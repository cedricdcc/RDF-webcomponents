import type { A2uiDisplayMode, RdfFormat, SerializedQuad } from '../types';

export type A2uiDisplayConfig = {
  mode?: A2uiDisplayMode;
  theme?: 'light' | 'dark' | 'auto';
  followLinks?: boolean;
  class?: string;
  maxItems?: number;
};

export type ParsedA2uiDisplayConfig = {
  config: A2uiDisplayConfig;
  warnings: string[];
  providedKeys: Set<string>;
};

export const A2UI_DISPLAY_NS = 'https://cedricdcc.github.io/RDF-webcomponents/ns/a2ui-display.ttl#';
export const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
export const A2UI_DISPLAY_CONFIG_TYPE = `${A2UI_DISPLAY_NS}A2uiDisplayConfig`;

const CONFIG_KEYS = new Set(['mode', 'theme', 'followLinks', 'class', 'maxItems']);
const ALLOWED_MODES = new Set<A2uiDisplayMode>(['auto', 'cards', 'table', 'compact']);

export async function parseA2uiDisplayConfigRdf(
  content: string,
  format: RdfFormat | undefined,
  source: string,
): Promise<ParsedA2uiDisplayConfig> {
  const parsedQuads = await parseTurtleConfig(content, source, format);

  const warnings: string[] = [];
  const providedKeys = new Set<string>();
  const config: A2uiDisplayConfig = {};

  const configSubjects = new Set(
    parsedQuads
      .filter((quad) => quad.predicate.value === RDF_TYPE && quad.object.value === A2UI_DISPLAY_CONFIG_TYPE)
      .map((quad) => quad.subject.value),
  );

  for (const quad of parsedQuads) {
    if (configSubjects.size > 0 && !configSubjects.has(quad.subject.value)) {
      continue;
    }

    const predicate = quad.predicate.value;
    if (!predicate.startsWith(A2UI_DISPLAY_NS)) {
      continue;
    }

    const localName = predicate.slice(A2UI_DISPLAY_NS.length);
    if (!CONFIG_KEYS.has(localName)) {
      warnings.push(`Unknown a2ui-display property '${localName}' in config RDF`);
      continue;
    }

    providedKeys.add(localName);
    const value = quad.object.value;

    switch (localName) {
      case 'mode':
        config.mode = value as A2uiDisplayMode;
        break;
      case 'theme':
        config.theme = value as 'light' | 'dark' | 'auto';
        break;
      case 'followLinks':
        config.followLinks = value === 'true' || value === '1';
        break;
      case 'class':
        config.class = value;
        break;
      case 'maxItems': {
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed > 0) {
          config.maxItems = parsed;
        }
        break;
      }
      default:
        break;
    }
  }

  return { config, warnings, providedKeys };
}

export function validateA2uiDisplayConfig(config: A2uiDisplayConfig): string[] {
  if (config.mode !== undefined && !ALLOWED_MODES.has(config.mode)) {
    throw new Error(`Unsupported a2ui-display mode '${String(config.mode)}'. Allowed: auto, cards, table, compact`);
  }
  return [];
}

async function parseTurtleConfig(
  content: string,
  source: string,
  format: RdfFormat | undefined,
): Promise<SerializedQuad[]> {
  if (format && format !== 'turtle' && format !== 'n-triples' && format !== 'n-quads') {
    throw new Error(`a2ui-display config supports Turtle-like serializations only. Received '${format}'.`);
  }

  const { Parser } = await import('n3');
  const parser = new Parser({ baseIRI: source });

  return new Promise((resolve, reject) => {
    const quads: SerializedQuad[] = [];

    parser.parse(content, (error: Error | null, quad: any) => {
      if (error) {
        reject(new Error(`Config parse failed: ${error.message}`));
        return;
      }

      if (!quad) {
        resolve(quads);
        return;
      }

      quads.push({
        subject: serializeTerm(quad.subject),
        predicate: serializeTerm(quad.predicate),
        object: serializeTerm(quad.object),
        graph: quad.graph ? serializeTerm(quad.graph) : undefined,
      });
    });
  });
}

function serializeTerm(term: any): SerializedQuad['subject'] {
  return {
    termType: term.termType,
    value: term.value,
    datatype: term.datatype?.value,
    language: term.language,
  };
}
