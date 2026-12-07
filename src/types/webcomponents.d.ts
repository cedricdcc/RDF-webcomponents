import type { DetailedHTMLProps, HTMLAttributes } from "react";

type SourceRdfProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  url?: string;
  config?: string;
  strategy?: string;
  "discovery-mode"?: string;
  "cors-proxy"?: string;
  timeout?: number;
};

type RdfLensProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  config?: string;
};

type LensDisplayProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  template?: string;
};

type A2uiDisplayProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  mode?: string;
  theme?: string;
  "follow-links"?: boolean;
  config?: string;
};

type LinkOrchestrationProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  "config-src"?: string;
  "debounce-ms"?: number;
  "max-concurrent-pipelines"?: number;
  "allow-recursive"?: boolean;
};

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "source-rdf": SourceRdfProps;
      "rdf-lens": RdfLensProps;
      "lens-display": LensDisplayProps;
      "a2ui-display": A2uiDisplayProps;
      "link-orchestration": LinkOrchestrationProps;
    }
  }
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "source-rdf": SourceRdfProps;
      "rdf-lens": RdfLensProps;
      "lens-display": LensDisplayProps;
      "a2ui-display": A2uiDisplayProps;
      "link-orchestration": LinkOrchestrationProps;
    }
  }
}

export {};
