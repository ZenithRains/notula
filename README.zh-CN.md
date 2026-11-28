<div align="center">
  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
      <img src="docs/assets/wordmark-light.svg" alt="Notula" width="220">
    </picture>
  </p>
  <p>
    <a href="https://github.com/ZenithRains/notula/actions/workflows/ci.yml"><img src="https://github.com/ZenithRains/notula/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-78716c?style=flat-square" alt="License: MIT"></a>
    <img src="https://img.shields.io/badge/runtime_deps-0-78716c?style=flat-square" alt="0 runtime deps">
    <img src="https://img.shields.io/badge/index-107%20kB%20gz-78716c?style=flat-square" alt="Index: about 107 kB gzip">
  </p>
</div>

Notula 将短小的乐谱片段渲染为 SVG，可嵌入网页和 Markdown。

[本地 Playground](#local-playground) · [语法](docs/SYNTAX.md) · [集成](docs/INTEGRATIONS.md) · [llms.txt](llms.txt) · [English](README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="《致爱丽丝》开头的钢琴大谱表，含跨谱表符杠" width="840">
</picture>

*贝多芬《致爱丽丝》，WoO 59，弱起及第 1 至 4 小节（Poco moto）。跨谱表重新排版，以纯 SVG 路径绘制。* [诺尔版，1867 年](https://www.lvbeethoven.org/wp-content/uploads/2018/12/Nohl_02.jpg)

## 快速开始

```ts
import { renderToString } from 'notula';
import { playScore } from 'notula/audio';

const source = String.raw`\clef treble \time 3/4 c'4 e' g' | c''2. |.`;
const svg = renderToString(source, { standalone: true });

// 在浏览器中由点击等用户操作触发播放。
playScore(source, { bpm: 96 });
```

从浏览器点击事件调用播放函数。默认音色由 Web Audio 在本地合成。采样钢琴可通过 `AudioVoiceBackend` 接入，示例见[集成指南](docs/INTEGRATIONS.md#optional-sampled-piano)。

<a name="local-playground"></a>
### 本地 Playground

在仓库目录中运行以下命令，然后打开终端显示的地址。

```sh
npm ci && npm run dev
```

发布到 npm 前，可运行 `npm run build:lib` 后用 `npm pack` 打包，并将生成的压缩包安装到应用中。使用 Node.js 22.18 或更新版本时，可在构建后运行 `npm run docs:assets` 重新生成下方预览和页首图标。

## 和声分析

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pedagogy-dark.svg">
  <img src="docs/assets/pedagogy-light.svg" alt="肖邦 C 小调前奏曲，低音谱表下方标有罗马数字" width="840">
</picture>

*肖邦《C 小调前奏曲》，Op. 28 No. 20，第 1 至 4 小节（Largo）。低音谱表下方附有编者添加的罗马数字和声分析。* [布赖特科普夫与黑特尔版，1839 年](https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=32)

## 华彩段

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cadenza-dark.svg">
  <img src="docs/assets/cadenza-light.svg" alt="A 小调钢琴华彩段，包含倚音、五连音、颤音、八度线与踏板" width="840">
</picture>

*原创 A 小调钢琴华彩段。自由拍旋律从倚音和五连音展开，经高八度震音后回到带踏板的琶音和弦。*

<details>
<summary>Notula DSL source</summary>

```text
\clef treble \key a \minor \cadenzaOn
\acciaccatura { e'32[ f' gis'] } a'4\p\<
\tuplet 5/4 { b'16[ c'' d'' e'' f''] } e''4\trill |
\ottava 1 a'''8[ gis''' f''' e'''] d'''4\tremolo 32\f \ottava 0 |
b'8[ gis'] <a c' e' a'>2\arpeggio\pp\sustainOn r4\sustainOff |.
```

</details>

## 架构、规范与净室实现

四层纯函数流水线依次将 DSL 解析为 AST、转换为音乐中间表示（Music IR）、生成排版树（LayoutTree），最后输出 SVG 或挂载到 DOM。Web Audio 从 Music IR 生成播放时间线。排版树以谱线间距 `sp` 为单位，坐标向上为正，五线谱中线为 `y = 0`。同一套几何数据既可输出以 `<path>` 表示音乐字形的独立 SVG，也可通过 `createElementNS` 直接挂载到 DOM，无需 `innerHTML`。

记谱参考 Elaine Gould 的 *Behind Bars*、Ted Ross 的 *The Art of Music Engraving and Processing* 和 Gardner Read 的 *Music Notation*。时值间距采用非线性模型，参考 John S. Gourlay（1987）的 *Spacing a Line of Music*（OSU-CISRC-10/87-TR35）。`scripts/` 提供可重复运行的提取脚本，用于生成字形度量和轮廓，数据来自 W3C 音乐记谱社区组的 SMuFL 与 Steinberg 的 Bravura 1.482（SIL OFL 1.1）。[SMuFL 1.4](https://www.w3.org/2021/03/smufl14/) · [Bravura 1.482](https://github.com/steinbergmedia/bravura/releases/tag/bravura-1.482) · [第三方许可声明](THIRD_PARTY_NOTICES.md)

Notula 采用 MIT 许可，核心引擎以净室方式独立实现。`spec/` 下的 16 份 Markdown 文档记录排版规范和审查要求。测试检查其中的几何不变量，并运行确定性模糊测试及包含原创巴赫风格众赞歌的曲目语料测试。

Notula 面向网页、Markdown 与教学材料，支持从单个行内符号到约 16 小节的自适应谱例。多页桌面出版和分谱提取超出项目范围。
