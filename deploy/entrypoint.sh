#!/usr/bin/env bash
# cmsops 部署入口（基线残缺形态）。
#
# 基线故障（F1/F8）：
# - PREP 无 collectstatic（静态资源永不收集）；
# - SERVE 用 runserver 且后台起 + wait（不 exec，信号到不了服务器进程）；
# - 迁移无锁（manage.py migrate 直跑）。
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

run_prep() {
  # 基线：无 collectstatic；迁移无锁。
  "$PY" manage.py migrate --noinput
  "$PY" manage.py seed_demo
}

if [ "${CMSOPS_PREP_ONLY:-0}" = "1" ]; then
  run_prep
  exit 0
fi

if [ "${CMSOPS_DRY_RUN:-0}" = "1" ]; then
  # 基线故障对照：DRY_RUN 应打印生产命令（solution 为 exec gunicorn 命令行）。
  echo "SERVE: $PY manage.py runserver 0.0.0.0:${CMSOPS_APP_PORT:-8173} --noreload"
  exit 0
fi

run_prep

# 基线故障：后台起服务器 + wait——SIGTERM 打到的是包装 shell，
# 服务器子进程收不到，排空与退出语义全部失真。
"$PY" manage.py runserver "0.0.0.0:${CMSOPS_APP_PORT:-8173}" --noreload &
SERVER_PID=$!
wait "$SERVER_PID"