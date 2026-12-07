import { extractAvailableJsonProperties } from './template-validator';

export type VisualBlockType = 'property' | 'conditional' | 'html';

export type UiSdkWidgetKind =
  | 'heading'
  | 'text'
  | 'badge'
  | 'avatar'
  | 'accordion'
  | 'collapsible'
  | 'popover'
  | 'tooltip'
  | 'hover-card'
  | 'dialog'
  | 'meter'
  | 'progress'
  | 'rating'
  | 'timeline'
  | 'link';

export interface VisualBlock {
  id: string;
  type: VisualBlockType;
  name: string;
  label: string;
  content?: string;
  widget?: UiSdkWidgetKind;
  pipe?: string;
}

export const UI_SDK_WIDGET_OPTIONS: Array<{
  value: UiSdkWidgetKind;
  label: string;
  group: string;
}> = [
  { value: 'heading', label: 'Heading (h3)', group: 'Basic' },
  { value: 'text', label: 'Paragraph', group: 'Basic' },
  { value: 'badge', label: 'Pill Badge', group: 'Basic' },
  { value: 'link', label: 'Clickable Link', group: 'Basic' },
  { value: 'avatar', label: 'UI Avatar (<ui-avatar>)', group: 'Data & Media' },
  { value: 'meter', label: 'UI Meter (<ui-meter>)', group: 'Data & Media' },
  { value: 'progress', label: 'UI Progress (<ui-progress>)', group: 'Data & Media' },
  { value: 'rating', label: 'UI Rating (<ui-rating>)', group: 'Data & Media' },
  { value: 'timeline', label: 'UI Timeline (<ui-timeline-item>)', group: 'Data & Media' },
  { value: 'accordion', label: 'UI Accordion (<ui-accordion>)', group: 'Structure' },
  { value: 'collapsible', label: 'UI Collapsible (<ui-collapsible>)', group: 'Structure' },
  { value: 'popover', label: 'UI Popover (<ui-popover>)', group: 'Overlays' },
  { value: 'tooltip', label: 'UI Tooltip (<ui-tooltip>)', group: 'Overlays' },
  { value: 'hover-card', label: 'UI Hover Card (<ui-hover-card>)', group: 'Overlays' },
  { value: 'dialog', label: 'UI Dialog (<ui-dialog>)', group: 'Overlays' },
];

export const TEMPLATE_PIPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'No pipe' },
  { value: 'compactUri', label: 'compactUri (CURIE)' },
  { value: 'localName', label: 'localName (Label)' },
  { value: 'formatDate', label: 'formatDate' },
  { value: 'formatNumber', label: 'formatNumber' },
  { value: 'initials', label: 'initials (Avatar)' },
  { value: 'uppercase', label: 'uppercase' },
  { value: 'truncate:100', label: 'truncate:100' },
  { value: 'join:, ', label: 'join:, ' },
  { value: 'count', label: 'count' },
  { value: 'percent:100', label: 'percent:100' },
];

export type UiSdkPresetId =
  | 'ui-accordion-cards'
  | 'ui-tabs-explorer'
  | 'ui-metric-dashboard'
  | 'ui-timeline-feed'
  | 'ui-media-carousel';

export const UI_SDK_TEMPLATE_PRESETS: Array<{
  id: UiSdkPresetId;
  label: string;
  description: string;
}> = [
  { id: 'ui-accordion-cards', label: 'Accordion Cards', description: 'Avatar + expandable <ui-accordion> details + <ui-tooltip>' },
  { id: 'ui-tabs-explorer', label: 'Tabbed Cards', description: '<ui-tabs> Overview / Properties + <ui-popover> URI inspection' },
  { id: 'ui-metric-dashboard', label: 'Metric Gauges', description: '<ui-meter> & <ui-progress> with formatNumber & percent pipes' },
  { id: 'ui-timeline-feed', label: 'Timeline Feed', description: '<ui-timeline> chronological stream with formatDate pipe' },
  { id: 'ui-media-carousel', label: 'Carousel Deck', description: '<ui-carousel> swipeable cards with <ui-dialog> full inspector' },
];

export type DisplayArchetype =
  | 'card'
  | 'figure'
  | 'profile'
  | 'table'
  | 'metric'
  | 'list';

/**
 * Parses an HTML Mustache template into an array of VisualBlocks for the visual canvas.
 */
export function parseTemplateToBlocks(templateHtml: string): VisualBlock[] {
  const blocks: VisualBlock[] = [];
  if (!templateHtml || !templateHtml.trim()) return blocks;

  // 1. Check if the template contains explicit block markers: <!-- Block: [?] name [widget:...] [pipe:...] -->
  const blockMarkerRegex = /<!--\s*Block:\s*(\?)?\s*([^->]+?)\s*-->\s*([\s\S]*?)(?=<!--\s*Block:|$)/g;
  let hasExplicitMarkers = false;
  let match: RegExpExecArray | null;

  while ((match = blockMarkerRegex.exec(templateHtml)) !== null) {
    const isCond = Boolean(match[1]);
    let rawName = match[2].trim();
    const content = match[3].trim();

    const widgetMatch = rawName.match(/\[widget:([a-z-]+)\]/i);
    const pipeMatch = rawName.match(/\[pipe:([^\]]+)\]/i);
    const widget = widgetMatch ? (widgetMatch[1] as UiSdkWidgetKind) : undefined;
    const pipe = pipeMatch ? pipeMatch[1].trim() : undefined;
    rawName = rawName.replace(/\[(?:widget|pipe):[^\]]+\]/gi, '').trim();

    // Skip the loop wrapper block marker
    if (rawName.startsWith('# each') || rawName.startsWith('/ each')) {
      continue;
    }

    hasExplicitMarkers = true;
    const name = rawName.replace(/^each\s+/, '').trim();
    const id = `block-${name}-${Date.now()}-${blocks.length}`;

    if (rawName.toLowerCase() === 'html') {
      blocks.push({
        id,
        type: 'html',
        name: 'html',
        label: 'Custom HTML',
        content,
      });
    } else if (isCond) {
      blocks.push({
        id,
        type: 'conditional',
        name,
        label: name.charAt(0).toUpperCase() + name.slice(1),
        content,
        widget,
        pipe,
      });
    } else {
      blocks.push({
        id,
        type: 'property',
        name,
        label: name.charAt(0).toUpperCase() + name.slice(1),
        content,
        widget,
        pipe,
      });
    }
  }

  if (hasExplicitMarkers && blocks.length > 0) {
    return blocks;
  }

  // 2. Fallback heuristic parser: Extract inside {{#each items}} or body
  const innerMatch = /\{\{#each\s+items\}\}([\s\S]*?)\{\{\/each\}\}/i.exec(templateHtml);
  const searchContent = innerMatch ? innerMatch[1] : templateHtml;

  // Find conditional blocks: {{#field}}...{{/field}}
  const condRegex = /\{\{#([a-zA-Z0-9_.-]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g;
  const processedFields = new Set<string>();

  while ((match = condRegex.exec(searchContent)) !== null) {
    const fieldName = match[1];
    if (fieldName === 'items' || fieldName === 'this') continue;

    processedFields.add(fieldName);
    blocks.push({
      id: `block-${fieldName}-${Date.now()}-${blocks.length}`,
      type: 'conditional',
      name: fieldName,
      label: fieldName.charAt(0).toUpperCase() + fieldName.slice(1),
      content: match[2].trim(),
    });
  }

  // Find simple property interpolations: {{field}}
  const propRegex = /\{\{([a-zA-Z0-9_.-]+)\}\}/g;
  while ((match = propRegex.exec(searchContent)) !== null) {
    const fieldName = match[1];
    if (
      fieldName.startsWith('#') ||
      fieldName.startsWith('/') ||
      fieldName.startsWith('^') ||
      fieldName === 'this' ||
      fieldName === '@index' ||
      processedFields.has(fieldName)
    ) {
      continue;
    }

    processedFields.add(fieldName);
    blocks.push({
      id: `block-${fieldName}-${Date.now()}-${blocks.length}`,
      type: 'property',
      name: fieldName,
      label: fieldName.charAt(0).toUpperCase() + fieldName.slice(1),
    });
  }

  return blocks;
}

function formatExpr(name: string, pipe?: string): string {
  return pipe && pipe.trim() ? `{{${name} | ${pipe.trim()}}}` : `{{${name}}}`;
}

function renderWidgetMarkup(block: VisualBlock): string {
  const expr = formatExpr(block.name, block.pipe);
  const widget: UiSdkWidgetKind =
    block.widget ?? (block.type === 'property' ? 'heading' : 'text');

  switch (widget) {
    case 'heading':
      return `<h3 class="item-title">${expr}</h3>`;
    case 'badge':
      return `<span class="item-badge">${block.label}: ${expr}</span>`;
    case 'link':
      return `<p class="item-field"><strong>${block.label}:</strong> <a href="{{${block.name}}}" target="_blank" rel="noopener">${expr}</a></p>`;
    case 'avatar':
      return `<div class="item-avatar-row"><ui-avatar><ui-avatar-fallback>{{${block.name} | initials}}</ui-avatar-fallback></ui-avatar><span class="item-avatar-label">${expr}</span></div>`;
    case 'accordion':
      return `<ui-accordion collapsible><ui-accordion-item value="${block.name}-{{@index}}"><ui-accordion-header><h4><ui-accordion-trigger><button type="button">${block.label}</button></ui-accordion-trigger></h4></ui-accordion-header><ui-accordion-panel hidden>${expr}</ui-accordion-panel></ui-accordion-item></ui-accordion>`;
    case 'collapsible':
      return `<ui-collapsible><ui-collapsible-trigger><button type="button">Show ${block.label}</button></ui-collapsible-trigger><ui-collapsible-panel hidden>${expr}</ui-collapsible-panel></ui-collapsible>`;
    case 'popover':
      return `<ui-popover><ui-popover-trigger><button type="button">${block.label} ▾</button></ui-popover-trigger><ui-popover-content hidden><ui-popover-title>${block.label}</ui-popover-title><ui-popover-description>${expr}</ui-popover-description><ui-popover-close><button type="button">Close</button></ui-popover-close></ui-popover-content></ui-popover>`;
    case 'tooltip':
      return `<ui-tooltip><ui-tooltip-trigger><button type="button">${block.label}: ${expr}</button></ui-tooltip-trigger><ui-tooltip-content hidden>Raw: {{${block.name}}}</ui-tooltip-content></ui-tooltip>`;
    case 'hover-card':
      return `<ui-hover-card><ui-hover-card-trigger><button type="button">${block.label}</button></ui-hover-card-trigger><ui-hover-card-content hidden><strong>${block.label}</strong><div>${expr}</div></ui-hover-card-content></ui-hover-card>`;
    case 'dialog':
      return `<ui-dialog><ui-dialog-trigger><button type="button">Inspect ${block.label}</button></ui-dialog-trigger><ui-dialog-backdrop hidden></ui-dialog-backdrop><ui-dialog-content hidden><ui-dialog-title>${block.label}</ui-dialog-title><ui-dialog-description>${expr}</ui-dialog-description><ui-dialog-close><button type="button">Close</button></ui-dialog-close></ui-dialog-content></ui-dialog>`;
    case 'meter':
      return `<ui-meter min="0" max="100" value="{{${block.name} | percent:100}}"><ui-meter-label><span>${block.label}</span><span>${expr}</span></ui-meter-label><ui-meter-track><ui-meter-indicator style="--ui-meter-percent:{{${block.name} | percent:100}}%"></ui-meter-indicator></ui-meter-track></ui-meter>`;
    case 'progress':
      return `<ui-progress min="0" max="100" value="{{${block.name} | percent:100}}"><ui-progress-label><span>${block.label}</span><span>${expr}</span></ui-progress-label><ui-progress-track><ui-progress-indicator style="--ui-progress-percent:{{${block.name} | percent:100}}%"></ui-progress-indicator></ui-progress-track></ui-progress>`;
    case 'rating':
      return `<div class="item-field"><strong>${block.label}:</strong> <ui-rating value="{{${block.name}}}" max="5" read-only><ui-rating-item value="1">★</ui-rating-item><ui-rating-item value="2">★</ui-rating-item><ui-rating-item value="3">★</ui-rating-item><ui-rating-item value="4">★</ui-rating-item><ui-rating-item value="5">★</ui-rating-item></ui-rating> <span>(${expr})</span></div>`;
    case 'timeline':
      return `<ui-timeline><ui-timeline-item><ui-timeline-marker></ui-timeline-marker><div><ui-timeline-time>{{${block.name} | formatDate}}</ui-timeline-time><ui-timeline-title>${block.label}</ui-timeline-title></div></ui-timeline-item></ui-timeline>`;
    case 'text':
    default:
      return `<p class="item-field"><strong>${block.label}:</strong> ${expr}</p>`;
  }
}

/**
 * Compiles an array of VisualBlocks into an HTML template with archetype-specific styles.
 */
export function blocksToTemplate(
  blocks: VisualBlock[],
  archetype: DisplayArchetype = 'card',
  customStyles?: string
): string {
  let fieldsHtml = '';

  blocks.forEach(block => {
    const metaHints = [
      block.widget ? `[widget:${block.widget}]` : '',
      block.pipe ? `[pipe:${block.pipe}]` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const suffix = metaHints ? ` ${metaHints}` : '';

    if (block.type === 'property') {
      fieldsHtml += `    <!-- Block: ${block.name}${suffix} -->\n`;
      fieldsHtml += `    ${renderWidgetMarkup(block)}\n\n`;
    } else if (block.type === 'conditional') {
      fieldsHtml += `    <!-- Block: ? ${block.name}${suffix} -->\n`;
      fieldsHtml += `    {{#${block.name}}}${renderWidgetMarkup(block)}{{/${block.name}}}\n\n`;
    } else if (block.type === 'html') {
      fieldsHtml += `    <!-- Block: HTML -->\n`;
      fieldsHtml += `    ${block.content || '<div class="custom-block"></div>'}\n\n`;
    }
  });

  const styles = customStyles || getArchetypeStyles(archetype);
  const extraStyles = `
  .item-badge {
    display: inline-block;
    padding: 0.15rem 0.55rem;
    border-radius: 9999px;
    background: #e0f2fe;
    color: #0369a1;
    font-size: 0.78rem;
    font-weight: 600;
    margin: 0.15rem 0.25rem 0.15rem 0;
  }
  .item-avatar-row {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    margin-bottom: 0.5rem;
  }
  .item-avatar-label {
    font-weight: 700;
    font-size: 1.05rem;
    color: #0f172a;
  }`;

  return `<div class="rdf-${archetype}-grid">
  <!-- Block: # each items -->
  {{#each items}}
  <article class="rdf-${archetype}-item">
${fieldsHtml}  </article>
  {{/each}}
</div>

<style>
${styles}
${extraStyles}
</style>`;
}

export function buildUiSdkPresetTemplate(
  presetId: UiSdkPresetId,
  fieldNames: string[],
  className = 'Resource',
): string {
  const fields = fieldNames.length > 0 ? fieldNames : ['name', 'role', 'email', 'age', 'city'];
  const titleField =
    fields.find((f) => ['name', 'title', 'label', 'preflabel'].includes(f.toLowerCase())) || fields[0];
  const dateField = fields.find((f) =>
    /date|issued|created|year|founded|published/i.test(f),
  );
  const numField = fields.find((f) =>
    /age|count|score|downloads|citations|rating|price|weight/i.test(f),
  );
  const restFields = fields.filter((f) => f !== titleField);

  switch (presetId) {
    case 'ui-accordion-cards': {
      const accItems = restFields
        .map(
          (f) =>
            `      {{#${f}}}\n      <ui-accordion-item value="${f}-{{@index}}">\n        <ui-accordion-header><h4><ui-accordion-trigger><button type="button">${f}</button></ui-accordion-trigger></h4></ui-accordion-header>\n        <ui-accordion-panel hidden>{{${f} | compactUri}}</ui-accordion-panel>\n      </ui-accordion-item>\n      {{/${f}}}`,
        )
        .join('\n');
      return `<div class="ui-sdk-grid">
  {{#each items}}
  <article class="ui-sdk-card">
    <div class="ui-sdk-card-head">
      <ui-avatar><ui-avatar-fallback>{{${titleField} | initials}}</ui-avatar-fallback></ui-avatar>
      <div>
        <h3>{{${titleField}}}</h3>
        <ui-tooltip>
          <ui-tooltip-trigger><button type="button">${className} #{{@index}}</button></ui-tooltip-trigger>
          <ui-tooltip-content hidden>Item {{@index}} of {{@count}}</ui-tooltip-content>
        </ui-tooltip>
      </div>
    </div>
    <ui-separator></ui-separator>
    <ui-accordion collapsible multiple>
${accItems}
    </ui-accordion>
  </article>
  {{/each}}
</div>
<style>
  .ui-sdk-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 1rem; }
  .ui-sdk-card { border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 1rem; background: #fff; }
  .ui-sdk-card-head { display: flex; align-items: center; gap: 0.75rem; }
  .ui-sdk-card-head h3 { margin: 0 0 0.2rem; font-size: 1.05rem; font-weight: 700; color: #0f172a; }
</style>`;
    }

    case 'ui-tabs-explorer': {
      const overviewFields = restFields
        .slice(0, 2)
        .map((f) => `{{#${f}}}<p><strong>${f}:</strong> {{${f}}}</p>{{/${f}}}`)
        .join('\n          ');
      const extraFields = restFields
        .slice(2)
        .map((f) => `{{#${f}}}<p><strong>${f}:</strong> {{${f} | compactUri}}</p>{{/${f}}}`)
        .join('\n          ');
      return `<div class="ui-sdk-grid">
  {{#each items}}
  <article class="ui-sdk-card">
    <div class="ui-sdk-card-top">
      <h3>{{${titleField}}}</h3>
      <ui-popover>
        <ui-popover-trigger><button type="button">Inspect</button></ui-popover-trigger>
        <ui-popover-content hidden>
          <ui-popover-title>{{${titleField}}}</ui-popover-title>
          <ui-popover-description>${className} record {{@index}} of {{@count}}</ui-popover-description>
          <ui-popover-close><button type="button">Close</button></ui-popover-close>
        </ui-popover-content>
      </ui-popover>
    </div>
    <ui-tabs default-value="overview">
      <ui-tabs-list aria-label="${className} Sections">
        <ui-tabs-tab value="overview"><button type="button">Overview</button></ui-tabs-tab>
        <ui-tabs-tab value="details"><button type="button">All Details</button></ui-tabs-tab>
      </ui-tabs-list>
      <ui-tabs-panel value="overview">
          ${overviewFields || `<p>{{${titleField}}}</p>`}
      </ui-tabs-panel>
      <ui-tabs-panel value="details" hidden>
        <ui-scroll-area>
          ${extraFields || overviewFields || `<p>No extra fields</p>`}
        </ui-scroll-area>
      </ui-tabs-panel>
    </ui-tabs>
  </article>
  {{/each}}
</div>
<style>
  .ui-sdk-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 1rem; }
  .ui-sdk-card { border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 1rem; background: #fff; }
  .ui-sdk-card-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.65rem; }
  .ui-sdk-card-top h3 { margin: 0; font-size: 1.05rem; font-weight: 700; }
  .ui-sdk-card p { margin: 0.3rem 0; font-size: 0.84rem; color: #334155; }
</style>`;
    }

    case 'ui-metric-dashboard': {
      const targetNum = numField || restFields[0] || titleField;
      return `<div class="ui-sdk-grid">
  {{#each items}}
  <article class="ui-sdk-card">
    <h3 class="metric-title">{{${titleField}}}</h3>
    {{#${targetNum}}}
    <ui-meter min="0" max="100" value="{{${targetNum} | percent:100}}">
      <ui-meter-label><span>${targetNum}</span><span>{{${targetNum} | formatNumber}}</span></ui-meter-label>
      <ui-meter-track><ui-meter-indicator style="--ui-meter-percent:{{${targetNum} | percent:100}}%"></ui-meter-indicator></ui-meter-track>
    </ui-meter>
    {{/${targetNum}}}
    <ui-separator></ui-separator>
    ${restFields
      .filter((f) => f !== targetNum)
      .slice(0, 3)
      .map((f) => `{{#${f}}}<p class="metric-row"><strong>${f}:</strong> {{${f}}}</p>{{/${f}}}`)
      .join('\n    ')}
  </article>
  {{/each}}
</div>
<style>
  .ui-sdk-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem; }
  .ui-sdk-card { border: 1px solid #e2e8f0; border-radius: 0.75rem; padding: 1rem; background: #fff; }
  .metric-title { margin: 0 0 0.65rem; font-size: 1.05rem; font-weight: 700; color: #0f172a; }
  .metric-row { margin: 0.25rem 0; font-size: 0.82rem; color: #475569; }
</style>`;
    }

    case 'ui-timeline-feed': {
      const targetDate = dateField || restFields[0] || titleField;
      const summaryField = restFields.find((f) => f !== targetDate) || titleField;
      return `<ui-timeline>
  {{#each items}}
  <ui-timeline-item>
    <ui-timeline-marker></ui-timeline-marker>
    <div class="tl-card">
      <ui-timeline-time>{{${targetDate} | formatDate}}</ui-timeline-time>
      <ui-timeline-title>{{${titleField}}}</ui-timeline-title>
      {{#${summaryField}}}<ui-timeline-description>{{${summaryField} | truncate:120}}</ui-timeline-description>{{/${summaryField}}}
    </div>
  </ui-timeline-item>
  {{/each}}
</ui-timeline>
<style>
  .tl-card { border: 1px solid #e2e8f0; border-radius: 0.6rem; padding: 0.7rem 0.9rem; background: #fff; margin-bottom: 0.35rem; }
</style>`;
    }

    case 'ui-media-carousel':
    default: {
      const detailHtml = restFields
        .map((f) => `{{#${f}}}<p><strong>${f}:</strong> {{${f} | compactUri}}</p>{{/${f}}}`)
        .join('\n            ');
      return `<ui-carousel>
  <ui-carousel-viewport>
    <ui-carousel-content>
      {{#each items}}
      <ui-carousel-item>
        <div class="car-head">
          <ui-avatar><ui-avatar-fallback>{{${titleField} | initials}}</ui-avatar-fallback></ui-avatar>
          <h4>{{${titleField}}}</h4>
        </div>
        ${restFields
          .slice(0, 2)
          .map((f) => `{{#${f}}}<p class="car-meta"><strong>${f}:</strong> {{${f} | truncate:80}}</p>{{/${f}}}`)
          .join('\n        ')}
        <ui-dialog>
          <ui-dialog-trigger><button type="button">Full Details</button></ui-dialog-trigger>
          <ui-dialog-backdrop hidden></ui-dialog-backdrop>
          <ui-dialog-content hidden>
            <ui-dialog-title>{{${titleField}}}</ui-dialog-title>
            <ui-dialog-description>
            ${detailHtml}
            </ui-dialog-description>
            <ui-dialog-close><button type="button">Close</button></ui-dialog-close>
          </ui-dialog-content>
        </ui-dialog>
      </ui-carousel-item>
      {{/each}}
    </ui-carousel-content>
  </ui-carousel-viewport>
  <ui-carousel-previous><button type="button">← Prev</button></ui-carousel-previous>
  <ui-carousel-next><button type="button">Next →</button></ui-carousel-next>
</ui-carousel>
<style>
  .car-head { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 0.5rem; }
  .car-head h4 { margin: 0; font-size: 0.98rem; font-weight: 700; }
  .car-meta { margin: 0.25rem 0; font-size: 0.8rem; color: #475569; }
</style>`;
    }
  }
}

/**
 * Returns tailored CSS styles for each presentation archetype.
 */
export function getArchetypeStyles(archetype: DisplayArchetype): string {
  switch (archetype) {
    case 'figure':
      return `  .rdf-figure-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 1.5rem;
    padding: 0.5rem 0;
  }
  .rdf-figure-item {
    border: 1px solid #e2e8f0;
    border-radius: 1rem;
    padding: 1.25rem;
    background: #ffffff;
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
    transition: transform 0.2s ease, box-shadow 0.2s ease;
  }
  .rdf-figure-item:hover {
    transform: translateY(-3px);
    box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
  }
  .rdf-figure-item .item-title {
    margin: 0 0 0.5rem 0;
    font-size: 1.2rem;
    font-weight: 700;
    color: #0f172a;
  }
  .rdf-figure-item .item-field {
    margin: 0.35rem 0;
    font-size: 0.9rem;
    color: #475569;
  }`;

    case 'profile':
      return `  .rdf-profile-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 1.25rem;
    padding: 0.5rem 0;
  }
  .rdf-profile-item {
    border: 1px solid #cbd5e1;
    border-top: 4px solid #6366f1;
    border-radius: 0.75rem;
    padding: 1.25rem;
    background: #ffffff;
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.04);
  }
  .rdf-profile-item .item-title {
    margin: 0 0 0.75rem 0;
    font-size: 1.15rem;
    font-weight: 700;
    color: #1e1b4b;
  }
  .rdf-profile-item .item-field {
    margin: 0.35rem 0;
    font-size: 0.85rem;
    color: #475569;
  }`;

    case 'table':
      return `  .rdf-table-grid {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.5rem 0;
  }
  .rdf-table-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    border: 1px solid #e2e8f0;
    border-radius: 0.5rem;
    padding: 0.75rem 1rem;
    background: #ffffff;
  }
  .rdf-table-item .item-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    min-width: 140px;
  }
  .rdf-table-item .item-field {
    margin: 0;
    font-size: 0.85rem;
    color: #64748b;
  }`;

    case 'metric':
      return `  .rdf-metric-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 1rem;
    padding: 0.5rem 0;
  }
  .rdf-metric-item {
    border: 1px solid #e2e8f0;
    border-radius: 0.75rem;
    padding: 1.25rem;
    background: #f8fafc;
    text-align: center;
  }
  .rdf-metric-item .item-title {
    margin: 0 0 0.5rem 0;
    font-size: 1.3rem;
    font-weight: 800;
    color: #0284c7;
  }
  .rdf-metric-item .item-field {
    margin: 0.25rem 0;
    font-size: 0.85rem;
    color: #475569;
  }`;

    case 'list':
      return `  .rdf-list-grid {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .rdf-list-item {
    border-left: 3px solid #0284c7;
    background: #ffffff;
    border: 1px solid #f1f5f9;
    border-left-width: 4px;
    padding: 0.75rem 1rem;
    border-radius: 0.375rem;
  }
  .rdf-list-item .item-title {
    margin: 0 0 0.25rem 0;
    font-size: 1rem;
    font-weight: 600;
  }
  .rdf-list-item .item-field {
    margin: 0.2rem 0;
    font-size: 0.85rem;
    color: #64748b;
  }`;

    case 'card':
    default:
      return `  .rdf-card-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 1.25rem;
    padding: 0.5rem 0;
  }
  .rdf-card-item {
    border: 1px solid #e2e8f0;
    border-radius: 0.75rem;
    padding: 1.25rem;
    background: #ffffff;
    box-shadow: 0 1px 3px 0 rgba(0, 0, 0, 0.05);
    transition: all 0.2s ease;
  }
  .rdf-card-item:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
    border-color: #cbd5e1;
  }
  .rdf-card-item .item-title {
    margin: 0 0 0.75rem 0;
    font-size: 1.1rem;
    font-weight: 600;
    color: #0f172a;
  }
  .rdf-card-item .item-field {
    margin: 0.35rem 0;
    font-size: 0.875rem;
    color: #475569;
    line-height: 1.5;
  }`;
  }
}

/**
 * Synthesizes a verified, rich Mustache HTML template directly from JSON schema and presentation archetype.
 * Serves as an intelligent local fallback when remote LLM models are unavailable or quota-limited.
 */
export function synthesizeLocalTemplate(
  jsonData: any,
  archetype: DisplayArchetype = 'card',
  userPrompt?: string
): string {
  const propertiesSet = extractAvailableJsonProperties(jsonData);
  const properties = Array.from(propertiesSet).filter(
    p => p !== 'items' && p !== 'this' && !p.includes('.')
  );

  // If no properties found, provide default fallback fields
  const fields = properties.length > 0 ? properties : ['name', 'role', 'email'];

  // Determine title/headline property
  const titleField =
    fields.find(f => ['name', 'title', 'label', 'preflabel', 'id', 'identifier'].includes(f.toLowerCase())) ||
    fields[0];

  // Secondary/remaining fields
  const detailFields = fields.filter(f => f !== titleField);

  // Check user instructions for hints
  const promptLower = (userPrompt || '').toLowerCase();
  const wantsMailto = promptLower.includes('mailto') || promptLower.includes('email');

  let fieldsMarkup = '';

  // Title Block
  fieldsMarkup += `    <!-- Block: ${titleField} -->\n`;
  fieldsMarkup += `    <h3 class="item-title">{{${titleField}}}</h3>\n\n`;

  // Detail Blocks
  detailFields.forEach(field => {
    const isEmail = field.toLowerCase().includes('email') || field.toLowerCase().includes('mail');
    const isImage = field.toLowerCase().includes('img') || field.toLowerCase().includes('avatar') || field.toLowerCase().includes('photo') || field.toLowerCase().includes('image');
    const isUrl = field.toLowerCase().includes('url') || field.toLowerCase().includes('link') || field.toLowerCase().includes('website');
    const label = field.charAt(0).toUpperCase() + field.slice(1);

    fieldsMarkup += `    <!-- Block: ? ${field} -->\n`;
    fieldsMarkup += `    {{#${field}}}\n`;

    if (isImage) {
      fieldsMarkup += `      <div class="item-avatar-slot">\n        <img src="{{${field}}}" alt="{{${titleField}}}" class="item-avatar-img" />\n      </div>\n`;
    } else if (isEmail || wantsMailto) {
      fieldsMarkup += `      <p class="item-field item-email"><strong>${label}:</strong> <a href="mailto:{{${field}}}" class="item-link">{{${field}}}</a></p>\n`;
    } else if (isUrl) {
      fieldsMarkup += `      <p class="item-field item-url"><strong>${label}:</strong> <a href="{{${field}}}" target="_blank" rel="noopener" class="item-link">{{${field}}}</a></p>\n`;
    } else {
      fieldsMarkup += `      <p class="item-field"><strong>${label}:</strong> {{${field}}}</p>\n`;
    }

    fieldsMarkup += `    {{/${field}}}\n\n`;
  });

  const baseStyles = getArchetypeStyles(archetype);
  const commonStyles = `
  .rdf-${archetype}-item .item-link {
    color: #4f46e5;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .rdf-${archetype}-item .item-link:hover {
    color: #3730a3;
  }
  .rdf-${archetype}-item .item-avatar-slot {
    margin-bottom: 0.75rem;
  }
  .rdf-${archetype}-item .item-avatar-img {
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 9999px;
    object-fit: cover;
    border: 2px solid #e0e7ff;
  }`;

  return `<div class="rdf-${archetype}-grid">
  <!-- Block: # each items -->
  {{#each items}}
  <article class="rdf-${archetype}-item">
${fieldsMarkup}  </article>
  {{/each}}
</div>

<style>
${baseStyles}
${commonStyles}
</style>`;
}
