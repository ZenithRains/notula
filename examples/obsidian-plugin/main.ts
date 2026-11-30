import { syntaxTree } from '@codemirror/language';
import { Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import { editorLivePreviewField, MarkdownRenderChild, Menu, Notice, Platform, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { createNotulaObsidianPluginClass } from '../../src/integrations/obsidian.js';
import { loadSampledPiano } from '../shared/smplr-piano.js';
import { mountExportControl, renderExportSettings } from './export.js';

export default createNotulaObsidianPluginClass(Plugin, {
  MarkdownRenderChild, PluginSettingTab, Setting, loadSampledPiano,
  livePreview: { Decoration, ViewPlugin, WidgetType, editorLivePreviewField, syntaxTree },
  soundDescription: 'Grand piano (smplr) is the default. It downloads public-domain Steinway samples from smpldsnds.github.io only when you press Play. If loading fails or takes about 2.5 seconds, playback uses Built-in synth (offline).',
  onMountBlock: ctx => mountExportControl(ctx, {
    Menu, isMobile: Platform.isMobile, notice: message => { new Notice(message); },
  }),
  onRenderSettings: renderExportSettings,
});
