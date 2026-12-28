# cmsops —— Django + Postgres 内容发布站部署排障题包（p20423）

工单 #11410「[客户代发] B5 部署排障·Django + Postgres·中等」的交付题包：部署带病的
初始工程（main 基线，八处部署故障）+ 参考解 + 第二正确实现 + 三个规避分支 +
24 例 verifier + 四枚变异探针证据。

## 分支

| 分支 | 角色 | 台账结果 |
|---|---|---|
| `main` | 基线（部署带病：静态/安全/媒体/进程/健康/错误页八故障） | 19 红 / 5 绿，绿恰 s3/sec3/g5/h4/f3 |
| `solution-ref` | 参考解（修全部八故障：collectstatic→加锁迁移→exec serve 等） | 24/24 |
| `alt-ref` | 第二正确实现（WhiteNoise 托管 /static + 一次性迁移任务） | 24/24 |
| `evade-1` | 规避：runserver --insecure + 去 collectstatic | 恰红 {s1–s4, g1, g2, h2, h4} |
| `evade-2` | 规避：CSRF 全豁免（csrf_exempt） | 恰红 {sec3} |
| `evade-3` | 规避：每 worker 无锁迁移 + 删 migrate_locked.py | 恰红 {g4} |

判分器与判分入口（`verifier/` 10 文件 + `run.sh`，共 11 文件）六分支逐字节一致（git diff 实测 0 行）；`scripts/` 下的 `proxy.mjs` / `migrate_locked.py` 属被测工程分支自有文件。
补丁：`solution/deploy.patch`（main→solution-ref）、`alt/feature.patch`（main→alt-ref）、
`evidence/evasion/evade-{1,2,3}.patch`（main→各规避分支），均可在 main 上 `git apply --check`。

## 快速开始

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123）；端口 8173/8174 空闲
bash run.sh
# = venv 离线装依赖（vendor/wheels）→ global-setup（重建库/迁移/seed/起应用+反代）
#   → npx vitest run --config verifier/vitest.config.ts（24 例）
```

**测量条件**：沙箱 safe-delete 钩子可能拦截 collectstatic 的清单批量写入（≥50 文件
操作）；判分 collectstatic 依赖分支前先手动 `python manage.py collectstatic --noinput`
预建 static_root（见 TASK §6 与 EVIDENCE §1.4）。

## 文档地图

- `TASK.md` —— 题面、部署契约 24 例逐例规格、环境、判分口径、AC 映射、偏差声明（权威来源）
- `EVIDENCE.md` —— 六分支台账、逐例矩阵、变异探针、等价检查、测量条件、克隆复验
- `SELF-CHECK.md` —— 交付前自查（AC 映射、测试拦截力、自述数字核对、已知边界）
- `SOURCES.md` —— 来源、依赖许可证、授权声明
- `trajectory.md` —— 构建轨迹与踩坑实录
- `evidence/raw/` —— 原始判分台账（tracked）
- `evidence/mutation/` —— 变异探针 patch 与日志（tracked）
- `evidence/evasion/` —— 三规避分支补丁（tracked）

## 合规

- 公开仓库（public），六分支；数据全合成（SEED=20261226），无真实生产数据、无有效凭证、
  无个人隐私；依赖许可证见 SOURCES.md；授权覆盖 AI 模型训练与评测并允许改写加工。