import pytest
import math
from unittest.mock import patch
from datetime import datetime, timezone
import fitz  # PyMuPDF
from httpx import AsyncClient


# ----------------------------------------------------------------------
# 1. Input Validation Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_expense_input_validation(client: AsyncClient, mock_db):
    # Valid normal expense
    res_ok = await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Diesel",
        "name": "Validation Staff",
        "amount": 500.0,
        "notes": "Normal expense"
    })
    assert res_ok.status_code == 200
    assert res_ok.json()["amount"] == 500.0

    # Amount == 0 (should return 422)
    res_zero = await client.post("/api/expenses", json={
        "name": "Validation Staff",
        "amount": 0
    })
    assert res_zero.status_code == 422

    # Negative amount (should return 422)
    res_neg = await client.post("/api/expenses", json={
        "name": "Validation Staff",
        "amount": -50.0
    })
    assert res_neg.status_code == 422

    # Text amount (should return 422)
    res_text = await client.post("/api/expenses", json={
        "name": "Validation Staff",
        "amount": "abc"
    })
    assert res_text.status_code == 422

    # Huge amount (> 100,000,000, should return 422)
    res_huge = await client.post("/api/expenses", json={
        "name": "Validation Staff",
        "amount": 100000001.0
    })
    assert res_huge.status_code == 422

    # 3 decimal places rounding (1.005 -> 1.01)
    res_dec = await client.post("/api/expenses", json={
        "name": "Validation Staff",
        "amount": 1.005
    })
    assert res_dec.status_code == 200
    assert res_dec.json()["amount"] == 1.01

    # Empty name (should return 422)
    res_noname = await client.post("/api/expenses", json={
        "name": "   ",
        "amount": 100.0
    })
    assert res_noname.status_code == 422

    # Missing name completely (should return 422)
    res_missing_name = await client.post("/api/expenses", json={
        "amount": 100.0
    })
    assert res_missing_name.status_code == 422

    # Invalid date string (should return 422)
    res_baddate = await client.post("/api/expenses", json={
        "date": "invalid-date-format",
        "name": "Validation Staff",
        "amount": 100.0
    })
    assert res_baddate.status_code == 422


# ----------------------------------------------------------------------
# 2. Exact Money Math (Float precision & paise consistency)
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_exact_money_math(client: AsyncClient, mock_db):
    # Add 0.10 and 0.20
    await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Tea and Snacks",
        "name": "Math Staff",
        "amount": 0.10,
        "notes": "Ten paise"
    })
    await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Tea and Snacks",
        "name": "Math Staff",
        "amount": 0.20,
        "notes": "Twenty paise"
    })
    # Add large sum: 1000000.10
    await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Diesel",
        "name": "Math Staff",
        "amount": 1000000.10,
        "notes": "Large bulk fuel"
    })

    # Query general report
    rep = await client.get("/api/expenses?from=2026-10-29&to=2026-10-29&name=Math Staff")
    assert rep.status_code == 200
    data = rep.json()
    assert data["total"] == 1000000.40  # Exact decimal sum, not 1000000.4000000001
    assert data["byCat"]["Tea and Snacks"] == 0.30  # Exact 0.10 + 0.20 = 0.30

    # Query employee report
    emp_rep = await client.get("/api/expenses/employee-report?employee=Math Staff&from=2026-10-29&to=2026-10-29")
    assert emp_rep.status_code == 200
    emp_data = emp_rep.json()
    assert emp_data["totalExpenses"] == 1000000.40

    # PDF verification of exact amount text
    pdf_res = await client.get("/api/expenses/employee-report/pdf?employee=Math Staff&from=2026-10-29&to=2026-10-29")
    assert pdf_res.status_code == 200
    doc = fitz.open(stream=pdf_res.content, filetype="pdf")
    pdf_text = doc[0].get_text()
    assert "10,00,000.40" in pdf_text
    assert "0.30" in pdf_text


# ----------------------------------------------------------------------
# 3. Date Boundary & Range Validation Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_date_boundary_and_range_validation(client: AsyncClient, mock_db):
    # Expense at 23:59 IST on 31-10-2026
    await client.post("/api/expenses", json={
        "date": "2026-10-31T23:59:00",
        "category": "Other",
        "name": "Boundary Staff",
        "amount": 100.0,
        "notes": "Late night entry"
    })
    # Expense at 00:01 IST on 01-11-2026
    await client.post("/api/expenses", json={
        "date": "2026-11-01T00:01:00",
        "category": "Other",
        "name": "Boundary Staff",
        "amount": 200.0,
        "notes": "Early morning next month entry"
    })

    # Range for October should only capture the 23:59 IST entry
    oct_res = await client.get("/api/expenses/employee-report?employee=Boundary Staff&from=2026-10-01&to=2026-10-31")
    assert oct_res.status_code == 200
    oct_data = oct_res.json()
    assert oct_data["count"] == 1
    assert oct_data["items"][0]["amount"] == 100.0
    assert oct_data["items"][0]["formattedDate"] == "31-10-2026"

    # Range for November should only capture the 00:01 IST entry
    nov_res = await client.get("/api/expenses/employee-report?employee=Boundary Staff&from=2026-11-01&to=2026-11-30")
    assert nov_res.status_code == 200
    nov_data = nov_res.json()
    assert nov_data["count"] == 1
    assert nov_data["items"][0]["amount"] == 200.0
    assert nov_data["items"][0]["formattedDate"] == "01-11-2026"

    # from > to should return 422
    invalid_range = await client.get("/api/expenses?from=2026-11-30&to=2026-11-01")
    assert invalid_range.status_code == 422


# ----------------------------------------------------------------------
# 4. Employee Report: Linking, Casing, Renaming & Special Characters
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_employee_linkage_and_special_names(client: AsyncClient, mock_db):
    # Create employee with Gujarati and special characters
    emp_res = await client.post("/api/employees", json={
        "name": "મુકેશ O'Connor / Helper",
        "phone": "9898012345",
        "role": "Supervisor",
        "address": "Vijapur"
    })
    assert emp_res.status_code == 200
    emp_id = emp_res.json()["_id"]

    # Post expense using employeeId
    exp_res1 = await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Mobile Recharge",
        "name": "મુકેશ O'Connor / Helper",
        "employeeId": emp_id,
        "amount": 399.0,
        "notes": "Airtel"
    })
    assert exp_res1.status_code == 200
    assert exp_res1.json()["employeeId"] == emp_id

    # Post expense using case-different name without employeeId (backend should auto-link)
    exp_res2 = await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Food and Meals",
        "name": "મુકેશ o'connor / helper",
        "amount": 250.0,
        "notes": "Lunch"
    })
    assert exp_res2.status_code == 200
    assert exp_res2.json()["employeeId"] == emp_id

    # Query employee report by employeeId
    rep_by_id = await client.get(f"/api/expenses/employee-report?employee={emp_id}&from=2026-10-01&to=2026-10-31")
    assert rep_by_id.status_code == 200
    assert rep_by_id.json()["count"] == 2
    assert rep_by_id.json()["totalExpenses"] == 649.0

    # Query employee report by name
    rep_by_name = await client.get("/api/expenses/employee-report?employee=મુકેશ O'Connor / Helper&from=2026-10-01&to=2026-10-31")
    assert rep_by_name.status_code == 200
    assert rep_by_name.json()["count"] == 2


# ----------------------------------------------------------------------
# 5. Category Management: Duplicate Casing & In-Use Delete Protection
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_category_management_and_protection(client: AsyncClient, mock_db):
    # Add new category
    add1 = await client.post("/api/expenses/categories", json={"name": "Safety Equipment"})
    assert add1.status_code == 200
    cat_id = add1.json()["_id"]

    # Add duplicate with different casing and spaces ("  safety equipment  ")
    add_dup = await client.post("/api/expenses/categories", json={"name": "  safety equipment  "})
    assert add_dup.status_code == 200
    # Should return existing category, not create duplicate
    assert add_dup.json()["_id"] == cat_id

    # Create expense with this category
    await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Safety Equipment",
        "name": "Worker 1",
        "amount": 1200.0,
        "notes": "Helmet and Boots"
    })

    # Attempting to delete in-use category should be rejected with HTTP 400
    del_attempt = await client.delete(f"/api/expenses/categories/{cat_id}")
    assert del_attempt.status_code == 400
    assert "currently used" in del_attempt.json().get("detail", "")


# ----------------------------------------------------------------------
# 6. PDF Generation: Multi-page, XML Escaping, Long Words & Unicode
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_pdf_generation_thorough(client: AsyncClient, mock_db):
    emp_res = await client.post("/api/employees", json={
        "name": "PDF Test Worker",
        "phone": "9998887776",
        "role": "Driver"
    })
    worker_id = emp_res.json()["_id"]

    # 1. Test XML Escaping and Unicode Notes: (& < > " ')
    await client.post("/api/expenses", json={
        "date": "2026-10-25",
        "category": "Food and Meals",
        "name": "PDF Test Worker",
        "employeeId": worker_id,
        "amount": 250.0,
        "notes": 'Tea & Snacks <Special> "Hot" \'Fresh\' (દિવાળી નાસ્તો)'
    })

    # 2. Test very long unbroken word
    await client.post("/api/expenses", json={
        "date": "2026-10-26",
        "category": "Other",
        "name": "PDF Test Worker",
        "employeeId": worker_id,
        "amount": 100.0,
        "notes": "LongWord" * 20
    })

    # 3. Add 40 additional entries to test multi-page table generation
    for i in range(1, 41):
        await client.post("/api/expenses", json={
            "date": "2026-10-27",
            "category": "Tea and Snacks",
            "name": "PDF Test Worker",
            "employeeId": worker_id,
            "amount": 20.0,
            "notes": f"Daily tea cup #{i}"
        })

    # Generate PDF
    pdf_res = await client.get(f"/api/expenses/employee-report/pdf?employee={worker_id}&from=2026-10-01&to=2026-10-31")
    assert pdf_res.status_code == 200
    assert "application/pdf" in pdf_res.headers.get("content-type", "")

    # Open with fitz and inspect pages
    doc = fitz.open(stream=pdf_res.content, filetype="pdf")
    assert len(doc) >= 2  # Multi-page verified

    first_page_text = doc[0].get_text()
    assert "EMPLOYEE EXPENSE REPORT" in first_page_text
    assert "PDF Test Worker" in first_page_text

    # Verify footer on last page has Page No: X of Y
    last_page_text = doc[-1].get_text()
    assert f"Page No: {len(doc)} of {len(doc)}" in last_page_text
    assert "TOTAL EXPENSES:" in last_page_text


from app.sheets import sync_sheet


# ----------------------------------------------------------------------
# 7. Google Sheets Sync Resilience & Audit Logging
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_google_sheet_sync_logging(client: AsyncClient, mock_db):
    # 1. Normal expense saves successfully
    res = await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Diesel",
        "name": "Resilient Staff",
        "amount": 800.0,
        "notes": "Testing sync failure tolerance"
    })
    assert res.status_code == 200
    assert res.json()["amount"] == 800.0

    # 2. Test sync_sheet resilience directly when webhook fails
    with patch("httpx.AsyncClient.post", side_effect=Exception("Simulated connection timeout")):
        with patch("app.sheets.SHEET_WEBHOOK_URL", "https://example.com/mock-webhook"):
            await sync_sheet(
                "Expenses",
                ["29/10/2026, 12:00:00 pm", "Diesel", "Resilient Staff", 800.0, "Testing"],
                max_retries=1
            )

    # Verify failure was logged into sheet_sync_logs in MongoDB
    log_entry = await mock_db.sheet_sync_logs.find_one({"sheet": "Expenses"})
    assert log_entry is not None
    assert log_entry["status"] == "failed"
    assert "Simulated connection timeout" in log_entry["error"]


# ----------------------------------------------------------------------
# 8. API Status Codes and Exception Handling
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_api_status_codes_and_errors(client: AsyncClient, mock_db):
    # 404 on non-existent expense ID
    res_404 = await client.get("/api/expenses/64f1a2b3c4d5e6f7a8b9c0d1")
    assert res_404.status_code == 404
    assert "Expense not found" in res_404.json().get("detail", "")

    # 422 on malformed ObjectId
    res_422 = await client.get("/api/expenses/malformed-id")
    assert res_422.status_code == 422

    # 422 on missing query parameters for employee report
    res_no_emp = await client.get("/api/expenses/employee-report")
    assert res_no_emp.status_code == 422


# ----------------------------------------------------------------------
# 9. Idempotency & Double Click Prevention
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_double_click_idempotency(client: AsyncClient, mock_db):
    idemp_key = "idemp_test_unique_key_12345"

    payload = {
        "date": "2026-10-29",
        "category": "Salary Advance",
        "name": "Idempotent Staff",
        "amount": 2000.0,
        "notes": "Advance payment",
        "idempotencyKey": idemp_key
    }

    # First POST
    res1 = await client.post("/api/expenses", json=payload)
    assert res1.status_code == 200
    exp_id_1 = res1.json()["_id"]

    # Immediate second POST (simulating rapid double-click)
    res2 = await client.post("/api/expenses", json=payload)
    assert res2.status_code == 200
    exp_id_2 = res2.json()["_id"]

    # Both requests must return the SAME expense ID
    assert exp_id_1 == exp_id_2

    # Database must only have ONE record for this key
    count = await mock_db.expenses.count_documents({"idempotencyKey": idemp_key})
    assert count == 1
