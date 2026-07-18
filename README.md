# ONE VOICE LITE · 极简版手机混音

手机优先的单轨人声后期网页版。首页只有上传音频、选择预设和导出混音，详细参数从右上角蝴蝶入口进入。

固定处理链：

`裁剪 → 循环 → EQ → 长混响 → 短混响 → 导出`

试听使用实时 Web Audio 节点；完整离线渲染只在导出 WAV 时执行。预设保存在浏览器 `localStorage`，也支持 JSON 导入导出，预设不包含音频文件。

## 本地运行

需要 Node.js 22.13 或更新版本。

```bash
npm install
npm run dev
```

## GitHub Pages

`main` 分支更新后会自动构建独立静态版：

https://erosiris11050518-afk.github.io/ov-lite/

本地验证静态构建：

```bash
npm run build:pages
```

## 验证

```bash
npm run typecheck
npm run lint
npm test
```

## 压缩小蝴蝶图片

脚本需要 Python 3 和 Pillow，默认将 `public/butterfly-guide.png` 原地缩到
`384 × 256` 以内并压缩为 128 色透明 PNG。已经优化的图片重复执行会自动跳过。

```bash
python3 scripts/optimize-butterfly.py
```

也可以指定其他输入、输出和尺寸：

```bash
python3 scripts/optimize-butterfly.py input.png --output output.png --max-width 384 --max-height 256
```
