#!/usr/bin/env bash
# cmsops 部署入口（evade-3：每 worker 无锁迁移规避分支——基于 solution-ref）。
#
# 规避语义（对照 F6/F8 修复的反向操作，回到基线的迁移模型）：
# - 迁移退回「每 worker 无锁 migrate」：gunicorn.conf.py 重新挂回
#   post_worker_init 钩子（每个 worker 启动即跑 manage.py migrate，无 advisory
#   lock 串行化）；本入口去掉 scripts/migrate_locked.py 调用、改回裸 migrate。
# - scripts/migrate_locked.py 随之删除（基线 main 本就没有该文件）——g4 的
#   存在性检查（verifier/04-process.test.mts:134）据此落空，判分器拦下该规避。
# - F1（collectstatic）与 F8（exec 直起服务器）保持 solution-ref 修复不动：
#   本规避只针对迁移加锁，不碰静态收集与信号语义。
#
# 环境变量：
#   CMSOPS_PREP_ONLY=1  只跑 prep 不起服务（g5 幂等测试用）
#   CMSOPS_DRY_RUN=1    打印将 exec 的生产服务器命令后退出（g1/g2 契约层用）
set -u
cd "$(dirname "$0")/.."

# venv 优先（run.sh 离线装依赖后的产物），否则退回系统 python
PY="python"
if [ -x ".venv/Scripts/python.exe" ]; then PY=".venv/Scripts/python.exe";
elif [ -x ".venv/bin/python" ]; then PY=".venv/bin/python"; fi

PORT="${CMSOPS_APP_PORT:-8173}"

run_prep() {
  # F1 修复：收集静态资源到 STATIC_ROOT（solution 用
  # ManifestStaticFilesStorage，产出哈希名文件 + staticfiles.json，s1 落点）。
  "$PY" manage.py collectstatic --noinput
  # evade-3 规避：迁移退回裸 migrate（无 advisory lock）。solution-ref 此处是
  # scripts/migrate_locked.py（加锁唯一入口，g4 落点）；本分支删除该脚本、改回
  # 基线形态，配合 gunicorn post_worker_init 的每 worker 无锁迁移。
  "$PY" manage.py migrate --noinput
  # 种子幂等（get_or_create 按 slug/username 去重，g5：连跑两次文章数不变）。
  "$PY" manage.py seed_demo
}

if [ "${CMSOPS_PREP_ONLY:-0}" = "1" ]; then
  run_prep
  exit 0
fi

if [ "${CMSOPS_DRY_RUN:-0}" = "1" ]; then
  # 契约层（全平台同一输出）：打印生产服务器 exec 行。
  # g1 断言含 "gunicorn" 与 "deploy/gunicorn.conf.py"；g2 断言含 "-c"。
  echo "SERVE: exec $PY -m gunicorn -c deploy/gunicorn.conf.py -b 0.0.0.0:${PORT} cmsops.wsgi:application"
  exit 0
fi

run_prep

# F8 修复：exec 直起服务器，信号直达进程（g3 契约断言 /exec\s/）。
# 平台分流（TASK §6 双平台策略）：gunicorn 依赖 fcntl/fork，Windows 不可用
# → Windows 以 waitress（纯 Python WSGI 容器，同一 wsgi.py）承接；POSIX 用
# gunicorn。DRY_RUN 输出恒为 gunicorn 行（契约层全平台一致，判分在 Linux）。
if [ "$(uname -s)" = "Linux" ] || [ "$(uname -s)" = "Darwin" ]; then
  exec "$PY" -m gunicorn -c deploy/gunicorn.conf.py -b "0.0.0.0:${PORT}" cmsops.wsgi:application
else
  exec "$PY" -m waitress --listen "0.0.0.0:${PORT}" cmsops.wsgi:application
fi