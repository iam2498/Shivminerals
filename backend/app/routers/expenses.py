import re
import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from bson import ObjectId
from fastapi import APIRouter, HTTPException, BackgroundTasks, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from ..db import get_db
from ..models import ExpenseCreate, ExpenseUpdate
from ..config import (
    DEFAULT_CATEGORY,
    UNCATEGORIZED_LABEL,
    DEFAULT_CATEGORIES_SEED,
    SHEET_EXPENSES_TAB,
)
from ..sheets import sync_sheet
from ..pdf_generator import generate_employee_expense_pdf, generate_expenses_report_pdf
from .settings import get_business_settings_doc
from ..utils import (
    parse_ist_datetime,
    parse_date_range,
    format_ist_text,
    format_date_dmy,
    round_half_up,
    serialize_doc,
    serialize_docs,
    is_salary_advance_cat,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/expenses", tags=["expenses"])


class CategoryInput(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    model_config = ConfigDict(extra="ignore")


def normalize_category_name(name: str) -> str:
    """Collapses multiple spaces and strips category string."""
    return re.sub(r"\s+", " ", (name or "").strip())


# ----------------------------------------------------------------------
# 1. CATEGORIES ENDPOINTS (Static routes first)
# ----------------------------------------------------------------------

@router.get("/categories")
async def get_expense_categories():
    """
    Returns configured expense categories sorted by order.
    If none exist in database, seeds from DEFAULT_CATEGORIES_SEED.
    """
    try:
        db = get_db()
        cats = await db.expense_categories.find().sort("order", 1).to_list(length=None)
        if not cats:
            now = datetime.now(timezone.utc)
            seed_docs = [
                {"name": cat, "order": idx, "createdAt": now, "updatedAt": now}
                for idx, cat in enumerate(DEFAULT_CATEGORIES_SEED)
            ]
            await db.expense_categories.insert_many(seed_docs)
            cats = await db.expense_categories.find().sort("order", 1).to_list(length=None)
        return serialize_docs(cats)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching expense categories: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to retrieve expense categories")


@router.post("/categories")
async def add_expense_category(cat: CategoryInput):
    """
    Adds a new custom expense category. Enforces case-insensitive uniqueness.
    """
    name = normalize_category_name(cat.name)
    if not name:
        raise HTTPException(status_code=422, detail="Category name cannot be empty")

    try:
        db = get_db()
        existing = await db.expense_categories.find_one(
            {"name": {"$regex": f"^{re.escape(name)}$", "$options": "i"}}
        )
        if existing:
            return serialize_doc(existing)

        count = await db.expense_categories.count_documents({})
        now = datetime.now(timezone.utc)
        doc = {
            "name": name,
            "order": count,
            "createdAt": now,
            "updatedAt": now,
        }
        res = await db.expense_categories.insert_one(doc)
        doc["_id"] = res.inserted_id
        return serialize_doc(doc)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error adding expense category: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to add expense category")


@router.delete("/categories/{cat_id}")
async def delete_expense_category(cat_id: str):
    """
    Deletes a configured expense category.
    Rejects deletion if any existing expense records are currently using it.
    """
    try:
        db = get_db()
        cat_doc = None
        try:
            oid = ObjectId(cat_id)
            cat_doc = await db.expense_categories.find_one({"_id": oid})
        except Exception:
            pass

        if not cat_doc:
            cat_doc = await db.expense_categories.find_one(
                {"name": {"$regex": f"^{re.escape(cat_id.strip())}$", "$options": "i"}}
            )

        if not cat_doc:
            raise HTTPException(status_code=404, detail="Category not found")

        cat_name = cat_doc["name"]

        # Safety Check: Is this category in use by any expense records?
        in_use_count = await db.expenses.count_documents({
            "category": {"$regex": f"^{re.escape(cat_name)}$", "$options": "i"}
        })
        if in_use_count > 0:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot delete category '{cat_name}': it is currently used by {in_use_count} expense record(s). Reassign them first."
            )

        await db.expense_categories.delete_one({"_id": cat_doc["_id"]})
        return {"ok": True, "deletedCategory": cat_name}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting category '{cat_id}': {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to delete expense category")


# Category alias router for /api/expense-categories
category_router = APIRouter(prefix="/api/expense-categories", tags=["expenses"])


@category_router.get("")
async def get_expense_categories_alias():
    return await get_expense_categories()


@category_router.post("")
async def add_expense_category_alias(cat: CategoryInput):
    return await add_expense_category(cat)


@category_router.delete("/{cat_id}")
async def delete_expense_category_alias(cat_id: str):
    return await delete_expense_category(cat_id)


# ----------------------------------------------------------------------
# 2. EXPENSE LIST & EMPLOYEE REPORT (Static path segments before /{exp_id})
# ----------------------------------------------------------------------

async def build_employee_report_data(
    employee: str,
    from_date: Optional[str],
    to_date: Optional[str],
    category: Optional[str]
) -> dict:
    """
    Shared builder function for Employee Expense Report (JSON & PDF).
    Ensures identical data across on-screen view, PDF export, and database queries.
    Does NOT calculate or display opening balance or closing balance.
    """
    if not employee or not employee.strip():
        raise HTTPException(status_code=422, detail="Employee Name or ID is required")

    has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
    f_dt, t_dt = (None, None)
    if has_range:
        try:
            f_dt, t_dt = parse_date_range(from_date, to_date)
        except ValueError as ve:
            raise HTTPException(status_code=422, detail=str(ve))

    db = get_db()
    emp_clean = employee.strip()

    # 1. Look up employee details (name, phone, address, role)
    emp_doc = None
    try:
        oid = ObjectId(emp_clean)
        emp_doc = await db.employees.find_one({"_id": oid})
    except Exception:
        pass

    if not emp_doc:
        emp_doc = await db.employees.find_one(
            {"name": {"$regex": f"^{re.escape(emp_clean)}$", "$options": "i"}}
        )

    emp_name = emp_doc.get("name", emp_clean).strip() if emp_doc else emp_clean
    emp_phone = emp_doc.get("phone", "") if emp_doc else ""
    emp_address = emp_doc.get("address", "") if emp_doc else ""
    emp_role = emp_doc.get("role", "") if emp_doc else ""

    # 2. Query expenses matching this employee in date range
    name_condition = {"$regex": f"^{re.escape(emp_name)}$", "$options": "i"}
    match_or = [{"name": name_condition}]
    if emp_doc:
        match_or.append({"employeeId": str(emp_doc["_id"])})
        match_or.append({"employee": emp_doc["_id"]})
        match_or.append({"employee": str(emp_doc["_id"])})

    q = {"$or": match_or}
    if has_range:
        q["date"] = {"$gte": f_dt, "$lte": t_dt}

    category_str = category if isinstance(category, str) else None
    if category_str and category_str.strip().lower() != "all":
        q["category"] = {"$regex": f"^{re.escape(category_str.strip())}$", "$options": "i"}

    raw_items = await db.expenses.find(q).sort("date", 1).to_list(length=None)

    items = []
    total_decimal = Decimal("0.00")

    for doc in raw_items:
        amt_d = Decimal(str(doc.get("amount") or 0.0))
        total_decimal += amt_d

        dt_val = doc.get("date")
        cat_val = doc.get("category")
        if not cat_val or not str(cat_val).strip():
            cat_display = UNCATEGORIZED_LABEL
        else:
            cat_display = str(cat_val).strip()

        items.append({
            "_id": str(doc["_id"]),
            "date": dt_val.isoformat() if isinstance(dt_val, datetime) else str(dt_val),
            "formattedDate": format_date_dmy(dt_val),
            "category": cat_display,
            "notes": doc.get("notes") or "",
            "amount": round_half_up(float(amt_d), 2),
        })

    return {
        "employee": {
            "name": emp_name,
            "phone": emp_phone,
            "address": emp_address,
            "role": emp_role,
        },
        "fromDate": format_date_dmy(f_dt) if f_dt else "",
        "toDate": format_date_dmy(t_dt) if t_dt else "",
        "items": items,
        "totalExpenses": round_half_up(float(total_decimal), 2),
        "count": len(items)
    }


@router.get("/employee-report")
async def get_employee_expense_report(
    employee: str = Query(..., description="Employee Name or ID"),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    category: Optional[str] = Query(None, description="Expense Category filter"),
):
    """
    Returns employee expense report in accounting ledger structure.
    Does NOT calculate or display opening balance or closing balance.
    """
    try:
        return await build_employee_report_data(
            employee=employee,
            from_date=from_date,
            to_date=to_date,
            category=category
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error compiling employee expense report: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to compile employee expense report")


@router.get("/employee-report/pdf")
async def get_employee_expense_report_pdf(
    employee: str = Query(..., description="Employee Name or ID"),
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    category: Optional[str] = Query(None, description="Expense Category filter"),
):
    """
    Generates and returns the professional print-ready A4 portrait PDF report.
    Does NOT calculate or display opening balance or closing balance.
    """
    try:
        report_data = await build_employee_report_data(
            employee=employee,
            from_date=from_date,
            to_date=to_date,
            category=category
        )
        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_employee_expense_pdf(report_data, business_settings)

        emp_name = report_data.get("employee", {}).get("name", employee)
        clean_name = re.sub(r"[^a-zA-Z0-9_\-]", "_", emp_name.strip())
        clean_name = re.sub(r"_+", "_", clean_name).strip("_") or "Staff"
        clean_from = report_data.get("fromDate", "from")
        clean_to = report_data.get("toDate", "to")
        filename = f"Employee_Expense_Report_{clean_name}_{clean_from}_{clean_to}.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf"
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating employee expense PDF: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to generate employee expense PDF")


@router.get("")
async def get_expenses(
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    category: Optional[str] = None,
    name: Optional[str] = None,
    limit: int = Query(5000, ge=1, le=10000),
    skip: int = Query(0, ge=0),
):
    """
    Returns general expenses list and category breakdown for a date range.
    Uses exact Decimal calculation for totals.
    """
    has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
    f_dt, t_dt = (None, None)
    if has_range:
        try:
            f_dt, t_dt = parse_date_range(from_date, to_date)
        except ValueError as ve:
            raise HTTPException(status_code=422, detail=str(ve))

    try:
        db = get_db()
        date_q = {"date": {"$gte": f_dt, "$lte": t_dt}} if has_range else {}
        q = dict(date_q)

        category_str = category if isinstance(category, str) else None
        if category_str and category_str.strip().lower() != "all":
            q["category"] = {"$regex": f"^{re.escape(category_str.strip())}$", "$options": "i"}

        if name and name.strip():
            # Use case-insensitive regex for consistent behavior
            q["name"] = {"$regex": f"^{re.escape(name.strip())}$", "$options": "i"}

        # 1. Compute overall period categories, expenses total and advance totals (independent of filters)
        period_items = await db.expenses.find(date_q).to_list(length=None)

        by_cat_decimal: dict[str, Decimal] = {}
        period_exp_decimal = Decimal("0.00")
        period_adv_decimal = Decimal("0.00")
        period_exp_count = 0
        period_adv_count = 0

        for i in period_items:
            cat = (i.get("category") or DEFAULT_CATEGORY).strip()
            amt_val = Decimal(str(i.get("amount") or 0.0))
            by_cat_decimal[cat] = by_cat_decimal.get(cat, Decimal("0.00")) + amt_val
            if is_salary_advance_cat(cat):
                period_adv_decimal += amt_val
                period_adv_count += 1
            else:
                period_exp_decimal += amt_val
                period_exp_count += 1

        by_cat = {k: round_half_up(float(v), 2) for k, v in by_cat_decimal.items()}
        total_float = round_half_up(float(period_exp_decimal), 2)
        advance_float = round_half_up(float(period_adv_decimal), 2)
        grand_total_float = round_half_up(float(period_exp_decimal + period_adv_decimal), 2)

        skip_val = skip if isinstance(skip, int) else 0
        limit_val = limit if isinstance(limit, int) else 5000

        # 2. Query filtered items (by category and/or staff name)
        items = await db.expenses.find(q).sort("date", 1).skip(skip_val).limit(limit_val).to_list(length=None)

        filtered_decimal = Decimal("0.00")
        for i in items:
            amt_val = Decimal(str(i.get("amount") or 0.0))
            filtered_decimal += amt_val
        filtered_float = round_half_up(float(filtered_decimal), 2)

        return {
            "items": serialize_docs(items),
            "byCat": by_cat,
            "total": total_float,
            "advanceTotal": advance_float,
            "grandTotal": grand_total_float,
            "filteredTotal": filtered_float,
            "count": len(items),
            "expenseCount": period_exp_count,
            "advanceCount": period_adv_count,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching expenses: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to retrieve expenses")


@router.get("/pdf")
async def get_general_expenses_pdf(
    from_date: Optional[str] = Query(None, alias="from"),
    to_date: Optional[str] = Query(None, alias="to"),
    category: Optional[str] = None,
    name: Optional[str] = None,
):
    """
    Generates and returns the professional print-ready A4 portrait PDF report
    for General Expenses / All Staff Members.
    Zero icons and zero emojis in the output PDF.
    """
    has_range = bool((from_date and from_date.strip()) or (to_date and to_date.strip()))
    f_dt, t_dt = (None, None)
    if has_range:
        try:
            f_dt, t_dt = parse_date_range(from_date, to_date)
        except ValueError as ve:
            raise HTTPException(status_code=422, detail=str(ve))

    try:
        db = get_db()
        date_q = {"date": {"$gte": f_dt, "$lte": t_dt}} if has_range else {}
        q = dict(date_q)

        category_str = category if isinstance(category, str) else None
        if category_str and category_str.strip().lower() != "all":
            q["category"] = {"$regex": f"^{re.escape(category_str.strip())}$", "$options": "i"}

        if name and name.strip() and name.strip().lower() != "all":
            q["name"] = {"$regex": f"^{re.escape(name.strip())}$", "$options": "i"}

        # 1. Compute overall period categories, expenses total and advance totals
        period_items = await db.expenses.find(date_q).to_list(length=None)

        by_cat_decimal: dict[str, Decimal] = {}
        period_exp_decimal = Decimal("0.00")
        period_adv_decimal = Decimal("0.00")

        for i in period_items:
            cat = (i.get("category") or DEFAULT_CATEGORY).strip()
            amt_val = Decimal(str(i.get("amount") or 0.0))
            by_cat_decimal[cat] = by_cat_decimal.get(cat, Decimal("0.00")) + amt_val
            if is_salary_advance_cat(cat):
                period_adv_decimal += amt_val
            else:
                period_exp_decimal += amt_val

        by_cat = {k: round_half_up(float(v), 2) for k, v in by_cat_decimal.items()}
        total_float = round_half_up(float(period_exp_decimal), 2)
        advance_float = round_half_up(float(period_adv_decimal), 2)
        grand_total_float = round_half_up(float(period_exp_decimal + period_adv_decimal), 2)

        # 2. Query filtered items (by category and/or staff name)
        raw_items = await db.expenses.find(q).sort("date", 1).to_list(length=None)

        items = []
        filtered_decimal = Decimal("0.00")
        for doc in raw_items:
            amt_val = Decimal(str(doc.get("amount") or 0.0))
            filtered_decimal += amt_val
            dt_val = doc.get("date")
            cat_val = (doc.get("category") or DEFAULT_CATEGORY).strip()
            items.append({
                "_id": str(doc["_id"]),
                "date": dt_val.isoformat() if isinstance(dt_val, datetime) else str(dt_val),
                "formattedDate": format_date_dmy(dt_val),
                "name": (doc.get("name") or "").strip() or "-",
                "category": cat_val,
                "notes": (doc.get("notes") or "").strip() or "-",
                "amount": round_half_up(float(amt_val), 2),
                "isAdvance": is_salary_advance_cat(cat_val),
            })

        filtered_float = round_half_up(float(filtered_decimal), 2)

        report_data = {
            "items": items,
            "byCat": by_cat,
            "total": total_float,
            "advanceTotal": advance_float,
            "grandTotal": grand_total_float,
            "filteredTotal": filtered_float,
            "count": len(items),
            "fromDate": format_date_dmy(f_dt) if f_dt else "",
            "toDate": format_date_dmy(t_dt) if t_dt else "",
            "filterStaff": (name or "").strip(),
            "filterCategory": (category or "").strip(),
        }

        business_settings = await get_business_settings_doc()
        pdf_bytes = generate_expenses_report_pdf(report_data, business_settings)

        clean_staff = re.sub(r"[^a-zA-Z0-9_\-]", "_", (name or "All_Staff").strip()) or "All_Staff"
        clean_staff = re.sub(r"_+", "_", clean_staff).strip("_")
        if f_dt and t_dt:
            clean_from = format_date_dmy(f_dt).replace("-", "_")
            clean_to = format_date_dmy(t_dt).replace("-", "_")
            filename = f"Expenses_Report_{clean_staff}_{clean_from}_{clean_to}.pdf"
        else:
            filename = f"Expenses_Report_{clean_staff}_All_Time.pdf"

        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Type": "application/pdf"
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error generating general expenses PDF: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to generate general expenses PDF")


# ----------------------------------------------------------------------
# 3. EXPENSE MUTATIONS & DYNAMIC PARAMETER ROUTES (/{exp_id})
# ----------------------------------------------------------------------

@router.post("")
async def create_expense(expense: ExpenseCreate, bg: BackgroundTasks):
    """
    Creates a new expense record with exact financial rounding, date validation,
    employee association, idempotency protection, and Google Sheet sync.
    """
    try:
        db = get_db()
        data = expense.model_dump()
        now = datetime.now(timezone.utc)
        data["createdAt"] = now
        data["updatedAt"] = now

        # 1. Idempotency Check (prevent accidental double clicks)
        idemp_key = data.get("idempotencyKey")
        if idemp_key:
            existing_exp = await db.expenses.find_one({"idempotencyKey": idemp_key})
            if existing_exp:
                logger.info(f"Idempotency hit for key: {idemp_key}. Returning existing record.")
                return serialize_doc(existing_exp)

        # 2. Strict Date Parsing
        try:
            data["date"] = parse_ist_datetime(data.get("date"))
        except ValueError as ve:
            raise HTTPException(status_code=422, detail=str(ve))

        # 3. Exact Amount Normalization
        data["amount"] = round_half_up(data.get("amount"), 2)

        # 4. Resolve Employee / Staff Linkage
        emp_id = data.get("employeeId")
        raw_name = data.get("name", "").strip()
        matched_emp = None

        if emp_id:
            try:
                emp_oid = ObjectId(str(emp_id).strip())
                matched_emp = await db.employees.find_one({"_id": emp_oid})
            except Exception:
                pass

        if not matched_emp and raw_name:
            matched_emp = await db.employees.find_one(
                {"name": {"$regex": f"^{re.escape(raw_name)}$", "$options": "i"}}
            )

        if matched_emp:
            data["employeeId"] = str(matched_emp["_id"])
            data["employee"] = matched_emp["_id"]
            data["name"] = matched_emp.get("name", raw_name)
        else:
            data["name"] = raw_name
            data["employeeId"] = None
            data["employee"] = None

        # 5. Normalize and Resolve Category
        cat_name = normalize_category_name(data.get("category") or DEFAULT_CATEGORY)
        if not cat_name:
            cat_name = DEFAULT_CATEGORY

        # Match existing category casing
        existing_cat = await db.expense_categories.find_one(
            {"name": {"$regex": f"^{re.escape(cat_name)}$", "$options": "i"}}
        )
        if existing_cat:
            data["category"] = existing_cat["name"]
        else:
            # Register new custom category in DB for future reuse
            data["category"] = cat_name
            cat_count = await db.expense_categories.count_documents({})
            await db.expense_categories.insert_one({
                "name": cat_name,
                "order": cat_count,
                "createdAt": now,
                "updatedAt": now,
            })

        # 6. Insert Expense Document
        result = await db.expenses.insert_one(data)
        data["_id"] = result.inserted_id

        # 7. Asynchronous Google Sheet Sync with Error Logging
        bg.add_task(
            sync_sheet,
            SHEET_EXPENSES_TAB,
            [
                format_ist_text(data["date"]),
                data["category"],
                data["name"],
                data["amount"],
                data.get("notes", "") or "",
            ]
        )

        return serialize_doc(data)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating expense: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to create expense")


@router.get("/{exp_id}")
async def get_expense_by_id(exp_id: str):
    """Retrieves a single expense by ObjectId."""
    try:
        oid = ObjectId(exp_id)
    except Exception:
        raise HTTPException(status_code=422, detail="Invalid expense ID format")

    try:
        db = get_db()
        doc = await db.expenses.find_one({"_id": oid})
        if not doc:
            raise HTTPException(status_code=404, detail="Expense not found")
        return serialize_doc(doc)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error retrieving expense '{exp_id}': {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to retrieve expense")


@router.put("/{exp_id}")
async def update_expense(exp_id: str, expense_update: ExpenseUpdate):
    """Updates an existing expense record."""
    try:
        oid = ObjectId(exp_id)
    except Exception:
        raise HTTPException(status_code=422, detail="Invalid expense ID format")

    try:
        db = get_db()
        existing = await db.expenses.find_one({"_id": oid})
        if not existing:
            raise HTTPException(status_code=404, detail="Expense not found")

        update_dict = {k: v for k, v in expense_update.model_dump().items() if v is not None}
        if "date" in update_dict:
            try:
                update_dict["date"] = parse_ist_datetime(update_dict["date"])
            except ValueError as ve:
                raise HTTPException(status_code=422, detail=str(ve))

        if "amount" in update_dict:
            update_dict["amount"] = round_half_up(update_dict["amount"], 2)

        if "category" in update_dict:
            cat_name = normalize_category_name(update_dict["category"])
            existing_cat = await db.expense_categories.find_one(
                {"name": {"$regex": f"^{re.escape(cat_name)}$", "$options": "i"}}
            )
            update_dict["category"] = existing_cat["name"] if existing_cat else cat_name

        if "employeeId" in update_dict or "name" in update_dict:
            raw_name = update_dict.get("name", existing.get("name", "")).strip()
            emp_id = update_dict.get("employeeId", existing.get("employeeId"))
            matched_emp = None
            if emp_id:
                try:
                    matched_emp = await db.employees.find_one({"_id": ObjectId(str(emp_id))})
                except Exception:
                    pass
            if not matched_emp and raw_name:
                matched_emp = await db.employees.find_one(
                    {"name": {"$regex": f"^{re.escape(raw_name)}$", "$options": "i"}}
                )
            if matched_emp:
                update_dict["employeeId"] = str(matched_emp["_id"])
                update_dict["employee"] = matched_emp["_id"]
                update_dict["name"] = matched_emp.get("name", raw_name)
            else:
                update_dict["name"] = raw_name
                update_dict["employeeId"] = None
                update_dict["employee"] = None

        update_dict["updatedAt"] = datetime.now(timezone.utc)
        await db.expenses.update_one({"_id": oid}, {"$set": update_dict})
        updated_doc = await db.expenses.find_one({"_id": oid})
        return serialize_doc(updated_doc)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating expense '{exp_id}': {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to update expense")


@router.delete("/{exp_id}")
async def delete_expense(exp_id: str):
    """
    Deletes an expense record by its ID.
    """
    try:
        oid = ObjectId(exp_id)
    except Exception:
        raise HTTPException(status_code=422, detail="Invalid expense ID format")

    try:
        db = get_db()
        doc = await db.expenses.find_one({"_id": oid})
        if not doc:
            raise HTTPException(status_code=404, detail="Expense not found")

        await db.expenses.delete_one({"_id": oid})
        logger.info(f"Deleted expense {exp_id} (amount: {doc.get('amount')}, payee: {doc.get('name')})")
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting expense '{exp_id}': {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to delete expense")
