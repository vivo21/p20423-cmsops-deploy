"""URL 根配置。"""
from django.contrib import admin
from django.urls import path

import cms.views as views

# 自定义 404：Django resolve_error_handler(404) 从本模块（ROOT_URLCONF）取
# handler404 属性。/api/* 回 JSON、其余回 404.html（见 views.handler404）。
handler404 = views.handler404

urlpatterns = [
    path("admin/", admin.site.urls),
    path("accounts/login/", views.login_view, name="login"),
    path("", views.article_list, name="article_list"),
    path("article/<slug:slug>/", views.article_detail, name="article_detail"),
    path("healthz", views.healthz, name="healthz"),
    path("api/articles/", views.api_articles, name="api_articles"),
    path("api/media/", views.api_media_upload, name="api_media_upload"),
    path("api/csrf/", views.api_csrf, name="api_csrf"),
    path("api/slow", views.api_slow, name="api_slow"),
]