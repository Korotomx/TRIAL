# 部署记录

| 日期 | 版本 | 链接 | 验证 |
|---|---|---|---|
| 2026-11-21 | v0.1 静态图 | https://prereq-graph-za77za4aexl.qoder.zone/ | 公开访问；无痕免登录；HTTP 200；控制台无错误 |
| 2026-11-22 | v0.2 Backward | https://prereq-graph-za77za4aexl.qoder.zone/ | 公网 `<title>Backward</title>`；live smoke 4/4；390 真视口无横向滚动 |
| 2026-12-28 | v0.5 Study Plan + 真实 LLM 修复 | https://prereq-graph-za77za4aexl.qoder.zone/ | 资产与本地 dist 一致；live smoke 4/4；真实 DeepSeek 配置已更新；本地真实后端浏览器 QA 13/13 |

## 当前发布（2026-12-28）

- 分支 / commit：`main` @ `fa2b0d0`（PR #2 `verify/real-llm-acceptance` 合并；含 PR #1 `refurb/backward-fix` 的 Study Plan/持久化/prompt 修复）
- 构建：WSL Node 26 `npm run build`，输出 `dist`；functions 目录 `functions/app`
- 发布：`qoderclicn sites prepare_site` → `publish_site`（actionId `a626e0aa-763c-465e-bad6-e459269cbba9`，publishOperationId `01a2bb05-54bf-7a46-a127-4be32d4d55cf`，verificationOperationId `01a2bb05-0151-78f8-a01c-d5e5bb02a6be`）
- 公网：https://prereq-graph-za77za4aexl.qoder.zone/
- 站点名：Backward
- Secrets：2026-12-28 更新为 DeepSeek `https://api.deepseek.com/v1` + `deepseek-flash`（新 key）
- 验证：live smoke 4/4（health / targets / expand / states，带 `--expect-version backward`）；公网 `assets/index-DY-iB_8a.js`、`assets/index-oGTHjCzN.css` 与本地 dist 一致；真实后端浏览器 QA 13/13（Study Plan 默认视图、行内展开、标懂、Graph、刷新恢复、390px 无横向滚动、0 控制台错误）

## 上一版与回滚

- 上一版：v0.2 Backward（2026-11-22，deployment `01a201f4-ddb7-7859-8e37-c4078d55f770`，release `01a201f5-0ac8-791b-b8a8-b872064ff332`）；更早 v0.1 静态图，deployment `01a1fe63-29a4-752b-bfa3-d61136ac7ee2`，release `01a1fe63-430a-737f-9daa-27171799d69a`
- 回滚：在 Qoder Sites 的发布历史里选择上一版 release 重新发布；或切回对应 commit（例如 `31b60e4`）后重新构建发布

## expand 冒烟测试（P7.5 起需要 paperText）

```bash
curl -sS -X POST https://prereq-graph-za77za4aexl.qoder.zone/functions/v1/app/expand \
  -H 'content-type: application/json' \
  -H 'origin: https://prereq-graph-za77za4aexl.qoder.zone' \
  --data @dev/expand-layer.json \
  | jq '{ok, status, verification, children: [.children[] | {title, verified: .source.verified, support: .source.support, confidence}]}'
```

预期：`verification.checked > 0`；`substringDropped + semanticDropped` 为被删的假引文数；保留下来的 child 都带 `source.verified: true` 和 `support: yes|partial`。若 `unchecked > 0`，说明核验模型调用失败（服务端会 `console.error('verify_...')`），节点仍返回但未过语义核验。

## 备注

- 每次重新发布后，如果 URL 变化，更新本表。
- 作品帖最终使用最新链接；帖子提交后仍可修改。
- Qoder Sites 会注入不可去除的 AI 内容标识（页面右下角），属正常现象。

## Secrets（Qoder Sites Functions）

- `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL`：必需。
- `LLM_JUDGE_MODEL`：可选。引文语义核验单独用的模型（建议用更快的），缺省回退 `LLM_MODEL`。
- `LLM_DISABLED` 设为 `1` 或 `true` 后，`/targets`、`/expand`、`/figures` 返回 503 `service_disabled`。通过 `/functions/v1/app/health` 检查必需配置是否齐全（`llmConfigured`）和开关是否开启服务（`llmEnabled`）。停服时健康检查仍返回 200。
- `LLM_MAX_TOKENS=3000` 和 `LLM_MAX_ATTEMPTS_PER_REQUEST=12` 分别限制单次输出和单个业务请求的实际上游调用数，回退、修复和核验也计入。
- `LLM_DAILY_TOKEN_BUDGET=500000` 和 `LLM_DAILY_CALL_BUDGET=300` 为单实例 24 小时默认预算。调用前按输入字符数加输出上限预留，响应中有 `usage.total_tokens` 时按实结算。预算不足返回 429 `budget_exhausted` 和 `Retry-After`。实例重启会清零，多实例各自计数，仍需监控供应商账单。
- `ALLOWED_ORIGINS` 默认留空。若代理导致站点同源请求收到 403 `forbidden_origin`，先核对转发的 URL 和 Origin，再按需填入可信来源（含协议和非默认端口，逗号分隔，不带路径）。
