"""Start the engine API.

    uv run python -m embodied_carbon.serve

Env:
    PORT              port to listen on (default 8000)
    ENGINE_TLS_CERT   path to a PEM certificate  } both set: serve HTTPS, so drawings and the
    ENGINE_TLS_KEY    path to its private key    } engine token are encrypted on the way in
    ENGINE_TOKEN      shared secret the web app sends in X-Engine-Token (see web.py)

Logs go to stdout as one JSON object per line.
"""

import json
import logging
import os
import sys
import time

import uvicorn


class JsonFormatter(logging.Formatter):
    def format(self, record):
        out = {
            "t": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)) + "Z",
            "level": record.levelname.lower(),
            "msg": record.getMessage(),
        }
        out.update(getattr(record, "fields", {}))
        if record.exc_info:
            out["error"] = self.formatException(record.exc_info)
        return json.dumps(out, default=str)


def setup_logging():
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(os.environ.get("LOG_LEVEL", "INFO").upper())
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers[:] = []
        logging.getLogger(name).propagate = True


def tls_options():
    cert = os.environ.get("ENGINE_TLS_CERT", "")
    key = os.environ.get("ENGINE_TLS_KEY", "")
    if not cert and not key:
        return {}
    missing = [p for p in (cert, key) if not p or not os.path.isfile(p)]
    if missing:  # half-configured TLS must not quietly fall back to plain HTTP
        raise SystemExit(f"ENGINE_TLS_CERT/ENGINE_TLS_KEY set but file missing: {missing}")
    return {"ssl_certfile": cert, "ssl_keyfile": key}


def main():
    setup_logging()
    tls = tls_options()
    logging.getLogger("engine").info("starting", extra={"fields": {"tls": bool(tls)}})
    uvicorn.run(
        "embodied_carbon.web:app",
        host=os.environ.get("HOST", "0.0.0.0"),
        port=int(os.environ.get("PORT", "8000")),
        log_config=None,
        access_log=False,  # web.py logs each request itself, as JSON
        **tls,
    )


if __name__ == "__main__":
    main()
