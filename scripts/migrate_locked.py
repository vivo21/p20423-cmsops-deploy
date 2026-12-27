#!/usr/bin/env python
"""advisory-lock 迁移包装（solution-ref / alt-ref 用；基线无此文件）。

为什么需要它：gunicorn 多 worker / 多实例并发启动时，若每个进程都直接跑
manage.py migrate，会出现并发 DDL 竞争（重复行、锁等待超时、半迁移状态）。
本脚本在迁移前获取 PostgreSQL advisory lock（会话级、不建表、无残留），
把并发迁移串行化：只有一个进程真正执行 migrate，其余阻塞等待，拿到锁后
migrate 已是 no-op。

LOCK_KEY 与 verifier/04-process.test.mts g4 的常量一致（730423）——判分用
pg_advisory_lock 预先占锁，验证本脚本确实阻塞（证明走了 advisory lock 而非
直跑 migrate），释放后应完成迁移并 exit 0。

用法：python scripts/migrate_locked.py
退出码：0 成功；非 0 迁移失败（异常透传，不做静默吞错）。
"""
import os
import sys

# 让 manage.py / django 可导入（脚本位于 scripts/，工程根在上一级）
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "cmsops.settings")

import django  # noqa: E402

django.setup()

from django.core.management import call_command  # noqa: E402
from django.db import connection  # noqa: E402

# 与判分 g4 常量一致；改动须同步 verifier/04-process.test.mts。
LOCK_KEY = 730423


def run_locked_migrate() -> int:
    """持 advisory lock 跑 migrate；锁会话级，连接关闭即释放。"""
    with connection.cursor() as cursor:
        # 阻塞式获取会话级 advisory lock：并发时后来者在此排队。
        cursor.execute("SELECT pg_advisory_lock(%s)", [LOCK_KEY])
        try:
            call_command("migrate", "--noinput")
        finally:
            # 显式释放（会话结束也会自动释放，显式释放语义更清晰）。
            cursor.execute("SELECT pg_advisory_unlock(%s)", [LOCK_KEY])
    return 0


if __name__ == "__main__":
    sys.exit(run_locked_migrate())