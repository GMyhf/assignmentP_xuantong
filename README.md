# 化学数值实验室

三个可离线运行的计算化学小实验（串联反应动力学、¹³C 谱结构筛选、二元正规溶液相平衡），全部代码在 [`yhf大作业/`](yhf大作业/) 目录下。

- 入口：用浏览器打开 [`yhf大作业/index.html`](yhf大作业/index.html)，无需安装依赖或联网。
- 说明：总说明见 [`yhf大作业/README.md`](yhf大作业/README.md)，各实验的模型、算法与验证见子目录中的 README。
- 测试：需要 Node.js 22 或更高版本。

  ```sh
  cd yhf大作业
  node --test kinetics/test.cjs spectroscopy/test.cjs thermodynamics/test.cjs
  ```

  共 32 项测试（动力学 12、谱学 9、相平衡 11）。每次 push 和 PR 都会由 GitHub Actions 在 Node 22 / 24 上自动运行。
