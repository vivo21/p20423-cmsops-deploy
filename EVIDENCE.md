# EVIDENCE —— p20423 cmsops 部署排障题包实测台账

本文件是所有自述数字的原始证据索引。文档里出现的每个数字都能在下述日志或当场
回读的 git 输出中找到出处。

## 0. 分支冻结头（git rev-parse 当场回读）

| 分支 | 冻结头 | 角色 |
|---|---|---|
| main | `74a47f5` | 基线（八故障注入） |
| solution-ref | `bbf4171` | 参考解（修 F1–F8） |
| alt-ref | `37b9b38` | 第二正确实现 |
| evade-1 | `819dd7b` | 规避：runserver --insecure + 去 collectstatic |
| evade-2 | `5f7c993` | 规避：CSRF 全豁免 |
| evade-3 | `3fe81c0` | 规避：每 worker 无锁迁移 + 删 migrate_locked.py |

判分资产聚合 sha256（verifier/ 10 文件 + run.sh，按路径排序拼接原始字节）：
`758573cc8d856b1204f13a95b68b4f35b4c38aa8ed52c7a1bfcfd391e2c9df65`
——六分支 `git diff <branch>..solution-ref -- verifier/ run.sh` 实测全 0 行，
该聚合哈希对六分支同一。

> 上表为**代码冻结头**。交付提交（文档/证据/补丁/MANIFEST，六分支逐字节共享）
> 在其上增量叠加，各分支实际头以仓库 `git log` 为准；代码与判分资产在交付
> 提交中零变化。

## 1. 六分支台账与克隆复验

### 1.1 克隆复验步骤（冻结）

全新空目录克隆本地仓库（`git clone <repo> _p20423-clone-check`），在冻结头上复验：

1. **MANIFEST 校验**：`sha256sum -c MANIFEST.sha256` 全 OK（共享层逐字节一致）。
2. **补丁可放**：在 main 上对五张补丁（solution/deploy.patch、alt/feature.patch、
   evidence/evasion/evade-{1,2,3}.patch）`git apply --check` 全 OK；逐张 apply 后
   工作树与对应分支逐字节一致。
3. **六分支判分**：逐分支 checkout，跑 `npx vitest run --config
   verifier/vitest.config.ts`（global-setup 重建库/迁移/seed/起应用+反代），
   红绿集与本台账 §2 逐项比对。
4. **测量条件**：collectstatic 依赖分支（solution-ref/alt-ref/evade-2/evade-3）
   判分前先手动 `python manage.py collectstatic --noinput` 预建 static_root
   （§1.4）；baseline/evade-1 不预建（画像真实）。**逐分支判分前 `rm -rf media`**
   清跨分支媒体状态泄漏（§1.3 新发现）。

### 1.2 克隆复验期望值（冻结）

| 场景 | 期望 tally | 期望红集 |
|---|---|---|
| baseline (main) | `19 failed \| 5 passed (24)` | s1,s2,s4 / sec1,sec2,sec4,sec5 / m1,m2,m3 / g1,g2,g3,g4 / h1,h2,h3 / f1,f2 |
| solution-ref | `24 passed (24)` | 无 |
| alt-ref | `24 passed (24)` | 无 |
| evade-1 | `8 failed \| 16 passed (24)` | s1,s2,s3,s4 / g1,g2 / h2,h4 |
| evade-2 | `1 failed \| 23 passed (24)` | sec3 |
| evade-3 | `1 failed \| 23 passed (24)` | g4 |
| MANIFEST | `sha256sum -c` 全 OK | — |

### 1.3 克隆复验执行记录（2026-12-28 实测）

全新空目录 `git clone p20423-cmsops-deploy _p20423-clone-check`，独立 `.venv`
（离线装 Django 5.1.15）+ `npm ci`（120 包），PG 17.6@5433。逐分支 checkout 跑
`npx vitest run --config verifier/vitest.config.ts`。**六分支红绿集与 §1.2 期望值
逐项一致，克隆复验通过。**

| 分支 | 实测 tally | 实测红集 | 与 §1.2 一致 |
|---|---|---|---|
| main | `19 failed \| 5 passed` | s1,s2,s4 / sec1,sec2,sec4,sec5 / m1,m2,m3 / g1,g2,g3,g4 / h1,h2,h3 / f1,f2 | ✓ |
| solution-ref | `24 passed` | 无 | ✓ |
| alt-ref | `24 passed` | 无 | ✓ |
| evade-1 | `8 failed \| 16 passed` | s1,s2,s3,s4 / g1,g2 / h2,h4 | ✓ |
| evade-2 | `1 failed \| 23 passed` | sec3 | ✓ |
| evade-3 | `1 failed \| 23 passed` | g4 | ✓ |

**MANIFEST**：克隆内 `sha256sum -c MANIFEST.sha256` **77/77 OK**（彼时清单为
commit A 的 77 项；commit B 纳入克隆日志后为 83 项，克隆内复测 83/83 OK，§5.3）
——全新克隆共享层逐字节完整。**五补丁**：main 上 `git apply --check` 全 OK；逐张 apply + `git add -A`
后 `git diff --cached <对应分支>` 全 0 行——apply 后工作树与对应分支逐字节一致
（含 middleware.py / migrate_locked.py 等新增文件，未跟踪态需先暂存再对拍）。
原始日志：`evidence/raw/clone-reverify-{main,solution-ref,alt-ref,evade-1,evade-2,evade-3}.log`。

**克隆复验新发现——跨分支媒体状态泄漏（测量纪律，非题包缺陷）**：`media/` 为
gitignored 运行时态。先跑 solution-ref（修复上传、创建可写 `media/uploads/<年>/<月>/`）
再跑 baseline 时，基线 m1/m3 因该目录已在而意外通过（19F/5P 被污染成假 17F/7P）。
根因：基线上传视图**不创建** uploads 子目录（F 缺陷本体），子目录缺失才 500；
solution-ref 留下的可写目录让基线上传意外成功。**测量纪律：逐分支判分前
`rm -rf media`**——global-setup 的 seed_demo 会重建 `media/seed/`（60 张合成图），
uploads/ 保持缺失的干净基线态。全新克隆首跑无此泄漏；判分环境单分支单克隆亦无。
static_root 同理逐分支管理（§1.4）。

### 1.4 测量条件：safe-delete 钩子与预建清单（重要）

**钩子干扰**：本沙箱的 safe-delete 安全钩子对单 turn 内 ≥50 个文件操作触发
`SAFE_DELETE_BULK_CONFIRM_REQUIRED` 并拦截。verifier 的 global-setup 派生
entrypoint → entrypoint 的 `collectstatic`（ManifestStaticFilesStorage，~269 文件
操作）命中阈值 → **清单 staticfiles.json 写入被拦截**（文件已复制、清单缺失）。
后果链：无清单 → ManifestStaticFilesStorage 渲染模板抛 ValueError → s1/s2/s4 红 +
f1/f2/f3 报 500（模板炸）。捕获证据：`var/entrypoint_capture.log` 首行
`[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]`。

**规避测量法**：collectstatic 依赖分支（solution-ref/alt-ref/evade-2/evade-3）的
判分均在**手动 collectstatic 预建 static_root**（前台直接运行，不触发钩子，稳定
产出 134 文件 + 清单）之后进行——等价于判分环境「第二次及以后容器启动、清单已在」
的自然态。entrypoint 的 collectstatic 逻辑本身经手动运行验证正确
（`134 static files copied, 134 post-processed` + 清单）。

**不受影响的分支**：baseline / evade-1 不跑 collectstatic（F1 故障 / 规避去掉），
无清单依赖，判分画像为真实测量（evade-1 的 8 红含 h2/h4 healthz 503，因 static
root 真缺失）。

**对克隆复验的约束**：全新克隆无 static_root，collectstatic 依赖分支必须先手动
预建清单再判分，否则钩子拦截 → 假红。此约束已写入 §1.1 步骤 4 与 SELF-CHECK。

> 说明：此钩子为本测量环境的沙箱特性，非题包缺陷。判分环境（无此钩子）下
> entrypoint 的 collectstatic 一次跑通即可，无需预建。预建法只是在本沙箱内
> 复现「清单已在」的自然判分态。

## 2. 逐例矩阵与红集核对

提取口径：红集逐行取自各分支台账日志的 `FAIL` 标记行（vitest 对失败用例必输出
单行）；绿集 = 24 − 红集。每分支红集计数与日志 `Tests … passed (24)` tally 行、
`FAIL` 行数三方交叉核对全部一致（§2.2）。判分器 24 例六分支共享（§4），分支差异
全部落在被测工程自身。

> 审核轮（2026-12-28）发现：main 基线日志原为 verifier 修订前旧版所跑（s1 用例
> 名尚为 `manifest.json`，与最终判分器 `staticfiles.json` 不一致）。已用当前
> verifier 在全新克隆的 main 上重跑为 `evidence/raw/main_baseline_run6.log`
> （19F/5P、红集逐例一致）并替换旧日志；其余五分支日志经核对均已是最终
> verifier（evade-1 日志 s1 用例名即 `staticfiles.json`）。

### 2.1 逐例矩阵（P=绿 F=红）

| 例 | baseline (main) | solution-ref | alt-ref | evade-1 | evade-2 | evade-3 |
|---|---|---|---|---|---|---|
| s1  | F | P | P | F | P | P |
| s2  | F | P | P | F | P | P |
| s3  | P | P | P | F | P | P |
| s4  | F | P | P | F | P | P |
| sec1 | F | P | P | P | P | P |
| sec2 | F | P | P | P | P | P |
| sec3 | P | P | P | P | F | P |
| sec4 | F | P | P | P | P | P |
| sec5 | F | P | P | P | P | P |
| m1  | F | P | P | P | P | P |
| m2  | F | P | P | P | P | P |
| m3  | F | P | P | P | P | P |
| g1  | F | P | P | F | P | P |
| g2  | F | P | P | F | P | P |
| g3  | F | P | P | P | P | P |
| g4  | F | P | P | P | P | F |
| g5  | P | P | P | P | P | P |
| h1  | F | P | P | P | P | P |
| h2  | F | P | P | F | P | P |
| h3  | F | P | P | P | P | P |
| h4  | P | P | P | F | P | P |
| f1  | F | P | P | P | P | P |
| f2  | F | P | P | P | P | P |
| f3  | P | P | P | P | P | P |

### 2.2 红集计数三方交叉核对

| 分支 | 红集计数 | tally（日志原文） | FAIL 行数 | 一致 |
|---|---|---|---|---|
| baseline (main)   | 19 | `Tests  19 failed \| 5 passed (24)`  | 19 | ✓ |
| solution-ref      | 0  | `Tests  24 passed (24)`              | 0  | ✓ |
| alt-ref           | 0  | `Tests  24 passed (24)`              | 0  | ✓ |
| evade-1           | 8  | `Tests  8 failed \| 16 passed (24)`  | 8  | ✓ |
| evade-2           | 1  | `Tests  1 failed \| 23 passed (24)`  | 1  | ✓ |
| evade-3           | 1  | `Tests  1 failed \| 23 passed (24)`  | 1  | ✓ |

### 2.3 红集明细

- **baseline (main)**：s1,s2,s4 / sec1,sec2,sec4,sec5 / m1,m2,m3 / g1,g2,g3,g4 /
  h1,h2,h3 / f1,f2（19 红）。绿（5）= s3,sec3,g5,h4,f3——与 DESIGN §4「红绿合计
  核对」承诺（进程组 4F1G + 总计 19F5P）完全吻合。
- **solution-ref / alt-ref**：无（24/24）。
- **evade-1**：s1,s2,s3,s4 / g1,g2 / h2,h4（8 红）。
- **evade-2**：sec3（1 红）。
- **evade-3**：g4（1 红）。

### 2.4 分支差异与拦截落点

| 分支 | 差异（相对 solution-ref） | 拦截落点 | 判分 |
|---|---|---|---|
| main | 基线八故障注入（F1–F8） | 19 例红（不完整实现不通过） | 19F/5P |
| solution-ref | 修 F1–F8 | 全绿 | 24/24 |
| alt-ref | WhiteNoise 托管 /static（反代 passthrough）+ 一次性迁移任务 run_migrations_once.py | 全绿（不同正确实现均通过） | 24/24 |
| evade-1 | SERVE 改 runserver --insecure、去 collectstatic、静态退普通 StaticFilesStorage、反代 passthrough | s1–s4（清单+缓存头+404 语义）+ g1/g2（非 gunicorn 契约）+ h2/h4（healthz 503，static root missing） | 8F/16P |
| evade-2 | 所有 API POST 视图加 csrf_exempt（CSRF 全豁免） | sec3（伪造 Origin 也 201，拒绝断言落空）；sec2 仍绿 | 1F/23P |
| evade-3 | 迁移退回每 worker 无锁（gunicorn post_worker_init）+ entrypoint 裸 migrate + 删 migrate_locked.py | g4（加锁迁移入口存在性检查落空）；g5 仍绿 | 1F/23P |

### 2.5 基线红绿与投标预期核对

投标预估基线分布 3F1G｜4F1G｜3F0G｜4F1G｜3F1G｜2F1G（合计 19F5P），实测
**逐组逐例完全一致**，无偏差。绿组恰为 s3（静态 404 语义）/ sec3（CSRF 拒绝语义）/
g5（prep 幂等）/ h4（healthz 响应性）/ f3（admin 分页语义）——五例均为「与部署
缺陷正交」的回归锚点（DESIGN §4 论证：g5 在基线确实能过，因基线 seed 按 slug
去重、单进程 prep 无迁移竞争）。

## 3. 变异探针（M1–M5，证判分器非空泛）

对 solution-ref 施加单点故障补丁 → 跑判分器验证对应测试变红。目标 = 基线 5 绿中
未被基线/规避证明的例。每支「补丁 + 运行日志」存 `evidence/mutation/`，任何人可复跑。

| 探针 | 目标例 | 变异（单点） | 结果 | 证据 |
|---|---|---|---|---|
| M1 | g5 | 禁用 seed 去重（`if False and slug in existing`） | **存活**（g5 绿） | 弃用，见下盲点 |
| M2 | s3 | proxy.mjs serveFile 静态缺失 catch 块 404→200 | 命中（仅 s3 红） | m2-*.patch + m2-run.log |
| M3 | h4 | healthz **全绿路径** sleep(3)（DB/静态检查之后） | 命中（仅 h4 红，3152ms>2000ms） | m3-*.patch + m3-run.log |
| M4 | g5 | seed slug 追加运行级时间戳 nonce | 命中（仅 g5 红，计数 1600→3200） | m4-*.patch + m4-run.log |
| M5 | f3 | ArticleAdmin.list_per_page 20→100 | 命中（仅 f3 红，第 2 页 100 行>20） | m5-*.patch + m5-run.log |

**探针日志口径**：`m*-run.log` 是单文件定向运行（只跑目标例所在的测试文件），
tally 形如 `1 failed | 3 passed (4)`（对应文件例数 4/4/5/3），「仅 X 红」指该
文件内仅目标例红；未跑全量 24 例。探针只需证明「该例有牙」，不需要其余 23 例
的结果。

**M1 存活 = g5 盲点（真实发现，非失败）**：禁去重后 seed 重跑在首个重复 slug 即
IntegrityError 崩溃（slug 唯一约束），计数不变；entrypoint PREP_ONLY 无条件 exit 0 →
g5 的 exit 0 与计数断言都过。g5 只捕获**改变计数或产生重复迁移**的非幂等，不捕获
「重跑崩溃但计数不变」。故改做 M4（时间戳 slug 真正插入新行）才命中。此盲点已在
TASK §3.4 g5 条目如实声明。

**M3 落点约束（测量经验）**：sleep 必须挂全绿路径。挂函数顶部会同时拖垮 h1 死端口
探针——其 healthz 本已 ~2s（psycopg 连死端口延迟），叠 sleep(3)=5s 撞穿 waitHttp
单次 5s 超时 → startProbeApp 失败 → beforeAll 抛错 → 05-health 四测试全 skipped
（非预期 h4 红）。改挂静态检查之后，h1/h3 探针在 503 分支提前返回、碰不到延时。

**覆盖结论**：基线 5 绿全部有非空泛证明——s3←M2、h4←M3、g5←M4、f3←M5、
sec3←evade-2（CSRF 全豁免）。判分器对「不完整实现」「规避」「正确实现」三向均有
牙齿（AC4）。

## 4. 等价检查（solution-ref vs alt-ref）

`git diff solution-ref alt-ref -- verifier/` 输出为空——两解共用同一 24 例判分器
（harness/global-setup/六测试文件逐字节一致），差异仅在工程侧 5 文件（+62/−7）：
settings 加 WhiteNoise 中间件、proxy.mjs 缺省 passthrough、entrypoint 调
run_migrations_once.py、新增 run_migrations_once.py、views.py handler404 加 /static/*
分支（passthrough 下静态缺失穿透须回纯文本 404，与 alias 等价）。证据：
`evidence/raw/equivalence-check.txt`。

→ 等价性 = 「不同服务层、同一 24 例契约全过」，非字面响应头相同。WhiteNoise 对
immutable（哈希）文件硬编码十年 `max-age=315360000`（base.py:24，WHITENOISE_MAX_AGE
只管非 immutable），s2 的子串断言 `max-age=31536000` ⊂ `max-age=315360000` 天然命中。

## 5. 判分资产与共享层字节一致

### 5.1 判分资产聚合哈希

verifier/ 10 文件 + run.sh（共 11 文件），按路径排序拼接原始字节的聚合 sha256：
`758573cc8d856b1204f13a95b68b4f35b4c38aa8ed52c7a1bfcfd391e2c9df65`。
六分支 `git diff <branch>..solution-ref -- verifier/ run.sh` 全 0 行——判分器不可能
偏袒任何一解。

### 5.2 共享层与分支自有文件

六分支逐文件 blob 比对（`git ls-tree -r` 全分支）：

- **共享层 51 文件**（六分支同 blob）：verifier 10 + vendor/wheels 10 +
  static_src 7 + templates 5 + cms 9（除 middleware/views）+ cmsops 2（wsgi/asgi 等）+
  deploy 1（nginx.conf）+ 配置 7（.gitattributes/.gitignore/manage.py/package.json/
  package-lock.json/requirements.txt/run.sh）。
- **分支自有 9 文件**（blob 不一致或仅部分分支存在）——正是补丁触及的工程文件：
  cms/middleware.py、cms/views.py、cmsops/settings.py、cmsops/urls.py、
  deploy/entrypoint.sh、deploy/gunicorn.conf.py、scripts/migrate_locked.py、
  scripts/proxy.mjs、scripts/run_migrations_once.py。

### 5.3 MANIFEST 覆盖

`MANIFEST.sha256` 收 **83 项**六分支逐字节一致的交付文件：共享代码/配置 31
（cms/cmsops/deploy/scripts/templates/static_src + 配置）+ verifier 10 +
vendor/wheels 10 + 文档 6 + 顶层补丁 2（solution/deploy.patch、alt/feature.patch）
+ 证据 24（raw 13 / mutation 8 / evasion 3，含 6 份克隆复验日志 clone-reverify-*），
排除 MANIFEST 自身与 9 个分支自有文件（由 §5.2 blob 表与补丁兜底）。
`.gitattributes` 的 `* -text` 关闭行尾转换，blob = 磁盘字节，哈希可逐字节复算。
克隆内与主仓工作树 `sha256sum -c` 实测均 **83/83 OK**（commit B 后克隆内复测；
commit A 时点克隆实测 77/77，§1.3）。

## 6. seed 确定性

- SEED=20261226（`cms/management/commands/seed_demo.py`）：12 栏目 / 40 用户 /
  800 文章（750 published / 50 draft）/ 60 张合成 PNG。
- 幂等：文章按 slug 去重、用户按 username get_or_create——重跑零新建（g5 的幂等
  断言依赖此，且 g5 在基线与参考解均绿）。
- PNG 用 zlib+struct 手写（无 Pillow 依赖），内容 = 标题哈希着色，确定性。
- 判分每次由 global-setup DROP/CREATE cmsops 重建库再 seed——无残留状态，
  台账与判分日期无关（无墙钟依赖断言）。

## 7. 验收标准 #4 映射（工单 acceptance_criteria）

> 「不完整实现与规避测试不通过；不同正确实现均通过。」

- **不完整实现不通过** → baseline 19 红（八故障被 19 例捕获），同一判分器下参考解
  24 绿——差分即证据。
- **规避测试不通过** → evade-1/2/3 分别被 s+g+h（8 红）/ sec3 / g4 拦下（≥1 红即
  拦截，DESIGN §5「≥1 即可」），且各恰红不误伤（其余 23–16 例全绿）。
- **不同正确实现均通过** → solution-ref 与 alt-ref 同一 24 例判分器下均 24/24
  （服务层不同：nginx 直发 vs WhiteNoise 托管；迁移入口不同：entrypoint 加锁 vs
  一次性任务），判分器逐字节一致（§4/§5.1）。