import DOMPurify from 'isomorphic-dompurify';
import type { Config } from 'isomorphic-dompurify';

const SANITIZE_CONFIG: Config = {
  ADD_TAGS: ['style'],
  ADD_ATTR: ['target'],
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
  FORCE_BODY: true,
  CUSTOM_ELEMENT_HANDLING: {
    tagNameCheck: /^ui-[a-z0-9-]+$/,
    attributeNameCheck: /^(?!on|(?:formaction|srcdoc|dynsrc|lowsrc|ping|is)$)[a-z0-9-]+$/i,
    allowCustomizedBuiltInElements: false,
  },
};

/**
 * Sanitizes final rendered template HTML using DOMPurify.
 *
 * - Strips dangerous URI schemes (`javascript:`, `vbscript:`, unsafe `data:`)
 *   from URL attributes (`href`, `src`, `action`, `formaction`, etc.).
 * - Preserves `<style>` blocks required by component templates.
 * - Preserves `@ui-sdk/web` custom elements (`<ui-*>`) and safe attributes
 *   while rejecting inline `on*` event handlers, dangerous attributes, and
 *   customized built-in elements.
 */
export function sanitizeRenderedHtml(html: string): string {
  if (!html) {
    return '';
  }
  return DOMPurify.sanitize(html, SANITIZE_CONFIG);
}
