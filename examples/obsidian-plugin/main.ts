import { MarkdownRenderChild, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { createNotulaObsidianPluginClass } from '../../src/integrations/obsidian.js';
import { loadSampledPiano } from '../shared/smplr-piano.js';

export default createNotulaObsidianPluginClass(Plugin, {
  MarkdownRenderChild, PluginSettingTab, Setting, loadSampledPiano,
});
