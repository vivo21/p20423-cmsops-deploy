"""gunicorn 生产配置（solution-ref：完整生产键）。

基线故障（main）：缺 workers / timeout / graceful_timeout / max_requests /
max_requests_jitter，且 post_worker_init 在每个 worker 里跑无锁 migrate。
本分支补齐全部键并移除 worker 内迁移——迁移前移到 entrypoint prep，经
scripts/migrate_locked.py 加 advisory lock 串行化（g4 的落点）。

键值与 verifier/04-process.test.mts g1/g2 的契约断言对齐：
workers>=2、timeout>0、graceful_timeout>0、max_requests>0、max_requests_jitter>0。
"""
import os

# 绑定：判分/容器内由 entrypoint 经 -b 覆盖；此处缺省绑判分端口。
bind = "127.0.0.1:%s" % os.environ.get("CMSOPS_APP_PORT", "8173")

# 生产 worker 数（g1：>=2）。CPU 核数 * 2 + 1 的保守取值，下限 2。
workers = int(os.environ.get("CMSOPS_GUNICORN_WORKERS", "3"))

# 单请求超时（秒）。g1：>0。慢接口 /api/slow 上限 5s，30s 留足余量。
timeout = int(os.environ.get("CMSOPS_GUNICORN_TIMEOUT", "30"))

# 优雅关闭窗口（秒）。g1：>0；g3 行为层依赖 SIGTERM 后排空在途请求。
# 取 8s：> /api/slow 最大 5s（在途请求能排空），< g3 断言的 10s 退出上限。
graceful_timeout = int(os.environ.get("CMSOPS_GUNICORN_GRACEFUL_TIMEOUT", "8"))

# worker 定期回收（防内存泄漏）。g1/g2：>0。g2 行为层用 max_requests=5 覆盖
# 以快速触发回收；此处生产缺省 500 + jitter 避免同时回收（惊群）。
max_requests = int(os.environ.get("CMSOPS_GUNICORN_MAX_REQUESTS", "500"))
max_requests_jitter = int(os.environ.get("CMSOPS_GUNICORN_MAX_REQUESTS_JITTER", "50"))

# 接收队列 backlog 与 keep-alive。
backlog = int(os.environ.get("CMSOPS_GUNICORN_BACKLOG", "2048"))
keepalive = 5

accesslog = "-"
errorlog = "-"
loglevel = os.environ.get("CMSOPS_GUNICORN_LOGLEVEL", "info")

# 基线故障已移除：不再有 post_worker_init 每 worker 跑 migrate。
# 迁移唯一入口 = entrypoint prep 的 scripts/migrate_locked.py（advisory lock）。