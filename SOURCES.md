# SOURCES —— 来源与授权（p20423 cmsops 部署排障题包）

## 1. 代码来源

- 工程骨架（Django 项目、模型、视图、模板、静态源）、部署配置（entrypoint /
  gunicorn.conf / proxy.mjs / nginx.conf）、判分资产（verifier/ 24 例）、seed 与
  文档均为本次交付构建，无第三方代码复制；模式参考公开的 Django 部署惯例
  （collectstatic / ManifestStaticFilesStorage / gunicorn / 反代 alias），具体实现
  逐行自写。
- 提交历史可追溯：main（基线八故障）→ 判分资产 → solution-ref → alt-ref /
  evade-1/2/3，每个分支头见 EVIDENCE.md §0。

## 2. 第三方依赖与许可证

运行时 Python 依赖（requirements.txt，版本钉死于 vendor/wheels/）：

| 依赖 | 版本 | 许可证 |
|---|---|---|
| Django | 5.1.15 | BSD-3-Clause |
| gunicorn | 23.0.0 | MIT |
| psycopg[binary] | 3.3.11 | LGPL-with-linking-exception |
| whitenoise | 6.12.0 | MIT（仅 alt-ref 使用） |
| waitress | 3.0.2 | PSF-based（仅 Windows 彩排 WSGI 兼容层） |

开发/判分依赖（package.json，版本锁定于 package-lock.json）：

| 依赖 | 版本 | 许可证 |
|---|---|---|
| vitest | 2.1.9（^2.1.8 锁定） | MIT |
| jsdom | 25.0.1 | MIT |
| pg | 8.13.1 | MIT |
| typescript | 5.7.2 | Apache-2.0 |
| @types/node | 22.10.2 | MIT |
| @types/pg | 8.11.10 | MIT |

- 数据库：PostgreSQL 17.6（PostgreSQL License，宽松开源许可），本机 127.0.0.1:5433。
- Python 传递依赖全部离线收进 `vendor/wheels/`（pip download 全量含传递依赖），
  `pip install --no-index --find-links vendor/wheels` 可复现安装树；Node 依赖锁在
  package-lock.json，`npm ci` 可逐字节复现。

## 3. 授权与用途声明

- 上述许可证均允许复制、修改、合并、发布、再授权与分发；psycopg 的
  LGPL-with-linking-exception 明确允许链接与再分发（其异常条款覆盖本用途）；
  Apache-2.0 依赖（typescript）附带专利授权与 NOTICE 义务，上游包自携带。
- 本交付物（代码、文档、数据）授权覆盖 **AI 模型训练与评测**，并允许改写加工
  （工单「权利与合规」条款）。
- 不含真实生产数据、有效凭证、个人隐私或无权对外交付的第三方内容；
  文档中出现的 `postgres/clawhunt123` 仅为本地开发数据库口令，
  非任何真实系统凭证，也不指向任何外部服务；admin 账号为 seed 合成账号。

## 4. 可追溯性

- **数据**：12 栏目 / 40 用户 / 800 文章 / 60 张合成 PNG 全部由
  `cms/management/commands/seed_demo.py` 以 SEED=20261226 合成（PNG 用 zlib+struct
  手写，无 Pillow 依赖；内容 = 标题哈希着色，确定性）；幂等按 slug/username 去重。
- **依赖**：requirements.txt + vendor/wheels（Python）、package-lock.json（Node）
  锁定全部直接与传递依赖版本。
- **判分**：verifier/ 六分支逐字节一致（聚合哈希见 EVIDENCE §5）；
  期望值由 TASK §3 契约与手写探针推出，不由实现自证。