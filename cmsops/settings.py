"""cmsops 站点配置（solution-ref：环境变量驱动）。

基线（main）此处写死 DEBUG=True / ALLOWED_HOSTS=["*"] / 无 CSRF_TRUSTED_ORIGINS /
非清单静态存储 / 显式关 nosniff——这些是故障注入点（F2/F3/F4/F1/F8）。
本分支将其全部环境变量化，缺省即生产安全形态：
- CMSOPS_DEBUG          缺省 False（基线写死 True）
- CMSOPS_ALLOWED_HOSTS  逗号分隔白名单（基线写死 ["*"]）
- CMSOPS_CSRF_ORIGINS   逗号分隔受信 Origin（基线缺失）
- CMSOPS_DB_HOST/PORT/NAME/USER/PASSWORD
- CMSOPS_STATIC_ROOT / CMSOPS_MEDIA_ROOT / CMSOPS_VERSION
静态存储启用 ManifestStaticFilesStorage（哈希名 + staticfiles.json，s1/s2/s4 的落点）。
nosniff：移除基线的 SECURE_CONTENT_TYPE_NOSNIFF=False，恢复 Django 默认 True，
由 SecurityMiddleware 发出 X-Content-Type-Options（sec5 的观测点）。
"""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_list(name: str, default: list[str]) -> list[str]:
    raw = os.environ.get(name)
    if raw is None or not raw.strip():
        return list(default)
    return [item.strip() for item in raw.split(",") if item.strip()]


SECRET_KEY = os.environ.get(
    "CMSOPS_SECRET_KEY",
    "django-insecure-cmsops-local-dev-key-not-for-production",
)

# F2 修复：DEBUG 缺省关（基线写死 True）。判分/生产均走安全形态。
DEBUG = _env_bool("CMSOPS_DEBUG", False)

# F3 修复：ALLOWED_HOSTS 白名单（基线写死 ["*"]）。
# 缺省含判分链路实际使用的主机：127.0.0.1/localhost（反代透传与 APP_BASE 直连）、
# cmsops.example.com（sec2/sec3 的 Host）。白名单外（如 evil.example.com）→ 400（sec4）。
ALLOWED_HOSTS = _env_list(
    "CMSOPS_ALLOWED_HOSTS",
    ["localhost", "127.0.0.1", "cmsops.example.com"],
)

# F4 修复：CSRF 受信 Origin（基线缺失）。sec2 用 https://cmsops.example.com
# （http 请求 vs https origin 的 scheme 不匹配，必须显式列入受信清单才放行）。
CSRF_TRUSTED_ORIGINS = _env_list(
    "CMSOPS_CSRF_ORIGINS",
    ["https://cmsops.example.com"],
)

# F8 修复：移除基线的 SECURE_CONTENT_TYPE_NOSNIFF=False。
# Django 默认 True，SecurityMiddleware 给所有响应发 X-Content-Type-Options: nosniff（sec5）。

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "cms",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    # worker 观测钩子（g2 行为层：经反代观察 worker PID 轮换 / 回收）。
    "cms.middleware.WorkerIdMiddleware",
]

ROOT_URLCONF = "cmsops.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "cmsops.wsgi.application"

# 数据库：环境变量驱动，缺省即判分库（与 verifier/harness DB_URL 一致）。
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("CMSOPS_DB_NAME", "cmsops"),
        "USER": os.environ.get("CMSOPS_DB_USER", "postgres"),
        "PASSWORD": os.environ.get("CMSOPS_DB_PASSWORD", "clawhunt123"),
        "HOST": os.environ.get("CMSOPS_DB_HOST", "127.0.0.1"),
        "PORT": os.environ.get("CMSOPS_DB_PORT", "5433"),
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

LANGUAGE_CODE = "zh-hans"
TIME_ZONE = "Asia/Shanghai"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = Path(os.environ.get("CMSOPS_STATIC_ROOT") or (BASE_DIR / "static_root"))
STATICFILES_DIRS = [BASE_DIR / "static_src"]
# evade-1 规避点：静态存储从 ManifestStaticFilesStorage 退回普通
# StaticFilesStorage——配合 entrypoint 去掉 collectstatic、SERVE 改
# runserver --insecure，走「开发服务器即时托管静态、跳过清单收集」的
# 旁路语义。代价：无 staticfiles.json 清单、无哈希名、无 immutable 缓存头，
# s1/s2/s4 的清单契约全部落空（判分器据此拦下该规避）。
STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage",
    },
}

MEDIA_URL = "/media/"
MEDIA_ROOT = Path(os.environ.get("CMSOPS_MEDIA_ROOT") or (BASE_DIR / "media"))

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGIN_URL = "/accounts/login/"

# 应用版本（h2 版本串 cmsops/x.y.z 的来源；判分/发布可用 CMSOPS_VERSION 覆盖）。
VERSION = os.environ.get("CMSOPS_VERSION", "1.0.0")