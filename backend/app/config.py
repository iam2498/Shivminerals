import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env file from project root or backend root
_env_path = Path(__file__).resolve().parent.parent / ".env"
if _env_path.exists():
    load_dotenv(_env_path)
else:
    load_dotenv()

# Server & Network
PORT = int(os.getenv("PORT", 8000))
CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:3000,*").split(",")
    if origin.strip()
]

# Database Configuration - single MONGODB_URI (database name specified directly in URI path)
MONGODB_URI = os.getenv("MONGODB_URI", "mongodb://localhost:27017/weightbridge")

# Localization & Financial Defaults
TIMEZONE = os.getenv("TIMEZONE", "Asia/Kolkata")
LOCALE = os.getenv("LOCALE", "en-IN")
DEFAULT_CURRENCY_SYMBOL = os.getenv("DEFAULT_CURRENCY_SYMBOL", "₹")
DEFAULT_CURRENCY_CODE = os.getenv("DEFAULT_CURRENCY_CODE", "INR")
DEFAULT_DECIMALS = 2

# Category & Classification Defaults
DEFAULT_CATEGORY = os.getenv("DEFAULT_CATEGORY", "Other")
UNCATEGORIZED_LABEL = os.getenv("UNCATEGORIZED_LABEL", "Uncategorized")

DEFAULT_CATEGORIES_SEED = [
    "Mobile Recharge",
    "Personal Bike Petrol",
    "Food and Meals",
    "Tea and Snacks",
    "Masala / Tobacco",
    "Personal Purchase",
    "Salary Advance",
    "Other Personal Withdrawal",
    "Diesel",
    "Vehicle Repair",
    "Electricity",
    "Site / Office Rent",
    "Other",
]

# Google Sheets Sync Config
SHEET_WEBHOOK_URL = os.getenv("SHEET_WEBHOOK_URL", "")
SHEET_EXPENSES_TAB = os.getenv("SHEET_EXPENSES_TAB", "Expenses")
SHEET_SALARY_TAB = os.getenv("SHEET_SALARY_TAB", "Salary")
SHEET_EMPLOYEES_TAB = os.getenv("SHEET_EMPLOYEES_TAB", "Employees")
SHEET_LOADS_TAB = os.getenv("SHEET_LOADS_TAB", "Loads")
SHEET_PAYMENTS_TAB = os.getenv("SHEET_PAYMENTS_TAB", "Payments")
SHEET_PARTIES_TAB = os.getenv("SHEET_PARTIES_TAB", "Parties")

# Default Business Settings (Used when database settings collection is empty)
DEFAULT_BUSINESS_SETTINGS = {
    "_id": "business",
    "name": os.getenv("BUSINESS_NAME", "SHIV MINERALS"),
    "nameGu": os.getenv("BUSINESS_NAME_GU", "શિવ મિનરલ્સ"),
    "tagline": os.getenv("BUSINESS_TAGLINE", "Weighbridge & Mineral Dispatch"),
    "taglineGu": os.getenv("BUSINESS_TAGLINE_GU", "કમ્પ્યુટર કાંટો અને મિનરલ સપ્લાય"),
    "address": os.getenv("BUSINESS_ADDRESS", "Survey No 84, Devpura, Vijapur, Mahesana, Gujarat 382870"),
    "phone": os.getenv("BUSINESS_PHONE", "9726482521"),
    "gstin": os.getenv("BUSINESS_GSTIN", ""),
    "logo": "",
    "footerNote": os.getenv("BUSINESS_FOOTER_NOTE", "Computer generated report, signature optional."),
    "currencySymbol": DEFAULT_CURRENCY_SYMBOL,
    "timezone": TIMEZONE,
}

# PDF Styling & Layout Constants
PDF_THEME = {
    "HEADER_BG": "#EEEEEE",
    "HEADER_TEXT": "#000000",
    "GRID_LINE": "#777777",
    "TOTAL_BG": "#EEEEEE",
    "TEXT_COLOR": "#000000",
    "NAVY": "#1F3A5F",
    "GREY_TEXT": "#555555",
    "ZEBRA": "#FFFFFF",
    "LINE": "#777777",
    "BORDER_LIGHT": "#EEEEEE",
    "BOX_BG": "#FFFFFF",
    "PAGE_MARGIN_LEFT": 30,
    "PAGE_MARGIN_RIGHT": 30,
    "PAGE_MARGIN_TOP": 32,
    "PAGE_MARGIN_BOTTOM": 32,
    # 4 Columns: Date (17%), Category (21%), Notes/Details (44%), Debit (18%)
    "COL_WIDTH_RATIOS": [0.17, 0.21, 0.44, 0.18],
}

