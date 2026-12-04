import pytest


@pytest.mark.asyncio
async def test_statement_opening_and_running_balance(client, mock_db):
    # 1. Create party with opening balance = 1000
    p_res = await client.post("/api/parties", json={"name": "Sardar Construction", "openingBalance": 1000})
    party_id = p_res.json()["_id"]

    # 2. Pre-period transactions (before 2026-10-10):
    # Load before period: date = 2026-10-05, amount = 5000, cash = 1000
    await client.post("/api/loads", json={
        "date": "2026-10-05T09:00",
        "vehicleNo": "GJ02CC3333",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 20000,
        "rate": 500,
        "cash": 1000
    })
    # Payment before period: date = 2026-10-06, amount = 2000
    await client.post("/api/payments", json={
        "date": "2026-10-06T10:00",
        "party": party_id,
        "amount": 2000,
        "mode": "Cash"
    })

    # Opening before 2026-10-10:
    # 1000 (initial) + 5000 (load) - 1000 (load cash) - 2000 (payment) = 3000

    # 3. In-period transactions (from 2026-10-10 to 2026-10-20):
    # Row 1 (Load): date = 2026-10-12, amount = 4000, cash = 500 -> debit 4000, credit 500
    # Balance after row 1 = 3000 + 4000 - 500 = 6500
    await client.post("/api/loads", json={
        "date": "2026-10-12T14:00",
        "vehicleNo": "GJ02CC3333",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 18000,
        "rate": 500,
        "cash": 500
    })

    # Row 2 (Payment): date = 2026-10-15, amount = 2500 -> debit 0, credit 2500
    # Balance after row 2 = 6500 + 0 - 2500 = 4000
    await client.post("/api/payments", json={
        "date": "2026-10-15T16:00",
        "party": party_id,
        "amount": 2500,
        "mode": "UPI",
        "notes": "Advance"
    })

    # Query statement for 2026-10-10 to 2026-10-20
    stmt_res = await client.get(f"/api/statement?party={party_id}&from=2026-10-10&to=2026-10-20")
    assert stmt_res.status_code == 200
    stmt = stmt_res.json()

    assert stmt["opening"] == 3000.0
    assert len(stmt["rows"]) == 2
    assert stmt["rows"][0]["kind"] == "loads"
    assert stmt["rows"][0]["debit"] == 4000.0
    assert stmt["rows"][0]["credit"] == 500.0
    assert stmt["rows"][0]["balance"] == 6500.0

    assert stmt["rows"][1]["kind"] == "payments"
    assert stmt["rows"][1]["debit"] == 0.0
    assert stmt["rows"][1]["credit"] == 2500.0
    assert stmt["rows"][1]["balance"] == 4000.0
    assert "UPI - Advance" in stmt["rows"][1]["details"]

    assert stmt["t"]["debit"] == 4000.0
    assert stmt["t"]["credit"] == 3000.0
    assert stmt["pending"] == 4000.0

    # Test PDF generation endpoint
    pdf_res = await client.get(f"/api/statement/pdf?party={party_id}&from=2026-10-10&to=2026-10-20")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000


@pytest.mark.asyncio
async def test_vehicle_report_and_pdf(client, mock_db):
    # 1. Create party
    p_res = await client.post("/api/parties", json={"name": "Gujarat Builders"})
    party_id = p_res.json()["_id"]

    # 2. Pre-period load for vehicle GJ09AU3295 (before 2026-10-10):
    # amount = 14000, cash = 10000 -> unpaid balance = 4000
    await client.post("/api/loads", json={
        "date": "2026-10-02T10:00",
        "vehicleNo": "GJ09AU3295",
        "party": party_id,
        "amount": 14000,
        "cash": 10000,
        "remaining": 4000
    })

    # 3. In-period loads (2026-10-10 to 2026-10-20):
    # Load A: amount = 18500, split: cash 13500 + UPI 5000 (total paid 18500, remaining 0)
    await client.post("/api/loads", json={
        "date": "2026-10-12T11:00",
        "vehicleNo": "GJ09AU3295",
        "party": party_id,
        "amount": 18500,
        "cash": 13500,
        "online": 5000,
        "upiAccount": "Shiv minerals account",
        "notes": "Devpura site"
    })

    # Load B: amount = 12000, partial: cash 5000, remaining 7000
    await client.post("/api/loads", json={
        "date": "2026-10-16T14:30",
        "vehicleNo": "GJ09AU3295",
        "party": party_id,
        "amount": 12000,
        "cash": 5000,
        "remaining": 7000
    })

    # Query vehicle report
    res = await client.get("/api/vehicle?vehicle=GJ09AU3295&from=2026-10-10&to=2026-10-20")
    assert res.status_code == 200
    data = res.json()

    assert data["vehicle"] == "GJ09AU3295"
    assert data["opening"] == 4000.0
    assert len(data["rows"]) == 2

    row1 = data["rows"][0]
    assert row1["debit"] == 18500.0
    assert row1["credit"] == 18500.0
    assert row1["balance"] == 4000.0  # 4000 opening + 18500 - 18500 = 4000
    assert row1["details"] == "Gujarat Builders"
    assert row1["cash"] == 13500.0
    assert row1["online"] == 5000.0

    row2 = data["rows"][1]
    assert row2["debit"] == 12000.0
    assert row2["credit"] == 5000.0
    assert row2["balance"] == 11000.0  # 4000 + 12000 - 5000 = 11000

    assert data["t"]["debit"] == 30500.0
    assert data["t"]["credit"] == 23500.0
    assert data["pending"] == 11000.0
    assert data["totalBilling"] == 30500.0
    assert data["totalPaid"] == 23500.0

    # Test PDF generation endpoint
    pdf_res = await client.get("/api/vehicle/pdf?vehicle=GJ09AU3295&from=2026-10-10&to=2026-10-20")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000
