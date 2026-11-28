import { MarkdownRenderChild, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { createNotulaObsidianPluginClass } from '../../src/integrations/obsidian.js';

export default createNotulaObsidianPluginClass(Plugin, { MarkdownRenderChild, PluginSettingTab, Setting });
