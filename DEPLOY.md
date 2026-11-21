# 部署记录

| 日期 | 版本 | 链接 | 验证 |
|---|---|---|---|
| 2026-11-21 | v0.1 静态图 | https://prereq-graph-za77za4aexl.qoder.zone/ | 公开访问；无痕免登录；HTTP 200；控制台无错误 |

## expand 冒烟测试（P7.5 起需要 paperText）

```bash
curl -sS -X POST https://prereq-graph-za77za4aexl.qoder.zone/functions/v1/app/expand \
  -H 'content-type: application/json' \
  --data @dev/expand-layer.json \
  | jq '{ok, status, verification, children: [.children[] | {title, verified: .source.verified, support: .source.support, confidence}]}'
```

预期：`verification.checked > 0`；`substringDropped + semanticDropped` 为被删的假引文数；保留下来的 child 都带 `source.verified: true` 和 `support: yes|partial`。若 `unchecked > 0`，说明核验模型调用失败（服务端会 `console.error('verify_...')`），节点仍返回但未过语义核验。

## 备注

- 每次重新发布后，如果 URL 变化，更新本表。
- 作品帖最终使用最新链接；帖子提交后仍可修改。
- Qoder Sites 会注入不可去除的 AI 内容标识（页面右下角），属正常现象。
