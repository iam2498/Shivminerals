from datetime import datetime, timezone, timedelta
from decimal import Decimal, ROUND_HALF_UP
from bson import ObjectId
from .config import TIMEZONE

try:
    from zoneinfo import ZoneInfo
    IST = ZoneInfo(TIMEZONE)
except Exception:
    IST = timezone(timedelta(hours=5, minutes=30))


def round_half_up(val: float | int | Decimal | None, decimals: int = 2) -> float:
    """
    Rounds half UP (e.g. 1.005 -> 1.01), replicating standard accounting
    and JavaScript Math.round behavior without floating point error.
    """
    if val is None:
        return 0.0
    try:
        d = Decimal(str(val))
        factor = Decimal("10") ** -decimals
        return float(d.quantize(factor, rounding=ROUND_HALF_UP))
    except Exception:
        return 0.0


def format_inr(x: float | int | Decimal | None) -> str:
    """
    Formats a numeric value into the Indian numbering format with 2 decimals:
    e.g. 1234567.5 -> 12,34,567.50
    """
    try:
        val = round_half_up(x, 2)
    except (TypeError, ValueError):
        val = 0.0
    neg = val < 0
    whole, frac = f"{abs(val):.2f}".split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        whole = ",".join(parts + [tail])
    return f"{'-' if neg else ''}{whole}.{frac}"


def parse_ist_datetime(val: str | datetime | None) -> datetime:
    """
    Parses a date string or datetime. If timezone-naive, assumes IST (Asia/Kolkata).
    Returns a UTC datetime.
    Raises ValueError on invalid date strings (does NOT silently return now).
    """
    if val is None or val == "":
        return datetime.now(timezone.utc)

    if isinstance(val, datetime):
        if val.tzinfo is None:
            return val.replace(tzinfo=IST).astimezone(timezone.utc)
        return val.astimezone(timezone.utc)

    s = str(val).strip()
    if not s:
        return datetime.now(timezone.utc)

    try:
        # Handle formats like "YYYY-MM-DDTHH:mm:ss.sssZ"
        if s.endswith("Z"):
            dt = datetime.fromisoformat(s[:-1] + "+00:00")
            return dt.astimezone(timezone.utc)
        elif len(s) > 10 and ("+" in s[10:] or "-" in s[10:]):
            dt = datetime.fromisoformat(s)
            return dt.astimezone(timezone.utc)
        elif "T" in s:
            dt = datetime.fromisoformat(s)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=IST)
            return dt.astimezone(timezone.utc)
        else:
            dt = datetime.strptime(s, "%Y-%m-%d")
            dt = dt.replace(tzinfo=IST)
            return dt.astimezone(timezone.utc)
    except Exception as e:
        raise ValueError(f"Invalid date format '{val}': expected YYYY-MM-DD or ISO-8601 string") from e


def parse_date_range(from_str: str | None, to_str: str | None) -> tuple[datetime, datetime]:
    """
    Parses 'from' and 'to' date strings in YYYY-MM-DD format.
    from = YYYY-MM-DD 00:00:00.000 IST -> UTC
    to = YYYY-MM-DD 23:59:59.999 IST -> UTC
    Raises ValueError on invalid dates or if from_str > to_str.
    """
    now_ist = datetime.now(IST)
    if not from_str:
        f_dt = now_ist.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    else:
        try:
            clean_from = from_str.strip()
            f_dt = datetime.strptime(f"{clean_from} 00:00:00", "%Y-%m-%d %H:%M:%S").replace(tzinfo=IST)
        except Exception as e:
            raise ValueError(f"Invalid 'from' date '{from_str}': expected YYYY-MM-DD") from e

    if not to_str:
        t_dt = now_ist.replace(hour=23, minute=59, second=59, microsecond=999000)
    else:
        try:
            clean_to = to_str.strip()
            t_dt = datetime.strptime(f"{clean_to} 23:59:59.999000", "%Y-%m-%d %H:%M:%S.%f").replace(tzinfo=IST)
        except Exception as e:
            raise ValueError(f"Invalid 'to' date '{to_str}': expected YYYY-MM-DD") from e

    if f_dt > t_dt:
        raise ValueError(f"Invalid date range: 'from' ({from_str}) cannot be after 'to' ({to_str})")

    return f_dt.astimezone(timezone.utc), t_dt.astimezone(timezone.utc)


def format_ist_text(val: datetime | str | None) -> str:
    """
    Formats a datetime into 'DD/MM/YYYY, hh:mm:ss am/pm' in IST, matching
    JavaScript's new Date().toLocaleString('en-IN').
    """
    if val is None:
        dt = datetime.now(IST)
    elif isinstance(val, str):
        try:
            dt = parse_ist_datetime(val).astimezone(IST)
        except Exception:
            return str(val)
    elif isinstance(val, datetime):
        if val.tzinfo is None:
            dt = val.replace(tzinfo=timezone.utc).astimezone(IST)
        else:
            dt = val.astimezone(IST)
    else:
        dt = datetime.now(IST)

    day = dt.day
    month = dt.month
    year = dt.year

    hour_12 = dt.hour % 12
    if hour_12 == 0:
        hour_12 = 12
    minute = f"{dt.minute:02d}"
    second = f"{dt.second:02d}"
    ampm = "am" if dt.hour < 12 else "pm"

    return f"{day}/{month}/{year}, {hour_12}:{minute}:{second} {ampm}"


def format_date_dmy(val: datetime | str | None) -> str:
    """Formats a datetime or date string into 'DD-MM-YYYY' in IST."""
    if val is None:
        return ""
    try:
        if isinstance(val, str):
            s = val.strip()
            if not s:
                return ""
            # Pure YYYY-MM-DD
            if len(s) == 10 and s.count("-") == 2 and not s.startswith("-"):
                parts = s.split("-")
                if len(parts) == 3 and len(parts[0]) == 4:
                    return f"{parts[2]}-{parts[1]}-{parts[0]}"
            # If ISO string with T but missing timezone offset, treat naive as UTC
            if "T" in s and not s.endswith("Z") and not ("+" in s[10:] or ("-" in s[10:] and ":" in s[10:])):
                s = s + "+00:00"
            dt = parse_ist_datetime(s).astimezone(IST)
        elif isinstance(val, datetime):
            if val.tzinfo is None:
                dt = val.replace(tzinfo=timezone.utc).astimezone(IST)
            else:
                dt = val.astimezone(IST)
        else:
            return ""
        return dt.strftime("%d-%m-%Y")
    except Exception:
        return str(val)


def serialize_datetime(val: datetime | str | None) -> str:
    """
    Serializes a datetime or date string into an ISO-8601 string with UTC timezone offset (+00:00).
    If a naive datetime from MongoDB (stored as UTC) is provided, replaces tzinfo with UTC.
    """
    if val is None:
        return ""
    if isinstance(val, datetime):
        if val.tzinfo is None:
            val = val.replace(tzinfo=timezone.utc)
        return val.isoformat()
    s = str(val).strip()
    if not s:
        return ""
    if s.endswith("Z") or ("+" in s[10:] or ("-" in s[10:] and ":" in s[10:])):
        return s
    try:
        dt = parse_ist_datetime(s)
        return dt.isoformat()
    except Exception:
        return s


def serialize_doc(doc: dict | None) -> dict | None:
    """
    Recursively converts BSON ObjectIds to strings and datetimes to ISO strings,
    ensuring '_id' is a string and camelCase fields remain intact.
    """
    if doc is None:
        return None
    res = {}
    for k, v in doc.items():
        if isinstance(v, ObjectId):
            res[k] = str(v)
        elif isinstance(v, datetime):
            if v.tzinfo is None:
                v = v.replace(tzinfo=timezone.utc)
            res[k] = v.isoformat()
        elif isinstance(v, dict):
            res[k] = serialize_doc(v)
        elif isinstance(v, list):
            res[k] = [
                serialize_doc(item) if isinstance(item, dict)
                else (str(item) if isinstance(item, ObjectId) else item)
                for item in v
            ]
        else:
            res[k] = v
    return res


def serialize_docs(docs: list) -> list:
    """Serializes a list of Mongo documents."""
    return [serialize_doc(doc) for doc in docs]


def is_salary_advance_cat(cat: str | None) -> bool:
    """Checks whether an expense category represents an employee salary advance / udhaar."""
    if not cat:
        return False
    c = cat.strip().lower()
    return (
        "salary advance" in c
        or "ઉપાડ" in c
        or "advance" in c
        or "udhaar" in c
        or c in ["advance", "upaad", "udhaar", "salaryadvance"]
    )
