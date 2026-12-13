import DOMPurify from 'isomorphic-dompurify';
import type { Config } from 'isomorphic-dompurify';

const FORBIDDEN_TAGS = [
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
];

const BASE_SANITIZE_CONFIG: Config = {
  ADD_ATTR: ['target'],
  FORBID_ATTR: ['srcdoc'],
  FORCE_BODY: true,
  CUSTOM_ELEMENT_HANDLING: {
    tagNameCheck: /^ui-[a-z0-9-]+$/,
    attributeNameCheck: /^(?!on|(?:formaction|srcdoc|dynsrc|lowsrc|ping|is)$)[a-z0-9-]+$/i,
    allowCustomizedBuiltInElements: false,
  },
};

const SANITIZE_CONFIG_WITH_STYLE: Config = {
  ...BASE_SANITIZE_CONFIG,
  ADD_TAGS: ['style'],
  FORBID_TAGS: FORBIDDEN_TAGS,
};

const SANITIZE_CONFIG_WITHOUT_STYLE: Config = {
  ...BASE_SANITIZE_CONFIG,
  ADD_TAGS: [],
  FORBID_TAGS: [...FORBIDDEN_TAGS, 'style'],
};

/**
 * Sanitizes final rendered template HTML using DOMPurify.
 *
 * - Strips dangerous URI schemes (`javascript:`, `vbscript:`, unsafe `data:`)
 *   from URL attributes (`href`, `src`, `action`, `formaction`, etc.).
 * - Optionally preserves `<style>` blocks required by component templates (default: true).
 * - Preserves `@ui-sdk/web` custom elements (`<ui-*>`) and safe attributes
 *   while rejecting inline `on*` event handlers, dangerous attributes, and
 *   customized built-in elements.
 */
export function sanitizeRenderedHtml(
  html: string,
  options?: { allowStyleTag?: boolean },
): string {
  if (!html) {
    return '';
  }
  const allowStyleTag = options?.allowStyleTag ?? true;
  return DOMPurify.sanitize(
    html,
    allowStyleTag ? SANITIZE_CONFIG_WITH_STYLE : SANITIZE_CONFIG_WITHOUT_STYLE,
  );
}
