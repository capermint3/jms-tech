import re
from datetime import date, datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Query, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from app.core.showroom_hours import get_showroom_hours
from app.services.daily_report_service import (
    BUFFER_MINUTES_AFTER_CLOSE,
    EXPORTS_DIR,
    IST,
    generate_daily_reports,
    list_archived_reports,
)

router = APIRouter(prefix="/api/v1/reports", tags=["Daily Report Archives"])

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_FILE_RE = re.compile(r"^[A-Za-z0-9._-]+\.(xlsx|csv)$")


@router.get("/archives", summary="List archived closing-hour daily reports")
def get_report_archives() -> Dict[str, Any]:
    _, closing = get_showroom_hours()
    trigger_dt = datetime.combine(datetime.now(IST).date(), closing, tzinfo=IST) + timedelta(
        minutes=BUFFER_MINUTES_AFTER_CLOSE
    )
    return {
        "closing_time": closing.strftime("%H:%M"),
        "scheduled_time": trigger_dt.strftime("%H:%M"),
        "timezone": "IST",
        "archives": list_archived_reports(),
    }


@router.post("/archives/generate", summary="Generate or refresh archived daily reports for a date")
async def trigger_daily_report_generation(
    report_date: Optional[date] = Query(None, description="IST date (YYYY-MM-DD); defaults to today"),
) -> Dict[str, Any]:
    return await run_in_threadpool(generate_daily_reports, report_date)


@router.get("/archives/{report_date}/{filename}", summary="Download an archived daily report file")
def download_archived_report(report_date: str, filename: str) -> FileResponse:
    if not _DATE_RE.match(report_date) or not _FILE_RE.match(filename):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid report path.")

    base = EXPORTS_DIR.resolve()
    target = (base / report_date / filename).resolve()
    if base not in target.parents or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Archived report not found.")

    media_type = (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if filename.endswith(".xlsx")
        else "text/csv; charset=utf-8"
    )
    return FileResponse(path=target, filename=filename, media_type=media_type)
