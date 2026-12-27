"""cmsops 站点配置。

基线状态（故障注入点，solution 分支将其环境变量化）：
- DEBUG 写死 True；
- ALLOWED_HOSTS 写死通配；
- CSRF_TRUSTED_ORIGINS 缺失（反代后表单提交被拒）；
- 静态存储未启用清单哈希（ManifestStaticFilesStorage 未接）。
"""
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = "django-insecure-cmsops-local-dev-key-not-for-production"

DEBUG = True

ALLOWED_HOSTS = ["*"]

# 基线故障（F8 配套）：显式关闭 Django 内置的 X-Content-Type-Options: nosniff
# （SECURE_CONTENT_TYPE_NOSNIFF 默认 True）。solution 分支移除本行恢复默认，
# 由 SecurityMiddleware 重新发出该头（sec5 的观测点）。
SECURE_CONTENT_TYPE_NOSNIFF = False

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

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": "cmsops",
        "USER": "postgres",
        "PASSWORD": "clawhunt123",
        "HOST": "127.0.0.1",
        "PORT": "5433",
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
STATIC_ROOT = BASE_DIR / "static_root"
STATICFILES_DIRS = [BASE_DIR / "static_src"]
# 基线未启用清单哈希存储（solution 换成 ManifestStaticFilesStorage）。
STATICFILES_STORAGE = "django.contrib.staticfiles.storage.StaticFilesStorage"

MEDIA_URL = "/media/"
# 基线故障：MEDIA_ROOT 以只读目录形态交付（上传必败）。
MEDIA_ROOT = BASE_DIR / "media"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGIN_URL = "/accounts/login/"