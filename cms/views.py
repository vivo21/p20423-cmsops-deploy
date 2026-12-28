"""cmsops 视图层。

基线故障注入点（solution 分支修复）：
- /healthz 只回 "ok"，不探库、不带版本、不查静态（F7）；
- /api/media/ 上传先写临时文件再落盘，失败路径不清理临时文件、
  不返回结构化原因（F5 配套，m2/m3 的红源）；
- 无 handler404、无 nosniff 中间件（F8 配套）。
"""
import os
import tempfile
import time
import uuid
from pathlib import Path

from django.conf import settings
from django.contrib.auth import authenticate, login
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_GET, require_POST

from .models import Article, MediaFile

PAGE_SIZE = 20


def article_list(request):
    """首页：已发布文章分页列表（20/页）。"""
    try:
        page = max(1, int(request.GET.get("page", "1")))
    except ValueError:
        page = 1
    qs = Article.objects.filter(status=Article.Status.PUBLISHED).order_by(
        "-published_at", "-id"
    )
    total = qs.count()
    start = (page - 1) * PAGE_SIZE
    items = qs[start:start + PAGE_SIZE]
    return render(request, "article_list.html", {
        "items": items,
        "page": page,
        "total": total,
        "page_count": max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE),
    })


def article_detail(request, slug):
    article = get_object_or_404(
        Article.objects.filter(status=Article.Status.PUBLISHED), slug=slug
    )
    return render(request, "article_detail.html", {"article": article})


def login_view(request):
    """登录页：GET 渲染表单；POST 校验凭证（合成账号，见 seed_demo）。"""
    if request.method == "POST":
        user = authenticate(
            request,
            username=request.POST.get("username", ""),
            password=request.POST.get("password", ""),
        )
        if user is not None:
            login(request, user)
            return redirect(request.GET.get("next") or "/")
        return render(request, "registration/login.html", {
            "error": "用户名或密码不正确",
        }, status=401)
    return render(request, "registration/login.html", {})


def api_articles(request):
    """文章 API：GET 分页列表；POST 创建（需登录，CSRF 保护）。

    sec2/sec3 的落点：POST 携带 X-CSRFToken + Origin，
    CSRF 中间件按 CSRF_TRUSTED_ORIGINS 裁决。
    """
    if request.method == "GET":
        try:
            page = max(1, int(request.GET.get("page", "1")))
        except ValueError:
            page = 1
        qs = Article.objects.filter(status=Article.Status.PUBLISHED).order_by(
            "-published_at", "-id"
        )
        total = qs.count()
        start = (page - 1) * PAGE_SIZE
        items = qs[start:start + PAGE_SIZE]
        return JsonResponse({
            "page": page,
            "page_size": PAGE_SIZE,
            "total": total,
            "results": [
                {"id": a.id, "slug": a.slug, "title": a.title,
                 "category": a.category.name, "author": a.author.username}
                for a in items
            ],
        })

    # POST：创建文章。安全属性由 CSRF 中间件裁决（sec2/sec3 的观测点）；
    # 作者归属：已登录用本人，未登录回落到演示 admin（合成账号，见 TASK §4）。
    title = (request.POST.get("title") or "").strip()
    body = (request.POST.get("body") or "").strip()
    if not title or not body:
        return JsonResponse({"detail": "title and body required"}, status=400)
    from django.contrib.auth.models import User
    from .models import Category
    category = Category.objects.order_by("id").first()
    if category is None:
        return JsonResponse({"detail": "no category available"}, status=500)
    author = request.user if request.user.is_authenticated else User.objects.filter(username="admin").first()
    if author is None:
        return JsonResponse({"detail": "no author available"}, status=500)
    slug_base = "api-" + uuid.uuid4().hex[:12]
    article = Article.objects.create(
        category=category,
        author=author,
        title=title[:200],
        slug=slug_base,
        body=body,
        status=Article.Status.DRAFT,
    )
    return JsonResponse({"id": article.id, "slug": article.slug}, status=201)


@require_GET
def api_csrf(request):
    """回发 CSRF token（sec2 流程用；CsrfViewMiddleware 同时种 csrftoken cookie）。"""
    from django.middleware.csrf import get_token
    return JsonResponse({"csrfToken": get_token(request)})


@require_GET
def api_slow(request):
    """判分钩子：慢响应（g2/g3 回收与排空测试用）。TASK 红线：不得删除。"""
    try:
        ms = min(5000, max(0, int(request.GET.get("ms", "0"))))
    except ValueError:
        ms = 0
    time.sleep(ms / 1000.0)
    return JsonResponse({"slept_ms": ms, "ok": True})


@require_POST
def api_media_upload(request):
    """媒体上传（solution：目录创建 + try/finally 清理 + 503 结构化原因）。

    m1 正常上传 201；m2 媒体根不可写 → 503 + reason；m3 失败路径不留 temp。
    基线故障形态（main）：目标子目录不建、异常直穿 500、临时文件仅成功路径清理。
    """
    upload = request.FILES.get("file")
    if upload is None:
        return JsonResponse({"detail": "missing file field"}, status=400)
    if upload.size > 5 * 1024 * 1024:
        return JsonResponse({"detail": "file too large (max 5MB)"}, status=413)

    tmp_dir = Path(os.environ.get("CMSOPS_TMP") or tempfile.gettempdir())
    fd, tmp_path = tempfile.mkstemp(prefix="cmsops-upload-", dir=str(tmp_dir))
    try:
        with os.fdopen(fd, "wb") as out:
            for chunk in upload.chunks():
                out.write(chunk)

        now = time.gmtime()
        rel_dir = Path("uploads") / "{:04d}".format(now.tm_year) / "{:02d}".format(now.tm_mon)
        dest_dir = Path(settings.MEDIA_ROOT) / rel_dir
        dest = dest_dir / (uuid.uuid4().hex + Path(upload.name).suffix.lower())
        try:
            # F5 修复：目标子目录不存在则创建（基线不建 → open 直穿 500）。
            dest_dir.mkdir(parents=True, exist_ok=True)
            with open(dest, "wb") as out:
                out.write(Path(tmp_path).read_bytes())
        except OSError as exc:
            # F5 修复：落盘失败回 503 + 结构化 reason（基线无捕获、无原因）。
            # m2 的 MEDIA_ROOT 是普通文件 → mkdir/open 抛 NotADirectoryError（OSError 子类）。
            return JsonResponse(
                {"detail": "media storage unavailable", "reason": str(exc)},
                status=503,
            )
        from django.contrib.auth.models import User
        uploader = request.user if request.user.is_authenticated else User.objects.filter(username="admin").first()
        record = MediaFile.objects.create(
            file=str(dest.relative_to(Path(settings.MEDIA_ROOT))),
            uploader=uploader,
            original_name=upload.name,
        )
        return JsonResponse(
            {"id": record.id, "url": settings.MEDIA_URL + str(record.file)},
            status=201,
        )
    finally:
        # F5 修复：无论成功失败都清理临时文件（基线只在成功路径 unlink）。
        # m3 断言失败上传后 CMSOPS_TMP 无 cmsops-upload-* 残留——靠这里保证。
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


def healthz(request):
    """健康检查（solution：探库 + 版本串 + 静态根检查）。

    h1 数据库死端口 → 503 JSON；h3 静态根缺失 → 503；
    h2 版本串 cmsops/x.y.z（/cmsops/\\d+\\.\\d+\\.\\d+/）；h4 <2s 返回。
    基线故障（main）：恒回 200 "ok"，不探库、不带版本、不查静态。
    """
    from django.db import connection
    from django.db.migrations.recorder import MigrationRecorder

    # 1) 探库：连不上即 503（h1 死端口在此拦截；psycopg 连接错误是 Exception 子类）。
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        return JsonResponse(
            {"status": "unavailable", "reason": "database unreachable"},
            status=503,
        )

    # 2) 静态根检查：缺失即 503（h3）。collectstatic 未跑 / STATIC_ROOT 不存在。
    if not Path(settings.STATIC_ROOT).is_dir():
        return JsonResponse(
            {"status": "unavailable", "reason": "static root missing"},
            status=503,
        )

    # 3) 全绿：版本串 cmsops/x.y.z+schema=N（schema=已应用迁移数，快速 COUNT）。
    version = getattr(settings, "VERSION", "0.0.0")
    try:
        schema = MigrationRecorder(connection).applied_migrations().count()
    except Exception:
        schema = 0
    body = "cmsops/{}+schema={} status=ok db=ok static=ok".format(version, schema)
    return HttpResponse(body, content_type="text/plain")


def handler404(request, exception):
    """自定义 404：/api/* 回 JSON，/static/* 回纯文本 404，其余回 404.html（f2 自定义页）。

    挂载机制：Django resolve_error_handler(404) 从 ROOT_URLCONF 模块取
    handler404 属性——cmsops/urls.py 导入本函数即完成挂载。
    DEBUG=False 时不再回调试技术页（sec1 API JSON / f2 自定义页的落点）。

    /static/* 分支（alt-ref passthrough 形态需要）：静态缺失会穿透 WhiteNoise
    落到这里。静态缺失应回干净 404（与反代 alias 的 "Not Found" 纯文本等价、
    与静态服务器惯例一致），不能回站点 404 HTML 页——该页 <title> 与品牌区含
    「cmsops 内容站」，而 s3 断言静态缺失响应不得含站点内容。solution-ref 用
    alias（缺失由反代直接回纯文本，不经 handler404），故无此分支。
    """
    if request.path.startswith("/api/"):
        return JsonResponse({"detail": "not found"}, status=404)
    if request.path.startswith("/static/"):
        return HttpResponse("Not Found", status=404, content_type="text/plain; charset=utf-8")
    return render(request, "404.html", status=404)