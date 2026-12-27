from django.contrib import admin

from .models import Article, Category, MediaFile


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("id", "name", "slug")
    search_fields = ("name", "slug")


@admin.register(Article)
class ArticleAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "category", "author", "status", "published_at")
    list_filter = ("status", "category")
    search_fields = ("title", "body")
    list_per_page = 20


@admin.register(MediaFile)
class MediaFileAdmin(admin.ModelAdmin):
    list_display = ("id", "original_name", "uploader", "created_at")
    search_fields = ("original_name",)
    list_per_page = 20