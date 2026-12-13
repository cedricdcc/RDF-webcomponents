export const UI_SDK_THEME_CSS = `
  /* Shared @ui-sdk/web RDF template styling */
  [hidden] {
    display: none !important;
  }

  ui-separator {
    display: block;
    height: 1px;
    background: #e2e8f0;
    margin: 0.65rem 0;
  }
  ui-separator[orientation="vertical"] {
    width: 1px;
    height: auto;
    min-height: 1rem;
    margin: 0 0.5rem;
  }

  ui-tabs {
    display: block;
  }
  ui-tabs-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    border-bottom: 1px solid #e2e8f0;
    padding-bottom: 0.4rem;
    margin-bottom: 0.65rem;
  }
  ui-tabs-tab button {
    border: 1px solid #e2e8f0;
    background: #f8fafc;
    color: #334155;
    border-radius: 0.45rem;
    padding: 0.3rem 0.65rem;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
  }
  ui-tabs-tab[data-selected] button {
    background: #0f172a;
    color: #ffffff;
    border-color: #0f172a;
  }
  ui-tabs-panel {
    display: block;
    font-size: 0.85rem;
  }

  ui-accordion {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  ui-accordion-item {
    display: block;
    border: 1px solid #e2e8f0;
    border-radius: 0.55rem;
    background: #ffffff;
    overflow: hidden;
  }
  ui-accordion-header {
    display: block;
    margin: 0;
  }
  ui-accordion-header h3,
  ui-accordion-header h4 {
    margin: 0;
  }
  ui-accordion-trigger button {
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.5rem 0.75rem;
    background: #f8fafc;
    border: none;
    font-size: 0.82rem;
    font-weight: 600;
    color: #0f172a;
    cursor: pointer;
  }
  ui-accordion-trigger button::after {
    content: "▾";
    font-size: 0.75rem;
    color: #64748b;
  }
  ui-accordion-item[data-open] ui-accordion-trigger button::after {
    content: "▴";
  }
  ui-accordion-panel {
    display: block;
    padding: 0.6rem 0.75rem;
    border-top: 1px solid #f1f5f9;
    font-size: 0.82rem;
    color: #334155;
  }

  ui-collapsible {
    display: block;
    border: 1px solid #e2e8f0;
    border-radius: 0.5rem;
    background: #ffffff;
  }
  ui-collapsible-trigger button {
    width: 100%;
    text-align: left;
    padding: 0.45rem 0.7rem;
    background: #f8fafc;
    border: none;
    border-radius: 0.5rem;
    font-size: 0.8rem;
    font-weight: 600;
    color: #0f172a;
    cursor: pointer;
  }
  ui-collapsible-panel {
    display: block;
    padding: 0.55rem 0.7rem;
    border-top: 1px solid #f1f5f9;
    font-size: 0.82rem;
  }

  ui-scroll-area {
    display: block;
    max-height: 220px;
    overflow: auto;
  }

  ui-popover,
  ui-hover-card,
  ui-tooltip,
  ui-dialog {
    display: inline-block;
  }
  ui-tabs-tab button:focus-visible,
  ui-accordion-trigger button:focus-visible,
  ui-collapsible-trigger button:focus-visible,
  ui-popover-trigger button:focus-visible,
  ui-dialog-trigger button:focus-visible,
  ui-tooltip-trigger button:focus-visible,
  ui-hover-card-trigger button:focus-visible,
  ui-dialog-close button:focus-visible,
  ui-popover-close button:focus-visible,
  ui-carousel-previous button:focus-visible,
  ui-carousel-next button:focus-visible,
  ui-segmented-control-item button:focus-visible,
  ui-pagination-link button:focus-visible,
  ui-pagination-previous button:focus-visible,
  ui-pagination-next button:focus-visible,
  ui-rating-item:focus-visible {
    outline: 2px solid var(--rdf-a2ui-focus-ring, var(--rdf-focus-ring, #0369a1));
    outline-offset: 2px;
  }

  ui-popover-trigger button,
  ui-dialog-trigger button,
  ui-tooltip-trigger button,
  ui-hover-card-trigger button {
    border: 1px solid var(--rdf-a2ui-border, #cbd5e1);
    background: var(--rdf-a2ui-surface-subtle, #f8fafc);
    color: var(--rdf-a2ui-link, var(--rdf-link, #0369a1));
    border-radius: 0.4rem;
    padding: 0.25rem 0.55rem;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
  }
  ui-popover-content,
  ui-hover-card-content,
  ui-tooltip-content {
    display: block;
    background: #ffffff;
    color: #0f172a;
    border: 1px solid #cbd5e1;
    border-radius: 0.55rem;
    padding: 0.65rem 0.8rem;
    box-shadow: 0 12px 28px rgba(15, 23, 42, 0.14);
    max-width: 320px;
    font-size: 0.8rem;
    z-index: 60;
  }
  ui-tooltip-content {
    background: #0f172a;
    color: #f8fafc;
    border-color: #0f172a;
    padding: 0.35rem 0.6rem;
    font-size: 0.74rem;
  }
  ui-popover-title,
  ui-dialog-title {
    display: block;
    font-weight: 700;
    margin-bottom: 0.25rem;
  }
  ui-popover-description,
  ui-dialog-description {
    display: block;
    color: #475569;
    font-size: 0.8rem;
    word-break: break-word;
  }
  ui-dialog-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.48);
    z-index: 9998;
  }
  ui-dialog-content {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(520px, 90vw);
    max-height: 80vh;
    overflow: auto;
    background: #ffffff;
    color: #0f172a;
    border-radius: 0.75rem;
    padding: 1.15rem;
    border: 1px solid #e2e8f0;
    box-shadow: 0 24px 60px rgba(15, 23, 42, 0.25);
    z-index: 9999;
  }
  ui-dialog-close button,
  ui-popover-close button {
    margin-top: 0.65rem;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
    border-radius: 0.4rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.76rem;
    cursor: pointer;
  }

  ui-avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: 9999px;
    overflow: hidden;
    background: var(--rdf-a2ui-avatar-bg, linear-gradient(135deg, #0369a1, #4338ca));
    color: #ffffff;
    font-weight: 700;
    font-size: 0.85rem;
    flex-shrink: 0;
  }
  ui-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  ui-avatar-fallback {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
  }

  ui-meter,
  ui-progress {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    width: 100%;
  }
  ui-meter-label,
  ui-progress-label {
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--rdf-a2ui-muted, var(--rdf-muted, #475569));
    display: flex;
    justify-content: space-between;
  }
  ui-meter-track,
  ui-progress-track {
    display: block;
    width: 100%;
    height: 8px;
    border-radius: 9999px;
    background: var(--rdf-a2ui-border, #cbd5e1);
    overflow: hidden;
  }
  ui-meter-indicator,
  ui-progress-indicator {
    display: block;
    height: 100%;
    border-radius: 9999px;
    background: linear-gradient(90deg, #0369a1, #0f766e);
    width: var(--ui-meter-percent, var(--ui-progress-percent, 60%));
  }

  ui-rating {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }
  ui-rating-item {
    cursor: pointer;
    font-size: 1rem;
    color: var(--rdf-a2ui-rating-empty, var(--rdf-rating-empty, #64748b));
  }
  ui-rating-item[data-filled],
  ui-rating-item[aria-checked="true"] {
    color: var(--rdf-a2ui-rating-filled, var(--rdf-rating-filled, #b45309));
  }

  ui-timeline {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-left: 0.35rem;
  }
  ui-timeline-item {
    display: grid;
    grid-template-columns: 14px 1fr;
    gap: 0.55rem;
    align-items: start;
  }
  ui-timeline-marker {
    width: 10px;
    height: 10px;
    margin-top: 0.25rem;
    border-radius: 9999px;
    background: #0284c7;
    border: 2px solid #bae6fd;
  }
  ui-timeline-time {
    display: block;
    font-family: ui-monospace, monospace;
    font-size: 0.72rem;
    color: var(--rdf-a2ui-accent, var(--rdf-accent, #0369a1));
    font-weight: 600;
  }
  ui-timeline-title {
    display: block;
    font-size: 0.85rem;
    font-weight: 600;
    color: var(--rdf-a2ui-fg, var(--rdf-fg, #0f172a));
  }
  ui-timeline-description {
    display: block;
    font-size: 0.78rem;
    color: var(--rdf-a2ui-muted, var(--rdf-muted, #475569));
  }

  ui-carousel {
    display: block;
    border: 1px solid #e2e8f0;
    border-radius: 0.75rem;
    padding: 0.75rem;
    background: #ffffff;
  }
  ui-carousel-viewport {
    display: block;
    overflow: hidden;
  }
  ui-carousel-content {
    display: flex;
    gap: 0.75rem;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
  }
  ui-carousel-item {
    flex: 0 0 min(280px, 85%);
    scroll-snap-align: start;
    border: 1px solid #e2e8f0;
    border-radius: 0.6rem;
    padding: 0.75rem;
    background: #f8fafc;
  }
  ui-carousel-previous button,
  ui-carousel-next button {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    border-radius: 0.4rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.75rem;
    cursor: pointer;
    margin-top: 0.5rem;
    margin-right: 0.35rem;
  }

  ui-segmented-control {
    display: inline-flex;
    background: #f1f5f9;
    padding: 0.2rem;
    border-radius: 0.5rem;
    gap: 0.2rem;
  }
  ui-segmented-control-item button {
    border: none;
    background: transparent;
    padding: 0.25rem 0.6rem;
    border-radius: 0.35rem;
    font-size: 0.76rem;
    font-weight: 600;
    color: #475569;
    cursor: pointer;
  }
  ui-segmented-control-item[data-selected] button {
    background: #ffffff;
    color: #0f172a;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  }

  ui-pagination-list {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    list-style: none;
    padding: 0;
  }
  ui-pagination-link button,
  ui-pagination-previous button,
  ui-pagination-next button {
    border: 1px solid #cbd5e1;
    background: #ffffff;
    border-radius: 0.35rem;
    padding: 0.25rem 0.5rem;
    font-size: 0.76rem;
    cursor: pointer;
  }

  ui-tree {
    display: block;
    font-size: 0.82rem;
  }
  ui-tree-item {
    display: block;
    padding: 0.2rem 0;
  }
  ui-tree-group {
    display: block;
    padding-left: 1rem;
    border-left: 1px dashed #cbd5e1;
    margin-left: 0.4rem;
  }
`;
