# 安全策略

简体中文 · [English](SECURITY.en.md)

## 支持的版本

当前维护 `main` 分支的最新构建（游戏内「关于」显示为 v0.6）。

| 版本 | 是否接收安全修复 |
| --- | --- |
| `main`（线上 Pages 构建） | 是 |
| 更早的归档提交 / 分支 | 否 |

## 报告漏洞

请**不要**在公开 Issue 中披露漏洞细节。优先使用 GitHub 的私密漏洞报告：

- 打开仓库 **Security → Advisories → Report a vulnerability**，或直接访问
  <https://github.com/lightningmc418/abu-fishing-boat/security/advisories/new>

报告中请尽量包含：

1. 受影响的页面或提交（`git rev-parse HEAD`）、浏览器与系统；
2. 复现步骤或最小复现代码；
3. 影响范围（如 XSS、存档丢失、任意代码执行等）；
4. 如方便，给出修复建议。

## 处理范围

本项目是纯前端的单机网页游戏，没有后端账号体系与服务端数据。重点关注：

- 存档（`localStorage`）读取/迁移时的注入或崩溃；
- 外部链接、Markdown/HTML 渲染处的 XSS；
- 构建链与依赖中的已知漏洞（由 Dependabot 与 CodeQL 持续检查）。

确认后会尽快在 `main` 修复并发布，修复提交说明中会致谢报告者（如你希望匿名请注明）。
