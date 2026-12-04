import pytest
from app.utils import round_half_up


def test_round_half_up():
    # JavaScript Math.round behavior
    assert round_half_up(1.005, 2) == 1.01
    assert round_half_up(2.555, 2) == 2.56
    assert round_half_up(10.124, 2) == 10.12
    assert round_half_up(10.125, 2) == 10.13
    assert round_half_up(0, 2) == 0.0
    assert round_half_up(1234.5, 2) == 1234.5


@pytest.mark.asyncio
async def test_load_calculation_api(client, mock_db):
    # Create a party first
    party_res = await client.post("/api/parties", json={"name": "Test Party", "openingBalance": 0})
    assert party_res.status_code == 200
    party_id = party_res.json()["_id"]

    # Post a load: empty=12000, loaded=37500 -> netTon = 25.5
    # rate = 450 -> amount = 25.5 * 450 = 11475.0
    load_res = await client.post("/api/loads", json={
        "date": "2026-10-28T10:00",
        "vehicleNo": "GJ02AB1234",
        "party": party_id,
        "emptyKg": 12000,
        "loadedKg": 37500,
        "rate": 450,
        "cash": 1000
    })
    assert load_res.status_code == 200
    data = load_res.json()
    assert data["netTon"] == 25.5
    assert data["amount"] == 11475.0
    assert data["cash"] == 1000.0

    # Test fraction that requires half-up rounding:
    # empty=10000, loaded=33555 -> netTon = 23.555
    # rate = 321.45 -> raw = 7571.75475 -> round2 = 7571.75
    load_res2 = await client.post("/api/loads", json={
        "date": "2026-10-28T11:00",
        "vehicleNo": "GJ02XX9999",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 33555,
        "rate": 321.45
    })
    assert load_res2.status_code == 200
    data2 = load_res2.json()
    assert data2["netTon"] == 23.555
    assert data2["amount"] == 7571.75

    # Test direct amount entry with full payment and optional party (party=None)
    load_res3 = await client.post("/api/loads", json={
        "date": "2026-10-28T12:00",
        "vehicleNo": "GJ31T2271",
        "party": None,
        "emptyKg": 10000,
        "loadedKg": 35000,
        "amount": 14000.0,
        "cash": 14000.0,
        "remaining": 0.0
    })
    assert load_res3.status_code == 200
    data3 = load_res3.json()
    assert data3["party"] is None
    assert data3["amount"] == 14000.0
    assert data3["cash"] == 14000.0
    assert data3["remaining"] == 0.0
    assert data3["netTon"] == 25.0
    # Computed rate: 14000 / 25 = 560.0
    assert data3["rate"] == 560.0

    # Test direct amount entry with partial payment (Amount 14000, Cash 10000, Remaining 4000)
    load_res4 = await client.post("/api/loads", json={
        "date": "2026-10-28T13:00",
        "vehicleNo": "GJ31T2271",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 35000,
        "amount": 14000.0,
        "cash": 10000.0,
        "remaining": 4000.0
    })
    assert load_res4.status_code == 200
    data4 = load_res4.json()
    assert data4["amount"] == 14000.0
    assert data4["cash"] == 10000.0
    assert data4["remaining"] == 4000.0

    # Test split payment: Cash + UPI with account note (e.g. Amount 18500, Cash 13500, UPI 5000)
    load_res5 = await client.post("/api/loads", json={
        "date": "2026-10-28T14:00",
        "vehicleNo": "GJ02AT5599",
        "party": party_id,
        "emptyKg": 10000,
        "loadedKg": 35000,
        "amount": 18500.0,
        "cash": 13500.0,
        "online": 5000.0,
        "upi": 5000.0,
        "upiAccount": "Shiv minerals account",
        "remaining": 0.0
    })
    assert load_res5.status_code == 200
    data5 = load_res5.json()
    assert data5["amount"] == 18500.0
    assert data5["cash"] == 13500.0
    assert data5["online"] == 5000.0
    assert data5["upi"] == 5000.0
    assert data5["upiAccount"] == "Shiv minerals account"
    assert data5["paidAmount"] == 18500.0
    assert data5["remaining"] == 0.0

    # Verify that in party statement, both Cash and UPI are credited
    stmt_res = await client.get(f"/api/statement?party={party_id}&from=2026-10-01&to=2026-10-31")
    assert stmt_res.status_code == 200
    stmt_data = stmt_res.json()
    # Find load5 in statement rows
    load5_row = [r for r in stmt_data["rows"] if r["id"] == str(data5["_id"])][0]
    assert load5_row["debit"] == 18500.0
    assert load5_row["credit"] == 18500.0  # Cash 13500 + UPI 5000
    assert load5_row["details"] == "GJ02AT5599"  # Clean vehicle number in details
    assert load5_row["cash"] == 13500.0
    assert load5_row["online"] == 5000.0

    # Verify Vehicle Report returns breakdown and pending amount
    veh_res = await client.get("/api/vehicle?vehicle=GJ02AT5599&from=2026-10-01&to=2026-10-31")
    assert veh_res.status_code == 200
    veh_data = veh_res.json()
    assert veh_data["totalBilling"] == 18500.0
    assert veh_data["totalCash"] == 13500.0
    assert veh_data["totalOnline"] == 5000.0
    assert veh_data["totalPaid"] == 18500.0
    assert veh_data["totalPending"] == 0.0
    assert len(veh_data["loads"]) == 1
    assert veh_data["loads"][0]["cash"] == 13500.0
    assert veh_data["loads"][0]["online"] == 5000.0
    assert veh_data["loads"][0]["upiAccount"] == "Shiv minerals account"
