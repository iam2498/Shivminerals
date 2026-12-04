import math
from typing import Optional, Any
from pydantic import BaseModel, ConfigDict, Field, field_validator
from .config import DEFAULT_CATEGORY
from .utils import round_half_up


class PartyCreate(BaseModel):
    name: str
    phone: Optional[str] = ""
    address: Optional[str] = ""
    openingBalance: Optional[float] = 0.0
    vehicles: Optional[Any] = []
    trucks: Optional[Any] = []
    reassign: Optional[bool] = False
    model_config = ConfigDict(extra="ignore")


class SiteCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=150, description="Site name (e.g. Vijapur Site)")
    contactPerson: Optional[str] = Field(default="", max_length=100)
    phone: Optional[str] = Field(default="", max_length=20)
    address: Optional[str] = Field(default="", max_length=250)
    defaultRate: Optional[float] = Field(default=0.0, description="Default rate per ton")
    notes: Optional[str] = Field(default="", max_length=500)
    model_config = ConfigDict(extra="ignore")


class SiteUpdate(BaseModel):
    name: Optional[str] = None
    contactPerson: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    defaultRate: Optional[float] = None
    notes: Optional[str] = None
    model_config = ConfigDict(extra="ignore")


class SiteSettlementCreate(BaseModel):
    siteId: str
    fromDate: Optional[str] = None
    toDate: Optional[str] = None
    loadIds: list[str] = []
    settlementType: str = "rate_per_ton"  # "rate_per_ton" | "manual_amount"
    ratePerTon: Optional[float] = 0.0
    billingAmount: float
    notes: Optional[str] = ""
    model_config = ConfigDict(extra="ignore")


class SitePaymentCreate(BaseModel):
    siteId: str
    date: Optional[Any] = None
    amount: float
    mode: Optional[str] = "Bank / Online"
    notes: Optional[str] = ""
    model_config = ConfigDict(extra="ignore")


class LoadCreate(BaseModel):
    entryType: Optional[str] = None  # "normal" | "site"
    date: Optional[Any] = None
    vehicleNo: Optional[str] = ""
    party: Optional[str] = None
    site: Optional[str] = None
    siteName: Optional[str] = ""
    billingStatus: Optional[str] = None  # "pending" | "billed" | "settled" | "clubbed"
    settlementId: Optional[str] = None
    paidTogether: Optional[bool] = False  # Truck payment paid together with 2+ trucks by owner
    sandType: Optional[str] = "Sand"
    royaltyPassNo: Optional[str] = ""
    emptyKg: Optional[float] = 0.0
    loadedKg: Optional[float] = 0.0
    netTon: Optional[float] = 0.0
    mton: Optional[float] = 0.0
    royaltyTon: Optional[float] = 0.0
    cash: Optional[float] = 0.0
    online: Optional[float] = 0.0
    upi: Optional[float] = 0.0
    upiAccount: Optional[str] = ""
    rate: Optional[float] = 0.0
    district: Optional[str] = ""
    notes: Optional[str] = ""
    remarks: Optional[str] = ""
    amount: Optional[float] = 0.0
    remaining: Optional[float] = 0.0
    model_config = ConfigDict(extra="ignore")


class PaymentCreate(BaseModel):
    date: Optional[Any] = None
    party: Optional[str] = None
    site: Optional[str] = None
    siteName: Optional[str] = None
    vehicle: Optional[str] = None
    vehicleNo: Optional[str] = None
    amount: Optional[float] = 0.0
    mode: Optional[str] = "Cash"
    notes: Optional[str] = ""
    model_config = ConfigDict(extra="ignore")


class EmployeeCreate(BaseModel):
    name: str
    phone: Optional[str] = ""
    address: Optional[str] = ""
    role: Optional[str] = ""
    model_config = ConfigDict(extra="ignore")


class EmpEntryCreate(BaseModel):
    date: Optional[Any] = None
    employee: Optional[str] = None
    type: Optional[str] = "earned"  # earned | paid | advance
    amount: Optional[float] = 0.0
    notes: Optional[str] = ""
    model_config = ConfigDict(extra="ignore")


class ExpenseCreate(BaseModel):
    date: Optional[Any] = None
    category: Optional[str] = Field(default=DEFAULT_CATEGORY, max_length=100)
    name: str = Field(..., min_length=1, max_length=100, description="Payee / Staff name")
    employeeId: Optional[str] = Field(default=None, max_length=50)
    amount: float = Field(..., description="Expense amount in INR (> 0)")
    notes: Optional[str] = Field(default="", max_length=500)
    idempotencyKey: Optional[str] = Field(default=None, max_length=100)
    model_config = ConfigDict(extra="ignore")

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        s = v.strip()
        if not s:
            raise ValueError("Payee / Staff name is required")
        return s

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: float) -> float:
        if math.isnan(v) or math.isinf(v):
            raise ValueError("Amount must be a finite number")
        if v <= 0:
            raise ValueError("Amount must be greater than zero")
        if v > 100_000_000:
            raise ValueError("Amount exceeds maximum allowed limit (₹10,00,00,000)")
        return round_half_up(v, 2)

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: Optional[str]) -> str:
        s = (v or "").strip()
        return s if s else DEFAULT_CATEGORY

    @field_validator("notes")
    @classmethod
    def validate_notes(cls, v: Optional[str]) -> str:
        return (v or "").strip()


class ExpenseUpdate(BaseModel):
    date: Optional[Any] = None
    category: Optional[str] = Field(default=None, max_length=100)
    name: Optional[str] = Field(default=None, max_length=100)
    employeeId: Optional[str] = Field(default=None, max_length=50)
    amount: Optional[float] = Field(default=None)
    notes: Optional[str] = Field(default=None, max_length=500)
    model_config = ConfigDict(extra="ignore")

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            s = v.strip()
            if not s:
                raise ValueError("Payee / Staff name cannot be empty")
            return s
        return v

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: Optional[float]) -> Optional[float]:
        if v is not None:
            if math.isnan(v) or math.isinf(v):
                raise ValueError("Amount must be a finite number")
            if v <= 0:
                raise ValueError("Amount must be greater than zero")
            if v > 100_000_000:
                raise ValueError("Amount exceeds maximum allowed limit (₹10,00,00,000)")
            return round_half_up(v, 2)
        return v

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            s = v.strip()
            return s if s else DEFAULT_CATEGORY
        return v

    @field_validator("notes")
    @classmethod
    def validate_notes(cls, v: Optional[str]) -> Optional[str]:
        if v is not None:
            return v.strip()
        return v
