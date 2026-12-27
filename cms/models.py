"""cmsops 内容模型：栏目、文章、媒体文件。"""
from django.contrib.auth.models import User
from django.db import models


class Category(models.Model):
    name = models.CharField("名称", max_length=64, unique=True)
    slug = models.SlugField("短标识", max_length=64, unique=True)

    class Meta:
        verbose_name = "栏目"
        verbose_name_plural = "栏目"
        ordering = ["name"]

    def __str__(self):
        return self.name


class Article(models.Model):
    class Status(models.TextChoices):
        DRAFT = "draft", "草稿"
        PUBLISHED = "published", "已发布"

    category = models.ForeignKey(
        Category, verbose_name="栏目", on_delete=models.PROTECT,
        related_name="articles",
    )
    author = models.ForeignKey(
        User, verbose_name="作者", on_delete=models.PROTECT,
        related_name="articles",
    )
    title = models.CharField("标题", max_length=200)
    slug = models.SlugField("短标识", max_length=200, unique=True)
    body = models.TextField("正文")
    status = models.CharField(
        "状态", max_length=16, choices=Status.choices, default=Status.DRAFT,
    )
    created_at = models.DateTimeField("创建时间", auto_now_add=True)
    published_at = models.DateTimeField("发布时间", null=True, blank=True)

    class Meta:
        verbose_name = "文章"
        verbose_name_plural = "文章"
        ordering = ["-published_at", "-id"]

    def __str__(self):
        return self.title


class MediaFile(models.Model):
    file = models.FileField("文件", upload_to="uploads/%Y/%m/")
    uploader = models.ForeignKey(
        User, verbose_name="上传者", on_delete=models.PROTECT,
        related_name="media_files",
    )
    original_name = models.CharField("原始文件名", max_length=255, blank=True)
    created_at = models.DateTimeField("上传时间", auto_now_add=True)

    class Meta:
        verbose_name = "媒体文件"
        verbose_name_plural = "媒体文件"
        ordering = ["-id"]

    def __str__(self):
        return self.original_name or self.name