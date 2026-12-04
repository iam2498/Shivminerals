import pytest


@pytest.mark.asyncio
async def test_employees_and_statement(client, mock_db):
    # 1. Create employee
    emp_res = await client.post("/api/employees", json={"name": "Ramesh", "role": "Operator"})
    assert emp_res.status_code == 200
    emp_id = emp_res.json()["_id"]

    # 2. Pre-period entries (before 2026-10-10):
    # Earned = 10000, Paid = 4000, Advance = 1000 -> Opening = 5000
    await client.post("/api/empentries", json={
        "date": "2026-10-01T10:00",
        "employee": emp_id,
        "type": "earned",
        "amount": 10000
    })
    await client.post("/api/empentries", json={
        "date": "2026-10-05T10:00",
        "employee": emp_id,
        "type": "paid",
        "amount": 4000
    })
    await client.post("/api/empentries", json={
        "date": "2026-10-06T10:00",
        "employee": emp_id,
        "type": "advance",
        "amount": 1000
    })

    # 3. In-period entries (2026-10-10 to 2026-10-20):
    # Earned = 5000, Paid = 2000, Advance = 500
    await client.post("/api/empentries", json={
        "date": "2026-10-12T10:00",
        "employee": emp_id,
        "type": "earned",
        "amount": 5000
    })
    await client.post("/api/empentries", json={
        "date": "2026-10-15T10:00",
        "employee": emp_id,
        "type": "paid",
        "amount": 2000
    })
    await client.post("/api/empentries", json={
        "date": "2026-10-18T10:00",
        "employee": emp_id,
        "type": "advance",
        "amount": 500
    })

    # Test /api/employees summary
    emps_res = await client.get("/api/employees")
    assert emps_res.status_code == 200
    emps = emps_res.json()
    e_data = next(e for e in emps if e["_id"] == emp_id)
    assert e_data["earned"] == 15000.0
    assert e_data["paid"] == 6000.0
    assert e_data["advance"] == 1500.0
    assert e_data["pending"] == 7500.0

    # Test /api/empstatement
    stmt_res = await client.get(f"/api/empstatement?employee={emp_id}&from=2026-10-10&to=2026-10-20")
    assert stmt_res.status_code == 200
    stmt = stmt_res.json()
    assert stmt["opening"] == 5000.0
    assert len(stmt["items"]) == 3
    assert stmt["earned"] == 5000.0
    assert stmt["paid"] == 2000.0
    assert stmt["advance"] == 500.0
    # pending = opening (5000) + earned (5000) - paid (2000) - advance (500) = 7500
    assert stmt["pending"] == 7500.0

    # 4. Add Expenses for employee: one pre-period and one in-period
    # Pre-period expense on 2026-10-04 for Ramesh: 400
    await client.post("/api/expenses", json={
        "date": "2026-10-04",
        "category": "Food and Meals",
        "name": "Ramesh",
        "amount": 400.0,
        "notes": "Lunch"
    })
    # In-period expense on 2026-10-14 for Ramesh: 600
    await client.post("/api/expenses", json={
        "date": "2026-10-14",
        "category": "Petrol",
        "name": "Ramesh",
        "amount": 600.0,
        "notes": "Fuel"
    })

    # Test /api/empstatement with includeExpenses=true
    stmt_exp_res = await client.get(f"/api/empstatement?employee={emp_id}&from=2026-10-10&to=2026-10-20&includeExpenses=true")
    assert stmt_exp_res.status_code == 200
    stmt_exp = stmt_exp_res.json()
    # Pre-period opening was 5000 - 400 (expense) = 4600.0
    assert stmt_exp["opening"] == 4600.0
    # In-period items: 3 salary entries + 1 expense = 4 items
    assert len(stmt_exp["items"]) == 4
    assert stmt_exp["earned"] == 5000.0
    assert stmt_exp["paid"] == 2000.0
    assert stmt_exp["advance"] == 500.0
    assert stmt_exp["expenses"] == 600.0
    assert stmt_exp["totalDebit"] == 3100.0  # 2000 + 500 + 600
    # pending = opening (4600) + earned (5000) - totalDebit (3100) = 6500.0
    assert stmt_exp["pending"] == 6500.0

    # Test /api/empstatement/pdf
    pdf_res = await client.get(
        f"/api/empstatement/pdf?employee={emp_id}&from=2026-10-10&to=2026-10-20&includeExpenses=true"
    )
    assert pdf_res.status_code == 200
    assert "application/pdf" in pdf_res.headers.get("content-type", "")
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000
