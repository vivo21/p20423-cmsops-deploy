"""WSGI 入口（gunicorn 与 waitress 共用同一应用对象）。"""
import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "cmsops.settings")

application = get_wsgi_application()