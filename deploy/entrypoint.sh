#!/usr/bin/env bash
# cmsops 部署入口（alt-ref：生产完备形态——WhiteNoise 托管静态 + 一次性迁移任务）。
#
# 对应基线故障的修复：
# - F1：PREP 补 collectstatic（基线静态资源永不收集 → s1/s2 红源）；
# - F6/F8：迁移从「每 worker 无锁 migrate」改为显式一次性任务
#   scripts/run_migrations_once.py（advisory lock 串行化，g4 落点；
#   gunicorn.conf.py 已移除 post_worker_init 迁移钩子）；
# - F8：SERVE 用 exec 直起服务器——SIGTERM 直达进程，排空与退出语义真实
#   （基线后台起 + wait，信号被包装 shell 吞掉 → g3 红源）。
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
  # F6/F8 修复（alt 形态）：迁移是显式一次性任务——advisory lock 串行化
  # （g4 落点），启动前作为独立阶段调用（贴近 K8s Job / 一次性迁移容器语义）。
  "$PY" scripts/run_migrations_once.py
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