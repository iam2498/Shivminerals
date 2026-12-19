import os
import io
import re
from datetime import datetime
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    HRFlowable, KeepTogether,
)
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from .config import DEFAULT_BUSINESS_SETTINGS, PDF_THEME
from .utils import IST, format_inr, format_date_dmy

# ----------------------------------------------------------------------
# THEME & COLORS (From Config)
# ----------------------------------------------------------------------
HEADER_BG = colors.HexColor(PDF_THEME.get("HEADER_BG", "#EEEEEE"))
GRID_LINE = colors.HexColor(PDF_THEME.get("GRID_LINE", "#777777"))
TOTAL_BG = colors.HexColor(PDF_THEME.get("TOTAL_BG", "#EEEEEE"))
TEXT_COLOR = colors.HexColor(PDF_THEME.get("TEXT_COLOR", "#000000"))
SUB_TEXT = colors.HexColor(PDF_THEME.get("GREY_TEXT", "#333333"))

# Backward compatibility theme aliases
NAVY = colors.HexColor(PDF_THEME.get("NAVY", "#1F3A5F"))
GREY_TEXT = colors.HexColor(PDF_THEME.get("GREY_TEXT", "#555555"))
ZEBRA = colors.HexColor(PDF_THEME.get("ZEBRA", "#FFFFFF"))
LINE = colors.HexColor(PDF_THEME.get("LINE", "#777777"))
BORDER_LIGHT = colors.HexColor(PDF_THEME.get("BORDER_LIGHT", "#EEEEEE"))
BOX_BG = colors.HexColor(PDF_THEME.get("BOX_BG", "#FFFFFF"))

# ----------------------------------------------------------------------
# FONTS: bundled font first, then Windows, then Linux system fonts
# ----------------------------------------------------------------------
_HERE = os.path.dirname(os.path.abspath(__file__))
_FONT_CANDIDATES = [
    # Bundled fonts directory (Regular, Bold, subfontIndex)
    (os.path.join(_HERE, "fonts", "NotoSans-Regular.ttf"),
     os.path.join(_HERE, "fonts", "NotoSans-Bold.ttf"), 0),
    (os.path.join(_HERE, "fonts", "Nirmala.ttf"),
     os.path.join(_HERE, "fonts", "NirmalaB.ttf"), 0),
    # Windows standard Unicode fonts supporting Indic scripts & Rupee symbol
    (r"C:\Windows\Fonts\Nirmala.ttc", r"C:\Windows\Fonts\NirmalaB.ttc", 0),
    (r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\arialbd.ttf", 0),
    # Linux standard fonts
    ("/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
     "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf", 0),
    ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
     "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 0),
]


def _register_fonts():
    for reg, bold, idx in _FONT_CANDIDATES:
        if os.path.exists(reg) and os.path.exists(bold):
            try:
                pdfmetrics.registerFont(TTFont("RptRegular", reg, subfontIndex=idx))
                pdfmetrics.registerFont(TTFont("RptBold", bold, subfontIndex=idx))
                return "RptRegular", "RptBold", "₹"
            except Exception:
                continue
    # Safe fallback if no TTF font is accessible
    return "Helvetica", "Helvetica-Bold", "Rs."


FONT_NORMAL, FONT_BOLD, RUPEE = _register_fonts()

_EMOJI_PATTERN = re.compile(
    "["
    "\U00010000-\U0010ffff"  # supplementary plane (emojis, pictorial symbols)
    "\u2600-\u27bf"          # misc symbols & dingbats
    "\u2300-\u23ff"          # misc technical
    "\u25a0-\u25ff"          # geometric shapes
    "\u2b00-\u2bff"          # misc symbols and arrows
    "\u2190-\u21ff"          # arrows
    "\u200b-\u200d"          # zero width joiner / spaces
    "\ufe00-\ufe0f"          # variation selectors
    "]+",
    flags=re.UNICODE,
)


def strip_emojis(text: Any) -> str:
    """Strips emoji glyphs, symbols, and icon characters that fail to render in standard PDF fonts."""
    if not text:
        return ""
    cleaned = _EMOJI_PATTERN.sub("", str(text))
    return re.sub(r"  +", " ", cleaned).strip()


def esc(text: Any) -> str:
    """Make text safe for ReportLab Paragraph (strips emojis and icons, handles &, <, >, quotes and linebreaks)."""
    if text is None:
        return ""
    s = strip_emojis(text)
    # XML escape
    escaped = escape(s, entities={'"': "&quot;", "'": "&apos;"})
    return escaped.replace("\n", "<br/>")


class NumberedCanvas(canvas.Canvas):
    """Draws dynamic 'Page No: X of Y' on every page aligned with traditional accounting layout."""

    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._saved_page_states: list[dict] = []

    def showPage(self) -> None:
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_page_number(total)
            super().showPage()
        super().save()

    def _draw_page_number(self, total: int) -> None:
        self.saveState()
        self.setFont(FONT_NORMAL, 9)
        self.setFillColor(TEXT_COLOR)
        margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
        margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
        x = A4[0] - margin_r
        if self._pageNumber == 1:
            # Aligned with the 'Name' row in metadata block on page 1
            y = 703
        else:
            # Top right header position on subsequent pages
            y = A4[1] - margin_t - 4
        self.drawRightString(x, y, f"Page No: {self._pageNumber} of {total}")
        self.restoreState()


class PartyNumberedCanvas(canvas.Canvas):
    """Draws dynamic 'Page No: X of Y' at the bottom right corner of every page for party statement reports."""

    def __init__(self, *args: Any, **kwargs: Any):
        super().__init__(*args, **kwargs)
        self._saved_page_states: list[dict] = []

    def showPage(self) -> None:
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:
        total = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_page_number(total)
            super().showPage()
        super().save()

    def _draw_page_number(self, total: int) -> None:
        self.saveState()
        self.setFont(FONT_NORMAL, 8.5)
        self.setFillColor(SUB_TEXT)
        margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
        page_w = getattr(self, "_pagesize", A4)[0]
        x = page_w - margin_r
        y = 20  # bottom right corner of page (dynamically supports portrait & landscape)
        self.drawRightString(x, y, f"Page No: {self._pageNumber} of {total}")
        self.restoreState()


def generate_employee_expense_pdf(report_data: dict, business_info: dict | None = None) -> bytes:
    """
    Generates an A4 portrait PDF report matching traditional accounting ledger layout.
    Business metadata is dynamically loaded from database settings.
    Opening and closing balances are intentionally omitted.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    emp = report_data.get("employee", {}) or {}
    emp_name = (emp.get("name") or "Staff").strip()
    role = (emp.get("role") or "").strip()
    phone = (emp.get("phone") or "").strip()
    address = (emp.get("address") or "").strip()
    from_date = report_data.get("fromDate", "")
    to_date = report_data.get("toDate", "")
    items = report_data.get("items", []) or []
    total_amt = float(report_data.get("totalExpenses", 0.0) or 0.0)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title=f"Employee Expense Report - {emp_name}",
        author=biz_name_str,
    )
    W = A4[0] - (margin_l + margin_r)

    # Style factory helper
    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("BizName", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddr", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhone", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("Title", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("Lbl", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)
    val = S("Val", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)

    th = S("TH", fontName=FONT_BOLD, fontSize=9, leading=12, textColor=TEXT_COLOR)
    th_r = S("THR", fontName=FONT_BOLD, fontSize=9, leading=12, textColor=TEXT_COLOR, alignment=2)
    td = S("TD", fontSize=9, leading=12, textColor=TEXT_COLOR)
    td_r = S("TDR", fontSize=9, leading=12, alignment=2, textColor=TEXT_COLOR)
    tot_l = S("TotL", fontName=FONT_BOLD, fontSize=9.5, leading=13, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotR", fontName=FONT_BOLD, fontSize=9.5, leading=13, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 16))

    story.append(Paragraph("EMPLOYEE EXPENSE REPORT", title_style))
    story.append(Spacer(1, 14))

    # 2. Metadata Block (Left: Name, Phone, Period; Right: Page No space)
    emp_disp = esc(emp_name)
    if role:
        emp_disp += f" [ {esc(role)} ]"

    period_str = f"{esc(from_date)} to {esc(to_date)}" if (from_date and to_date) else (esc(from_date) or esc(to_date) or "All Time")

    meta_data = [
        [Paragraph("Name", lbl), Paragraph(f": {emp_disp}", val), ""],
        [Paragraph("Phone", lbl), Paragraph(f": {esc(phone) or '-'}", val), ""],
        [Paragraph("Period", lbl), Paragraph(f": {period_str}", val), ""],
    ]
    meta_table = Table(meta_data, colWidths=[48, W - 150, 102], hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 14))

    # 3. Main Transaction Table (4 Columns: Date, Category, Notes / Details, Debit (₹))
    col_w = [W * 0.17, W * 0.21, W * 0.44, W * 0.18]

    data = [[
        Paragraph("Date", th),
        Paragraph("Category", th),
        Paragraph("Notes / Details", th),
        Paragraph(f"Debit ({RUPEE})", th_r),
    ]]

    cat_totals: dict[str, list] = {}
    for it in items:
        dt_str = it.get("formattedDate") or it.get("date", "")
        cat = it.get("category") or "Uncategorized"
        notes = it.get("notes") or "-"
        amt = float(it.get("amount") or 0.0)

        c = cat_totals.setdefault(cat, [0, 0.0])
        c[0] += 1
        c[1] += amt

        data.append([
            Paragraph(esc(dt_str), td),
            Paragraph(esc(cat), td),
            Paragraph(esc(notes), td),
            Paragraph(format_inr(amt), td_r),
        ])

    if not items:
        data.append([
            Paragraph("No transactions found for the selected period", S("Empty", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", ""
        ])

    data.append([
        Paragraph("TOTAL EXPENSES:", tot_l), "", "",
        Paragraph(f"{RUPEE} {format_inr(total_amt)}", tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 5),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 5),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (2, last_idx)),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 6),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 6),
    ]
    if not items:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    # 4. Category-wise Total Expenses
    if items:
        cat_flowables = [
            Spacer(1, 18),
            Paragraph("Category-wise Total Expenses", S("CatHead", fontName=FONT_BOLD, fontSize=11, leading=14, textColor=TEXT_COLOR)),
            HRFlowable(width="100%", thickness=0.8, color=GRID_LINE, spaceBefore=4, spaceAfter=8),
        ]
        cat_rows = []
        cat_name_style = S("CN", fontName=FONT_NORMAL, fontSize=9, leading=13, textColor=TEXT_COLOR)
        cat_amt_style = S("CA", fontName=FONT_NORMAL, fontSize=9, leading=13, textColor=TEXT_COLOR)
        for cat, (cnt, amt) in sorted(cat_totals.items(), key=lambda kv: -kv[1][1]):
            cat_rows.append([
                Paragraph(esc(cat), cat_name_style),
                Paragraph(f"- {format_inr(amt)}", cat_amt_style),
            ])
        cat_table = Table(cat_rows, colWidths=[140, 160], hAlign="LEFT")
        cat_table.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ]))
        cat_flowables.append(cat_table)
        story.append(KeepTogether(cat_flowables))

    doc.build(story, canvasmaker=NumberedCanvas)
    return buffer.getvalue()


def generate_expenses_report_pdf(
    report_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """
    Generates an official A4 portrait PDF for the General Expenses Report
    (All Staff Members / General Expenses) matching traditional professional
    accounting report layout.
    Zero icons and zero emojis.
    Includes business letterhead, metadata block (Period, Staff, Category, Total Entries, Amounts),
    a 6-column transaction ledger table (#, Date, Staff / Payee, Expense Category, Remarks / Notes, Amount),
    category-wise summary breakdown, and authorized signatory.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    f_date = (from_date or report_data.get("fromDate") or "").strip()
    t_date = (to_date or report_data.get("toDate") or "").strip()
    staff_filter = (report_data.get("filterStaff") or "").strip()
    cat_filter = (report_data.get("filterCategory") or "").strip()

    items = report_data.get("items", []) or []
    by_cat = report_data.get("byCat", {}) or {}
    total_op = float(report_data.get("total", 0.0) or 0.0)
    advance_tot = float(report_data.get("advanceTotal", 0.0) or 0.0)
    grand_tot = float(report_data.get("grandTotal", 0.0) or (total_op + advance_tot))
    filtered_tot = float(report_data.get("filteredTotal", 0.0) or 0.0)
    count = int(report_data.get("count", len(items)))

    # Determine final display total: if filtered by category or staff, use filtered_tot; otherwise grand_tot (or total_op)
    if cat_filter or staff_filter:
        display_total = filtered_tot if (filtered_tot > 0 or len(items) == 0) else sum(float(i.get("amount") or 0.0) for i in items)
    else:
        display_total = grand_tot if grand_tot > 0 else sum(float(i.get("amount") or 0.0) for i in items)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title="Expenses Report",
        author=biz_name_str,
    )
    W = A4[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("ExpBizName", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("ExpBizAddr", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("ExpBizPhone", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("ExpTitle", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("ExpLbl", fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
    val = S("ExpVal", fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)

    th_c = S("ExpTHC", fontName=FONT_BOLD, fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=1)
    th_l = S("ExpTHL", fontName=FONT_BOLD, fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=0)
    th_r = S("ExpTHR", fontName=FONT_BOLD, fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=2)
    td_c = S("ExpTDC", fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=1)
    td_l = S("ExpTDL", fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=0)
    td_r = S("ExpTDR", fontSize=8.5, leading=11, textColor=TEXT_COLOR, alignment=2)
    tot_l = S("ExpTotL", fontName=FONT_BOLD, fontSize=9, leading=12, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("ExpTotR", fontName=FONT_BOLD, fontSize=9, leading=12, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Business Letterhead (No icons, no emojis)
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 14))

    story.append(Paragraph("EXPENSES REPORT", title_style))
    story.append(Spacer(1, 12))

    # 2. Metadata Block
    staff_display = strip_emojis(staff_filter) if staff_filter else "All Staff Members"
    cat_display = strip_emojis(cat_filter) if cat_filter else "All Categories"
    period_str = f"{f_date} to {t_date}" if (f_date and t_date) else (f_date or t_date or "All Time")

    meta_rows = [
        [
            Paragraph("<b>Period</b>", lbl),
            Paragraph(f": {esc(period_str)}", val),
            Paragraph("Total Entries", lbl),
            Paragraph(f": {count} Records", val),
        ],
        [
            Paragraph("<b>Staff Member</b>", lbl),
            Paragraph(f": {esc(staff_display)}", val),
            Paragraph("Operating Exp", lbl),
            Paragraph(f": {RUPEE} {format_inr(total_op)}", val),
        ],
    ]
    if advance_tot > 0 and not cat_filter:
        meta_rows.append([
            Paragraph("<b>Category</b>", lbl),
            Paragraph(f": {esc(cat_display)}", val),
            Paragraph("Salary Advance", lbl),
            Paragraph(f": {RUPEE} {format_inr(advance_tot)}", val),
        ])
        meta_rows.append([
            "", "",
            Paragraph("<b>Grand Total</b>", lbl),
            Paragraph(f": <b>{RUPEE} {format_inr(display_total)}</b>", val),
        ])
    else:
        meta_rows.append([
            Paragraph("<b>Category</b>", lbl),
            Paragraph(f": {esc(cat_display)}", val),
            Paragraph("<b>Total Amount</b>", lbl),
            Paragraph(f": <b>{RUPEE} {format_inr(display_total)}</b>", val),
        ])

    meta_col_w = [75, 192, 100, 168]
    meta_table = Table(meta_rows, colWidths=meta_col_w, hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 12))

    # 3. Main Transaction Table (6 columns: Sr, Date, Staff, Category, Remarks/Notes, Amount)
    col_w = [26, 64, 110, 110, 145, 80]

    data = [[
        Paragraph("#", th_c),
        Paragraph("Date", th_c),
        Paragraph("Staff Member / Payee", th_l),
        Paragraph("Expense Category", th_l),
        Paragraph("Remarks / Notes", th_l),
        Paragraph(f"Amount ({RUPEE})", th_r),
    ]]

    table_row_styles = []
    cat_summary_map: dict[str, list] = {}

    for idx, it in enumerate(items, start=1):
        dt_str = it.get("formattedDate") or format_date_dmy(it.get("date", ""))
        staff_name = strip_emojis(it.get("name") or "-")
        cat_name = strip_emojis(it.get("category") or "Uncategorized")
        notes_str = strip_emojis(it.get("notes") or "-")
        amt = float(it.get("amount") or 0.0)
        is_adv = bool(it.get("isAdvance") or "advance" in cat_name.lower() or "udhaar" in cat_name.lower())

        c = cat_summary_map.setdefault(cat_name, [0, 0.0])
        c[0] += 1
        c[1] += amt

        if is_adv:
            table_row_styles.append(("BACKGROUND", (0, idx), (-1, idx), colors.HexColor("#FEF3C7")))

        data.append([
            Paragraph(str(idx), td_c),
            Paragraph(esc(dt_str), td_c),
            Paragraph(esc(staff_name), td_l),
            Paragraph(esc(cat_name), td_l),
            Paragraph(esc(notes_str), td_l),
            Paragraph(format_inr(amt), td_r),
        ])

    if not items:
        data.append([
            Paragraph("No expense records found for the selected period", S("ExpEmpty", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", ""
        ])

    data.append([
        Paragraph("TOTAL EXPENSES:", tot_l), "", "", "", "",
        Paragraph(f"{RUPEE} {format_inr(display_total)}", tot_r),
    ])

    last_idx = len(data) - 1
    t_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (4, last_idx)),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 5),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 5),
    ]
    t_styles.extend(table_row_styles)
    if not items:
        t_styles.append(("SPAN", (0, 1), (-1, 1)))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(t_styles))
    story.append(main_table)

    # 4. Category-wise Summary Breakdown
    summary_dict = by_cat if by_cat else {k: v[1] for k, v in cat_summary_map.items()}
    if summary_dict and items:
        cat_flowables = [
            Spacer(1, 14),
            Paragraph("Category-wise Total Expenses", S("CatHead", fontName=FONT_BOLD, fontSize=10.5, leading=14, textColor=TEXT_COLOR)),
            HRFlowable(width="100%", thickness=0.8, color=GRID_LINE, spaceBefore=3, spaceAfter=6),
        ]
        cat_table_data = [
            [
                Paragraph("<b>Expense Category</b>", th_l),
                Paragraph("<b>Entries</b>", th_c),
                Paragraph(f"<b>Total ({RUPEE})</b>", th_r),
            ]
        ]
        sorted_cats = sorted(summary_dict.items(), key=lambda kv: -float(kv[1]))
        for cname, camt in sorted_cats:
            entry_count = cat_summary_map.get(cname, [0, 0.0])[0]
            cnt_str = f"{entry_count} entries" if entry_count > 0 else "-"
            cat_table_data.append([
                Paragraph(esc(strip_emojis(cname)), td_l),
                Paragraph(cnt_str, td_c),
                Paragraph(format_inr(float(camt)), td_r),
            ])

        cat_table = Table(cat_table_data, colWidths=[240, 110, 185], hAlign="LEFT")
        cat_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
            ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ]))
        cat_flowables.append(cat_table)
        story.append(KeepTogether(cat_flowables))

    # 5. Signatory Footer
    story.append(Spacer(1, 14))
    sign_data = [
        [
            Paragraph("<i>* Computer generated expenses report.</i>", S("FootNote", fontSize=7.5, textColor=SUB_TEXT)),
            Paragraph("<b>Authorized Signatory</b>", S("SignP", fontName=FONT_BOLD, fontSize=8.5, alignment=2))
        ]
    ]
    sign_table = Table(sign_data, colWidths=[W * 0.6, W * 0.4])
    sign_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(sign_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_party_statement_pdf(
    statement_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """
    Generates an A4 portrait PDF for the Party Statement / Ledger matching the
    traditional professional accounting report layout.
    Includes full opening balance, transaction debit/credit/running balance,
    and a clear end-of-table calculation summary for opening, debit, credit,
    and final closing due balance.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    party = statement_data.get("party", {}) or {}
    p_name = (party.get("name") or "Party").strip()
    phone = (party.get("phone") or "").strip()
    address = (party.get("address") or "").strip()

    opening = float(statement_data.get("opening", 0.0) or 0.0)
    pending = float(statement_data.get("pending", 0.0) or 0.0)
    totals = statement_data.get("t", {}) or {}
    total_mton = float(totals.get("mton", 0.0) or 0.0)
    total_debit = float(totals.get("debit", 0.0) or 0.0)
    total_credit = float(totals.get("credit", 0.0) or 0.0)
    rows = statement_data.get("rows", []) or []

    f_date_str = from_date or statement_data.get("fromDate") or statement_data.get("from") or ""
    t_date_str = to_date or statement_data.get("toDate") or statement_data.get("to") or ""

    def _fmt_dt(s: str) -> str:
        if not s:
            return ""
        return format_date_dmy(s)

    f_date_display = _fmt_dt(f_date_str)
    t_date_display = _fmt_dt(t_date_str)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    pagesize = landscape(A4)
    doc = SimpleDocTemplate(
        buffer,
        pagesize=pagesize,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title=f"Party Statement - {p_name}",
        author=biz_name_str,
    )
    W = pagesize[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("BizNameP", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddrP", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhoneP", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("TitleP", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("LblP", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)
    val = S("ValP", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)

    # Clean centered headers, left-aligned date/details, centered pass, right-aligned numbers
    th_c = S("THPC", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=1, textColor=TEXT_COLOR)
    td_l = S("TDPL", fontSize=8.5, leading=11, alignment=0, textColor=TEXT_COLOR)
    td_c = S("TDPC", fontSize=8.5, leading=11, alignment=1, textColor=TEXT_COLOR)
    td_r = S("TDPR", fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)
    tot_label = S("TotLabelP", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotRP", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 14))

    story.append(Paragraph("PARTY STATEMENT / LEDGER", title_style))
    story.append(Spacer(1, 12))

    # 2. Metadata Block (Party details on left, Opening Balance at top-right)
    if f_date_display and t_date_display:
        period_str = f"{esc(f_date_display)} to {esc(t_date_display)}"
    elif f_date_display:
        period_str = f"From {esc(f_date_display)}"
    elif t_date_display:
        period_str = f"Up to {esc(t_date_display)}"
    else:
        period_str = "All Time"

    open_amt_str = f"{RUPEE} {format_inr(opening)}"
    open_color = "#B91C1C" if opening > 0 else ("#15803D" if opening < 0 else "#000000")
    sub_txt = f"Before {esc(f_date_display)}" if f_date_display else "Opening Balance"

    open_box_p = Paragraph(
        f"<font size=8 color='#555555'><b>OPENING BALANCE</b></font><br/>"
        f"<font size=13 color='{open_color}'><b>{open_amt_str}</b></font><br/>"
        f"<font size=7.5 color='#777777'>{sub_txt}</font>",
        S("OpenBoxP", fontName=FONT_BOLD, leading=15, alignment=2)
    )

    meta_data = [
        [Paragraph("Party", lbl), Paragraph(f": {esc(p_name)}", val), open_box_p],
        [Paragraph("Phone", lbl), Paragraph(f": {esc(phone) or '-'}", val), ""],
        [Paragraph("Address", lbl), Paragraph(f": {esc(address) or '-'}", val), ""],
        [Paragraph("Period", lbl), Paragraph(f": {period_str}", val), ""],
    ]
    meta_table = Table(meta_data, colWidths=[60, W - 240, 180], hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("SPAN", (2, 0), (2, 3)),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 12))

    # 3. Main Transaction Table (8 columns in A4 landscape - Spacious fit with zero text wrapping)
    # W ~ 781.89 pt: Date(65), Details(rest ~ 216), Royalty No(75), Royalty Ton(70), MTon(65), Debit(95), Credit(95), Balance(100)
    col_w = [65, W - (65 + 75 + 70 + 65 + 95 + 95 + 100), 75, 70, 65, 95, 95, 100]

    data = [[
        Paragraph("Date", th_c),
        Paragraph("Details / Vehicle", th_c),
        Paragraph("Royalty No", th_c),
        Paragraph("Royalty Ton", th_c),
        Paragraph("MTon", th_c),
        Paragraph(f"Debit ({RUPEE})", th_c),
        Paragraph(f"Credit ({RUPEE})", th_c),
        Paragraph(f"Balance ({RUPEE})", th_c),
    ]]

    for r in rows:
        raw_dt = r.get("date", "")
        dt_display = r.get("formattedDate") or format_date_dmy(raw_dt)

        kind = r.get("kind", "")
        details_txt = r.get("details", "")
        if kind == "payments":
            if details_txt:
                details_txt = details_txt if details_txt.startswith("Payment:") else f"Payment: {details_txt}"
            else:
                details_txt = "Payment Received"

        pass_txt = r.get("pass", "") or "-"
        rton = float(r.get("rton", 0.0) or 0.0)
        rton_str = f"{rton:.2f}" if rton > 0 else "-"
        mton = float(r.get("mton", 0.0) or 0.0)
        mton_str = f"{mton:.2f}" if mton > 0 else "-"
        debit = float(r.get("debit", 0.0) or 0.0)
        debit_str = format_inr(debit) if debit > 0 else "-"
        credit = float(r.get("credit", 0.0) or 0.0)
        credit_str = format_inr(credit) if credit > 0 else "-"
        bal = float(r.get("balance", 0.0) or 0.0)
        bal_str = format_inr(bal)

        data.append([
            Paragraph(esc(dt_display), td_l),
            Paragraph(esc(details_txt), td_l),
            Paragraph(esc(pass_txt), td_c),
            Paragraph(rton_str, td_r),
            Paragraph(mton_str, td_r),
            Paragraph(debit_str, td_r),
            Paragraph(credit_str, td_r),
            Paragraph(bal_str, td_r),
        ])

    if not rows:
        data.append([
            Paragraph("No transactions found for the selected period", S("Empty", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", "", "", ""
        ])

    total_rton = float(totals.get("rton", 0.0) or 0.0)
    total_mton = float(totals.get("mton", 0.0) or 0.0)
    rton_tot_str = f"{total_rton:.2f} T" if total_rton > 0 else "-"
    mton_tot_str = f"{total_mton:.2f} T" if total_mton > 0 else "-"

    data.append([
        Paragraph("TOTAL BILLING:", tot_label),
        "", "",
        Paragraph(rton_tot_str, tot_r),
        Paragraph(mton_tot_str, tot_r),
        Paragraph(format_inr(total_debit), tot_r),
        Paragraph(format_inr(total_credit), tot_r),
        Paragraph(format_inr(pending), tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 5),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 4.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 4.5),
        ("ALIGN", (0, 1), (1, last_idx - 1), "LEFT"),
        ("ALIGN", (2, 1), (2, last_idx - 1), "CENTER"),
        ("ALIGN", (3, 1), (7, last_idx - 1), "RIGHT"),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (2, last_idx)),
        ("ALIGN", (0, last_idx), (2, last_idx), "RIGHT"),
        ("ALIGN", (3, last_idx), (7, last_idx), "RIGHT"),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 6),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 6),
    ]
    if not rows:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_employee_statement_pdf(
    statement_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """
    Generates an A4 portrait PDF for the Employee Party Ledger report matching
    the traditional professional accounting layout of the Parties report.
    Includes Opening Balance card at top-right, single-line formatted transactions
    (Date, Details/Particulars, Type, Credit, Debit, Running Balance), and a summary totals row.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    emp = statement_data.get("employee", {}) or {}
    emp_name = (emp.get("name") or "Employee").strip()
    role = (emp.get("role") or "").strip()
    phone = (emp.get("phone") or "").strip()
    address = (emp.get("address") or "").strip()

    opening = float(statement_data.get("opening", 0.0) or 0.0)
    pending = float(statement_data.get("pending", 0.0) or 0.0)
    earned = float(statement_data.get("earned", 0.0) or 0.0)
    total_debit = float(statement_data.get("totalDebit", 0.0) or (
        float(statement_data.get("paid", 0.0) or 0.0) +
        float(statement_data.get("advance", 0.0) or 0.0) +
        float(statement_data.get("expenses", 0.0) or 0.0)
    ))
    items = statement_data.get("items", []) or []

    f_date_str = from_date or statement_data.get("fromDate") or statement_data.get("from") or ""
    t_date_str = to_date or statement_data.get("toDate") or statement_data.get("to") or ""

    def _fmt_dt(s: str) -> str:
        if not s:
            return ""
        return format_date_dmy(s)

    f_date_display = _fmt_dt(f_date_str)
    t_date_display = _fmt_dt(t_date_str)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title=f"Employee Statement - {emp_name}",
        author=biz_name_str,
    )
    W = A4[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("EmpBizNameP", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("EmpBizAddrP", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("EmpBizPhoneP", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("EmpTitleP", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("EmpLblP", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)
    val = S("EmpValP", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)

    th = S("EmpTHP", fontName=FONT_BOLD, fontSize=8, leading=10, textColor=TEXT_COLOR)
    th_r = S("EmpTHRP", fontName=FONT_BOLD, fontSize=8, leading=10, textColor=TEXT_COLOR, alignment=2)
    td = S("EmpTDP", fontSize=8, leading=10.5, textColor=TEXT_COLOR)
    td_r = S("EmpTDRP", fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_l = S("EmpTotLP", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=0, textColor=TEXT_COLOR)
    tot_r = S("EmpTotRP", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 14))

    story.append(Paragraph("EMPLOYEE STATEMENT / PARTY LEDGER", title_style))
    story.append(Spacer(1, 12))

    # 2. Metadata Block (Employee details on left, Opening Balance at top-right)
    if f_date_display and t_date_display:
        period_str = f"{esc(f_date_display)} to {esc(t_date_display)}"
    elif f_date_display:
        period_str = f"From {esc(f_date_display)}"
    elif t_date_display:
        period_str = f"Up to {esc(t_date_display)}"
    else:
        period_str = "-"

    emp_display = esc(emp_name)
    if role:
        emp_display += f" [{esc(role)}]"

    open_amt_str = f"{RUPEE} {format_inr(opening)}"
    open_color = "#B91C1C" if opening > 0 else ("#15803D" if opening < 0 else "#000000")
    sub_txt = f"Before {esc(f_date_display)}" if f_date_display else "Opening Balance"

    open_box_p = Paragraph(
        f"<font size=8 color='#555555'><b>OPENING BALANCE</b></font><br/>"
        f"<font size=13 color='{open_color}'><b>{open_amt_str}</b></font><br/>"
        f"<font size=7.5 color='#777777'>{sub_txt}</font>",
        S("EmpOpenBoxP", fontName=FONT_BOLD, leading=15, alignment=2)
    )

    meta_data = [
        [Paragraph("Employee", lbl), Paragraph(f": {emp_display}", val), open_box_p],
        [Paragraph("Phone", lbl), Paragraph(f": {esc(phone) or '-'}", val), ""],
        [Paragraph("Address", lbl), Paragraph(f": {esc(address) or '-'}", val), ""],
        [Paragraph("Period", lbl), Paragraph(f": {period_str}", val), ""],
    ]
    meta_table = Table(meta_data, colWidths=[52, W - 212, 160], hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("SPAN", (2, 0), (2, 3)),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 12))

    # 3. Main Transaction Table (6 columns)
    # W = 535: Date(48), Details(205), Type(58), Credit(72), Debit(72), Balance(80)
    col_w = [48, 205, 58, 72, 72, 80]

    data = [[
        Paragraph("Date", th),
        Paragraph("Details / Particulars", th),
        Paragraph("Type", th),
        Paragraph(f"Credit ({RUPEE})", th_r),
        Paragraph(f"Debit ({RUPEE})", th_r),
        Paragraph(f"Balance ({RUPEE})", th_r),
    ]]

    running_bal = opening
    for i in items:
        raw_dt = i.get("date", "")
        dt_display = i.get("formattedDate") or format_date_dmy(raw_dt)

        t_type = i.get("type", "")
        is_earned = (t_type == "earned")
        amt = float(i.get("amount", 0.0) or 0.0)
        notes = (i.get("notes") or "").strip()
        cat = (i.get("category") or "").strip()

        if is_earned:
            running_bal += amt
            credit_str = format_inr(amt)
            debit_str = "-"
            type_label = "Salary"
            details_str = f"Salary Earned: {notes}" if notes else "Salary Earned"
        elif t_type == "paid":
            running_bal -= amt
            credit_str = "-"
            debit_str = format_inr(amt)
            type_label = "Payment"
            details_str = f"Salary Paid: {notes}" if notes else "Salary Paid"
        elif t_type == "advance":
            running_bal -= amt
            credit_str = "-"
            debit_str = format_inr(amt)
            type_label = "Advance"
            details_str = f"Cash Advance: {notes}" if notes else "Advance / Udhaar"
        else:
            running_bal -= amt
            credit_str = "-"
            debit_str = format_inr(amt)
            type_label = "Expense"
            details_str = f"{cat}: {notes}" if notes else (cat or "Staff Expense")

        bal_str = format_inr(running_bal)

        data.append([
            Paragraph(esc(dt_display), td),
            Paragraph(esc(details_str), td),
            Paragraph(esc(type_label), td),
            Paragraph(credit_str, td_r),
            Paragraph(debit_str, td_r),
            Paragraph(bal_str, td_r),
        ])

    if not items:
        data.append([
            Paragraph("No transactions found for the selected period", S("EmpEmpty", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", ""
        ])

    data.append([
        Paragraph("TOTAL:", tot_l),
        "", "",
        Paragraph(format_inr(earned), tot_r),
        Paragraph(format_inr(total_debit), tot_r),
        Paragraph(format_inr(pending), tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 2.5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2.5),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 4),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 4),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (2, last_idx)),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 5),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 5),
    ]
    if not items:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_vehicle_statement_pdf(
    statement_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """
    Generates an A4 portrait PDF for the Vehicle Statement / Ledger matching the
    traditional professional accounting report layout of the Party Statement.
    Includes Opening Balance card at top-right, 8-column single-line formatted transactions
    (Date, Details/Party, Royalty Pass, Royalty Ton, MTon, Debit, Credit, Running Balance),
    and a clear end-of-table calculation summary for totals and final pending due balance.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    v_no = (statement_data.get("vehicle") or "Vehicle").strip().upper()
    opening = float(statement_data.get("opening", 0.0) or 0.0)
    pending = float(statement_data.get("pending", 0.0) or 0.0)
    totals = statement_data.get("t", {}) or {}
    total_rton = float(totals.get("rton", 0.0) or statement_data.get("totalRoyaltyTon", 0.0) or 0.0)
    total_mton = float(totals.get("mton", 0.0) or statement_data.get("totalNetTon", 0.0) or 0.0)
    total_debit = float(totals.get("debit", 0.0) or statement_data.get("totalBilling", 0.0) or 0.0)
    total_credit = float(totals.get("credit", 0.0) or statement_data.get("totalPaid", 0.0) or 0.0)
    rows = statement_data.get("rows", []) or statement_data.get("loads", []) or []

    f_date_str = from_date or statement_data.get("fromDate") or statement_data.get("from") or ""
    t_date_str = to_date or statement_data.get("toDate") or statement_data.get("to") or ""

    def _fmt_dt(s: str) -> str:
        if not s:
            return ""
        return format_date_dmy(s)

    f_date_display = _fmt_dt(f_date_str)
    t_date_display = _fmt_dt(t_date_str)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    pagesize = landscape(A4)
    doc = SimpleDocTemplate(
        buffer,
        pagesize=pagesize,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title=f"Vehicle Statement - {v_no}",
        author=biz_name_str,
    )
    W = pagesize[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("BizNameV", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddrV", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhoneV", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("TitleV", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("LblV", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)
    val = S("ValV", fontName=FONT_NORMAL, fontSize=9.5, leading=13, textColor=TEXT_COLOR)

    # Clean centered headers, left-aligned date/details, centered pass, right-aligned numbers
    th_c = S("THVC", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=1, textColor=TEXT_COLOR)
    td_l = S("TDVL", fontSize=8.5, leading=11, alignment=0, textColor=TEXT_COLOR)
    td_c = S("TDVC", fontSize=8.5, leading=11, alignment=1, textColor=TEXT_COLOR)
    td_r = S("TDVR", fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)
    tot_label = S("TotLabelV", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotRV", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 14))

    story.append(Paragraph("VEHICLE STATEMENT / LEDGER", title_style))
    story.append(Spacer(1, 12))

    # 2. Metadata Block (Vehicle on left, Opening Balance at top-right)
    if f_date_display and t_date_display:
        period_str = f"{esc(f_date_display)} to {esc(t_date_display)}"
    elif f_date_display:
        period_str = f"From {esc(f_date_display)}"
    elif t_date_display:
        period_str = f"Up to {esc(t_date_display)}"
    else:
        period_str = "All Time"

    open_amt_str = f"{RUPEE} {format_inr(opening)}"
    open_color = "#B91C1C" if opening > 0 else ("#15803D" if opening < 0 else "#000000")
    sub_txt = f"Before {esc(f_date_display)}" if f_date_display else "Opening Balance"

    open_box_p = Paragraph(
        f"<font size=8 color='#555555'><b>OPENING BALANCE</b></font><br/>"
        f"<font size=13 color='{open_color}'><b>{open_amt_str}</b></font><br/>"
        f"<font size=7.5 color='#777777'>{sub_txt}</font>",
        S("OpenBoxV", fontName=FONT_BOLD, leading=15, alignment=2)
    )

    meta_data = [
        [Paragraph("Vehicle", lbl), Paragraph(f": {esc(v_no)}", val), open_box_p],
        [Paragraph("Period", lbl), Paragraph(f": {period_str}", val), ""],
        [Paragraph("Trips", lbl), Paragraph(f": {len(rows)} Trips", val), ""],
    ]
    meta_table = Table(meta_data, colWidths=[60, W - 240, 180], hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("SPAN", (2, 0), (2, 2)),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 12))

    # 3. Main Transaction Table (8 columns in A4 landscape - Spacious fit with zero text wrapping)
    # W ~ 781.89 pt: Date(65), Details(rest ~ 216), Royalty No(75), Royalty Ton(70), MTon(65), Debit(95), Credit(95), Balance(100)
    col_w = [65, W - (65 + 75 + 70 + 65 + 95 + 95 + 100), 75, 70, 65, 95, 95, 100]

    data = [[
        Paragraph("Date", th_c),
        Paragraph("Details / Party", th_c),
        Paragraph("Royalty No", th_c),
        Paragraph("Royalty Ton", th_c),
        Paragraph("MTon", th_c),
        Paragraph(f"Debit ({RUPEE})", th_c),
        Paragraph(f"Credit ({RUPEE})", th_c),
        Paragraph(f"Balance ({RUPEE})", th_c),
    ]]

    for r in rows:
        raw_dt = r.get("date", "")
        dt_display = r.get("formattedDate") or format_date_dmy(raw_dt)
        veh_fallback = (r.get("vehicleNo") or r.get("vehicle") or report_data.get("vehicle") or "").strip()
        raw_det = (r.get("details") or "").strip()
        raw_pname = (r.get("partyName") or "").strip()
        if raw_det == "-":
            raw_det = ""
        if raw_pname == "-":
            raw_pname = ""
        details_txt = raw_det or raw_pname or veh_fallback or "-"

        pass_txt = r.get("pass", "") or r.get("royaltyPassNo", "") or "-"
        rton = float(r.get("rton", 0.0) or r.get("royaltyTon", 0.0) or 0.0)
        rton_str = f"{rton:.2f}" if rton > 0 else "-"
        mton = float(r.get("mton", 0.0) or r.get("netTon", 0.0) or 0.0)
        mton_str = f"{mton:.2f}" if mton > 0 else "-"
        debit = float(r.get("debit", 0.0) or r.get("amount", 0.0) or 0.0)
        debit_str = format_inr(debit) if debit > 0 else "-"
        credit = float(r.get("credit", 0.0) or r.get("paidAmount", 0.0) or 0.0)
        credit_str = format_inr(credit) if credit > 0 else "-"
        bal = float(r.get("balance", 0.0) or 0.0)
        bal_str = format_inr(bal)

        data.append([
            Paragraph(esc(dt_display), td_l),
            Paragraph(esc(details_txt), td_l),
            Paragraph(esc(pass_txt), td_c),
            Paragraph(rton_str, td_r),
            Paragraph(mton_str, td_r),
            Paragraph(debit_str, td_r),
            Paragraph(credit_str, td_r),
            Paragraph(bal_str, td_r),
        ])

    if not rows:
        data.append([
            Paragraph("No transactions found for the selected period", S("EmptyV", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", "", "", ""
        ])

    rton_tot_str = f"{total_rton:.2f} T" if total_rton > 0 else "-"
    mton_tot_str = f"{total_mton:.2f} T" if total_mton > 0 else "-"

    data.append([
        Paragraph("TOTAL BILLING:", tot_label),
        "", "",
        Paragraph(rton_tot_str, tot_r),
        Paragraph(mton_tot_str, tot_r),
        Paragraph(format_inr(total_debit), tot_r),
        Paragraph(format_inr(total_credit), tot_r),
        Paragraph(format_inr(pending), tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 5),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 4.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 4.5),
        ("ALIGN", (0, 1), (1, last_idx - 1), "LEFT"),
        ("ALIGN", (2, 1), (2, last_idx - 1), "CENTER"),
        ("ALIGN", (3, 1), (7, last_idx - 1), "RIGHT"),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (2, last_idx)),
        ("ALIGN", (0, last_idx), (2, last_idx), "RIGHT"),
        ("ALIGN", (3, last_idx), (7, last_idx), "RIGHT"),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 6),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 6),
    ]
    if not rows:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_daywise_pdf(
    daywise_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """
    Generates an A4 landscape PDF for the Daily Daybook (Rozmel) matching the
    traditional professional accounting report layout.
    Includes business letterhead, date period, top KPI summary cards (Cash, UPI,
    Expenses, Net Cash in Hand, Grand Total Billing, Credit/Due), an 11-column table
    with all truck loads and expenses/salary advances, and footer totals.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()

    grand = float(daywise_data.get("grand", 0.0) or 0.0)
    cash = float(daywise_data.get("cash", 0.0) or 0.0)
    online = float(daywise_data.get("online", 0.0) or 0.0)
    expense = float(daywise_data.get("expense", 0.0) or 0.0)
    advance = float(daywise_data.get("advance", 0.0) or 0.0)
    debit = float(daywise_data.get("debit", 0.0) or 0.0)
    net = float(daywise_data.get("net", 0.0) or (cash - expense))
    rows = daywise_data.get("rows", []) or []

    f_date_str = from_date or ""
    t_date_str = to_date or ""

    def _fmt_dt(s: str) -> str:
        if not s:
            return ""
        return format_date_dmy(s)

    f_date_display = _fmt_dt(f_date_str)
    t_date_display = _fmt_dt(t_date_str)

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    pagesize = landscape(A4)
    doc = SimpleDocTemplate(
        buffer,
        pagesize=pagesize,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title=f"Daily Daybook - {f_date_display} to {t_date_display}",
        author=biz_name_str,
    )
    W = pagesize[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=8.5, leading=11, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("BizNameD", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddrD", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhoneD", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("TitleD", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    kpi_title = S("KPITitleD", fontName=FONT_BOLD, fontSize=7.5, leading=10, alignment=1, textColor=SUB_TEXT)
    kpi_val = S("KPIValD", fontName=FONT_BOLD, fontSize=9.5, leading=12, alignment=1, textColor=TEXT_COLOR)
    kpi_sub = S("KPISubD", fontName=FONT_NORMAL, fontSize=6.5, leading=8, alignment=1, textColor=SUB_TEXT)

    th_c = S("THDC", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_l = S("TDDL", fontSize=8, leading=10.5, alignment=0, textColor=TEXT_COLOR)
    td_c = S("TDDC", fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_r = S("TDDR", fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_label = S("TotLabelD", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotRD", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 10))

    story.append(Paragraph("DAILY DAYBOOK / ROZMEL", title_style))
    story.append(Spacer(1, 8))

    # 2. Metadata Line
    if f_date_display and t_date_display:
        period_str = f"{esc(f_date_display)} to {esc(t_date_display)}"
    elif f_date_display:
        period_str = f"From {esc(f_date_display)}"
    elif t_date_display:
        period_str = f"Up to {esc(t_date_display)}"
    else:
        period_str = "-"

    meta_table_data = [
        [
            Paragraph(f"<b>Period:</b> {period_str}", S("MetaLeft", fontSize=8.5, leading=11)),
            Paragraph(f"<b>Total Entries:</b> {len(rows)} Records", S("MetaRight", fontSize=8.5, leading=11, alignment=2))
        ]
    ]
    meta_table = Table(meta_table_data, colWidths=[W * 0.5, W * 0.5])
    meta_table.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 6))

    # 3. Top KPI Summary Grid (6 cards)
    net_profit = round(grand - expense, 2)
    kpi_col_w = [W / 6.0] * 6
    cash_val_p = Paragraph(f"<font color='#15803D'><b>{RUPEE} {format_inr(cash)}</b></font>", kpi_val)
    online_val_p = Paragraph(f"<font color='#1D4ED8'><b>{RUPEE} {format_inr(online)}</b></font>", kpi_val)
    exp_val_p = Paragraph(f"<font color='#B91C1C'><b>{RUPEE} {format_inr(expense)}</b></font>", kpi_val)
    grand_val_p = Paragraph(f"<b>{RUPEE} {format_inr(grand)}</b>", kpi_val)
    np_color = '#15803D' if net_profit >= 0 else '#B91C1C'
    net_profit_kpi_p = Paragraph(f"<font color='{np_color}'><b>{RUPEE} {format_inr(net_profit)}</b></font>", kpi_val)
    deb_color = '#B91C1C' if debit > 0 else '#555555'
    deb_val_p = Paragraph(f"<font color='{deb_color}'><b>{RUPEE} {format_inr(debit)}</b></font>", kpi_val)

    exp_cell = [
        Paragraph("TOTAL EXPENSES", kpi_title),
        exp_val_p,
    ]
    if advance > 0:
        exp_cell.append(Paragraph(f"(Incl. {RUPEE} {format_inr(advance)} Udhaar)", kpi_sub))

    kpi_data = [
        [
            Paragraph("TOTAL CASH IN", kpi_title),
            Paragraph("TOTAL UPI / ONLINE", kpi_title),
            exp_cell[0],
            Paragraph("GRAND TOTAL BILLING", kpi_title),
            Paragraph("FINAL NET PROFIT", kpi_title),
            Paragraph("TOTAL CREDIT / UDHAAR", kpi_title),
        ],
        [
            cash_val_p,
            online_val_p,
            exp_cell[1],
            grand_val_p,
            net_profit_kpi_p,
            deb_val_p,
        ]
    ]

    kpi_table = Table(kpi_data, colWidths=kpi_col_w)
    kpi_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F9FAFB")),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E7EB")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
        ("TOPPADDING", (0, 1), (-1, 1), 2),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 4),
    ]))
    story.append(kpi_table)
    story.append(Spacer(1, 10))

    # 4. Main Entries Table (11 columns in A4 landscape - Total width ~781 pt)
    # col widths: # (26), Date (64), Veh/Cat (110), Pass (55), Net T (50), Roy T (55), Dist (68), Party (125), Amt (76), Cash (76), UPI (76)
    col_w = [26, 64, 110, 55, 50, 55, 68, 125, 76, 76, 76]

    data = [[
        Paragraph("#", th_c),
        Paragraph("Date", th_c),
        Paragraph("Vehicle / Particulars", th_c),
        Paragraph("Royalty No", th_c),
        Paragraph("Net Wt (T)", th_c),
        Paragraph("Royalty Ton", th_c),
        Paragraph("Notes / Remarks", th_c),
        Paragraph("Party Name", th_c),
        Paragraph(f"Amount ({RUPEE})", th_c),
        Paragraph(f"Cash ({RUPEE})", th_c),
        Paragraph(f"UPI / Online ({RUPEE})", th_c),
    ]]

    tot_mton = 0.0
    tot_rton = 0.0
    table_row_styles = []

    for idx, r in enumerate(rows, start=1):
        raw_dt = r.get("date", "")
        dt_display = r.get("formattedDate") or format_date_dmy(raw_dt)
        is_exp = bool(r.get("exp"))
        is_adv = bool(r.get("adv"))

        veh_str = (r.get("vehicle") or "").strip()
        clean_v = strip_emojis(veh_str)
        if is_adv:
            veh_display = "Salary Advance (Udhaar)" if ("salary" in clean_v.lower() or "advance" in clean_v.lower() or "udhaar" in clean_v.lower()) else (clean_v or "Salary Advance (Udhaar)")
        elif is_exp:
            veh_display = clean_v or "Expense"
        else:
            veh_display = clean_v

        is_site = bool(r.get("isSite"))
        site_name = (r.get("siteName") or "").strip()
        if is_site and not is_exp and not is_adv:
            clean_s = strip_emojis(site_name)
            if clean_s:
                veh_p = Paragraph(f"{esc(clean_v)}<br/><font size=6.5 color='#0F766E'>[Site: {esc(clean_s)}]</font>", td_l)
            else:
                veh_p = Paragraph(f"{esc(clean_v)}<br/><font size=6.5 color='#0F766E'>[Site Entry]</font>", td_l)
        else:
            veh_p = Paragraph(esc(veh_display), td_l)

        pass_txt = (r.get("pass") or "").strip() or "-"
        mton = float(r.get("mton", 0.0) or 0.0)
        rton = float(r.get("rton", 0.0) or 0.0)
        tot_mton += mton
        tot_rton += rton

        mton_str = f"{mton:.2f} T" if mton > 0 else "-"
        rton_str = f"{rton:.2f} T" if rton > 0 else "-"

        notes_val = (r.get("notes") or r.get("remarks") or "").strip()
        if not notes_val and r.get("paidTogether"):
            notes_val = "Combined Paid (2+ trucks)"
        notes_clean = strip_emojis(notes_val) or "-"
        party_name = (r.get("party") or "").strip() or "-"

        amount = float(r.get("amount", 0.0) or 0.0)
        cash_row = float(r.get("cash", 0.0) or 0.0)
        online_row = float(r.get("online", 0.0) or 0.0)

        if is_exp or is_adv:
            amt_str = f"-{format_inr(amount)}"
            amt_p = Paragraph(f"<font color='#B91C1C'><b>{amt_str}</b></font>", td_r)
            bg_color = colors.HexColor("#FEF3C7") if is_adv else colors.HexColor("#FEE2E2")
            table_row_styles.append(("BACKGROUND", (0, idx), (-1, idx), bg_color))
        elif is_site and amount == 0:
            amt_p = Paragraph("<font color='#D97706'><i>Pending</i></font>", td_r)
        else:
            amt_str = format_inr(amount)
            amt_p = Paragraph(f"<b>{amt_str}</b>", td_r)

        cash_p = Paragraph(f"<font color='#15803D'>{format_inr(cash_row)}</font>" if cash_row > 0 else "-", td_r)

        upi_acc = (r.get("upiAccount") or "").strip()
        if online_row > 0:
            if upi_acc:
                upi_p = Paragraph(f"<font color='#1D4ED8'>{format_inr(online_row)}</font><br/><font size=6.5 color='#555555'>{esc(upi_acc)}</font>", td_r)
            else:
                upi_p = Paragraph(f"<font color='#1D4ED8'>{format_inr(online_row)}</font>", td_r)
        else:
            upi_p = Paragraph("-", td_r)

        data.append([
            Paragraph(str(idx), td_c),
            Paragraph(esc(dt_display), td_c),
            veh_p,
            Paragraph(esc(pass_txt), td_c),
            Paragraph(mton_str, td_r),
            Paragraph(rton_str, td_r),
            Paragraph(esc(notes_clean), td_l),
            Paragraph(f"<b>{esc(party_name)}</b>" if not is_exp else esc(party_name), td_l),
            amt_p,
            cash_p,
            upi_p,
        ])

    if not rows:
        data.append([
            Paragraph("No records found for the selected period", S("EmptyD", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", "", "", "", "", "", ""
        ])

    tot_mton_str = f"{tot_mton:.2f} T" if tot_mton > 0 else "-"
    tot_rton_str = f"{tot_rton:.2f} T" if tot_rton > 0 else "-"

    data.append([
        Paragraph("TOTAL BILLING:", tot_label),
        "", "", "",
        Paragraph(tot_mton_str, tot_r),
        Paragraph(tot_rton_str, tot_r),
        "", "",
        Paragraph(format_inr(grand), tot_r),
        Paragraph(format_inr(cash), tot_r),
        Paragraph(format_inr(online), tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 2.5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2.5),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (3, last_idx)),
        ("SPAN", (6, last_idx), (7, last_idx)),
        ("ALIGN", (0, last_idx), (3, last_idx), "RIGHT"),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 5),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 5),
    ]
    table_styles.extend(table_row_styles)

    if not rows:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    story.append(Spacer(1, 10))

    # 5. DAILY CASH SETTLEMENT / CLOSING BALANCE Section
    net_profit = round(grand - expense, 2)
    total_cash_summary = round(net_profit - online, 2)

    settle_title_style = S("SettleTitle", fontName=FONT_BOLD, fontSize=9, leading=12, alignment=0, textColor=TEXT_COLOR)
    settle_lbl_bold = S("SettleLblB", fontName=FONT_BOLD, fontSize=8.5, leading=11, textColor=TEXT_COLOR)
    settle_op = S("SettleOp", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=1, textColor=SUB_TEXT)
    settle_op_red = S("SettleOpRed", fontName=FONT_BOLD, fontSize=8.5, alignment=1, textColor=colors.HexColor("#B91C1C"))
    settle_val_bold = S("SettleValB", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=TEXT_COLOR)
    settle_val_red = S("SettleValRed", fontName=FONT_BOLD, fontSize=8.5, leading=11, alignment=2, textColor=colors.HexColor("#B91C1C"))

    np_lbl = S("NPLbl", fontName=FONT_BOLD, fontSize=9.5, leading=13, textColor=colors.HexColor("#15803D"))
    np_op = S("NPOp", fontName=FONT_BOLD, fontSize=9.5, leading=13, alignment=1, textColor=colors.HexColor("#15803D"))
    np_val = S("NPVal", fontName=FONT_BOLD, fontSize=11, leading=14, alignment=2, textColor=colors.HexColor("#15803D") if net_profit >= 0 else colors.HexColor("#B91C1C"))

    settle_col_w = [W - 190, 40, 150]

    billing_lbl_txt = "<b>1. Total Billing</b> <font size=7.5 color='#555555'>(Grand Total Billing)</font>"
    if debit > 0:
        billing_lbl_txt += f"<br/><font size=7 color='#B91C1C'><i>* Note: Includes {RUPEE} {format_inr(debit)} Credit / Udhaar (Unpaid)</i></font>"

    exp_lbl_txt = "<b>2. Less: Expenses</b>"
    if advance > 0:
        exp_lbl_txt += f" <font size=7 color='#666666'>(Incl. {RUPEE} {format_inr(advance)} Salary Advance / Udhaar)</font>"

    settle_rows = [
        [
            Paragraph("<b>DAILY CASH SETTLEMENT / CLOSING BALANCE</b>", settle_title_style),
            "",
            Paragraph("<font size=7 color='#666666'><b>Billing &amp; Cash Summary</b></font>", S("Recon", alignment=2))
        ],
        [
            Paragraph(billing_lbl_txt, settle_lbl_bold),
            Paragraph("(+)", settle_op),
            Paragraph(f"<b>{RUPEE} {format_inr(grand)}</b>", settle_val_bold),
        ],
        [
            Paragraph(exp_lbl_txt, settle_lbl_bold),
            Paragraph("(&minus;)", settle_op_red),
            Paragraph(f"<font color='#B91C1C'><b>{RUPEE} {format_inr(expense)}</b></font>", settle_val_red),
        ],
        [
            Paragraph("<b>3. NET PROFIT</b> <font size=8 color='#15803D'><b>(Total Billing &minus; Total Expenses)</b></font>", np_lbl),
            Paragraph("(=)", np_op),
            Paragraph(f"<b>{RUPEE} {format_inr(net_profit)}</b>", np_val),
        ]
    ]

    settle_table_styles = [
        ("SPAN", (0, 0), (1, 0)),
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#F1F5F9")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("TOPPADDING", (0, 1), (-1, 2), 4),
        ("BOTTOMPADDING", (0, 1), (-1, 2), 4),
        ("BOX", (0, 0), (-1, -1), 0.75, GRID_LINE),
        ("LINEBELOW", (0, 0), (-1, 0), 0.5, GRID_LINE),
        ("LINEBELOW", (0, 1), (-1, 2), 0.5, colors.HexColor("#E2E8F0")),
        # Green highlighted row for Step 3 Net Profit
        ("BACKGROUND", (0, 3), (-1, 3), colors.HexColor("#DCFCE7")),
        ("LINEABOVE", (0, 3), (-1, 3), 1.5, colors.HexColor("#16A34A")),
        ("LINEBELOW", (0, 3), (-1, 3), 1.5, colors.HexColor("#16A34A")),
        ("TOPPADDING", (0, 3), (-1, 3), 6),
        ("BOTTOMPADDING", (0, 3), (-1, 3), 6),
    ]

    settle_table = Table(settle_rows, colWidths=settle_col_w)
    settle_table.setStyle(TableStyle(settle_table_styles))

    story.append(KeepTogether(settle_table))

    story.append(Spacer(1, 12))
    sign_data = [
        [
            Paragraph("<i>* Computer generated daily daybook (rozmel) report.</i>", S("FootNote", fontSize=7.5, textColor=SUB_TEXT)),
            Paragraph("<b>Authorized Signatory</b>", S("SignP", fontName=FONT_BOLD, fontSize=8.5, alignment=2))
        ]
    ]
    sign_table = Table(sign_data, colWidths=[W * 0.6, W * 0.4])
    sign_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(sign_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_site_statement_pdf(
    report_data: dict,
    business_info: dict | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> bytes:
    """Generates official Site Statement / Delivery Ledger in A4 landscape format."""
    business_info = business_info or {}
    site_info = report_data.get("site", {})
    summary = report_data.get("summary", {})
    rows = report_data.get("rows", [])

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    doc = SimpleDocTemplate(
        buffer,
        pagesize=landscape(A4),
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
    )

    page_w, page_h = landscape(A4)
    W = page_w - margin_l - margin_r

    s_name = site_info.get("name") or summary.get("siteName", "Site")
    phone = site_info.get("phone", "")
    address = site_info.get("address", "")
    contact = site_info.get("contactPerson", "")

    biz_name_str = business_info.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "SHIV MINERALS")
    biz_addr_str = business_info.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")
    biz_phone_str = business_info.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")

    f_date_display = format_date_dmy(from_date) if from_date else ""
    t_date_display = format_date_dmy(to_date) if to_date else ""

    def S(name: str, **kwargs: Any) -> ParagraphStyle:
        return ParagraphStyle(name, fontName=kwargs.pop("fontName", FONT_NORMAL), **kwargs)

    biz_name_style = S("BizNameS", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddrS", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhoneS", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("TitleS", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    lbl = S("LblS", fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)
    val = S("ValS", fontName=FONT_NORMAL, fontSize=9, leading=12, textColor=TEXT_COLOR)

    th_c = S("THSC", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_l = S("TDSL", fontSize=8, leading=10.5, alignment=0, textColor=TEXT_COLOR)
    td_c = S("TDSC", fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_r = S("TDSR", fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_label = S("TotLabelS", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotRS", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Letterhead / Header
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 10))

    story.append(Paragraph("SITE STATEMENT / DELIVERY LEDGER", title_style))
    story.append(Spacer(1, 8))

    # 2. Metadata Block
    if f_date_display and t_date_display:
        period_str = f"{esc(f_date_display)} to {esc(t_date_display)}"
    elif f_date_display:
        period_str = f"From {esc(f_date_display)}"
    elif t_date_display:
        period_str = f"Up to {esc(t_date_display)}"
    else:
        period_str = "All Time"

    is_period = bool(summary.get("isPeriod"))

    if is_period:
        closing_adv = float(summary.get("closingAdvance", 0.0) or 0.0)
        closing_out = float(summary.get("closingOutstanding", 0.0) or 0.0)
        if closing_adv > 0:
            rem_amt_str = f"+{RUPEE} {format_inr(closing_adv)}"
            rem_title = "CLOSING ADVANCE (CREDIT)"
            rem_sub = "Customer Advance Balance"
            rem_color = "#15803D"
        else:
            rem_amt_str = f"{RUPEE} {format_inr(closing_out)}"
            rem_title = "CLOSING OUTSTANDING"
            rem_sub = "Net Due Balance"
            rem_color = "#B91C1C" if closing_out > 0 else "#15803D"
    else:
        adv_cred = float(summary.get("advanceCredit", 0.0) or 0.0)
        rem_amt = float(summary.get("remainingOutstanding", 0.0) or 0.0)
        if adv_cred > 0:
            rem_amt_str = f"+{RUPEE} {format_inr(adv_cred)}"
            rem_title = "TOTAL ADVANCE (CREDIT)"
            rem_sub = "Customer Advance Balance"
            rem_color = "#15803D"
        else:
            rem_amt_str = f"{RUPEE} {format_inr(rem_amt)}"
            rem_title = "OUTSTANDING BALANCE"
            rem_sub = "Net Pending Payment"
            rem_color = "#B91C1C" if rem_amt > 0 else "#15803D"

    rem_box_p = Paragraph(
        f"<font size=8 color='#555555'><b>{rem_title}</b></font><br/>"
        f"<font size=13 color='{rem_color}'><b>{rem_amt_str}</b></font><br/>"
        f"<font size=7.5 color='#777777'>{rem_sub}</font>",
        S("RemBoxS", fontName=FONT_BOLD, leading=15, alignment=2)
    )

    contact_str = f"{esc(contact)} ({esc(phone)})" if contact and phone else (esc(contact) or esc(phone) or "-")
    meta_data = [
        [Paragraph("Site Name", lbl), Paragraph(f": <b>{esc(s_name)}</b>", val), rem_box_p],
        [Paragraph("Contact / Phone", lbl), Paragraph(f": {contact_str}", val), ""],
        [Paragraph("Location / Address", lbl), Paragraph(f": {esc(address) or '-'}", val), ""],
        [Paragraph("Period", lbl), Paragraph(f": {period_str}", val), ""],
    ]
    meta_table = Table(meta_data, colWidths=[110, W - 290, 180], hAlign="LEFT")
    meta_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("SPAN", (2, 0), (2, 3)),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 8))

    # 3. KPI Summary Strip (6 cards)
    kpi_col_w = [W / 6.0] * 6
    kpi_title = S("KPITitleS", fontName=FONT_BOLD, fontSize=7, leading=9, alignment=1, textColor=SUB_TEXT)
    kpi_val = S("KPIValS", fontName=FONT_BOLD, fontSize=9.5, leading=12, alignment=1, textColor=TEXT_COLOR)

    if is_period:
        op_out = float(summary.get("openingOutstanding", 0.0) or 0.0)
        p_bill = float(summary.get("periodConfirmedBilling", 0.0) or 0.0)
        p_pay = float(summary.get("periodPayments", 0.0) or 0.0)
        p_loads = summary.get("periodLoads", len(rows))
        p_wt = float(summary.get("periodWeight", 0.0) or 0.0)

        kpi_data = [
            [
                Paragraph("OPENING OUTSTANDING", kpi_title),
                Paragraph("PERIOD BILLING", kpi_title),
                Paragraph("PERIOD PAYMENTS", kpi_title),
                Paragraph("CLOSING OUTSTANDING", kpi_title),
                Paragraph("PERIOD TRUCK LOADS", kpi_title),
                Paragraph("PERIOD NET WEIGHT", kpi_title),
            ],
            [
                Paragraph(f"<font color='#B91C1C'><b>{RUPEE} {format_inr(op_out)}</b></font>", kpi_val),
                Paragraph(f"<font color='#15803D'><b>{RUPEE} {format_inr(p_bill)}</b></font>", kpi_val),
                Paragraph(f"<font color='#1D4ED8'><b>{RUPEE} {format_inr(p_pay)}</b></font>", kpi_val),
                Paragraph(f"<font color='{rem_color}'><b>{rem_amt_str}</b></font>", kpi_val),
                Paragraph(f"<b>{p_loads} Loads</b>", kpi_val),
                Paragraph(f"<b>{p_wt:.2f} T</b>", kpi_val),
            ]
        ]
    else:
        tot_loads = summary.get("totalLoads", len(rows))
        tot_wt = float(summary.get("totalWeight", 0.0) or 0.0)
        conf_bill = float(summary.get("confirmedBilling", 0.0) or 0.0)
        pend_loads = summary.get("pendingBillingLoads", 0)
        tot_pay = float(summary.get("totalPayments", 0.0) or 0.0)

        kpi_data = [
            [
                Paragraph("TOTAL TRUCK LOADS", kpi_title),
                Paragraph("TOTAL WEIGHT (TON)", kpi_title),
                Paragraph("CONFIRMED BILLING", kpi_title),
                Paragraph("PENDING BILLING LOADS", kpi_title),
                Paragraph("PAYMENTS RECEIVED", kpi_title),
                Paragraph("OUTSTANDING DUE", kpi_title),
            ],
            [
                Paragraph(f"<b>{tot_loads} Loads</b>", kpi_val),
                Paragraph(f"<b>{tot_wt:.2f} T</b>", kpi_val),
                Paragraph(f"<font color='#15803D'><b>{RUPEE} {format_inr(conf_bill)}</b></font>", kpi_val),
                Paragraph(f"<font color='#D97706'><b>{pend_loads} Loads</b></font>", kpi_val),
                Paragraph(f"<font color='#1D4ED8'><b>{RUPEE} {format_inr(tot_pay)}</b></font>", kpi_val),
                Paragraph(f"<font color='{rem_color}'><b>{rem_amt_str}</b></font>", kpi_val),
            ]
        ]
    kpi_table = Table(kpi_data, colWidths=kpi_col_w)
    kpi_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F9FAFB")),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E7EB")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
        ("TOPPADDING", (0, 1), (-1, 1), 2),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 4),
    ]))
    story.append(kpi_table)
    story.append(Spacer(1, 10))

    # 4. Main Loads Table (9 columns)
    col_w = [26, 64, 85, 145, 65, 65, 80, 90, W - (26 + 64 + 85 + 145 + 65 + 65 + 80 + 90)]

    data = [[
        Paragraph("#", th_c),
        Paragraph("Date", th_c),
        Paragraph("Vehicle No", th_c),
        Paragraph("Party / Truck Owner", th_c),
        Paragraph("Royalty No", th_c),
        Paragraph("Net Wt (T)", th_c),
        Paragraph("Material", th_c),
        Paragraph(f"Amount ({RUPEE})", th_c),
        Paragraph("Status", th_c),
    ]]

    tot_net = 0.0
    tot_amt = 0.0

    for idx, r in enumerate(rows, start=1):
        raw_dt = r.get("date", "")
        dt_display = r.get("formattedDate") or format_date_dmy(raw_dt)
        veh = strip_emojis(r.get("vehicleNo", "") or "-")
        party = strip_emojis(r.get("party", "") or "-")
        pass_txt = strip_emojis(r.get("royaltyPassNo", "") or "-")
        net_t = float(r.get("netTon", 0.0) or 0.0)
        tot_net += net_t
        mat = strip_emojis(r.get("sandType", "Sand"))
        amt = float(r.get("amount", 0.0) or 0.0)
        tot_amt += amt
        b_status = str(r.get("billingStatus", "")).lower()

        if b_status == "pending":
            status_p = Paragraph("<font color='#D97706'><b>Pending</b></font>", td_c)
            amt_p = Paragraph("<font color='#777777'>-</font>", td_r)
        else:
            status_p = Paragraph("<font color='#15803D'><b>Settled</b></font>", td_c)
            amt_p = Paragraph(f"<b>{format_inr(amt)}</b>", td_r)

        data.append([
            Paragraph(str(idx), td_c),
            Paragraph(esc(dt_display), td_c),
            Paragraph(esc(veh), td_l),
            Paragraph(esc(party), td_l),
            Paragraph(esc(pass_txt), td_c),
            Paragraph(f"{net_t:.2f} T", td_r),
            Paragraph(esc(mat), td_l),
            amt_p,
            status_p,
        ])

    if not rows:
        data.append([
            Paragraph("No truck load records found for this site in the selected period", S("EmptyS", alignment=1, textColor=colors.HexColor("#555555"))),
            "", "", "", "", "", "", "", ""
        ])

    data.append([
        Paragraph("TOTAL:", tot_label),
        "", "", "", "",
        Paragraph(f"{tot_net:.2f} T", tot_r),
        "",
        Paragraph(format_inr(tot_amt), tot_r),
        "",
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (4, last_idx)),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 5),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 5),
    ]

    if not rows:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    story.append(Spacer(1, 12))
    sign_data = [
        [
            Paragraph("<i>* Computer generated site statement & monthly delivery report.</i>", S("FootNoteS", fontSize=7.5, textColor=SUB_TEXT)),
            Paragraph("<b>Authorized Signatory</b>", S("SignPS", fontName=FONT_BOLD, fontSize=8.5, alignment=2))
        ]
    ]
    sign_table = Table(sign_data, colWidths=[W * 0.6, W * 0.4])
    sign_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(sign_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()


def generate_loads_history_pdf(
    loads_list: list,
    business_info: dict | None = None,
    filters_meta: dict | None = None,
) -> bytes:
    """
    Generates an A4 landscape PDF for the filtered Truck Load History report.
    Supports any combination of search query, date range, entry type, and party filters.
    """
    biz = business_info or DEFAULT_BUSINESS_SETTINGS
    biz_name_str = (biz.get("name") or DEFAULT_BUSINESS_SETTINGS.get("name", "")).strip()
    biz_addr_str = (biz.get("address") or DEFAULT_BUSINESS_SETTINGS.get("address", "")).strip()
    biz_phone_str = (biz.get("phone") or DEFAULT_BUSINESS_SETTINGS.get("phone", "")).strip()
    meta = filters_meta or {}

    buffer = io.BytesIO()
    margin_l = PDF_THEME.get("PAGE_MARGIN_LEFT", 30)
    margin_r = PDF_THEME.get("PAGE_MARGIN_RIGHT", 30)
    margin_t = PDF_THEME.get("PAGE_MARGIN_TOP", 32)
    margin_b = PDF_THEME.get("PAGE_MARGIN_BOTTOM", 32)

    pagesize = landscape(A4)
    doc = SimpleDocTemplate(
        buffer,
        pagesize=pagesize,
        leftMargin=margin_l,
        rightMargin=margin_r,
        topMargin=margin_t,
        bottomMargin=margin_b,
        title="Truck Load History Report",
        author=biz_name_str,
    )
    W = pagesize[0] - (margin_l + margin_r)

    def S(name, **kw):
        base = dict(fontName=FONT_NORMAL, fontSize=8.5, leading=11, textColor=TEXT_COLOR)
        base.update(kw)
        return ParagraphStyle(name, **base)

    biz_name_style = S("BizNameLH", fontName=FONT_BOLD, fontSize=16, leading=20, alignment=1, textColor=TEXT_COLOR)
    biz_addr_style = S("BizAddrLH", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    biz_phone_style = S("BizPhoneLH", fontSize=9.5, leading=13, alignment=1, textColor=SUB_TEXT)
    title_style = S("TitleLH", fontName=FONT_BOLD, fontSize=12, leading=16, alignment=1, textColor=TEXT_COLOR)

    kpi_title = S("KPITitleLH", fontName=FONT_BOLD, fontSize=7.5, leading=10, alignment=1, textColor=SUB_TEXT)
    kpi_val = S("KPIValLH", fontName=FONT_BOLD, fontSize=9.5, leading=12, alignment=1, textColor=TEXT_COLOR)

    th_c = S("THLHC", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_l = S("TDLHL", fontSize=8, leading=10.5, alignment=0, textColor=TEXT_COLOR)
    td_c = S("TDLHC", fontSize=8, leading=10.5, alignment=1, textColor=TEXT_COLOR)
    td_r = S("TDLHR", fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_label = S("TotLabelLH", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)
    tot_r = S("TotRLH", fontName=FONT_BOLD, fontSize=8, leading=10.5, alignment=2, textColor=TEXT_COLOR)

    story = []

    # 1. Business Letterhead
    story.append(Paragraph(esc(biz_name_str), biz_name_style))
    if biz_addr_str:
        story.append(Paragraph(esc(biz_addr_str), biz_addr_style))
    if biz_phone_str:
        story.append(Paragraph(f"Mo: {esc(biz_phone_str)}", biz_phone_style))
    story.append(Spacer(1, 10))

    story.append(Paragraph("TRUCK LOAD REPORT", title_style))
    story.append(Spacer(1, 8))

    # 2. Active Filter Summary
    f_disp = format_date_dmy(meta.get("from", "")) if meta.get("from") else ""
    t_disp = format_date_dmy(meta.get("to", "")) if meta.get("to") else ""
    if f_disp and t_disp:
        period_str = f"{esc(f_disp)} to {esc(t_disp)}"
    elif f_disp:
        period_str = f"From {esc(f_disp)}"
    elif t_disp:
        period_str = f"Up to {esc(t_disp)}"
    else:
        period_str = "All Dates"

    filter_parts = [f"<b>Period:</b> {period_str}"]
    if meta.get("search"):
        filter_parts.append(f"<b>Search:</b> {esc(meta['search'])}")
    if meta.get("entryType"):
        et_label = "Site Entry" if meta["entryType"] == "site" else "Normal Entry"
        filter_parts.append(f"<b>Type:</b> {et_label}")
    if meta.get("partyName"):
        filter_parts.append(f"<b>Party:</b> {esc(meta['partyName'])}")

    meta_table_data = [[
        Paragraph(" &nbsp;|&nbsp; ".join(filter_parts), S("MetaLeftLH", fontSize=8.5, leading=11)),
        Paragraph(f"<b>Total Entries:</b> {len(loads_list)} Records", S("MetaRightLH", fontSize=8.5, leading=11, alignment=2)),
    ]]
    meta_table = Table(meta_table_data, colWidths=[W * 0.72, W * 0.28])
    meta_table.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 6))

    # Compute totals
    tot_net = 0.0
    tot_rton = 0.0
    tot_amt = 0.0
    tot_cash = 0.0
    tot_upi = 0.0
    tot_rem = 0.0

    for l in loads_list:
        tot_net += float(l.get("netTon") or l.get("mton") or 0.0)
        tot_rton += float(l.get("royaltyTon") or 0.0)
        amt = float(l.get("amount") or 0.0)
        c = float(l.get("cash") or 0.0)
        u = float(l.get("online") or l.get("upi") or 0.0)
        rem = float(l.get("remaining") if l.get("remaining") is not None else max(0.0, amt - (c + u)))
        tot_amt += amt
        tot_cash += c
        tot_upi += u
        tot_rem += rem

    # 3. KPI Summary Row (6 cards)
    kpi_col_w = [W / 6.0] * 6
    kpi_data = [
        [
            Paragraph("TOTAL LOADS", kpi_title),
            Paragraph("TOTAL NET WEIGHT", kpi_title),
            Paragraph("TOTAL ROYALTY TON", kpi_title),
            Paragraph("TOTAL BILLING", kpi_title),
            Paragraph("TOTAL PAID (CASH + UPI)", kpi_title),
            Paragraph("TOTAL DUE", kpi_title),
        ],
        [
            Paragraph(f"<b>{len(loads_list)}</b>", kpi_val),
            Paragraph(f"<b>{tot_net:,.2f} T</b>", kpi_val),
            Paragraph(f"<b>{tot_rton:,.2f} T</b>", kpi_val),
            Paragraph(f"<b>{RUPEE} {format_inr(tot_amt)}</b>", kpi_val),
            Paragraph(f"<font color='#15803D'><b>{RUPEE} {format_inr(tot_cash + tot_upi)}</b></font>", kpi_val),
            Paragraph(f"<font color='{'#B91C1C' if tot_rem > 0 else '#555555'}'><b>{RUPEE} {format_inr(tot_rem)}</b></font>", kpi_val),
        ]
    ]
    kpi_table = Table(kpi_data, colWidths=kpi_col_w)
    kpi_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F9FAFB")),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#E5E7EB")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
        ("TOPPADDING", (0, 1), (-1, 1), 2),
        ("BOTTOMPADDING", (0, 1), (-1, 1), 4),
    ]))
    story.append(kpi_table)
    story.append(Spacer(1, 10))

    # 4. Loads Table (11 columns, total width = 781.89 pt)
    col_w = [24, 62, 108, 115, 48, 52, 52, 84, 80, 88, 68]
    data = [[
        Paragraph("#", th_c),
        Paragraph("Date", th_c),
        Paragraph("Vehicle / Site", th_c),
        Paragraph("Party Name", th_c),
        Paragraph("Royalty No", th_c),
        Paragraph("Net Wt (T)", th_c),
        Paragraph("Royalty Ton", th_c),
        Paragraph("Notes", th_c),
        Paragraph(f"Amount ({RUPEE})", th_c),
        Paragraph(f"Cash / UPI ({RUPEE})", th_c),
        Paragraph(f"Due ({RUPEE})", th_c),
    ]]

    if loads_list:
        for idx, l in enumerate(loads_list, start=1):
            d_str = format_date_dmy(l.get("date"))
            veh = esc(l.get("vehicleNo") or "-")
            s_obj = l.get("site")
            s_name = s_obj.get("name", "") if isinstance(s_obj, dict) else (l.get("siteName") or "")
            if s_name:
                veh_cell = f"<b>{veh}</b><br/><font size=6.5 color='#0F766E'>[Site: {esc(s_name)}]</font>"
            else:
                veh_cell = f"<b>{veh}</b>"

            p_obj = l.get("party")
            p_name = p_obj.get("name", "-") if isinstance(p_obj, dict) else (l.get("party") or "-")
            pass_no = esc(l.get("royaltyPassNo") or "-")
            net_t = float(l.get("netTon") or l.get("mton") or 0.0)
            roy_t = float(l.get("royaltyTon") or 0.0)
            notes_txt = esc(strip_emojis(l.get("notes") or l.get("remarks") or "-"))

            amt = float(l.get("amount") or 0.0)
            c = float(l.get("cash") or 0.0)
            u = float(l.get("online") or l.get("upi") or 0.0)
            upi_acc = (l.get("upiAccount") or "").strip()
            rem = float(l.get("remaining") if l.get("remaining") is not None else max(0.0, amt - (c + u)))

            b_stat = l.get("billingStatus", "")
            if b_stat == "pending":
                amt_cell = "<font color='#B45309'>Pending</font>"
                due_cell = "<font color='#B45309'>To Settle</font>"
            elif l.get("paidTogether") and amt == 0:
                amt_cell = "<font color='#1D4ED8'>Combined</font>"
                due_cell = "<font color='#15803D'>Cleared</font>"
            else:
                amt_cell = format_inr(amt)
                due_cell = f"<font color='#B91C1C'><b>{format_inr(rem)}</b></font>" if rem > 0 else "Nil"

            pay_parts = []
            if c > 0:
                pay_parts.append(f"C: {format_inr(c)}")
            if u > 0:
                u_str = f"U: {format_inr(u)}"
                if upi_acc:
                    u_str += f" ({esc(upi_acc)})"
                pay_parts.append(u_str)
            pay_cell = "<br/>".join(pay_parts) if pay_parts else "-"

            data.append([
                Paragraph(str(idx), td_c),
                Paragraph(esc(d_str), td_c),
                Paragraph(veh_cell, td_l),
                Paragraph(esc(p_name), td_l),
                Paragraph(pass_no, td_c),
                Paragraph(f"{net_t:,.2f} T" if net_t else "-", td_r),
                Paragraph(f"{roy_t:,.2f} T" if roy_t else "-", td_r),
                Paragraph(notes_txt or "-", td_l),
                Paragraph(amt_cell, td_r),
                Paragraph(pay_cell, td_r),
                Paragraph(due_cell, td_r),
            ])
    else:
        data.append([
            Paragraph("No truck load entries found for the selected filters.", td_c),
            "", "", "", "", "", "", "", "", "", ""
        ])

    # Totals Row
    data.append([
        Paragraph("TOTAL:", tot_label),
        "", "", "", "",
        Paragraph(f"{tot_net:,.2f} T", tot_r),
        Paragraph(f"{tot_rton:,.2f} T", tot_r),
        "",
        Paragraph(f"{RUPEE} {format_inr(tot_amt)}", tot_r),
        Paragraph(f"{RUPEE} {format_inr(tot_cash + tot_upi)}", tot_r),
        Paragraph(f"{RUPEE} {format_inr(tot_rem)}", tot_r),
    ])

    last_idx = len(data) - 1
    table_styles = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("ALIGN", (0, 0), (-1, 0), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, 0), 4),
        ("BOTTOMPADDING", (0, 0), (-1, 0), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 3),
        ("RIGHTPADDING", (0, 0), (-1, -1), 3),
        ("BACKGROUND", (0, 1), (-1, last_idx - 1), colors.white),
        ("TOPPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOTTOMPADDING", (0, 1), (-1, last_idx - 1), 3.5),
        ("BOX", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, GRID_LINE),
        ("SPAN", (0, last_idx), (4, last_idx)),
        ("BACKGROUND", (0, last_idx), (-1, last_idx), TOTAL_BG),
        ("TOPPADDING", (0, last_idx), (-1, last_idx), 5),
        ("BOTTOMPADDING", (0, last_idx), (-1, last_idx), 5),
    ]

    if not loads_list:
        table_styles.append(("SPAN", (0, 1), (-1, 1)))
        table_styles.append(("ALIGN", (0, 1), (-1, 1), "CENTER"))

    main_table = Table(data, colWidths=col_w, repeatRows=1)
    main_table.setStyle(TableStyle(table_styles))
    story.append(main_table)

    story.append(Spacer(1, 12))
    sign_data = [
        [
            Paragraph("<i>* Computer generated truck load history report.</i>", S("FootNoteLH", fontSize=7.5, textColor=SUB_TEXT)),
            Paragraph("<b>Authorized Signatory</b>", S("SignPLH", fontName=FONT_BOLD, fontSize=8.5, alignment=2)),
        ]
    ]
    sign_table = Table(sign_data, colWidths=[W * 0.6, W * 0.4])
    sign_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(sign_table)

    doc.build(story, canvasmaker=PartyNumberedCanvas)
    return buffer.getvalue()
