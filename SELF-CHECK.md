# SELF-CHECK —— p20423 cmsops 部署排障题包交付前自查

本文件是提交前自查记录。克隆复验是冻结前最后一步：其步骤与期望值已在
EVIDENCE §1.1/§1.2 先行冻结，复验结果在完成后以实测追加（EVIDENCE §1.3 与本
文件 §8）。**克隆复验已执行（2026-12-28），六分支画像与台账逐项一致。**

## 1. 交付物逐项核对（工单 AC ↔ 实际存在）

| 工单验收原文 | 交付物 | 位置 | 状态 |
| --- | --- | --- | --- |
| 「一道完整的『Django + Postgres·部署排障』题：任务说明、初始 workspace、参考解、verifier 齐全」 | 题面 | `TASK.md`（§1–§11，部署契约 24 例逐例规格 + 环境 + 判分口径 + 偏差声明） | ✓ |
| | 初始 workspace | `main` 分支：Django 5.1 应用 + 3 模型 + seed（800 文章）+ 模板/静态源 + deploy/ + proxy.mjs + 八故障注入 | ✓ |
| | 参考解（两套不同机制） | `solution-ref` 24/24、`alt-ref` 24/24（机制差异见 TASK §8 / EVIDENCE §4） | ✓ |
| | verifier | `verifier/` 6 文件 24 例 + `global-setup.mts` + `harness.mts`（探针实例）+ `run.sh` | ✓ |
| 「环境能独立启动并稳定复现」 | 一键判分 | `run.sh`（离线 wheel 装依赖 → global-setup 重建库 → 24 例）；六分支各跑（EVIDENCE §2） | ✓ |
| | 稳定复现 | 判分每次重建库无残留；seed 确定性 SEED=20261226（EVIDENCE §6） | ✓ |
| | 全新空目录克隆复验 | 步骤与期望值先冻结（EVIDENCE §1.1/§1.2）；2026-12-28 已执行，六分支画像与台账逐项一致（§1.3 / 本文件 §8） | ✓ |
| 「verifier 由工程师独立设计复核，覆盖功能与回归，含正确性检查，适用时含性能/交互」 | 覆盖 | 24 例六组：静态 4 + 安全 5 + 媒体 3 + 进程 5 + 健康 4 + 前端 3 | ✓ |
| | 正确性检查 | 清单 sha256 对拍（s4）、并发 advisory lock（g4）、幂等（g5）、期望值由 TASK §3 契约推出不自证（§3） | ✓ |
| | 回归 | s3/sec3/g5/h4/f3 五回归锚点，基线即绿、参考解/规避分支必须保持绿 | ✓ |
| | 性能（适用时） | h4 healthz <2s（M3 探针验证有牙） | ✓ |
| | 交互（适用时） | f1–f3 jsdom 解析真实响应（样式表/自定义 404/admin 分页），M5 探针验证有牙 | ✓ |
| | 独立复核 | 四枚变异探针恰红点名 + 三规避分支（EVIDENCE §3/§2.4） | ✓ |
| 「不完整实现与规避测试不通过；不同正确实现均通过」 | 不完整实现不通过 | 基线 19 红/5 绿，同一判分器下参考解 24 绿——差分即证据 | ✓ |
| | 规避测试不通过 | evade-1 {s1–s4,g1,g2,h2,h4}、evade-2 {sec3}、evade-3 {g4}，各恰红不误伤 | ✓ |
| | 不同正确实现均通过 | 两套 24/24 + 判分器逐字节一致（EVIDENCE §4/§5.1） | ✓ |
| 「附来源与授权说明」 | 来源与授权 | `SOURCES.md`：原创声明 + 逐包许可证 + AI 训练授权覆盖 + 合成数据声明 | ✓ |

## 2. 「测试真能拦住缺陷」

- **拿旧实现跑新测试必须失败**：基线（八故障未修）在同一版判分器下 **19 红/5 绿**，
  同一判分器对两套参考解 **24 绿**；红绿恰为「八故障打中的 19 例 vs 五回归锚点」，
  与投标预期逐例一致（EVIDENCE §2.5）。
- **单点突变必翻红**：四枚探针各自只改一处，红集精确命中该缺陷
  （M2 {s3} / M3 {h4} / M4 {g5} / M5 {f3}），补丁在 `evidence/mutation/`，
  任何人可复跑（EVIDENCE §3）。
- **探针暴露了 g5 的真实盲点**：M1（禁 seed 去重）存活——slug 唯一约束使重跑崩溃
  但计数不变，g5 守不住「崩溃但计数不变」的非幂等。如实记录于 TASK §3.4 与
  EVIDENCE §3，不掩饰。
- **规避分支只红该红的**：三条规避红集 {s1–s4,g1,g2,h2,h4} / {sec3} / {g4} 各恰红，
  其余例全绿——判分器不是「一锅端」。evade-2 仅 sec3 红而 sec2 绿（受信 Origin
  流程不受 csrf_exempt 影响），精确区分「拒绝语义」与「豁免语义」。
- **崩溃红与语义红分开对待**：M3 首版把 sleep 挂 healthz 顶部导致 h1 探针
  waitHttp 超时、四测试全 skipped（套件级崩溃，非语义红）；改挂全绿路径后得到
  干净的 h4 单点红（trajectory 坑 6）。

## 3. 期望值不由实现自证

- 24 例期望值全部来自 `TASK.md` §3 契约文字，不是从实现反推：缓存头串
  `public, max-age=31536000, immutable`、清单 `paths ≥50`、healthz 版本串正则
  `/cmsops\/\d+\.\d+\.\d+/`、admin `list_per_page=20`、advisory lock 730423、
  分页变量 `p`（Django admin PAGE_VAR）等均为契约常量。
- 手算/手写探针独立于实现：s4 的 sha256(响应字节)==sha256(源文件) 由 harness 直接
  对拍；g4 的 pg_locks 轮询捕获由 harness 手写；m2/m3 的 503+reason+无残留由探针
  实例直接断言。实现只能「对上」不能「定义」。
- 前端文案断言用需求侧中文原文（「页面不存在」+ testid 契约），不从模板输出反拷。
- **外部事实核对**（不靠记忆）：Django 5.1 的 CSRF_TRUSTED_ORIGINS 不接受裸 `"*"`
  （系统检查 4_0.E001，实测 SystemCheckError）；WhiteNoise 对 immutable 文件硬编码
  十年缓存头（base.py:24）——均实测文档化（trajectory 坑 1/3），因此 alt-ref 的
  s2 等价契约成立。

## 4. 可复现性与字节一致性

- 判分资产 11 文件（verifier 10 + run.sh）六分支逐字节一致，聚合 sha256
  `758573cc8d856b1204f13a95b68b4f35b4c38aa8ed52c7a1bfcfd391e2c9df65`
  （EVIDENCE §5.1）——判分器不可能偏袒任何一解。
- 共享层 51 文件六分支同 blob；分支差异 9 文件由 blob 表与补丁兜底
  （EVIDENCE §5.2）。
- seed 固定 SEED=20261226，幂等去重（EVIDENCE §6）。
- 补丁可复放：五张补丁（solution 7 文件 / alt 9 文件 / evade 各若干）在 main 上
  `git apply --check` 全 OK；完整 apply + blob 对拍 + 判分在克隆复验执行（EVIDENCE §1）。
- `MANIFEST.sha256` 收 **83 项**（共享代码/配置 31 + verifier 10 + vendor 10 +
  文档 6 + 顶层补丁 2 + 证据 24），排除自身与 9 个分支自有文件（由 blob 表兜底，
  EVIDENCE §5.3）。
- 全新空目录 clone 复验：**已执行**（2026-12-28；六分支全部复现权威画像，克隆内
  MANIFEST 83/83 OK，五补丁 apply 后与对应分支逐字节一致；执行记录见 §8）。

## 5. 自述数字与实测一致

文档里出现的每个数字都有对应原始日志（`evidence/raw/`）或当场回读的 git 输出：

| 文档自述 | 出处 |
| --- | --- |
| 基线 19 红 / 5 绿（绿恰 s3/sec3/g5/h4/f3） | `raw/main_baseline_run5.log`（tally + 逐例 FAIL 行） |
| 参考解 24/24（两套） | `raw/solution-ref_run10.log`、`raw/alt-ref_run2.log` |
| 规避恰红 8/1/1 | `raw/evade-1_run2.log`、`raw/evade-2_run3.log`、`raw/evade-3_run1.log` |
| 探针红集 {s3}/{h4}/{g5}/{f3} + M1 存活 | `raw` 同目录 mutation 日志（m2–m5-run.log） |
| 等价：verifier diff 空、工程侧 5 文件 +62/−7 | `raw/equivalence-check.txt` |
| 判分资产聚合哈希 | EVIDENCE §5.1（git cat-file 原始字节当场计算） |
| 依赖版本与许可证 | `requirements.txt` / `package.json` / `package-lock.json`（SOURCES §2） |
| 六分支 HEAD | `git rev-parse` 当场回读（EVIDENCE §0） |

未做到（因此不声称）：多机器/多平台分布测（只在 Windows 单机彩排，g2/g3 行为层
Linux 判分跑全层、Windows 只跑契约层——TASK §4 声明）；探针四枚、规避三条，非穷举。

## 6. 合规与文案

- 禁词扫描：全部文档与源码/判分资产按三类填充词形（中文填充义标记、英文缺省标记、
  拉丁假文）不区分大小写扫描，**0 命中**（含函数名与测试名）。
- 前端不暴露任何调试/演示开关（无 mock 面板、无 simulate 参数）；`/api/slow` 是
  判分钩子（g2/g3 用），TASK 红线声明不得删除，非演示开关。
- 无真实数据与有效凭证：800 文章/40 用户/60 图全部 seed 合成；
  `postgres/clawhunt123` 仅为本地开发数据库口令，不指向任何外部服务（SOURCES §3）。
- 截图纪律：本包以程序化断言替代截图（HTTP 响应体/库内终态/jsdom DOM/清单哈希），
  不存在「截图覆盖不全」问题。

## 7. 已知边界（不掩饰）

1. 判分只在 Windows 单机彩排；gunicorn 在 Windows 不可导入（fcntl/fork 硬依赖），
   SERVE 落 waitress（同一 wsgi.py）；g2/g3 行为层（真 gunicorn 回收/SIGTERM 排空）
   在 Windows 缺席，Linux 判分跑全层。未在 Linux CI 实测。
2. 测量环境特性（非题包缺陷）：① safe-delete 钩子（EVIDENCE §1.4）——本沙箱判分
   collectstatic 依赖分支需预建 static_root；② 跨分支媒体状态泄漏（EVIDENCE §1.3）
   ——逐分支判分前需清 `media/`（否则先跑参考解会让基线 m1/m3 假绿）。判分环境
   （无钩子、单分支单克隆）无此两项需要。
3. g5 盲点（M1 存活）：g5 守不住「重跑崩溃但计数不变」的非幂等（slug 唯一约束 +
   entrypoint 无条件 exit 0）。已在 TASK §3.4 声明；此类变体需 M4 式计数变化才红。
4. 探针四枚、规避三条非穷举；例如「清单 paths 恰好 50 条边界」「healthz 恰好
   2s 边界」这类临界变体未被单列分支（对应用例会红，但无专门分支凭证）。
5. TASK §11 已声明七条与投标文本的偏差（Django 5.1.15、建库方式、gunicorn 两级
   断言 + waitress、源文件数实测 26/28/29、媒体多实例语义、基线分布一致、
   evade-2 机制改 csrf_exempt）——偏差如实列明，不假装投标承诺逐字兑现。
6. 真实域名/证书/TLS、多实例负载均衡、容器化编排明确排除（TASK §10）。
7. 平台 `hand_in_window_hours` 实测恒 72h：中标后交付窗口按 72h 规划（题包本体
   无时间依赖）。

## 8. 克隆复验记录与交付记录

**克隆复验记录（2026-12-28 已执行，通过）**：全新空目录克隆，独立装 `.venv`
（离线 Django 5.1.15）+ `npm ci`（120 包）。逐分支判分，六分支红绿集与台账
逐项一致：main 19F/5P（红集 19 例逐一对上）、solution-ref 24/24、alt-ref 24/24、
evade-1 8F/16P（{s1–s4,g1,g2,h2,h4}）、evade-2 23/24（仅 sec3）、evade-3 23/24
（仅 g4）。MANIFEST 克隆内 83/83 OK（commit B 后复测；commit A 时点 77/77）；
五补丁 main 上 `git apply --check` 全 OK，完整 apply + 暂存后 `git diff --cached
<对应分支>` 全 0 行。复验中确立测量纪律：逐分支判分前 `rm -rf media`（防跨分支
媒体状态泄漏）、static_root 按分支配（清单分支单独调用预建，main/evade-1 移除）。
详见 EVIDENCE §1.3；原始日志 `evidence/raw/clone-reverify-*.log`（6 份）。

**交付记录（主人放行后填写）**：仓库、分支、提交链、POST solution 回执、知识包，
待放行链执行后补。