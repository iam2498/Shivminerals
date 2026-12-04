import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_expense_categories_seed_and_create(client: AsyncClient, mock_db):
    # 1. Fetch categories (should auto-seed default suggested categories)
    res = await client.get("/api/expenses/categories")
    assert res.status_code == 200
    cats = res.json()
    cat_names = [c["name"] for c in cats]

    assert "Mobile Recharge" in cat_names
    assert "Personal Bike Petrol" in cat_names
    assert "Food and Meals" in cat_names
    assert "Tea and Snacks" in cat_names
    assert "Masala / Tobacco" in cat_names
    assert "Personal Purchase" in cat_names
    assert "Salary Advance" in cat_names
    assert "Other Personal Withdrawal" in cat_names

    # 2. Add a new custom category
    add_res = await client.post("/api/expenses/categories", json={"name": "Office Supplies"})
    assert add_res.status_code == 200
    new_cat = add_res.json()
    assert new_cat["name"] == "Office Supplies"
    assert "_id" in new_cat

    # 3. Create expense with the new category
    exp_res = await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Office Supplies",
        "name": "Ramesh",
        "amount": 450.0,
        "notes": "Pens & Notebooks"
    })
    assert exp_res.status_code == 200
    exp = exp_res.json()
    assert exp["category"] == "Office Supplies"
    assert exp["amount"] == 450.0

    # 4. Create another expense with suggested category
    await client.post("/api/expenses", json={
        "date": "2026-10-29",
        "category": "Mobile Recharge",
        "name": "Suresh",
        "amount": 299.0,
        "notes": "Airtel prepaid"
    })

    # 5. Get expenses and test filtering & byCat aggregation
    rep_res = await client.get("/api/expenses?from=2026-10-29&to=2026-10-29")
    assert rep_res.status_code == 200
    rep_data = rep_res.json()
    assert rep_data["total"] == 749.0
    assert rep_data["byCat"]["Office Supplies"] == 450.0
    assert rep_data["byCat"]["Mobile Recharge"] == 299.0

    # Filter by specific category
    filtered_res = await client.get("/api/expenses?from=2026-10-29&to=2026-10-29&category=Mobile Recharge")
    assert filtered_res.status_code == 200
    filtered_data = filtered_res.json()
    assert len(filtered_data["items"]) == 1
    assert filtered_data["items"][0]["category"] == "Mobile Recharge"

    # 6. Delete in-use category should be rejected with 400
    in_use_del = await client.delete(f"/api/expenses/categories/{new_cat['_id']}")
    assert in_use_del.status_code == 400

    # Delete the expense first, then category deletion succeeds
    await client.delete(f"/api/expenses/{exp['_id']}")
    del_res = await client.delete(f"/api/expenses/categories/{new_cat['_id']}")
    assert del_res.status_code == 200
    assert del_res.json()["ok"] is True


@pytest.mark.asyncio
async def test_employee_wise_expense_report(client: AsyncClient, mock_db):
    # 1. Create employees
    emp_ajay_res = await client.post("/api/employees", json={
        "name": "Ajay Vaghela",
        "phone": "9876543210",
        "role": "Driver",
        "address": "Vijapur"
    })
    assert emp_ajay_res.status_code == 200
    ajay_id = emp_ajay_res.json()["_id"]

    emp_jay_res = await client.post("/api/employees", json={
        "name": "Jaysinh",
        "phone": "8160465614",
        "role": "Operator",
        "address": "Devpura"
    })
    assert emp_jay_res.status_code == 200

    emp_empty_res = await client.post("/api/employees", json={
        "name": "Empty Staff",
        "phone": "9999999999",
        "role": "Helper",
        "address": "Mahesana"
    })
    assert emp_empty_res.status_code == 200

    # 2. Add expenses for Ajay Vaghela (including Gujarati notes and long text)
    await client.post("/api/expenses", json={
        "date": "2026-10-11",
        "category": "Other Personal Withdrawal",
        "name": "Ajay Vaghela",
        "amount": 2000.0,
        "notes": "DIVALI MATE GARITHI ROKDA"
    })
    await client.post("/api/expenses", json={
        "date": "2026-10-18",
        "category": "Mobile Recharge",
        "name": "Ajay Vaghela",
        "amount": 300.0,
        "notes": "RECHARGE"
    })
    await client.post("/api/expenses", json={
        "date": "2026-10-18",
        "category": "Salary Advance",
        "name": "Ajay Vaghela",
        "amount": 5000.0,
        "notes": "CASH GARE THI"
    })
    await client.post("/api/expenses", json={
        "date": "2026-10-25",
        "category": "Other Personal Withdrawal",
        "name": "Ajay Vaghela",
        "amount": 10000.0,
        "notes": "CASH KOTA UPER THI ROKDA GADI CALAVANU PAGAR SITE EXPENSE LONG DESCRIPTION"
    })
    await client.post("/api/expenses", json={
        "date": "2026-10-26",
        "category": "Food and Meals",
        "name": "Ajay Vaghela",
        "amount": 450.0,
        "notes": "દિવાળી નાસ્તો અને ચા પાણી (ગુજરાતી વિગત)"
    })

    # 3. Add expenses for Jaysinh on the same dates
    await client.post("/api/expenses", json={
        "date": "2026-10-18",
        "category": "Personal Bike Petrol",
        "name": "Jaysinh",
        "amount": 450.0,
        "notes": "Bike Petrol Jaysinh"
    })

    # 4. Add unrelated business operating expense
    await client.post("/api/expenses", json={
        "date": "2026-10-18",
        "category": "Diesel",
        "name": "Generator / Site",
        "amount": 4500.0,
        "notes": "Generator fuel"
    })

    # 5. Add salary entry in empentries for Ajay (earned & paid)
    await client.post("/api/empentries", json={
        "employee": ajay_id,
        "date": "2026-10-01",
        "type": "earned",
        "amount": 18000.0,
        "notes": "Monthly Salary"
    })

    # Scenario 1: Ajay Vaghela Report with multiple records
    res_ajay = await client.get("/api/expenses/employee-report?employee=Ajay Vaghela&from=2026-10-01&to=2026-10-31")
    assert res_ajay.status_code == 200
    ajay_data = res_ajay.json()

    # Verify Header details
    assert ajay_data["employee"]["name"] == "Ajay Vaghela"
    assert ajay_data["employee"]["phone"] == "9876543210"
    assert ajay_data["employee"]["role"] == "Driver"
    assert ajay_data["employee"]["address"] == "Vijapur"
    assert ajay_data["fromDate"] == "01-10-2026"
    assert ajay_data["toDate"] == "31-10-2026"

    # Verify absence of opening/closing balance
    assert "openingBalance" not in ajay_data
    assert "closingBalance" not in ajay_data
    assert "opening" not in ajay_data
    assert "closing" not in ajay_data

    # Verify Items (5 transactions for Ajay, Jaysinh and Generator excluded)
    assert ajay_data["count"] == 5
    assert len(ajay_data["items"]) == 5
    assert ajay_data["totalExpenses"] == 17750.0  # 2000 + 300 + 5000 + 10000 + 450

    # Verify column fields: formattedDate (DD-MM-YYYY), category, notes, amount
    dates = [i["formattedDate"] for i in ajay_data["items"]]
    assert "11-10-2026" in dates
    assert "18-10-2026" in dates
    assert "25-10-2026" in dates
    assert "26-10-2026" in dates

    notes = [i["notes"] for i in ajay_data["items"]]
    assert "DIVALI MATE GARITHI ROKDA" in notes
    assert "દિવાળી નાસ્તો અને ચા પાણી (ગુજરાતી વિગત)" in notes
    assert "CASH KOTA UPER THI ROKDA GADI CALAVANU PAGAR SITE EXPENSE LONG DESCRIPTION" in notes

    # Scenario 2: Employee with no expense records
    res_empty = await client.get("/api/expenses/employee-report?employee=Empty Staff&from=2026-10-01&to=2026-10-31")
    assert res_empty.status_code == 200
    empty_data = res_empty.json()
    assert empty_data["count"] == 0
    assert empty_data["items"] == []
    assert empty_data["totalExpenses"] == 0.0

    # Scenario 3: Separation across multiple employees on same dates
    res_jay = await client.get("/api/expenses/employee-report?employee=Jaysinh&from=2026-10-01&to=2026-10-31")
    assert res_jay.status_code == 200
    jay_data = res_jay.json()
    assert jay_data["count"] == 1
    assert jay_data["items"][0]["amount"] == 450.0
    assert jay_data["totalExpenses"] == 450.0

    # Scenario 4: Custom date range filtering
    res_range = await client.get("/api/expenses/employee-report?employee=Ajay Vaghela&from=2026-10-15&to=2026-10-20")
    assert res_range.status_code == 200
    range_data = res_range.json()
    assert range_data["count"] == 2  # 300 + 5000 on 18-10-2026
    assert range_data["totalExpenses"] == 5300.0

    # Scenario 5: Category filtering
    res_cat = await client.get("/api/expenses/employee-report?employee=Ajay Vaghela&from=2026-10-01&to=2026-10-31&category=Mobile Recharge")
    assert res_cat.status_code == 200
    cat_data = res_cat.json()
    assert cat_data["count"] == 1
    assert cat_data["items"][0]["amount"] == 300.0
    assert cat_data["totalExpenses"] == 300.0

    # Scenario 6: Lookup by ObjectId
    res_by_id = await client.get(f"/api/expenses/employee-report?employee={ajay_id}&from=2026-10-01&to=2026-10-31")
    assert res_by_id.status_code == 200
    assert res_by_id.json()["count"] == 5

    # Scenario 7: Salary statement treats Salary Advance expense as advance identically
    res_stmt = await client.get(f"/api/empstatement?employee={ajay_id}&from=2026-10-01&to=2026-10-31")
    assert res_stmt.status_code == 200
    stmt_data = res_stmt.json()
    assert stmt_data["earned"] == 18000.0
    assert stmt_data["advance"] == 5000.0
    assert stmt_data["pending"] == 13000.0

    # With includeExpenses=True, other operational expenses are added to expense total, while advance remains 5000
    res_stmt_inc = await client.get(f"/api/empstatement?employee={ajay_id}&from=2026-10-01&to=2026-10-31&includeExpenses=true")
    assert res_stmt_inc.status_code == 200
    stmt_inc_data = res_stmt_inc.json()
    assert stmt_inc_data["advance"] == 5000.0
    assert stmt_inc_data["expenses"] == 12750.0  # 2000 + 300 + 10000 + 450 (non-advance expenses)
    assert stmt_inc_data["pending"] == 250.0  # 18000 - 5000 - 12750 = 250

    # Scenario 8: Test PDF Generation Endpoint (A4 portrait, vector text, proper totals)
    pdf_res = await client.get("/api/expenses/employee-report/pdf?employee=Ajay Vaghela&from=2026-10-01&to=2026-10-31")
    assert pdf_res.status_code == 200
    assert "application/pdf" in pdf_res.headers.get("content-type", "")
    assert "Employee_Expense_Report_Ajay_Vaghela" in pdf_res.headers.get("content-disposition", "")

    import fitz
    pdf_doc = fitz.open(stream=pdf_res.content, filetype="pdf")
    assert len(pdf_doc) == 1
    page1 = pdf_doc[0]
    # Verify A4 portrait dimensions
    assert abs(page1.rect.width - 595.28) < 1.0
    assert abs(page1.rect.height - 841.89) < 1.0

    pdf_text = page1.get_text()
    assert "EMPLOYEE EXPENSE REPORT" in pdf_text
    assert "Ajay Vaghela" in pdf_text
    assert "Period" in pdf_text
    assert "01-10-2026 to 31-10-2026" in pdf_text
    assert "Page No: 1 of 1" in pdf_text
    assert "TOTAL EXPENSES:" in pdf_text
    assert "17,750.00" in pdf_text
    assert "Opening Balance" not in pdf_text
    assert "Closing Balance" not in pdf_text

    # Scenario 9: Empty Report PDF test
    empty_pdf_res = await client.get("/api/expenses/employee-report/pdf?employee=Empty Staff&from=2026-10-01&to=2026-10-31")
    assert empty_pdf_res.status_code == 200
    empty_doc = fitz.open(stream=empty_pdf_res.content, filetype="pdf")
    assert len(empty_doc) == 1
    empty_text = empty_doc[0].get_text()
    assert "No transactions found for the selected period" in empty_text
    assert "TOTAL EXPENSES:" in empty_text
    assert "0.00" in empty_text

    # Scenario 10: General Expenses PDF for All Staff Members (Zero icons, zero emojis)
    all_staff_pdf_res = await client.get("/api/expenses/pdf?from=2026-10-01&to=2026-10-31")
    assert all_staff_pdf_res.status_code == 200
    assert "application/pdf" in all_staff_pdf_res.headers.get("content-type", "")
    assert "Expenses_Report_All_Staff" in all_staff_pdf_res.headers.get("content-disposition", "")

    all_staff_doc = fitz.open(stream=all_staff_pdf_res.content, filetype="pdf")
    assert len(all_staff_doc) >= 1
    p1 = all_staff_doc[0]
    # Verify A4 portrait dimensions
    assert abs(p1.rect.width - 595.28) < 1.0
    assert abs(p1.rect.height - 841.89) < 1.0

    p1_text = p1.get_text()
    assert "EXPENSES REPORT" in p1_text
    assert "All Staff Members" in p1_text
    assert "Period" in p1_text
    assert "01-10-2026 to 31-10-2026" in p1_text
    assert "TOTAL EXPENSES:" in p1_text
    assert "Category-wise Total Expenses" in p1_text
    assert "Authorized Signatory" in p1_text
    assert "□" not in p1_text

    # Test filtered by category
    cat_pdf_res = await client.get("/api/expenses/pdf?from=2026-10-01&to=2026-10-31&category=Mobile Recharge")
    assert cat_pdf_res.status_code == 200
    cat_doc = fitz.open(stream=cat_pdf_res.content, filetype="pdf")
    cat_text = cat_doc[0].get_text()
    assert "EXPENSES REPORT" in cat_text
    assert "Mobile Recharge" in cat_text
    assert "□" not in cat_text
