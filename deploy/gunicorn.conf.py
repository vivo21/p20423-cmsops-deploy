"""gunicorn 生产配置（基线残缺形态）。

基线故障（F6）：
- 缺 workers / timeout / graceful_timeout / max_requests / max_requests_jitter；
- post_worker_init 钩子在每个 worker 里跑 manage.py migrate（无锁并发迁移）。

solution-ref 补齐全部键并移除 worker 内迁移（迁移前移到 entrypoint prep，
经 scripts/migrate_locked.py 加 advisory lock）。
"""
import os

# 基线：除绑定与日志外无任何生产键。
bind = "127.0.0.1:%s" % os.environ.get("CMSOPS_APP_PORT", "8173")
accesslog = "-"
errorlog = "-"
loglevel = "info"


def post_worker_init(worker):
    """基线故障：每个 worker 启动即跑迁移，多 worker 并发无锁。"""
    import subprocess
    import sys
    subprocess.run(
        [sys.executable, "manage.py", "migrate", "--noinput"],
        check=False,
    )