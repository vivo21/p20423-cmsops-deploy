"""cmsops 中间件（solution-ref）。

WorkerIdMiddleware：给每个响应附 X-Cmsops-Worker: <pid>。
为什么需要：g2 行为层（POSIX）起真 gunicorn（workers=2 / max_requests=5）打
/api/slow 12 次，靠该头观察 worker PID 集合是否变化——变化即证明 max_requests
回收真实发生且未丢请求。这是观测钩子，不改变任何业务语义；HTTP 契约测试
（s/sec/m/h/f 组）不读取该头，多一个响应头无副作用。

注意：nosniff 不走自定义中间件——基线故障是 settings 显式
SECURE_CONTENT_TYPE_NOSNIFF=False，solution 移除该行即恢复 Django 默认，
由内置 SecurityMiddleware 发头（见 settings 注释），避免重复造头。
"""
import os


class WorkerIdMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        # 每个 worker 是独立进程，pid 即该请求的实际处理者；回收后新 worker
        # 拿到新 pid，g2 据此断言 PID 集合 >=2（回收发生）。
        response["X-Cmsops-Worker"] = str(os.getpid())
        return response