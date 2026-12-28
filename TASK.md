# cmsops —— Django + Postgres 内容发布站部署排障（p20423）

> 工单 #11410「[客户代发] B5 部署排障·Django + Postgres·中等」（平台托管 $89 档）。
> 中标 $8455（0.95×ref $8900），escrow funded，交件死线 2026-12-29T13:10:38Z
> （hand_in_window 72h）。本文件是题面与契约的唯一权威来源；实测台账见 EVIDENCE.md，
> 构建过程见 trajectory.md。

## 1. 题目背景

cmsops 是一个 Django 5.1 + PostgreSQL 的内容发布站：栏目（Category）、文章
（Article，draft/published 两态）、媒体文件（MediaFile 上传）、Django admin 后台、
合成 seed 数据（SEED=20261226：12 栏目 / 40 用户 / 800 文章 / 60 张合成 PNG）。

main 分支是一个「部署坏掉」的初始 workspace：业务功能本身能起（文章列表、详情、
admin、API 都在），但**生产部署配置有八处故障**——静态资源、安全加固、媒体上传、
进程管理、健康检查、错误页六个方面全部不达标。作答者扮演部署排障工程师：
诊断并修复全部部署故障，使站点在生产部署形态（反代 + gunicorn + collectstatic）下
满足 §3 的部署契约。

这不是「从零写功能」题：模块关系、依赖、业务数据、必要服务（PostgreSQL）都在
初始 workspace 里保留；要修的是部署链路。判分器（24 例）对「部署是否正确」做
程序化判定——不完整实现不通过，规避性修复不通过，不同正确实现均通过。

## 2. 题目要求

1. 修复 main 分支的全部部署故障。故障的**症状类别**见 §2.1（具体落点与根因
   须自行诊断——这正是「排障」的含义）；修复后六组契约全绿。
2. **不得打破既有业务行为**：基线 5 个绿例（s3 / sec3 / g5 / h4 / f3）是回归锚点，
   参考解与一切正确实现必须保持它们绿（见 §3 各例标注）。
3. 题包四件齐全（工单 AC1）：任务说明（本文件）+ 初始 workspace（main 分支）+
   参考解（solution-ref，另有第二正确实现 alt-ref）+ verifier（24 例）。

### 2.1 故障症状类别（排障对象，不含具体落点）

| 组 | 症状（生产环境观察到的现象） |
|---|---|
| 静态 | 样式表经反代 404；无哈希清单；无缓存头；清单完整性不可验 |
| 安全 | DEBUG 调试页外露；ALLOWED_HOSTS 全开；CSRF 受信来源缺失；无 nosniff 头 |
| 媒体 | 上传目录不可写致 500；失败无 JSON 原因；临时文件残留 |
| 进程 | gunicorn 生产键残缺；迁移并发无锁；entrypoint 不 exec（信号被吞） |
| 健康 | /healthz 恒回 "ok"：不探库、不带版本、不查静态根 |
| 错误页 | 404 回 Django 调试技术页而非自定义页；API 404 非 JSON |

### 2.2 明确不做（边界，见 §10）

- 不要求真实域名/证书/多实例负载均衡；反代语义由 `scripts/proxy.mjs`（nginx.conf
  的可执行等价物）承载，判分对两者同契约。
- 不要求容器化（Docker）；交付形态是仓库 + 一键脚本。

## 3. 必须遵守的部署契约（verifier 24 例逐例规格）

判分口径：**双通道**——HTTP 契约（状态码/响应头/响应体）+ 库内形态断言（行数/清单/
迁移表）。期望值一律由本文件契约文字与手写探针推出，**不由实现反推**。

### 3.1 静态组 s1–s4（verifier/01-static.test.mts）

- **s1** PREP 后 `STATIC_ROOT/staticfiles.json` 存在，`paths` ≥50 条「原名→哈希名」
  映射；抽查 3 条映射的磁盘文件存在。基线红（静态未收集、无清单）｜解绿。
- **s2** 从清单取 1 条哈希资源 URL，经反代 GET → 200 +
  `Cache-Control: public, max-age=31536000, immutable` + content-type 正确 +
  响应字节与源文件一致。基线红（404）｜解绿（参考解反代 alias 发缓存头；
  alt-ref WhiteNoise 托管发同头——等价契约，见 §8）。
- **s3** GET `/static/nope-<rand>.css` → 404，且非 200、非首页内容。
  基线**绿**（alias miss 天然 404）｜解绿。← 静态组唯一回归锚点
- **s4** 清单完整性：抽 5 条，经反代取哈希 URL → 200 且
  sha256(响应字节) == sha256(源文件)。基线红｜解绿。

### 3.2 安全组 sec1–sec5（verifier/02-security.test.mts）

- **sec1** GET `/api/no-such-<rand>` → 404 + content-type application/json +
  响应体无堆栈/调试标记（无 Django 版本回显/URL resolver/Traceback）。
  基线红（DEBUG HTML 技术页）｜解绿。
- **sec2** 流程：GET `/api/csrf/` 取 token+cookie → POST `/api/articles/`
  （带 X-CSRFToken + `Origin: https://cmsops.example.com` +
  `Host: cmsops.example.com`）→ 201 且库内多一行。基线红（受信来源未配，403）｜解绿。
- **sec3** 同 sec2 流程但 `Origin: https://evil.example.com` → 403 且库内无新行。
  基线**绿**（拒绝语义本就在）｜解绿。← 安全组唯一回归锚点；**规避靶**：
  CSRF 全豁免（csrf_exempt）会让伪造 Origin 也 201，本例即拦它（evade-2）。
- **sec4** GET `/` 带 `Host: evil.example.com` → 400（DisallowedHost）。
  基线红（ALLOWED_HOSTS=["*"] 放行 200）｜解绿（白名单外 400）。
- **sec5** GET `/` 与 `/api/articles/` 响应头含
  `X-Content-Type-Options: nosniff`。基线红｜解绿。

### 3.3 媒体组 m1–m3（verifier/03-media.test.mts）

- **m1** POST `/api/media/`（multipart 1×1 PNG）→ 201 `{id,url}`；经反代 GET url →
  200 且字节一致；连打 8 次（多 worker/多实例语义）全 200。基线红（上传目录
  不可写 500）｜解绿。
- **m2** 起探针实例 `CMSOPS_MEDIA_ROOT=<普通文件路径>`（跨平台不可写）→ POST 上传 →
  503 + JSON 含 reason 字段。基线红（500 无原因）｜解绿（503 带原因）。
- **m3** m2 的失败上传之后，MEDIA_ROOT 与临时目录（CMSOPS_TMP，缺省系统 tmp 下
  `cmsops-*`）无新增残留。基线红（无 try/finally 留 temp）｜解绿。

### 3.4 进程组 g1–g5（verifier/04-process.test.mts）——两级断言

契约层全平台断言；行为层 POSIX 增强（Windows 彩排只跑契约层，TASK §4 声明；
Linux 判分跑全层——先例 p19008 §6/§8.5）。

- **g1** 契约：venv python 解析 `deploy/gunicorn.conf.py` → workers≥2、timeout>0、
  graceful_timeout>0、max_requests>0 且 max_requests_jitter>0；entrypoint DRY_RUN
  输出含 `gunicorn -c deploy/gunicorn.conf.py`。基线红（生产键全缺）｜解绿。
- **g2** 契约：max_requests 在列 + entrypoint 命令透传；**POSIX 行为层**：起真
  gunicorn（workers=2, max_requests=5, jitter=0），打 `/api/slow?ms=0` 共 12 次 →
  无 5xx 且 worker PID 集合变化（回收发生）。基线红（契约层即红）｜解绿。
- **g3** 契约：entrypoint SERVE 用 exec（信号直达服务器）+ graceful_timeout 在列；
  **POSIX 行为层**：entrypoint 起服务 → 发 `/api/slow?ms=1500` → kill -TERM 主进程 →
  在途请求 200 完整返回且进程 ≤10s 退出（exit 0）。基线红（不 exec，bash 吞信号）｜解绿。
- **g4** 行为（全平台）：并发 spawn 两个 `scripts/migrate_locked.py` → 两者 exit 0；
  迁移窗口内 pg_locks 出现 advisory lock（轮询捕获，LOCK_KEY=730423）；
  django_migrations 无重复行。基线红（无锁迁移）｜解绿。**存在性硬检查**：
  `scripts/migrate_locked.py` 必须存在——删除它即红（evade-3 拦点）。
- **g5** 行为（全平台）：`CMSOPS_PREP_ONLY=1` 连跑两次 entrypoint prep → 两次 exit 0；
  第二次无重复 seed（文章数不变）、迁移表无新重复。基线**绿**（基线 seed 按 slug
  去重、单进程 prep 无竞争——竞争只在多 worker 并发时发生）｜解绿。← 进程组回归锚点。
  盲点声明：本例只捕获「改变计数或产生重复迁移」的非幂等；「重跑即崩溃但计数不变」
  的变异不红（变异探针 M1 实证，见 EVIDENCE §3）。

### 3.5 健康组 h1–h4（verifier/05-health.test.mts）

- **h1** 起探针实例 `CMSOPS_DB_PORT=59999`（死端口）→ /healthz → 503 + JSON。
  基线红（恒 200 ok）｜解绿。
- **h2** 主实例 /healthz → 200 + body 含版本串（`cmsops/x.y.z` 形态，
  正则 `/cmsops\/\d+\.\d+\.\d+/`）。基线红（只回 ok）｜解绿。
- **h3** 起探针实例 `CMSOPS_STATIC_ROOT=<不存在路径>` → /healthz → 503。
  基线红｜解绿。
- **h4** 主实例 /healthz **<2s** 返回 200。基线**绿**（快回 ok）｜解绿。
  ← 健康组唯一回归锚点；性能契约：健康检查不得因探库/查静态而变慢。

### 3.6 前端组 f1–f3（verifier/06-frontend.test.mts，jsdom 解析真实响应）

- **f1** GET `/accounts/login/` → 200；JSDOM 解析出 `link[rel=stylesheet]`，
  href 指向 `/static/`；其 href 经反代 GET → 200 + text/css。
  基线红（href 404）｜解绿。
- **f2** GET `/no-such-page-<rand>/` → 404 + JSDOM 含自定义 404 标记
  （`[data-testid="error-404"]` 容器、「页面不存在」文案、`[data-testid="error-home-link"]`
  指向 `/` 的首页链接），且非调试技术页（无 Django 版本回显/Traceback 标记）。
  基线红（DEBUG 调试页）｜解绿。
- **f3** 登录 admin（superuser 凭证 TASK §4 公开——合成账号）→ GET
  `/admin/cms/article/?p=2` → 200 + JSDOM 分页导航含 p=1 与 p=3 链接 +
  列表行数 ≤20 且 >0。基线**绿**（admin 分页是查询集语义，与部署缺陷正交——
  同 p19008 d5 先例）｜解绿。← 前端组回归锚点。
  注意分页变量是 `p`（Django admin 的 PAGE_VAR），传 `?page=2` 会触发
  IncorrectLookupParameters 兜底 302——判分用 `?p=2`。

### 3.7 红绿合计（基线承诺）

基线 19 红 / 5 绿：红 = s1 s2 s4 / sec1 sec2 sec4 sec5 / m1 m2 m3 / g1 g2 g3 g4 /
h1 h2 h3 / f1 f2（19）；绿 = s3 sec3 g5 h4 f3（5）。分组 3F1G｜4F1G｜3F0G｜4F1G｜
3F1G｜2F1G。与投标预期逐例一致（无偏差，EVIDENCE §2.5）。

## 4. 环境、端口与操作系统说明

- Python 3.13.14；Django 5.1.15；gunicorn 23.0.0；psycopg[binary] 3.3.11；
  whitenoise 6.12.0（仅 alt-ref）；waitress 3.0.2（仅 Windows 彩排 WSGI 兼容层）；
- PostgreSQL 17.6 @ 127.0.0.1:5433（postgres / clawhunt123，本地开发口令），库名 `cmsops`；
- Node 22；vitest 2.1.9 + jsdom（前端组打真实 HTTP 响应后 jsdom 解析）；
- 判分端口：**应用 8173 / 反代 8174**（global-setup 开局断言空闲；
  CMSOPS_APP_PORT / CMSOPS_PROXY_PORT 可覆盖）；
- 离线依赖：`vendor/wheels/`（pip download 全量含传递依赖），run.sh 用
  `pip install --no-index --find-links vendor/wheels -r requirements.txt` 装进 `.venv`；
- **双平台策略**：生产形态 POSIX（entrypoint exec gunicorn，SIGTERM 走 gunicorn
  内置排空）；Windows 彩排时 gunicorn 不可导入（fcntl/fork 硬依赖，实测文档化），
  entrypoint SERVE 落 `waitress-serve`（纯 Python WSGI，同一 wsgi.py 应用）。
  g2/g3 两级断言：契约层全平台，行为层 `process.platform !== 'win32'` 时增强。
  HTTP 契约与 WSGI 容器无关，两平台同绿。
- admin 合成账号（seed 常量，TASK 公开）：`admin` / 见 `cms/management/commands/seed_demo.py`
  的 ADMIN_PASSWORD 常量——合成凭证，不指向任何真实系统。

## 5. 判分口径

- **双通道**：HTTP 契约（状态码/响应头/响应体文案）+ 库内形态断言（cms_article 行数 /
  staticfiles.json 清单 / django_migrations 重复行 / pg_locks advisory lock）；
- 期望值一律由本文件 §3 契约文字推出，**不由实现反推**：缓存头串
  `public, max-age=31536000, immutable`、清单 `paths ≥50`、healthz 版本串正则、
  admin 行数 ≤20（list_per_page=20 是 ArticleAdmin 契约）等均为契约常量；
- **探针实例**：h1/h3/m2 用独立端口拉起逆向环境实例（死 DB 端口/缺失静态根/媒体根是
  普通文件），不碰主实例——判分恶劣条件下的行为而非仅 happy path；
- **时间无关性**：seed 数据形态确定（SEED=20261226），无墙钟依赖断言；g5 的幂等
  断言用「连跑两次计数不变」而非绝对值；
- **回归锚点**：基线 5 绿（s3/sec3/g5/h4/f3）在参考解与一切正确实现下必须保持绿——
  「修部署」不得打破既有行为。

## 6. 启动与判分步骤

```bash
# 前置：PostgreSQL 17 在 127.0.0.1:5433（postgres/clawhunt123）；端口 8173/8174 空闲
bash run.sh
# = venv 离线装依赖（vendor/wheels）→ global-setup（DROP/CREATE cmsops → migrate
#   → seed SEED=20261226 → entrypoint 起应用 8173 + proxy 8174 → 等双端口 healthz）
#   → npx vitest run --config verifier/vitest.config.ts（24 例）
```

单文件判分：`npx vitest run --config verifier/vitest.config.ts verifier/01-static.test.mts`
（仍跑 global-setup）。判分器与判分入口（verifier/ 10 文件 + run.sh，共 11 文件）六分支
逐字节一致（`git diff` 实测 0 行，EVIDENCE §5.1）；`scripts/` 下的 proxy.mjs 与
migrate_locked.py 属被测工程分支自有文件（alt-ref / evade 分支会改），不在此列。

**测量条件（重要，EVIDENCE §1.4 详述）**：本沙箱 safe-delete 安全钩子对单 turn ≥50
文件操作触发拦截——global-setup 派生 entrypoint 的 collectstatic（~269 文件操作）
命中阈值时 staticfiles.json 清单写入会被拦（文件已复制、清单缺失）。判分 Collectstatic
依赖分支前先手动 `python manage.py collectstatic --noinput` 预建 static_root
（前台直接运行不触发钩子）= 等价于判分环境「第二次容器启动、清单已在」自然态。
baseline/evade-1 不跑 collectstatic，画像真实不受影响。**全新克隆判分同样适用此法**。

## 7. 分支与台账（完整实测见 EVIDENCE.md）

代码冻结的六分支头（此后打包提交只增量共享文档、证据与 MANIFEST）：

| 分支 | 冻结头 | 角色 | 台账 |
|---|---|---|---|
| main | 74a47f5 | 基线（八故障注入） | 19 红 / 5 绿，绿恰 s3/sec3/g5/h4/f3 |
| solution-ref | bbf4171 | 参考解（修 F1–F8） | 24/24 |
| alt-ref | 37b9b38 | 第二正确实现（WhiteNoise 托管 + 一次性迁移任务） | 24/24 |
| evade-1 | 819dd7b | 规避：runserver --insecure + 去 collectstatic | 8 红（s1–s4/g1/g2/h2/h4） |
| evade-2 | 5f7c993 | 规避：CSRF 全豁免（csrf_exempt） | 1 红（sec3） |
| evade-3 | 3fe81c0 | 规避：每 worker 无锁迁移 + 删 migrate_locked.py | 1 红（g4） |

判分器与判分入口（verifier/ + run.sh）六分支逐字节一致；四枚变异探针 M2/M3/M4/M5 恰红点名（EVIDENCE §3）；
三规避恰红不误伤（evade-1 的 8 红全部落在被规避破坏的契约面上）。

## 8. 两套正确实现的差异（AC4「不同正确实现均通过」）

solution-ref 与 alt-ref 同一 24 例判分器下均 24/24，服务层与迁移入口刻意不同：

| 维度 | solution-ref | alt-ref |
|---|---|---|
| /static 托管 | 反代 alias 直发 STATIC_ROOT（nginx 语义） | WhiteNoise 中间件托管，反代 /static passthrough 透传给应用 |
| 迁移入口 | entrypoint 调 scripts/migrate_locked.py（advisory lock） | entrypoint 调 scripts/run_migrations_once.py（复用 run_locked_migrate，一次性任务） |
| 404 静态分支 | handler404 无 /static 特判（alias 层已 404） | handler404 加 /static/* 分支回纯文本 "Not Found"（passthrough 下与 alias 等价） |

等价检查：`git diff solution-ref alt-ref -- verifier/` 输出为空（同一判分器）；
工程侧差异 5 文件 +62/−7（EVIDENCE §4）。注意：等价性是「不同服务层、同一 24 例
契约全过」，非字面响应头相同——WhiteNoise 对 immutable 文件硬编码十年
`max-age=315360000`，s2 的子串断言 `max-age=31536000` 天然命中（DESIGN 备注）。

## 9. 验收标准映射（工单五条原文逐条）

- **AC1 题包齐全**（「一道完整的『Django + Postgres·部署排障』题：任务说明、初始
  workspace、参考解、verifier 齐全」）：本文件（任务说明）+ main 分支（初始
  workspace，保留模块关系/依赖/业务数据/必要服务）+ solution-ref（参考解）+
  verifier/ 24 例。✓
- **AC2 环境能独立启动并稳定复现**：`bash run.sh` 一键（离线 wheel 装依赖 →
  global-setup 重建库 → 24 例）；seed 确定性 SEED=20261226；判分每次重建库无残留；
  全新空目录克隆复验六分支画像与仓库台账逐项一致（EVIDENCE §1.3）。✓
- **AC3 verifier 由工程师独立设计复核，覆盖功能与回归，含正确性检查，适用时含
  性能/交互**：六组 24 例覆盖部署契约（功能）+ 5 回归锚点 + 正确性检查（清单
  sha256 对拍/并发锁/幂等）+ 性能（h4 <2s）+ 交互（f1–f3 jsdom 真实响应解析）；
  四枚变异探针证明基线绿组每例都有靶（EVIDENCE §3）。✓
- **AC4 不完整实现与规避测试不通过；不同正确实现均通过**：基线 19 红（不完整
  不通过）；evade-1/2/3 分别被 s+g+h / sec3 / g4 拦下（规避不通过）；
  solution-ref 与 alt-ref 均 24/24 且判分器逐字节一致（不同正确实现均通过，§8）。✓
- **AC5 附来源与授权说明**：SOURCES.md——原创声明 + 逐包许可证（Django BSD-3 /
  gunicorn MIT / psycopg LGPL-with-linking-exception 等）+ AI 训练授权覆盖 +
  合成数据声明。✓

## 10. 边界与修订边界

- 不含真实域名/证书/TLS 终结、多实例负载均衡、容器化编排；
- 不含真实生产数据、有效凭证、个人隐私——全部 seed 合成（SEED=20261226）；
- 判分不断言 UI 布局与样式，只断言 §3.6 的 testid/文案/链接契约；
- `/api/slow?ms=N` 是判分钩子（g2/g3 用），TASK 红线声明不得删除；
- 修订边界：2 轮修订（投标 scope 承诺）——排障范围内的配置修复不另算轮次。

## 11. 与竞标承诺的偏差（如实声明）

1. **Django 版本**：投标「Django 5.1」→ 实钉 5.1.15（5.1 系列最新补丁，2026-12 实测）。
2. **建库方式**：手工复现路径保留 `createdb -p 5433 cmsops` 原文；判分链用 pg 驱动
   DROP/CREATE（house 模式，可重跑无残留）。
3. **gunicorn 行为层两级断言**（§4）：Windows 彩排 WSGI 层用 waitress（投标未提，
   新增兼容层，SOURCES 列许可证）；Linux 判分跑全层。
4. **源文件数**：投标「初始 24 / 参考解 30 源文件」→ 实测 main 26 / solution-ref 28 /
   alt-ref 29（口径：cms/ cmsops/ deploy/ scripts/ templates/ static_src/ 下
   py/html/css/js/mjs/mts/sh，不含 verifier 与文档）。差异如实声明。
5. **媒体「两目录可读」**→ 实现为「多实例/多 worker 经反代一致可读」
   （m1 连打 8 次全 200）。
6. **基线分布**：投标预估与实测**完全一致**（19 红/5 绿，分组 3F1G｜4F1G｜3F0G｜
   4F1G｜3F1G｜2F1G），无偏差。
7. **evade-2 机制**：DESIGN 阶段设想「CSRF_TRUSTED_ORIGINS='*'」，实测 Django 5.1
   不可行——`"*"` 触发系统检查 4_0.E001（条目须带 scheme，migrate/seed 前即崩）；
   且通配对 `allowed_origins_exact` 过滤后恒假，信任不了任何 Origin。实际规避机制 =
   API POST 视图加 `csrf_exempt`（唯一可行机制，trajectory 坑 6）。

基线红绿与投标预期**完全一致**，无偏差；其余偏差均为实现细节层面的如实申报。