import { MarkdownRenderChild, Menu, Notice, Platform, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { createNotulaObsidianPluginClass } from '../../src/integrations/obsidian.js';
import { loadSampledPiano } from '../shared/smplr-piano.js';
import { mountExportControl, renderExportSettings } from './export.js';

export default createNotulaObsidianPluginClass(Plugin, {
  MarkdownRenderChild, PluginSettingTab, Setting, loadSampledPiano,
  onMountBlock: ctx => mountExportControl(ctx, {
    Menu, isMobile: Platform.isMobile, notice: message => { new Notice(message); },
  }),
  onRenderSettings: renderExportSettings,
});
