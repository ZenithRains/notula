import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { minify as terserMinify } from 'terser';
import { defineConfig, normalizePath, transformWithEsbuild } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

// These fields belong to internal records. Leave exported AST, IR, SVG and
// layout objects, as well as plugin host properties, at their original names.
const analysisFields = [
  'barPos', 'cadenzaActive', 'counters', 'depthExceeded', 'durationDen', 'endIdx', 'endSpan',
  'explicitTimeSeen', 'extraBeams', 'graceBlock', 'initialStemRole', 'inPolyphony', 'inTuplet',
  'openBracket', 'partialCapacity', 'pendingPartial', 'pitchMeta', 'sourceOrder', 'staffIndex',
  'allowEmptyMeasureFallback', 'allowPartialDeclaration', 'allowStaffSwitch',
  'blockStartIdx', 'cadenzaEventIds', 'eventsStopped', 'eventWarned',
  'endCadenzaActive', 'endClef', 'endDots', 'endDurationDen', 'endExplicitTimeSeen',
  'endKey', 'endOpenBracket', 'endOpeningBarline', 'endPendingClef', 'endPendingKey',
  'endShowClef', 'endShowKey', 'endShowTime', 'explicitPerPitch',
  'fromMeasureIndex', 'highlightStack', 'lastCommittedClef', 'lastCommittedKey',
  'manualRanges', 'measureWarned', 'openSpan', 'openStartIdx', 'overrideSignatures',
  'overrideTailSignature', 'pendingClef', 'pendingKey', 'rawHairpins', 'rawPedals',
  'rawPitches', 'rawVoltas', 'relativeStack', 'sigChangeMeasures', 'staffBudget',
  'startMeasureIndex', 'suppressUnclosedBracketWarning', 'visualStaffByVoice',
];
const layoutFields = [
  'aboveItems', 'accidentals', 'bBoxNE0', 'belowItems', 'boxes', 'byEndEventId', 'endIndex', 'endM',
  'glyph', 'headBoundY', 'lastMaxWidthSp', 'localMaxY', 'localMinY', 'localTargetLeftX',
  'lowestHead', 'minClearance', 'orderIdx', 'outChildren', 'parens', 'perStaffItems', 'polygons', 'rects',
  'refDiatonicPitch', 'shapes', 'slotW', 'spec', 'springW', 'staffStep', 'startIndex', 'startM', 'stem',
  'stems', 'topRel',
  'acciaccaturaSlurSource', 'allEventsSpanEnd', 'anchorOffsetX', 'anchorRelX',
  'anchorX', 'anchorXByEventId', 'barlines', 'baseClef', 'beatSlices', 'belowLabelLocal', 'breathGlyph',
  'chordSymbolLocal', 'digitCenterX', 'dynamicItems', 'dynamicLocal', 'endDynEventId',
  'endShared', 'finalWidth', 'gapBefore', 'graceItems', 'hairpinItems', 'headBoundsByEventId',
  'heads', 'inkMaxX', 'inkMinX', 'isBeamed', 'isCompact',
  'ledgerLines', 'leftExtent', 'leftFraction', 'leftInkRel', 'leftX', 'localCenter', 'lowestParenMinY', 'maxYRel',
  'measureIdx', 'measureSlicesX', 'minAnchorSpan', 'minYRel', 'mIdx',
  'openingBarlines', 'outgoingSlurEventIds', 'outgoingTieEventIds', 'ownerStaffIdx',
  'parentheses', 'placedColumns', 'placedDynamics',
  'preambleInkRightByStaff', 'preambleItemsByStaff', 'rightExtent', 'sameMeasureTiePrevIds',
  'refStaffStep', 'relMaxX', 'relMinX', 'restGlyph', 'rightEdgeX', 'rightFraction',
  'rightInkRel', 'sliceXByEventId', 'slots',
  'slurDownStemTargetIds', 'slurTargetIds', 'spacerDynamics', 'spacerDynamicsByBeat',
  'staffEvents', 'staffIdx', 'staffOrderIdx', 'staffRightX', 'startDynEventId',
  'startShared', 'stemCenterXRel', 'stemDir', 'suppress',
  'suppressTempos', 'systemIdx', 'tieTargetIds', 'topStartTimeSigMinX', 'totalSpringWeight',
  'tremoloGlyph', 'unBeamedFlag', 'unBeamedStem', 'unisonMergedIntoV1', 'voiceIdx', 'xEnd', 'xStart',
];

const analyzeModule = normalizePath(resolve(__dirname, 'src/ir/analyze.ts'));
const layoutDirectory = normalizePath(resolve(__dirname, 'src/layout')) + '/';
const metricsDirectory = normalizePath(resolve(__dirname, 'src/metrics')) + '/';
const audioPlayer = normalizePath(resolve(__dirname, 'src/audio/player.ts'));
const obsidianEntry = normalizePath(resolve(__dirname, 'src/integrations/obsidian.ts'));
const streamingModule = normalizePath(resolve(__dirname, 'src/integrations/streaming.ts'));
const lilypondEntry = normalizePath(resolve(__dirname, 'src/lilypond/index.ts'));
const audioFields = [
  'activeCallback', 'activeNodes', 'approx', 'audioContext', 'baseStart', 'beatEnd', 'beatSec', 'callerBackend',
  'clearClockLoops', 'cutoffHz', 'defaultSampleFetcher', 'disposing', 'downSec', 'durSec', 'endOccIdx',
  'hammer', 'holdSec', 'isHairpin', 'lastElapsedSec', 'lastTotalDurationSec', 'masterGain', 'measureEnd', 'nextEntry',
  'occIdx', 'occStartSec', 'onsetGroups', 'onsetSec', 'pendingLoad', 'playing', 'pollTimer', 'prevActiveKey', 'rafId', 'reverb',
  'resetState', 'restoreOnEntry', 'resumeTimer', 'sampleMidi', 'saveOnEntry', 'scheduleNote',
  'secPerWhole', 'sessionBackend', 'shortest', 'startOccIdx', 'stopInternal', 'stopTime', 'subscribers',
  'sustainVel', 'upSec', 'voltaReentry', 'wave',
];
const obsidianFields = [
  'cleanups', 'extraSettings', 'generation', 'liveBlocks', 'loadingTimer',
  'persistSettings', 'playback', 'registerSettings', 'saveQueue', 'saveSetting', 'startScroll', 'updateSettings',
];
// Only include internal properties. The scanner uses builtins such as RegExp match.index.
const lilypondFields = [
  'bar', 'boundTokens', 'english', 'parts', 'previousTokenEnd',
  'sourceOffset', 'tokenText', 'writeFragment',
];

// Chrome 87 and Edge 88 support optional chaining. Keep esbuild's lowering
// for chunks using spread arguments within a chain, which those engines mishandle.
function hasOptionalSpreadCall(node: unknown, inChain = false): boolean {
  if (Array.isArray(node)) return node.some(child => hasOptionalSpreadCall(child, inChain));
  if (!node || typeof node !== 'object' || !('type' in node)) return false;
  const chained = inChain || node.type === 'ChainExpression';
  if (chained && node.type === 'CallExpression' && 'arguments' in node && Array.isArray(node.arguments) &&
      node.arguments.some(argument => argument.type === 'SpreadElement')) return true;
  return Object.values(node).some(child => hasOptionalSpreadCall(child, chained));
}

function fieldPattern(fields: string[]): RegExp | undefined {
  return fields.length ? new RegExp(`^(?:${fields.join('|')})$`) : undefined;
}

export default defineConfig(({ mode }) => ({
  publicDir: false,
  plugins: [
    {
      name: 'notula-es-minify',
      enforce: 'post',
      async renderChunk(code, chunk) {
        const audio = Object.hasOwn(chunk.modules, audioPlayer) ? audioFields : [];
        const obsidian = Object.hasOwn(chunk.modules, obsidianEntry) ? obsidianFields : [];
        // Integration records and the scanner prefix their private properties with an underscore.
        const chat = Object.hasOwn(chunk.modules, streamingModule) ? ['_[a-zA-Z][a-zA-Z0-9]*'] : [];
        const out = await transformWithEsbuild(code, chunk.fileName, {
          minify: true,
          format: 'esm',
          target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
          supported: { 'optional-chain': !hasOptionalSpreadCall(this.parse(code)) },
          // Rename class fields before esbuild lowers their initializers to string keys.
          mangleProps: fieldPattern([...audio, ...obsidian, ...chat]),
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
        const fields = fieldPattern([...analysis, ...layout, ...lilypond]);
        const out = await terserMinify(code, {
          module: true,
          ecma: 2020,
          compress: { passes: 3 },
          mangle: fields ? { properties: { regex: fields } } : true,
          format: { comments: false, quote_style: 2 },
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
    rollupOptions: {
      output: mode === 'element' ? { inlineDynamicImports: true } : {
        chunkFileNames: 'c-[hash].js',
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          // The encoded Bravura data compresses separately from engraving code.
          if (normalizePath(id).startsWith(metricsDirectory)) return 'metrics';
        },
      },
    },
    lib: {
      entry: mode === 'element' ? { element: resolve(__dirname, 'src/integrations/element.ts') } : {
        index: resolve(__dirname, 'src/index.ts'),
        audio: resolve(__dirname, 'src/audio/index.ts'),
        integrations: resolve(__dirname, 'src/integrations/index.ts'),
        lilypond: resolve(__dirname, 'src/lilypond/index.ts'),
        obsidian: resolve(__dirname, 'src/integrations/obsidian.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    // Ship maps separately from the JavaScript counted in the runtime budget.
    sourcemap: 'hidden',
    minify: false,
  },
}));
