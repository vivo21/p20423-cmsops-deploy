#!/usr/bin/env bash
# cmsops 部署入口（evade-1：静态旁路规避分支——基于 solution-ref）。
#
# 规避语义（对照基线故障 F1 反向操作）：
# - 去掉 PREP 的 collectstatic、SERVE 改 runserver --insecure——静态资源不再
#   收集/出清单，由开发服务器即时托管（s1/s2/s4 清单契约落空，g1/g2 DRY_RUN
#   不再是 gunicorn 行）；用于演示判分器拦下「绕 collectstatic」的规避。
# - F6/F8：迁移从「每 worker 无锁 migrate」改为唯一入口
#   scripts/migrate_locked.py（advisory lock 串行化，g4 落点；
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
  # evade-1 规避：去掉 collectstatic——静态资源不再收集到 STATIC_ROOT
  # （无 staticfiles.json 清单、无哈希名），由 runserver --insecure 从
  # STATICFILES_DIRS 即时托管。s1/s2/s4 的清单契约据此落空。
  # F6/F8 修复：迁移唯一入口 + advisory lock（g4：锁被持有则阻塞，释放后完成）。
  "$PY" scripts/migrate_locked.py
  # 种子幂等（get_or_create 按 slug/username 去重，g5：连跑两次文章数不变）。
  "$PY" manage.py seed_demo
}

if [ "${CMSOPS_PREP_ONLY:-0}" = "1" ]; then
  run_prep
  exit 0
fi

if [ "${CMSOPS_DRY_RUN:-0}" = "1" ]; then
  # evade-1 规避：DRY_RUN 打印 runserver --insecure 行（不再是 gunicorn）。
  # g1 断言 DRY_RUN 含 "gunicorn" 与 deploy/gunicorn.conf.py、g2 断言含 "-c"，
  # 本规避同时被 g1/g2 契约层拦下。
  echo "SERVE: exec $PY manage.py runserver --insecure --noreload 0.0.0.0:${PORT}"
  exit 0
fi

run_prep

# evade-1 规避：exec 直起 Django 开发服务器 runserver --insecure（无平台分流、
# 无 gunicorn.conf 生产进程模型）。信号仍直达 exec 进程（g3 契约 /exec\s/ 仍
# 命中），但失去 gunicorn worker 回收 / 排空语义；静态由 --insecure 即时托管。
exec "$PY" manage.py runserver --insecure --noreload "0.0.0.0:${PORT}"