import pytest


@pytest.mark.asyncio
async def test_edit_truck_load(client, mock_db):
    # Create party
    p_res = await client.post("/api/parties", json={"name": "Edit Test Party"})
    assert p_res.status_code == 200
    party_id = p_res.json()["_id"]

    # Create load with mistaken weight/amount
    create_res = await client.post("/api/loads", json={
        "date": "2026-12-13T12:39",
        "entryType": "normal",
        "vehicleNo": "GJ31T0741",
        "party": party_id,
        "netTon": 32.7,
        "mton": 32.7,
        "amount": 14000,
        "cash": 0,
        "online": 0,
        "remaining": 14000,
        "notes": "Initial mistaken entry",
    })
    assert create_res.status_code == 200, create_res.text
    load_id = create_res.json()["_id"]

    # Fetch single load by ID
    get_res = await client.get(f"/api/loads/{load_id}")
    assert get_res.status_code == 200
    assert get_res.json()["vehicleNo"] == "GJ31T0741"
    assert get_res.json()["amount"] == 14000.0

    # Edit / Update load with corrected values
    update_res = await client.put(f"/api/loads/{load_id}", json={
        "date": "2026-12-13T12:39",
        "entryType": "normal",
        "vehicleNo": "GJ31T0741",
        "party": party_id,
        "netTon": 30.5,
        "mton": 30.5,
        "amount": 13000,
        "cash": 5000,
        "online": 8000,
        "upiAccount": "Google Pay",
        "remaining": 0,
        "notes": "Corrected entry",
    })
    assert update_res.status_code == 200, update_res.text
    updated = update_res.json()
    assert updated["netTon"] == 30.5
    assert updated["amount"] == 13000.0
    assert updated["cash"] == 5000.0
    assert updated["online"] == 8000.0
    assert updated["remaining"] == 0.0
    assert updated["paidAmount"] == 13000.0
    assert updated["notes"] == "Corrected entry"

    # Test /api/loads/history search & date filter
    hist_res = await client.get("/api/loads/history?search=GJ31T0741&from=2026-12-13&to=2026-12-13")
    assert hist_res.status_code == 200
    hist_data = hist_res.json()
    assert hist_data["total"] == 1
    assert hist_data["items"][0]["vehicleNo"] == "GJ31T0741"

    # Test /api/loads/history/pdf
    pdf_res = await client.get("/api/loads/history/pdf?search=GJ31T0741&from=2026-12-13&to=2026-12-13")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF")
    assert len(pdf_res.content) > 1000
