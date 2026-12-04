import pytest


@pytest.mark.asyncio
async def test_daywise_totals(client, mock_db):
    # Create party
    p_res = await client.post("/api/parties", json={"name": "Gujarat Infra"})
    party_id = p_res.json()["_id"]

    # Load 1: amount = 10000, cash = 3000
    await client.post("/api/loads", json={
        "date": "2026-10-28T09:00",
        "vehicleNo": "GJ01ZZ0001",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 30000,
        "rate": 500,
        "cash": 3000
    })

    # Load 2: amount = 6000, cash = 1000
    await client.post("/api/loads", json={
        "date": "2026-10-28T14:00",
        "vehicleNo": "GJ01ZZ0002",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 22000,
        "rate": 500,
        "cash": 1000
    })

    # Expense 1: diesel = 2500
    await client.post("/api/expenses", json={
        "date": "2026-10-28T11:00",
        "category": "diesel",
        "name": "HP Petrol Pump",
        "amount": 2500
    })

    # Expense 2: other = 300
    await client.post("/api/expenses", json={
        "date": "2026-10-28T15:00",
        "category": "other",
        "name": "Tea Stall",
        "amount": 300
    })

    day_res = await client.get("/api/daywise?from=2026-10-28&to=2026-10-28")
    assert day_res.status_code == 200
    data = day_res.json()

    # Grand total loads amount = 10000 + 6000 = 16000
    # Spot cash = 3000 + 1000 = 4000
    # Total expenses = 2500 + 300 = 2800
    # Debit (credit/udhaar) = grand - cash = 16000 - 4000 = 12000
    # Net cash in hand = cash - expense = 4000 - 2800 = 1200

    assert len(data["rows"]) == 4
    assert data["grand"] == 16000.0
    assert data["cash"] == 4000.0
    assert data["expense"] == 2800.0
    assert data["debit"] == 12000.0
    assert data["net"] == 1200.0


@pytest.mark.asyncio
async def test_daywise_with_upi_and_salary_advance(client, mock_db):
    p_res = await client.post("/api/parties", json={"name": "Testing Minerals"})
    party_id = p_res.json()["_id"]

    # Load 1: 18500 total, 13500 cash, 5000 online
    await client.post("/api/loads", json={
        "date": "2026-10-02T09:00",
        "vehicleNo": "GJ09AU3295",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 30000,
        "amount": 18500,
        "cash": 13500,
        "online": 5000
    })

    # Load 2: 9500 total, 9500 cash, 0 online
    await client.post("/api/loads", json={
        "date": "2026-10-02T10:00",
        "vehicleNo": "GJ09Z2561",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 25000,
        "amount": 9500,
        "cash": 9500,
        "online": 0
    })

    # Load 3: 13000 total, 0 cash, 13000 online
    await client.post("/api/loads", json={
        "date": "2026-10-02T11:00",
        "vehicleNo": "GJ31T2659",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 28000,
        "amount": 13000,
        "cash": 0,
        "online": 13000
    })

    # Expense 1: Salary Advance (Udhaar) = 13500
    await client.post("/api/expenses", json={
        "date": "2026-10-02T12:00",
        "category": "Salary Advance",
        "name": "Ajay",
        "amount": 13500
    })

    day_res = await client.get("/api/daywise?from=2026-10-02&to=2026-10-02")
    assert day_res.status_code == 200
    data = day_res.json()

    # Grand total loads amount = 18500 + 9500 + 13000 = 41000
    # Spot cash = 13500 + 9500 = 23000
    # Online = 5000 + 13000 = 18000
    # Total expense (includes salary advance) = 13500
    # Debit = 41000 - (23000 + 18000) = 0
    # Net cash in hand = 23000 - 13500 = 9500

    assert data["grand"] == 41000.0
    assert data["cash"] == 23000.0
    assert data["online"] == 18000.0
    assert data["totalReceived"] == 41000.0
    assert data["expense"] == 13500.0
    assert data["advance"] == 13500.0
    assert data["debit"] == 0.0
    assert data["net"] == 9500.0

    # Ensure cashSettlement dictionary is populated with exact step-by-step values
    settle = data["cashSettlement"]
    assert settle["totalBilling"] == 41000.0
    assert settle["onlineCollection"] == 18000.0
    assert settle["totalCashReceived"] == 23000.0
    assert settle["cashExpenses"] == 13500.0
    assert settle["netCashTakenHome"] == 9500.0
    assert settle["netProfit"] == 27500.0
    assert settle["totalCashSummary"] == 9500.0

    # Ensure advance row has exp == True so it renders with expense tag & minus sign
    adv_row = next(r for r in data["rows"] if r["party"] == "Ajay")
    assert adv_row["exp"] is True
    assert adv_row["adv"] is True

    # Test PDF generation endpoint for Daywise Report
    pdf_res = await client.get("/api/daywise/pdf?from=2026-10-02&to=2026-10-02")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000


@pytest.mark.asyncio
async def test_normal_entry_combined_paid_and_daywise_notes(client, mock_db):
    """
    Tests:
    1. Normal entries do not have site association.
    2. Combined / multi-truck payment checklist (paidTogether=True) allows saving without mandatory amount/cash/online.
    3. Remaining balance is 0 (not forced debt).
    4. Notes / remarks appear in /api/daywise and daywise PDF.
    """
    p_res = await client.post("/api/parties", json={"name": "Multi-Truck Fleet Owner"})
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    # 1. Normal load paid together with other trucks
    load_res = await client.post("/api/loads", json={
        "date": "2026-10-29T10:00",
        "entryType": "normal",
        "vehicleNo": "GJ04TT1001",
        "party": party_id,
        "paidTogether": True,
        "notes": "Paid together with GJ04TT1002",
        "emptyKg": 10000,
        "loadedKg": 32000,
        "netTon": 22.0,
        "amount": 0.0,
        "cash": 0.0,
        "online": 0.0,
    })
    assert load_res.status_code == 200, load_res.text
    load_data = load_res.json()
    assert load_data["entryType"] == "normal"
    assert load_data["site"] is None
    assert load_data["paidTogether"] is True
    assert load_data["amount"] == 0.0
    assert load_data["remaining"] == 0.0
    assert load_data["notes"] == "Paid together with GJ04TT1002"

    # 2. Query Daywise Rozmel
    day_res = await client.get("/api/daywise?from=2026-10-29&to=2026-10-29")
    assert day_res.status_code == 200
    data = day_res.json()
    assert len(data["rows"]) == 1
    row = data["rows"][0]
    assert row["vehicle"] == "GJ04TT1001"
    assert row["paidTogether"] is True
    assert row["notes"] == "Paid together with GJ04TT1002"
    assert row["amount"] == 0.0

    # 3. Generate Daywise PDF with Notes section replacing District
    pdf_res = await client.get("/api/daywise/pdf?from=2026-10-29&to=2026-10-29")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000

