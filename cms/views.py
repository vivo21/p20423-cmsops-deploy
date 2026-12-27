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
    """媒体上传。

    基线故障形态：先写系统临时文件，再落盘到 MEDIA_ROOT/uploads/<年>/<月>/；
    目标子目录不存在或不可写时异常直穿 500，且临时文件不清理（无失败路径处理）。
    solution 分支：补目录创建 + try/finally 清理 + 503 结构化原因。
    """
    upload = request.FILES.get("file")
    if upload is None:
        return JsonResponse({"detail": "missing file field"}, status=400)
    if upload.size > 5 * 1024 * 1024:
        return JsonResponse({"detail": "file too large (max 5MB)"}, status=413)

    tmp_dir = Path(os.environ.get("CMSOPS_TMP") or tempfile.gettempdir())
    fd, tmp_path = tempfile.mkstemp(prefix="cmsops-upload-", dir=str(tmp_dir))
    with os.fdopen(fd, "wb") as out:
        for chunk in upload.chunks():
            out.write(chunk)

    now = time.gmtime()
    rel_dir = Path("uploads") / "{:04d}".format(now.tm_year) / "{:02d}".format(now.tm_mon)
    dest_dir = Path(settings.MEDIA_ROOT) / rel_dir
    dest = dest_dir / (uuid.uuid4().hex + Path(upload.name).suffix.lower())
    with open(dest, "wb") as out:
        # 基线：dest_dir 不存在或 MEDIA_ROOT 不可写 → 异常直穿（500，无 reason）
        out.write(Path(tmp_path).read_bytes())
    from django.contrib.auth.models import User
    uploader = request.user if request.user.is_authenticated else User.objects.filter(username="admin").first()
    record = MediaFile.objects.create(
        file=str(dest.relative_to(Path(settings.MEDIA_ROOT))),
        uploader=uploader,
        original_name=upload.name,
    )
    os.unlink(tmp_path)  # 基线只在成功路径清理
    return JsonResponse(
        {"id": record.id, "url": settings.MEDIA_URL + str(record.file)},
        status=201,
    )


def healthz(request):
    """健康检查。基线故障：恒回 200 "ok"，不探库、不带版本、不查静态。"""
    return HttpResponse("ok", content_type="text/plain")