import os

bind = f"0.0.0.0:{os.environ.get('PORT', '5001')}"
timeout = 600            # as long as the API waits (functions/src/api/templates.ts: 600 s)
workers = int(os.environ.get("WORKERS", "2"))
threads = 4
loglevel = "info"
