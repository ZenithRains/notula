import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify as terserMinify } from 'terser';
import { defineConfig, normalizePath, transformWithEsbuild } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

// These fields belong to internal records. Leave exported AST, IR, SVG and
// layout objects, as well as plugin host properties, at their original names.
const analysisFields = [
  'allowEmptyMeasureFallback', 'allowPartialDeclaration', 'allowStaffSwitch',
  'blockStartIdx', 'cadenzaEventIds', 'eventsStopped', 'eventWarned',
  'endCadenzaActive', 'endClef', 'endDots', 'endDurationDen', 'endExplicitTimeSeen',
  'endKey', 'endOpenBracket', 'endOpeningBarline', 'endPendingClef', 'endPendingKey',
  'endShowClef', 'endShowKey', 'endShowTime', 'endTime', 'explicitPerPitch',
  'fromMeasureIndex', 'highlightStack', 'lastCommittedClef', 'lastCommittedKey',
  'manualRanges', 'measureWarned', 'openSpan', 'openStartIdx', 'overrideSignatures',
  'overrideTailSignature', 'pendingClef', 'pendingKey', 'rawHairpins', 'rawPedals',
  'rawPitches', 'rawVoltas', 'relativeStack', 'sigChangeMeasures', 'staffBudget',
  'startMeasureIndex', 'suppressUnclosedBracketWarning', 'visualStaffByVoice',
];
const layoutFields = [
  'acciaccaturaSlurSource', 'allEventsSpanEnd', 'anchorOffsetX', 'anchorRelX',
  'anchorX', 'anchorXByEventId', 'barlines', 'baseClef', 'beatSlices', 'belowLabelLocal', 'breathGlyph',
  'chordSymbolLocal', 'digitCenterX', 'dynamicItems', 'dynamicLocal', 'endDynEventId',
  'endOffset', 'endShared', 'finalWidth', 'gapBefore', 'graceItems', 'hairpinItems', 'headBoundsByEventId',
  'heads', 'inkMaxX', 'inkMinX', 'isBeamed', 'isCompact',
  'ledgerLines', 'leftExtent', 'leftFraction', 'leftInkRel', 'leftX', 'localCenter', 'lowestParenMinY', 'maxYRel',
  'measureIdx', 'measureSlicesX', 'minAnchorSpan', 'minYRel', 'mIdx', 'naturalWidth',
  'openingBarlines', 'outgoingSlurEventIds', 'outgoingTieEventIds', 'ownerStaffIdx',
  'parentheses', 'placedColumns', 'placedDynamics',
  'preambleInkRightByStaff', 'preambleItemsByStaff', 'rightExtent', 'sameMeasureTiePrevIds',
  'refStaffStep', 'relMaxX', 'relMinX', 'restGlyph', 'rightEdgeX', 'rightFraction',
  'rightInkRel', 'sliceXByEventId', 'slots',
  'slurDownStemTargetIds', 'slurTargetIds', 'spacerDynamics', 'spacerDynamicsByBeat',
  'staffEvents', 'staffIdx', 'staffOrderIdx', 'staffRightX', 'startDynEventId', 'startOffset',
  'startShared', 'stemCenterXRel', 'stemDir', 'suppress',
  'suppressTempos', 'systemIdx', 'tieTargetIds', 'topStartTimeSigMinX', 'totalSpringWeight',
  'tremoloGlyph', 'unBeamedFlag', 'unBeamedStem', 'unisonMergedIntoV1', 'voiceIdx', 'xEnd', 'xStart',
];

const analyzeModule = normalizePath(resolve(__dirname, 'src/ir/analyze.ts'));
const layoutDirectory = normalizePath(resolve(__dirname, 'src/layout')) + '/';
const lilypondEntry = normalizePath(resolve(__dirname, 'src/lilypond/index.ts'));
// Only include internal properties. The scanner uses builtins such as RegExp match.index.
const lilypondFields = [
  'bar', 'boundTokens', 'english', 'notation', 'parts', 'previousTokenEnd',
  'sourceOffset', 'tokenText', 'writeFragment',
];

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: 'notula-es-minify',
      enforce: 'post',
      async renderChunk(code, chunk) {
        const out = await transformWithEsbuild(code, chunk.fileName, {
          minify: true,
          format: 'esm',
          target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
          sourcemap: true,
        });
        return { code: out.code, map: out.map };
      },
    },
    {
      name: 'notula-terser-compress',
      enforce: 'post',
      async renderChunk(code, chunk, _options, { chunks }) {
        const analysis = Object.hasOwn(chunk.modules, analyzeModule) ? analysisFields : [];
        const containsLayout = (modules: typeof chunk.modules) =>
          Object.keys(modules).some(id => id.startsWith(layoutDirectory));
        // All members of a layout record must be renamed in the same pass.
        const layout = containsLayout(chunk.modules) && !Object.values(chunks).some(
          other => other.fileName !== chunk.fileName && containsLayout(other.modules)
        ) ? layoutFields : [];
        const lilypond = Object.hasOwn(chunk.modules, lilypondEntry) ? lilypondFields : [];
        const fields = [...analysis, ...layout, ...lilypond];
        const out = await terserMinify(code, {
          module: true,
          ecma: 2020,
          compress: { passes: 3 },
          mangle: fields.length ? {
            properties: { regex: new RegExp(`^(?:${fields.join('|')})$`) },
          } : true,
          format: { comments: false },
          sourceMap: true,
        });
        return out.code !== undefined ? { code: out.code, map: out.map ?? null } : null;
      },
    },
  ],
  build: {
    outDir: 'dist-lib',
    emptyOutDir: false,
    target: 'esnext',
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        audio: resolve(__dirname, 'src/audio/index.ts'),
        integrations: resolve(__dirname, 'src/integrations/index.ts'),
        lilypond: resolve(__dirname, 'src/lilypond/index.ts'),
        obsidian: resolve(__dirname, 'src/integrations/obsidian.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    sourcemap: true,
    minify: false,
  },
});
