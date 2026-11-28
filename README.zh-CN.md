# Notula

Notula 将短小的乐谱片段渲染为 SVG，可嵌入网页和 Markdown。

[在线试用](https://zenithrains.github.io/notula/) · [语法](docs/SYNTAX.md) · [English](README.md)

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

在本地仓库中运行以下命令，启动交互式排版页面。

```sh
npm ci && npm run dev
```

软件包发布到 npm 前，请从源码构建。运行 `npm run build:lib`，构建产物位于 `dist-lib/`。使用 Node 22.18 或更新版本时，可在构建后运行 `npm run docs:assets` 重新生成预览谱例。

## 和声分析

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pedagogy-dark.svg">
  <img src="docs/assets/pedagogy-light.svg" alt="肖邦 C 小调前奏曲，低音谱表下方标有罗马数字" width="840">
</picture>

*肖邦《C 小调前奏曲》，Op. 28 No. 20，第 1 至 4 小节（Largo）。低音谱表下方附有编者添加的罗马数字和声分析。* [布赖特科普夫与黑特尔版，1839 年](https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=32)

## 参考

[语法](docs/SYNTAX.md) · [Markdown 与 Obsidian 集成](examples/obsidian-plugin/README.md) · [MIT 许可证](LICENSE) · [第三方许可声明](THIRD_PARTY_NOTICES.md)
