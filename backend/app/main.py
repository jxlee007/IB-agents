"""FastAPI Application Main Entry Point."""
import logging
import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError

from backend.app.core.config import settings
from backend.app.core.database import create_tables
from backend.app.core.tracing import configure_logging, current_trace_id, new_trace_id, trace_id_var
from backend.app.services.agent_service import flush_langfuse
from backend.app.services.scheduler_service import start_scheduler, stop_scheduler
from backend.app.services.voice.adapters import close_http_client
from backend.app.routes import (
    health, auth, products, plans, subscriptions, invoices, payments,
    dashboard, discounts, quotation_templates, variants, agent, audit, voice,
)

configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Validate security settings, create tables on startup, and optionally start scheduler."""
    settings.validate_security_settings()
    if settings.AUTO_CREATE_TABLES:
        logger.info("Creating database tables...")
        create_tables()
        logger.info("Tables ready.")
    if settings.ENABLE_SCHEDULER:
        logger.info("Starting automated billing scheduler...")
        start_scheduler()
    yield
    flush_langfuse()
    await close_http_client()
    if settings.ENABLE_SCHEDULER:
        logger.info("Stopping automated billing scheduler...")
        stop_scheduler()


app = FastAPI(
    title=settings.APP_NAME,
    description="IB Audit Agent — Subscription, Billing & Invoice Audit Platform",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
    """Propagates X-Trace-ID via ContextVar and logs method, path, status, and latency."""
    tid = new_trace_id(request.headers.get("X-Trace-ID"))
    request.state.trace_id = tid
    token = trace_id_var.set(tid)
    start = time.perf_counter()
    try:
        response = await call_next(request)
        elapsed_ms = (time.perf_counter() - start) * 1000.0
        response.headers["X-Trace-ID"] = tid
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        logger.info(
            "HTTP %s %s -> %s (%.2fms)",
            request.method,
            request.url.path,
            response.status_code,
            elapsed_ms,
        )
        return response
    finally:
        trace_id_var.reset(token)


# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-Trace-ID"],
    expose_headers=["X-Trace-ID"],
)


# ── Exception Handlers ────────────────────────────────────────────────────────

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Formats Pydantic validation errors into friendly field-level messages."""
    errors = []
    for err in exc.errors():
        field = " -> ".join([str(loc) for loc in err.get("loc", []) if loc != "body"])
        message = err.get("msg", "Invalid input")
        errors.append(f"{field}: {message}" if field else message)
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "success": False,
            "data": None,
            "error": "Validation Error",
            "message": "; ".join(errors),
            "trace_id": current_trace_id(),
        },
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Global catch-all — logs with trace ID, never exposes stack traces."""
    tid = getattr(request.state, "trace_id", None) or current_trace_id()
    logger.error("Unhandled exception on %s %s [trace=%s]: %s", request.method, request.url.path, tid, exc, exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "success": False,
            "data": None,
            "error": "Internal Server Error",
            "message": "An unexpected error occurred. Please try again.",
            "trace_id": tid,
        },
    )


# ── Routers ───────────────────────────────────────────────────────────────────

app.include_router(health.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(products.router, prefix="/api")
app.include_router(plans.router, prefix="/api")
app.include_router(subscriptions.router, prefix="/api")
app.include_router(invoices.router, prefix="/api")
app.include_router(payments.router, prefix="/api")
app.include_router(discounts.router, prefix="/api")
app.include_router(quotation_templates.router, prefix="/api")
app.include_router(variants.router, prefix="/api")
app.include_router(dashboard.router, prefix="/api")
app.include_router(agent.router, prefix="/api")
app.include_router(audit.router, prefix="/api")
app.include_router(voice.router)


@app.get("/")
def root():
    """Root status endpoint."""
    return {
        "app": settings.APP_NAME,
        "status": "online",
        "docs": "/docs",
        "api": "/api/health",
    }
