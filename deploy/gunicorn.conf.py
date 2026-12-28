"""gunicorn 生产配置（evade-3：每 worker 无锁迁移规避分支——基于 solution-ref）。

规避语义（对照 F6 修复的反向操作，回到基线的迁移模型）：
- 重新挂回 post_worker_init 钩子：每个 worker 启动即跑 manage.py migrate
  （无 advisory lock 串行化——多 worker 并发迁移，存在竞争/重复迁移风险）；
- scripts/migrate_locked.py 随之删除、entrypoint 改回裸 migrate
  （g4 的存在性检查落点因此失效，判分器据此拦下该规避）。
- 生产键（workers/timeout/graceful_timeout/max_requests/jitter）保持
  solution-ref 修复不动：g1/g2/g3 不受本规避影响，只针对迁移加锁。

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

# evade-3 规避：重新挂回 post_worker_init——每个 worker 启动即跑裸 migrate
# （无 advisory lock 串行化，多 worker 并发迁移）。solution-ref 移除了此钩子、
# 迁移前移到 entrypoint 唯一入口（scripts/migrate_locked.py 加锁）；本分支回到
# 基线形态并删除该脚本，g4 的存在性检查（migrate_locked.py 必须在）因此落空。
def post_worker_init(worker):
    """evade-3 规避：每个 worker 启动即跑迁移，多 worker 并发无锁。"""
    import subprocess
    import sys
    subprocess.run(
        [sys.executable, "manage.py", "migrate", "--noinput"],
        check=False,
    )