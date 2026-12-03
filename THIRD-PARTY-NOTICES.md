# 第三方组件声明

本项目（Gomoku Online，以 GNU GPL v3.0 发布）随附或依赖以下第三方作品。
它们各自遵循自己的许可，不受本项目 GPL-3.0 的约束；分发本项目的修改版时，
请一并保留下列许可与署名。

---

## Font Awesome Free 6.5.2

- 文件位置：`assets/vendor/fontawesome/`（`css/all.min.css`、`webfonts/*.woff2`）
- 版权：Copyright (c) Fonticons, Inc.
- 许可：
  - **图标（Icons）**：CC BY 4.0 — <https://creativecommons.org/licenses/by/4.0/>
  - **字体（Fonts）**：SIL Open Font License 1.1 — <https://scripts.sil.org/OFL>
  - **代码（Code）**：MIT License
- 官方许可说明：<https://fontawesome.com/license/free>
- 完整许可文本已随附于 `assets/vendor/fontawesome/LICENSE.txt`。

> 使用本项目时请保留上述署名（"Font Awesome Free by Fonticons, Inc."）。
> CC BY 4.0 与 GPL-3.0 兼容，字体按 SIL OFL 1.1 独立授权。

## Tailwind CSS 3.4.17

- 文件位置：`assets/tailwind.css`（构建产物）、`assets/src/input.css`、`tailwind.config.js`
- 版权：Copyright (c) Tailwind Labs, Inc.
- 许可：MIT License — <https://github.com/tailwindlabs/tailwindcss/blob/master/LICENSE>
- 构建工具仅在开发时需要（`package.json` 的 `devDependencies`），部署产物不依赖 Node。

## 浏览器 / 测试工具

`tests/` 下的脚本使用 Python 标准库、Node.js 内置模块，以及本机已安装的
Microsoft Edge（用于 CDP 渲染测试）。它们不是运行本项目所必需的依赖。

---

如果发现遗漏的第三方作品，欢迎提 issue 补充。
