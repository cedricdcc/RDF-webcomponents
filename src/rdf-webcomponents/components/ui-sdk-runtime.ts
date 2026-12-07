let uiSdkRegistrationStarted = false;

/**
 * Dynamically loads and registers all 18 curated @ui-sdk/web custom elements
 * in browser environments while staying safe in Node/SSR/Vitest imports.
 */
export function registerUiSdkComponents(): Promise<void> {
  if (
    uiSdkRegistrationStarted ||
    typeof window === 'undefined' ||
    typeof HTMLElement === 'undefined' ||
    typeof customElements === 'undefined'
  ) {
    return Promise.resolve();
  }

  uiSdkRegistrationStarted = true;

  return Promise.all([
    // Structure & Disclosure
    import('@ui-sdk/web/tabs'),
    import('@ui-sdk/web/accordion'),
    import('@ui-sdk/web/collapsible'),
    import('@ui-sdk/web/separator'),
    import('@ui-sdk/web/scroll-area'),
    // Overlays & Inspection
    import('@ui-sdk/web/popover'),
    import('@ui-sdk/web/dialog'),
    import('@ui-sdk/web/hover-card'),
    import('@ui-sdk/web/tooltip'),
    // Data & Media Widgets
    import('@ui-sdk/web/avatar'),
    import('@ui-sdk/web/meter'),
    import('@ui-sdk/web/progress'),
    import('@ui-sdk/web/rating'),
    import('@ui-sdk/web/timeline'),
    import('@ui-sdk/web/carousel'),
    // Collection Navigation & Filtering
    import('@ui-sdk/web/pagination'),
    import('@ui-sdk/web/segmented-control'),
    import('@ui-sdk/web/tree'),
  ])
    .then(() => undefined)
    .catch((err) => {
      console.warn('[lens-display] Failed to register some @ui-sdk/web components:', err);
    });
}
