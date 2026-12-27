"""seed_demo：确定性演示数据（SEED=20261226）。

产出：12 栏目、40 用户（admin + 39 作者）、800 文章（750 published / 50 draft）、
60 张合成 PNG（zlib+struct 手写，无 Pillow 依赖）。

幂等：全部按 slug/username 去重（get_or_create），可重复执行。
"""
import hashlib
import random
import struct
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand
from django.conf import settings

from cms.models import Article, Category

SEED_DEFAULT = 20261226
N_CATEGORIES = 12
N_USERS = 40
N_ARTICLES = 800
N_PUBLISHED = 750
N_IMAGES = 60
ADMIN_PASSWORD = "cmsops-admin-2026"
AUTHOR_PASSWORD = "cmsops-author-2026"

CATEGORY_NAMES = [
    ("产品发布", "product"), ("工程实践", "engineering"), ("设计规范", "design"),
    ("用户研究", "research"), ("数据分析", "data"), ("运营策略", "operations"),
    ("市场观察", "market"), ("团队文化", "culture"), ("客户案例", "cases"),
    ("安全合规", "security"), ("性能优化", "performance"), ("行业趋势", "trends"),
]

TITLE_HEADS = [
    "深入理解", "从零开始", "实战笔记", "架构演进", "踩坑实录",
    "性能调优", "设计原则", "灰度发布", "容量规划", "故障复盘",
]
TITLE_TAILS = [
    "内容发布站的静态资源管线", "多实例部署下的媒体一致性",
    "反代缓存策略的取舍", "数据库连接池的极限", "模板渲染的性能边界",
    "上传链路的容错设计", "健康检查该查什么", "优雅关闭的时序",
    "迁移锁与并发窗口", "静态清单的完整性校验",
]

BODY_PARAS = [
    "部署不是把进程拉起来就算完：静态资源、媒体目录、迁移时序、信号处理，"
    "任何一环含糊都会在上线后变成故障单。",
    "可复现的判分环境要求每一步都可断言：清单文件、响应头、退出码、锁的可见性，"
    "都要能被第三方独立复核。",
    "本文把一次真实的内容站部署排障拆开讲：从 collectstatic 的产物形态，"
    "到 gunicorn 的 worker 回收，再到 SIGTERM 之后的排空窗口。",
]


def make_png(rgb: tuple[int, int, int], size: int = 16) -> bytes:
    """手写最小合法 PNG（8bit RGB，确定性内容）。"""
    def chunk(tag: bytes, data: bytes) -> bytes:
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    width = height = size
    raw = b""
    for y in range(height):
        raw += b"\x00"  # filter: none
        for x in range(width):
            shade = 1.0 - (y / max(1, height - 1)) * 0.5
            raw += bytes(
                max(0, min(255, int(c * shade + (x / max(1, width - 1)) * 40)))
                for c in rgb
            )
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


class Command(BaseCommand):
    help = "灌入确定性演示数据（幂等，可重复执行）"

    def add_arguments(self, parser):
        parser.add_argument("--seed", type=int, default=SEED_DEFAULT)

    def handle(self, *args, **options):
        seed = options["seed"]
        rng = random.Random(seed)

        # 1) 栏目
        categories = []
        for name, slug in CATEGORY_NAMES[:N_CATEGORIES]:
            cat, _ = Category.objects.get_or_create(slug=slug, defaults={"name": name})
            categories.append(cat)

        # 2) 用户：admin（superuser）+ 39 作者
        admin_user, created = User.objects.get_or_create(
            username="admin",
            defaults={"is_staff": True, "is_superuser": True, "email": "admin@cmsops.example.com"},
        )
        if created:
            admin_user.set_password(ADMIN_PASSWORD)
            admin_user.save()
        authors = []
        for i in range(1, N_USERS):
            username = "author{:02d}".format(i)
            user, created = User.objects.get_or_create(
                username=username,
                defaults={"email": username + "@cmsops.example.com"},
            )
            if created:
                user.set_password(AUTHOR_PASSWORD)
                user.save()
            authors.append(user)

        # 3) 文章：750 published + 50 draft。
        # 幂等关键：slug 区间固定为 1..N_ARTICLES，只补缺失——
        # 第二轮全部命中 existing 即零新建（g5 的幂等断言依赖这一点）。
        existing = set(Article.objects.values_list("slug", flat=True))
        base_time = datetime(2026, 11, 1, 9, 0, 0, tzinfo=timezone.utc)
        made = 0
        for idx in range(1, N_ARTICLES + 1):
            slug = "seed-article-{:04d}".format(idx)
            if slug in existing:
                continue
            head = TITLE_HEADS[rng.randrange(len(TITLE_HEADS))]
            tail = TITLE_TAILS[rng.randrange(len(TITLE_TAILS))]
            published = idx <= N_PUBLISHED
            published_at = None
            if published:
                published_at = base_time + timedelta(
                    days=rng.randrange(56), hours=rng.randrange(24),
                    minutes=rng.randrange(60),
                )
            Article.objects.create(
                category=categories[rng.randrange(len(categories))],
                author=authors[rng.randrange(len(authors))],
                title="{}：{} #{:04d}".format(head, tail, idx),
                slug=slug,
                body="\n\n".join(BODY_PARAS) + "\n\n（seed 条目 #{:04d}）".format(idx),
                status=Article.Status.PUBLISHED if published else Article.Status.DRAFT,
                published_at=published_at,
            )
            made += 1

        # 4) 合成图片：60 张，写 MEDIA_ROOT/seed/
        media_root = Path(settings.MEDIA_ROOT)
        seed_img_dir = media_root / "seed"
        seed_img_dir.mkdir(parents=True, exist_ok=True)
        for i in range(1, N_IMAGES + 1):
            fname = "seed-img-{:03d}.png".format(i)
            path = seed_img_dir / fname
            if path.exists():
                continue
            digest = hashlib.sha256("{}:{}".format(seed, fname).encode()).digest()
            rgb = (digest[0], digest[1], digest[2])
            path.write_bytes(make_png(rgb))

        self.stdout.write(self.style.SUCCESS(
            "seed_demo 完成：{} 栏目 / {} 用户 / {} 文章 / {} 图片（seed={}）".format(
                len(categories), N_USERS, made, N_IMAGES, seed,
            )
        ))