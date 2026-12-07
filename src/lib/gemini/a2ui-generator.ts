import { GeminiClient, type GeminiStatusUpdate } from './gemini-client';
import type { RdfGraphAnalysis } from '@/rdf-webcomponents/a2ui/rdf-analyzer';
import {
  RDF_A2UI_CATALOG_ID,
  summarizeAnalysisForLlm,
  synthesizeA2uiFromAnalysis,
  type A2uiV1Message,
} from '@/rdf-webcomponents/a2ui/rdf-to-a2ui';
import { validateA2uiMessagesAgainstCatalog } from '@/rdf-webcomponents/a2ui/catalog-schema';
import type { A2uiDisplayMode } from '@/rdf-webcomponents/types';

export interface GenerateA2uiOptions {
  analysis: RdfGraphAnalysis;
  currentMessages?: unknown[];
  userPrompt: string;
  apiKey?: string;
  model?: string;
  surfaceId?: string;
  onStatusChange?: (update: GeminiStatusUpdate) => void;
}

export interface GenerateA2uiResult {
  messages: unknown[];
  usedFallback: boolean;
  validationErrors: string[];
  modelUsed: string;
}

function inferModeFromPrompt(prompt: string): A2uiDisplayMode {
  const lower = prompt.toLowerCase();
  if (lower.includes('table') || lower.includes('comparison') || lower.includes('matrix')) {
    return 'table';
  }
  if (lower.includes('compact') || lower.includes('minimal')) {
    return 'compact';
  }
  if (lower.includes('card') || lower.includes('grid')) {
    return 'cards';
  }
  return 'auto';
}

function extractJsonArray(rawText: string): unknown[] | null {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { messages?: unknown[] }).messages)) {
      return (parsed as { messages: unknown[] }).messages;
    }
    return null;
  } catch {
    return null;
  }
}

function ensureDataModelMessage(
  messages: unknown[],
  deterministicBaseline: A2uiV1Message[],
  surfaceId: string,
): unknown[] {
  const hasDataModel = messages.some(
    (m) => Boolean(m && typeof m === 'object' && 'updateDataModel' in m),
  );
  if (hasDataModel) {
    return messages;
  }

  const baselineDataModel = deterministicBaseline.find((m) => 'updateDataModel' in m);
  if (!baselineDataModel || !('updateDataModel' in baselineDataModel)) {
    return messages;
  }

  const clonedDataMsg: A2uiV1Message = {
    version: '1.0',
    updateDataModel: {
      surfaceId,
      path: baselineDataModel.updateDataModel.path ?? '/',
      value: baselineDataModel.updateDataModel.value,
    },
  };

  const result = [...messages];
  result.splice(Math.min(1, result.length), 0, clonedDataMsg);
  return result;
}

export async function generateA2uiWithGemini(
  options: GenerateA2uiOptions,
): Promise<GenerateA2uiResult> {
  const surfaceId = options.surfaceId ?? `rdf-a2ui-llm-${Date.now()}`;
  const inferredMode = inferModeFromPrompt(options.userPrompt);
  const baseline = synthesizeA2uiFromAnalysis(options.analysis, {
    mode: inferredMode,
    surfaceId,
  });

  const key = options.apiKey?.trim() || GeminiClient.getStoredApiKey();
  if (!key) {
    options.onStatusChange?.({
      status: 'completed',
      model: 'Deterministic RDF-to-A2UI Engine',
      message: 'No Gemini API key configured — synthesized deterministically.',
    });
    return {
      messages: baseline,
      usedFallback: true,
      validationErrors: [],
      modelUsed: 'Deterministic RDF-to-A2UI Engine',
    };
  }

  const summary = summarizeAnalysisForLlm(options.analysis);
  const systemInstruction = `You are an A2UI v1.0 UI architect for RDF Linked Data.
Return ONLY a valid JSON array of A2UI v1.0 messages (no markdown prose) for surfaceId "${surfaceId}" and catalogId "${RDF_A2UI_CATALOG_ID}".

Allowed components in this catalog:
- Standard: Column (children: string[], align?), Row (children: string[], justify?, align?), Text (text: string, variant?: "caption" | "body"), Card (child: string), Divider (axis?: "horizontal" | "vertical"), Button (child: string, action: { event: { name: string, context?: object } })
- Semantic RDF components:
  1. RdfKpiStrip: { items: Array<{ label: string, value: string, hint?: string }> }
  2. RdfTypeTabs: { types: Array<{ uri: string, compact: string, label: string, count: number }>, selectedType: { path: "/ui/selectedType" }, searchQuery: { path: "/ui/searchQuery" } }
  3. RdfImageGallery: { title?: string, images: Array<{ entityId: string, entityLabel: string, imageUrl: string, caption?: string }> }
  4. RdfMetricChart: { title?: string, series: Array<{ predicate?: string, label: string, min?: number, max?: number, avg?: number, points: Array<{ entityId: string, entityLabel: string, value: number }> }> }
  5. RdfTimeline: { title?: string, events: Array<{ entityId: string, entityLabel: string, predicateLabel?: string, date: string }> }
  6. RdfEntityGrid: { compact?: boolean, entitiesPath: "/rdf/entities" }
  7. RdfFacetedTable: { title?: string, entitiesPath: "/rdf/entities", predicates?: string[] }
  8. RdfEntityDetail: { entitiesPath: "/rdf/entities", inspectedEntityId: { path: "/ui/inspectedEntityId" } }

Rules:
1. First message MUST be { "version": "1.0", "createSurface": { "surfaceId": "${surfaceId}", "catalogId": "${RDF_A2UI_CATALOG_ID}", "sendDataModel": true } }.
2. Include an updateComponents message whose components list has a root component with "id": "root" (e.g. component "Column" listing child IDs in "children").
3. Include RdfEntityDetail so users can inspect entities.
4. Choose and order components that fit the user request and the actual RDF summary data.`;

  const prompt = `User request: ${options.userPrompt}

RDF Graph Summary:
${JSON.stringify(summary, null, 2)}

Current A2UI components (for reference):
${JSON.stringify(options.currentMessages?.slice(-1) ?? [], null, 2)}

Generate the JSON array of A2UI v1.0 messages now.`;

  try {
    const response = await GeminiClient.generateWithFallback(prompt, {
      apiKey: key,
      model: options.model,
      systemInstruction,
      jsonMode: true,
      temperature: 0.2,
      onStatusChange: options.onStatusChange,
    });

    const parsed = extractJsonArray(response.text);
    if (!parsed) {
      return {
        messages: baseline,
        usedFallback: true,
        validationErrors: ['Gemini response was not a valid JSON array of A2UI messages.'],
        modelUsed: response.modelUsed,
      };
    }

    const hydrated = ensureDataModelMessage(parsed, baseline, surfaceId);
    const validation = validateA2uiMessagesAgainstCatalog(hydrated);
    if (!validation.valid) {
      return {
        messages: baseline,
        usedFallback: true,
        validationErrors: validation.errors,
        modelUsed: response.modelUsed,
      };
    }

    return {
      messages: hydrated,
      usedFallback: false,
      validationErrors: [],
      modelUsed: response.modelUsed,
    };
  } catch (err) {
    return {
      messages: baseline,
      usedFallback: true,
      validationErrors: [err instanceof Error ? err.message : String(err)],
      modelUsed: 'Deterministic RDF-to-A2UI Engine',
    };
  }
}
