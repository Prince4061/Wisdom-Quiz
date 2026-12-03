"""WSGI entrypoint for Render / Gunicorn production deployment."""

from app import create_app

app, socketio, engine = create_app()
