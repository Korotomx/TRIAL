# 部署记录

| 日期 | 版本 | 链接 | 验证 |
|---|---|---|---|
| 2026-11-21 | v0.1 静态图 | https://prereq-graph-za77za4aexl.qoder.zone/ | 公开访问；无痕免登录；HTTP 200；控制台无错误 |
| 2026-11-22 | v0.2 Backward | https://prereq-graph-za77za4aexl.qoder.zone/ | 公网 `<title>Backward</title>`；live smoke 4/4；390 真视口无横向滚动 |

## 当前发布（2026-11-22）

- 分支 / commit：`feat/backward-pixel-ui` @ tag `v0.2-backward`（含 `5e568c6`；设计基线 `69ac98e`）
- 构建：Windows `npm run build`，输出 `dist`；functions 目录 `functions`
- 公网：https://prereq-graph-za77za4aexl.qoder.zone/
- 站点名：Backward
- 验证：live smoke 4/4（health / targets / expand / states，带 `--expect-version backward`）；390 真视口 `scrollWidth=390`；默认输入框为空
- 发布记录：deployment `01a201f4-ddb7-7859-8e37-c4078d55f770`，release `01a201f5-0ac8-791b-b8a8-b872064ff332`

## 上一版与回滚

- 上一版：v0.1 Prereq 静态图，deployment `01a1fe63-29a4-752b-bfa3-d61136ac7ee2`，release `01a1fe63-430a-737f-9daa-27171799d69a`
- 回滚：在 Qoder Sites 的发布历史里选择上一版 release 重新发布；或切回对应 commit 后重新构建发布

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
- `RATE_LIMIT_BYPASS`：可选。配置后，请求头 `x-internal-key` 与之相等时跳过限流（仅用于自测/演示）。
