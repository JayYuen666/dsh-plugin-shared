# 安全政策 / Security Policy

## 支持版本 / Supported Versions

只对最新发布线提供安全修复 / Security fixes target the latest release line: `0.3.x`。

## 报告漏洞 / Reporting a Vulnerability

请使用 GitHub 的**私密安全通告**，不要开公开 issue / Please use GitHub's **private security advisory**, not a public issue:

https://github.com/JayYuen666/dsh-plugin-shared/security/advisories/new

请附上 / Please include:

- 影响的版本区间 / affected version range
- 最小复现（安装或 import 用例）/ a minimal reproduction (install or import case)
- 影响评估：装载失败、构建期执行、或代码执行 / impact: load failure, build-time execution, or code execution

## 响应期望 / Response Expectations

- 48 小时内确认收到，7 天内给出评估结论与修复计划 / Acknowledged within 48 hours; assessment and fix plan within 7 days
- 修复走 patch 发布（破坏面按 README「版本与兼容」一节处理），并在 CHANGELOG 记录 / Fixes ship as a patch release (breaking surface per the README versioning section) and are recorded in the CHANGELOG

## 范围 / Scope

发布产物（`dist/**`）、随包配置（`config/**`）与构建辅助（`build-*.mjs`、`./lib/build-*`）的装载与执行行为；
不含消费仓自己的构建环境 / The load and execution behavior of the published artifacts (`dist/**`), shipped
config (`config/**`) and build helpers (`build-*.mjs`, `./lib/build-*`); consumer build environments are out of scope.
