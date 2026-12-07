import { describe, expect, it } from 'vitest';
import {
  parseA2uiDisplayConfigRdf,
  validateA2uiDisplayConfig,
} from './a2ui-display-config';

describe('a2ui-display config parser', () => {
  it('parses Turtle config properties for a2ui-display', async () => {
    const rdf = `
      @prefix ardf: <https://cedricdcc.github.io/RDF-webcomponents/ns/a2ui-display.ttl#> .
      [] a ardf:A2uiDisplayConfig ;
        ardf:mode "table" ;
        ardf:theme "dark" ;
        ardf:followLinks false ;
        ardf:class "my-surface" ;
        ardf:maxItems 25 .
    `;

    const parsed = await parseA2uiDisplayConfigRdf(rdf, 'turtle', 'test://a2ui-config.ttl');
    expect(parsed.config).toEqual({
      mode: 'table',
      theme: 'dark',
      followLinks: false,
      class: 'my-surface',
      maxItems: 25,
    });
    expect(validateA2uiDisplayConfig(parsed.config)).toEqual([]);
  });

  it('rejects unsupported display modes', async () => {
    const rdf = `
      @prefix ardf: <https://cedricdcc.github.io/RDF-webcomponents/ns/a2ui-display.ttl#> .
      [] a ardf:A2uiDisplayConfig ;
        ardf:mode "carousel-3d" .
    `;

    const parsed = await parseA2uiDisplayConfigRdf(rdf, 'turtle', 'test://a2ui-config.ttl');
    expect(() => validateA2uiDisplayConfig(parsed.config)).toThrow(/Unsupported a2ui-display mode/i);
  });
});
