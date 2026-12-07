import esbuild from 'esbuild';

const wrxBrowserShimPlugin = {
  name: 'wrx-browser-shim',
  setup(build) {
    build.onResolve({ filter: /[/\\]cli[/\\]run(\.ts|\.js)?$/ }, () => ({
      path: 'wrx-cli-stub',
      namespace: 'wrx-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'wrx-stub' }, () => ({
      contents: 'export async function runWrxCli() {}',
      loader: 'js',
    }));
  },
};

const targets = [
  {
    entry: 'src/rdf-webcomponents/index.ts',
    outfile: 'public/rdf-webcomponents.js',
  },
  {
    entry: 'src/rdf-webcomponents/components/source-rdf.ts',
    outfile: 'public/source-rdf.js',
  },
  {
    entry: 'src/rdf-webcomponents/components/rdf-lens.ts',
    outfile: 'public/rdf-lens.js',
  },
  {
    entry: 'src/rdf-webcomponents/components/lens-display.ts',
    outfile: 'public/lens-display.js',
  },
  {
    entry: 'src/rdf-webcomponents/components/a2ui-display.ts',
    outfile: 'public/a2ui-display.js',
  },
  {
    entry: 'src/rdf-webcomponents/components/link-orchestration.ts',
    outfile: 'public/link-orchestration.js',
  },
];

async function main() {
  await Promise.all(
    targets.map(({ entry, outfile }) =>
      esbuild.build({
        entryPoints: [entry],
        bundle: true,
        platform: 'browser',
        format: 'esm',
        target: 'es2022',
        tsconfig: 'tsconfig.webcomponents.json',
        outfile,
        plugins: [wrxBrowserShimPlugin],
        define: {
          'process.env.NODE_ENV': '"production"',
        },
      }),
    ),
  );
  console.log(`Built ${targets.length} web component bundles in public/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
