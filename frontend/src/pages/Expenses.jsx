import React, { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useI18n, categoryDisplay } from "../i18n";
import { useToast } from "../components/Toast";
import { api, post, put, del, getPdfBlob, ENDPOINTS } from "../api";
import {
  cur,
  dateOnly,
  formatDMY,
  formatAccountingNumber,
  monthStart,
  today,
  sanitizeFilename,
} from "../utils";
import BackBar from "../components/BackBar";
import PrintHead from "../components/PrintHead";
import DatePresets from "../components/DatePresets";

const isSalaryAdvanceCat = (cat) => {
  if (!cat) return false;
  const c = String(cat).trim().toLowerCase();
  return c.includes("salary advance") || c === "advance" || c === "upaad" || c === "udhaar";
};

export default function Expenses() {
  const [searchParams] = useSearchParams();
  const initialStaff = searchParams.get("staff") || searchParams.get("employee") || "";

  const { lang, t, biz, refreshBiz } = useI18n();
  const { toast } = useToast();

  const [staffList, setStaffList] = useState([]);
  const [categoryList, setCategoryList] = useState([]);

  // Form State: Log New Expense
  const [expDate, setExpDate] = useState(today());
  const [selectedStaffId, setSelectedStaffId] = useState("");
  const [customPayee, setCustomPayee] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [customCategory, setCustomCategory] = useState("");
  const [notes, setNotes] = useState("");
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);

  // Filter State: Expenses Report
  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [filterStaff, setFilterStaff] = useState(initialStaff);
  const [filterCategory, setFilterCategory] = useState("");
  const [report, setReport] = useState(null);
  const [empReport, setEmpReport] = useState(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Manage Categories Modal
  const [showManageModal, setShowManageModal] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [savingCat, setSavingCat] = useState(false);

  // Business Settings Modal
  const [showBizModal, setShowBizModal] = useState(false);
  const [bizForm, setBizForm] = useState({
    name: "",
    nameGu: "",
    tagline: "",
    taglineGu: "",
    address: "",
    phone: "",
    gstin: "",
    footerNote: "",
  });
  const [savingBiz, setSavingBiz] = useState(false);

  // Race condition protection ref
  const reportReqIdRef = useRef(0);

  // Load employees for staff dropdown
  const loadEmployees = async () => {
    try {
      const es = await api(ENDPOINTS.employees);
      setStaffList(es || []);
    } catch (err) {
      console.error("Error loading employees:", err);
    }
  };

  // Load configured categories from database exclusively
  const loadCategories = async () => {
    try {
      const cats = await api(ENDPOINTS.expenseCategories);
      if (Array.isArray(cats) && cats.length > 0) {
        setCategoryList(cats);
        setSelectedCategory((prev) => prev || cats[0]?.name || "");
      }
    } catch (err) {
      console.error("Error loading categories:", err);
    }
  };

  const loadReport = async (
    fr = fromDate,
    to = toDate,
    staff = filterStaff,
    category = filterCategory,
  ) => {
    const curReqId = ++reportReqIdRef.current;
    setLoadingReport(true);
    try {
      if (staff && staff.trim()) {
        // Fetch dedicated employee expense report (traditional ledger format)
        let url = `${ENDPOINTS.employeeReport}?employee=${encodeURIComponent(staff.trim())}&from=${fr}&to=${to}`;
        if (category && category !== "all") {
          url += `&category=${encodeURIComponent(category.trim())}`;
        }
        const data = await api(url);
        if (curReqId === reportReqIdRef.current) {
          setEmpReport(data);
          setReport(null);
        }
      } else {
        // Fetch general expenses overview across all employees / site costs
        let url = `${ENDPOINTS.expenses}?from=${fr}&to=${to}`;
        if (category && category !== "all") {
          url += `&category=${encodeURIComponent(category.trim())}`;
        }
        const data = await api(url);
        if (curReqId === reportReqIdRef.current) {
          setReport(data);
          setEmpReport(null);
        }
      }
    } catch (err) {
      if (curReqId === reportReqIdRef.current) {
        toast(err.message);
      }
    } finally {
      if (curReqId === reportReqIdRef.current) {
        setLoadingReport(false);
      }
    }
  };

  // ---------------------------------------------------------------
  // PDF: ONE source of truth = backend PDF
  // ---------------------------------------------------------------
  const fetchPdfBlob = async () => {
    let url;
    if (filterStaff && filterStaff.trim()) {
      url = `${ENDPOINTS.employeeReportPdf}?employee=${encodeURIComponent(filterStaff.trim())}&from=${fromDate}&to=${toDate}`;
    } else {
      url = `${ENDPOINTS.expensesPdf}?from=${fromDate}&to=${toDate}`;
    }
    if (filterCategory && filterCategory !== "all") {
      url += `&category=${encodeURIComponent(filterCategory)}`;
    }
    return getPdfBlob(url);
  };

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    toast(lang === "gu" ? "PDF બની રહ્યું છે..." : t("generatingPdf"));

    try {
      const blob = await fetchPdfBlob();
      const staffPart = filterStaff ? sanitizeFilename(filterStaff) : "All_Staff";
      const filename = `Expenses_Report_${staffPart}_${formatDMY(fromDate)}_${formatDMY(toDate)}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === "gu" ? "PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!" : t("pdfDownloaded"));
    } catch (err) {
      console.error("PDF download error:", err);
      toast("Failed to download PDF: " + (err.message || "Error"));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    toast(lang === "gu" ? "પ્રિન્ટ માટે ઓરિજિનલ PDF તૈયાર થઈ રહ્યું છે..." : "Opening report PDF for printing...");
    try {
      const blob = await fetchPdfBlob();
      const blobUrl = window.URL.createObjectURL(blob);
      const printWin = window.open(blobUrl, "_blank");
      if (printWin) {
        printWin.focus();
      } else {
        window.print();
      }
    } catch (err) {
      console.warn("PDF print preview fallback to browser print:", err);
      window.print();
    }
  };

  useEffect(() => {
    loadEmployees();
    loadCategories();
    loadReport(monthStart(), today(), initialStaff, "");
  }, []);

  const handleSaveExpense = async (e) => {
    e.preventDefault();
    if (saving) return; // Prevent double submit

    // 1. Resolve Staff / Payee
    let finalName = "";
    let finalEmployeeId = null;

    if (selectedStaffId === "__other__") {
      finalName = customPayee.trim();
      if (!finalName) {
        toast("Please enter payee name");
        return;
      }
    } else {
      const emp = staffList.find((s) => s._id === selectedStaffId);
      if (!emp) {
        toast(t("pickStaff"));
        return;
      }
      finalName = emp.name;
      finalEmployeeId = emp._id;
    }

    // 2. Resolve Expense Category
    let finalCategory = selectedCategory;
    if (selectedCategory === "__other__") {
      finalCategory = customCategory.trim();
      if (!finalCategory) {
        toast(t("customCategory") + " is required");
        return;
      }
    }
    if (!finalCategory && categoryList.length > 0) {
      finalCategory = categoryList[0].name;
    }

    // 3. Resolve Amount
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0 || isNaN(numAmount)) {
      toast("Enter valid amount");
      return;
    }

    const idempotencyKey = `exp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    setSaving(true);
    try {
      await post(ENDPOINTS.expenses, {
        date: expDate,
        category: finalCategory,
        name: finalName,
        employeeId: finalEmployeeId,
        amount: numAmount,
        notes,
        idempotencyKey,
      });

      toast(t("saved"));
      setAmount("");
      setNotes("");
      setCustomPayee("");
      setCustomCategory("");
      loadReport(fromDate, toDate, filterStaff, filterCategory);
      loadCategories();
    } catch (err) {
      toast(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteExpense = async (expId) => {
    if (!window.confirm(t("del"))) return;
    try {
      await del(ENDPOINTS.expenses, expId);
      toast(lang === "gu" ? "ખર્ચ સફળતાપૂર્વક કાઢી નાખવામાં આવ્યો" : "Expense deleted successfully");
      loadReport(fromDate, toDate, filterStaff, filterCategory);
    } catch (err) {
      toast(err.message);
    }
  };

  // Add custom category via Admin Modal
  const handleAddCategory = async (e) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed) return;

    setSavingCat(true);
    try {
      await post(ENDPOINTS.expenseCategories, { name: trimmed });
      toast(t("categoryAdded"));
      setNewCatName("");
      await loadCategories();
      setSelectedCategory(trimmed);
    } catch (err) {
      toast(err.message);
    } finally {
      setSavingCat(false);
    }
  };

  // Delete custom category via Admin Modal
  const handleDeleteCategory = async (catId) => {
    if (!window.confirm("Delete this category?")) return;
    try {
      await del(ENDPOINTS.expenseCategories, catId);
      toast(t("categoryDeleted"));
      await loadCategories();
    } catch (err) {
      toast(err.message || t("cannotDeleteCatInUse"));
    }
  };

  // Business Settings Modal Handler
  const openBizModal = () => {
    setBizForm({
      name: biz?.name || "",
      nameGu: biz?.nameGu || "",
      tagline: biz?.tagline || "",
      taglineGu: biz?.taglineGu || "",
      address: biz?.addr || "",
      phone: biz?.tel || "",
      gstin: biz?.gstin || "",
      footerNote: biz?.footerNote || "",
    });
    setShowBizModal(true);
  };

  const handleSaveBizSettings = async (e) => {
    e.preventDefault();
    setSavingBiz(true);
    try {
      await put(ENDPOINTS.settingsBusiness, bizForm);
      toast(t("settingsSaved") || "Settings saved!");
      if (refreshBiz) await refreshBiz();
      setShowBizModal(false);
    } catch (err) {
      toast(err.message);
    } finally {
      setSavingBiz(false);
    }
  };

  // Category breakdown for on-screen report
  const categorySummary = React.useMemo(() => {
    if (!empReport?.items || empReport.items.length === 0) return [];
    const map = {};
    for (const item of empReport.items) {
      const cat = item.category || "Uncategorized";
      if (!map[cat]) map[cat] = { count: 0, amount: 0 };
      map[cat].count += 1;
      map[cat].amount += Number(item.amount || 0);
    }
    return Object.entries(map).sort((a, b) => b[1].amount - a[1].amount);
  }, [empReport]);

  const staffLabel = filterStaff ? filterStaff : t("allStaff");
  const categoryLabel = filterCategory
    ? categoryDisplay(filterCategory, lang)
    : t("allCategories");

  return (
    <div>
      <BackBar />

      {/* Log New Expense Panel */}
      <div className="panel-card">
        <div
          className="panel-title"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "8px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span>⛽</span>
            <span>
              {t("exp")} &bull;{" "}
              {lang === "gu" ? "નવો ખર્ચ ઉમેરો" : "Log New Expense"}
            </span>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="btn-cfg"
              onClick={openBizModal}
              title={t("businessSettings") || "Business Settings"}
            >
              <span>🏢</span>
              <span>{t("businessSettings") || "Business Info"}</span>
            </button>
            <button
              type="button"
              className="btn-cfg"
              onClick={() => setShowManageModal(true)}
              title="Configure Categories"
            >
              <span>⚙️</span>
              <span>{t("manageCategories")}</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveExpense}>
          <div className="form-grid">
            {/* 1. Date */}
            <div className="form-group">
              <label className="form-label" htmlFor="exp-d">
                {t("date")}
              </label>
              <div className="input-wrap">
                <span className="input-icon">📅</span>
                <input
                  id="exp-d"
                  type="date"
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* 2. Staff Name: Select from the staff list by ID */}
            <div className="form-group">
              <label className="form-label" htmlFor="exp-nm">
                <span>{t("staffName")} *</span>
                <span className="label-hint">{t("pickStaff")}</span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">👤</span>
                <select
                  id="exp-nm"
                  value={selectedStaffId}
                  onChange={(e) => setSelectedStaffId(e.target.value)}
                  required
                >
                  <option value="">-- {t("pickStaff")} --</option>
                  {staffList.map((e) => (
                    <option key={e._id} value={e._id}>
                      {e.name} {e.role ? `(${e.role})` : ""}
                    </option>
                  ))}
                  <option value="__other__">{t("otherPayee")}</option>
                </select>
              </div>
            </div>

            {/* 3. Expense Category Selection */}
            <div className="form-group">
              <label
                className="form-label"
                htmlFor="exp-cat"
                style={{ marginBottom: "4px" }}
              >
                <span>{t("category")} *</span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">🏷️</span>
                <select
                  id="exp-cat"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                  required
                >
                  <option value="">-- {t("pickCategory")} --</option>
                  {categoryList.map((c) => (
                    <option key={c._id || c.name} value={c.name}>
                      {categoryDisplay(c.name, lang)}
                    </option>
                  ))}
                  <option value="__other__">{t("otherCategory")}</option>
                </select>
              </div>
              {isSalaryAdvanceCat(selectedCategory) && (
                <div style={{ marginTop: "6px", fontSize: "12px", color: "#b45309", background: "#fef3c7", padding: "5px 10px", borderRadius: "6px", border: "1px solid #fde68a", display: "flex", alignItems: "center", gap: "6px" }}>
                  <span>🤝</span>
                  <span>{lang === "gu" ? "આ રકમ પગાર એડવાન્સ / ઉપાડ તરીકે ગણાશે અને કર્મચારી ખાતાવહીમાં અલગથી ઉમેરાશે (સામાન્ય ધંધાકીય ખર્ચમાં નહીં)." : "This will be recorded as Salary Advance / Udhaar in the employee's ledger (not in general business expenses)."}</span>
                </div>
              )}
            </div>

            {/* Custom payee input if 'Other' payee is picked */}
            {selectedStaffId === "__other__" && (
              <div className="form-group full">
                <label className="form-label" htmlFor="custom-payee">
                  {t("what")} *
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📝</span>
                  <input
                    id="custom-payee"
                    type="text"
                    placeholder={
                      lang === "gu"
                        ? "વ્યક્તિ કે પેઢીનું નામ દાખલ કરો"
                        : "Enter payee or person name"
                    }
                    value={customPayee}
                    onChange={(e) => setCustomPayee(e.target.value)}
                    required
                  />
                </div>
              </div>
            )}

            {/* Custom category input if 'Other' category is picked */}
            {selectedCategory === "__other__" && (
              <div className="form-group full">
                <label className="form-label" htmlFor="custom-cat">
                  <span>{t("customCategory")} *</span>
                  <span className="label-hint">
                    {lang === "gu"
                      ? "નવી કેટેગરી દાખલ કરો"
                      : "Type new category name"}
                  </span>
                </label>
                <div className="input-wrap">
                  <span className="input-icon">➕</span>
                  <input
                    id="custom-cat"
                    type="text"
                    placeholder={t("customCategoryPlaceholder")}
                    value={customCategory}
                    onChange={(e) => setCustomCategory(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
              </div>
            )}

            {/* 4. Notes: Remarks */}
            <div className="form-group full">
              <label className="form-label" htmlFor="exp-nt">
                {t("notes")}
              </label>
              <div className="input-wrap">
                <span className="input-icon">📝</span>
                <input
                  id="exp-nt"
                  type="text"
                  placeholder={t("expNotesPlaceholder")}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={500}
                />
              </div>
            </div>

            {/* 5. Amount */}
            <div className="form-group full">
              <label className="form-label" htmlFor="exp-amt">
                <span>{t("amt")} *</span>
                <span className="label-hint">Expense amount (₹)</span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">₹</span>
                <input
                  id="exp-amt"
                  type="number"
                  step="any"
                  placeholder="0.00"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                  style={{ fontSize: "18px", fontWeight: "700" }}
                />
              </div>
            </div>
          </div>

          {/* 6. Save Button */}
          <div style={{ marginTop: "16px" }}>
            <button type="submit" className="btn-primary" disabled={saving}>
              <span>💾</span>
              <span>{saving ? t("saving") : t("save")}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Expenses Report Filter Panel */}
      <div className="panel-card noprint" style={{ marginTop: "20px" }}>
        <div className="panel-title">
          <span>📊</span>
          <span>{t("expReport")}</span>
        </div>

        <div className="form-grid">
          {/* 1. From Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="report-fr">
              {t("from")}
            </label>
            <div className="input-wrap">
              <span className="input-icon">📅</span>
              <input
                id="report-fr"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
          </div>

          {/* 2. To Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="report-to">
              {t("to")}
            </label>
            <div className="input-wrap">
              <span className="input-icon">📅</span>
              <input
                id="report-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>

          {/* 3. Select Staff */}
          <div className="form-group">
            <label className="form-label" htmlFor="report-staff">
              {t("staffName")}
            </label>
            <div className="input-wrap">
              <span className="input-icon">👤</span>
              <select
                id="report-staff"
                value={filterStaff}
                onChange={(e) => {
                  setFilterStaff(e.target.value);
                  loadReport(fromDate, toDate, e.target.value, filterCategory);
                }}
              >
                <option value="">-- {t("allStaff")} --</option>
                {staffList.map((e) => (
                  <option key={e._id} value={e.name}>
                    {e.name} {e.role ? `(${e.role})` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 4. Select Expense Category */}
          <div className="form-group">
            <label className="form-label" htmlFor="report-cat">
              {t("category")}
            </label>
            <div className="input-wrap">
              <span className="input-icon">🏷️</span>
              <select
                id="report-cat"
                value={filterCategory}
                onChange={(e) => {
                  setFilterCategory(e.target.value);
                  loadReport(fromDate, toDate, filterStaff, e.target.value);
                }}
              >
                <option value="">-- {t("allCategories")} --</option>
                {categoryList.map((c) => (
                  <option key={c._id || c.name} value={c.name}>
                    {categoryDisplay(c.name, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <DatePresets
          fromDate={fromDate}
          toDate={toDate}
          onSelect={(f, to) => {
            setFromDate(f);
            setToDate(to);
            loadReport(f, to, filterStaff, filterCategory);
          }}
        />

        {/* View / Download / Print Action Buttons */}
        <div
          style={{
            marginTop: "16px",
            display: "flex",
            gap: "10px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              loadReport(fromDate, toDate, filterStaff, filterCategory)
            }
            disabled={loadingReport}
          >
            <span>🔍</span>
            <span>
              {loadingReport
                ? lang === "gu"
                  ? "લોડ થઈ રહ્યું છે..."
                  : "Loading..."
                : t("viewReport")}
            </span>
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf || loadingReport}
            style={{
              background: "#10b981",
              borderColor: "#059669",
              color: "#fff",
              fontWeight: "700",
            }}
            title="Download A4 Expenses Report PDF"
          >
            <span>
              {downloadingPdf
                ? (lang === "gu" ? "PDF બની રહ્યું છે..." : t("generatingPdf"))
                : (lang === "gu" ? "PDF ડાઉનલોડ કરો" : t("downloadPdf"))}
            </span>
          </button>

          <button
            type="button"
            className="btn-secondary"
            onClick={handlePrint}
            disabled={downloadingPdf || loadingReport}
            style={{ fontWeight: "700" }}
            title="Print Expenses Report"
          >
            <span>{lang === "gu" ? "પ્રિન્ટ રિપોર્ટ" : t("printReport")}</span>
          </button>
        </div>
      </div>

      {/* 1. Dedicated Employee-Wise Expense Report */}
      {empReport && (
        <div style={{ marginTop: "24px" }}>
          {/* On-screen A4 sheet preview matching the official accounting format */}
          <div id="employee-expense-report-sheet" className="a4-sheet-container">
            {/* Business Letterhead */}
            <div className="a4-letterhead">
              <h1 className="a4-biz-name">
                {lang === "gu" && biz.nameGu ? biz.nameGu : (biz.name || "SHIV MINERALS")}
              </h1>
              {biz.addr && <p className="a4-biz-addr">{biz.addr}</p>}
              {biz.tel && <p className="a4-biz-phone">Mo: {biz.tel}</p>}
              <div className="a4-title-bar">
                <h2 className="a4-report-title">{t("empExpenseReport")}</h2>
              </div>
            </div>

            {/* Employee Metadata Block */}
            <div className="a4-meta-block">
              <div className="a4-meta-left">
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Name</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {empReport.employee?.name || filterStaff}
                    {empReport.employee?.role ? ` [ ${empReport.employee.role} ]` : ""}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Phone</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">{empReport.employee?.phone || "-"}</span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Period</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {empReport.fromDate} to {empReport.toDate}
                  </span>
                </div>
              </div>
              <div className="a4-meta-right">
                <span className="a4-page-num">Page No: 1 of 1</span>
              </div>
            </div>

            {/* Main Ledger Table (4 columns: Date, Category, Notes / Details, Debit (₹)) */}
            <table className="a4-expense-table">
              <thead>
                <tr>
                  <th style={{ width: "17%", textAlign: "left" }}>{t("date")}</th>
                  <th style={{ width: "21%", textAlign: "left" }}>{t("category")}</th>
                  <th style={{ width: "44%", textAlign: "left" }}>{t("notes")}</th>
                  <th style={{ width: "18%", textAlign: "right" }}>{t("debit")}</th>
                </tr>
              </thead>
              <tbody>
                {empReport.items && empReport.items.length > 0 ? (
                  empReport.items.map((i, idx) => (
                    <tr key={i._id || idx}>
                      <td className="a4-col-date">
                        {i.formattedDate || formatDMY(i.date)}
                      </td>
                      <td className="a4-col-cat">
                        {categoryDisplay(i.category, lang)}
                      </td>
                      <td className="a4-col-notes">
                        {i.notes || "-"}
                      </td>
                      <td className="a4-col-debit">
                        {formatAccountingNumber(i.amount)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="4" className="a4-empty-cell">
                      {t("noTransactions")}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="a4-total-row">
                  <td colSpan="3" className="a4-total-label">
                    {t("totalExpensesLabel")}:
                  </td>
                  <td className="a4-total-amount">
                    ₹ {formatAccountingNumber(empReport.totalExpenses)}
                  </td>
                </tr>
              </tfoot>
            </table>

            {/* Category-wise Total Expenses */}
            {categorySummary.length > 0 && (
              <div className="a4-category-summary">
                <h3 className="a4-cat-heading">Category-wise Total Expenses</h3>
                <hr className="a4-cat-hr" />
                <div className="a4-cat-list">
                  {categorySummary.map(([cat, info]) => (
                    <div key={cat} className="a4-cat-row">
                      <span className="a4-cat-name">{categoryDisplay(cat, lang)}</span>
                      <span className="a4-cat-dash">-</span>
                      <span className="a4-cat-amt">{formatAccountingNumber(info.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. General Expenses Report (When All Staff is selected) */}
      {report && (
        <div className="panel-card" style={{ marginTop: "20px" }}>
          <PrintHead />

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "12px",
              marginBottom: "16px",
            }}
          >
            <div>
              <h2
                style={{
                  fontSize: "22px",
                  fontWeight: "800",
                  margin: 0,
                }}
              >
                <span>{t("expReport")}</span>
              </h2>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "14px",
                  marginTop: "6px",
                  color: "var(--text-muted)",
                  fontSize: "13.5px",
                }}
              >
                <span>
                  <b>{dateOnly(fromDate)}</b> &rarr; <b>{dateOnly(toDate)}</b>
                </span>
                <span>
                  <b>{staffLabel}</b>
                </span>
                <span>
                  <b>{categoryLabel}</b>
                </span>
              </div>
            </div>

            <div className="noprint" style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn-primary"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf || loadingReport}
                style={{
                  background: "#10b981",
                  borderColor: "#059669",
                  color: "#ffffff",
                  fontWeight: "700",
                  padding: "9px 18px",
                }}
                title="Download Expenses Report A4 PDF"
              >
                <span>
                  {downloadingPdf
                    ? (lang === "gu" ? "PDF બની રહ્યું છે..." : "Generating PDF...")
                    : (lang === "gu" ? "PDF ડાઉનલોડ કરો" : t("downloadPdf"))}
                </span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrint}
                disabled={downloadingPdf || loadingReport}
                style={{ fontWeight: "700", padding: "9px 18px" }}
                title="Print Expenses Report"
              >
                <span>{lang === "gu" ? "પ્રિન્ટ રિપોર્ટ" : t("printReport")}</span>
              </button>
            </div>
          </div>

          {/* Financial Summary KPI Cards */}
          <div className="stats-grid" style={{ marginBottom: "16px" }}>
            <div
              className="stat-card"
              style={{
                borderLeft: "4px solid #ef4444",
              }}
            >
              <div className="stat-meta">
                <span
                  className="stat-label"
                  style={{ color: "var(--danger-text)" }}
                >
                  {filterCategory
                    ? `${categoryDisplay(filterCategory, lang)} ${t("total")}`
                    : (lang === "gu" ? "કુલ ખર્ચ" : "TOTAL EXPENSES")}
                </span>
                <span className="stat-value" style={{ color: "var(--danger)" }}>
                  {cur(filterCategory ? (report.filteredTotal ?? report.total) : report.total)}
                </span>
              </div>
            </div>
            <div className="stat-card" style={{ borderLeft: "4px solid #f59e0b" }}>
              <div className="stat-meta">
                <span className="stat-label">
                  {lang === "gu" ? "કુલ એન્ટ્રીઓ" : "Total Entries"}
                </span>
                <span className="stat-value">
                  {filterCategory
                    ? (report.items ? report.items.length : 0)
                    : (report.expenseCount ?? (report.items ? report.items.length : 0))}
                </span>
              </div>
            </div>

            {/* Dedicated Salary Advance / Udhaar Card (separated from operating expenses) */}
            {Number(report.advanceTotal || 0) > 0 && (!filterCategory || isSalaryAdvanceCat(filterCategory)) && (
              <div
                className="stat-card"
                style={{
                  borderLeft: "4px solid #eab308",
                }}
              >
                <div className="stat-meta">
                  <span
                    className="stat-label"
                    style={{ color: "#b45309" }}
                  >
                    {lang === "gu" ? "પગાર એડવાન્સ / ઉપાડ" : "Salary Advance (Udhaar)"}
                  </span>
                  <span className="stat-value" style={{ color: "#d97706" }}>
                    {cur(report.advanceTotal)}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Category Breakdown Pills */}
          {report.byCat && Object.keys(report.byCat).length > 0 && (
            <div className="noprint" style={{ marginBottom: "20px" }}>
              <div
                style={{
                  fontSize: "12.5px",
                  fontWeight: "700",
                  color: "var(--text-muted)",
                  textTransform: "uppercase",
                  letterSpacing: "0.5px",
                }}
              >
                {t("catBreakdown")}
              </div>
              <div className="category-pills-wrap">
                <button
                  type="button"
                  className={`category-pill ${!filterCategory ? "active" : ""}`}
                  onClick={() => {
                    setFilterCategory("");
                    loadReport(fromDate, toDate, filterStaff, "");
                  }}
                >
                  <span>{lang === "gu" ? "બધા ખર્ચ" : "All Expenses"}</span>
                  <span className="pill-amt">{cur(report.total)}</span>
                </button>
                {Object.entries(report.byCat).map(([cat, amt]) => {
                  const isAdv = isSalaryAdvanceCat(cat);
                  const isActive =
                    filterCategory &&
                    filterCategory.toLowerCase() === cat.toLowerCase();
                  return (
                    <button
                      key={cat}
                      type="button"
                      className={`category-pill ${isActive ? "active" : ""}`}
                      onClick={() => {
                        const next = isActive ? "" : cat;
                        setFilterCategory(next);
                        loadReport(fromDate, toDate, filterStaff, next);
                      }}
                      style={
                        isAdv
                          ? {
                              borderColor: isActive ? "var(--primary)" : "#f59e0b",
                              background: isActive ? "var(--primary)" : "#fffbeb",
                              color: isActive ? "#ffffff" : "#b45309",
                              fontWeight: "700",
                            }
                          : {}
                      }
                    >
                      <span>
                        {isAdv ? "🤝 " : ""}
                        {categoryDisplay(cat, lang)}
                        {isAdv ? (lang === "gu" ? " (ઉપાડ)" : " (Advance)") : ""}
                      </span>
                      <span
                        className="pill-amt"
                        style={
                          isAdv && !isActive
                            ? { background: "#fef3c7", color: "#b45309" }
                            : {}
                        }
                      >
                        {cur(amt)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* General Expense Table */}
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: "110px" }}>{t("date")}</th>
                  <th>{t("staffName")}</th>
                  <th>{t("category")}</th>
                  <th>{t("notes")}</th>
                  <th className="num" style={{ width: "130px" }}>
                    {t("amt")}
                  </th>
                  <th
                    className="noprint"
                    style={{ textAlign: "center", width: "70px" }}
                  >
                    {t("actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.items && report.items.length > 0 ? (
                  report.items.map((i) => (
                    <tr key={i._id}>
                      <td>
                        <b>{dateOnly(i.date)}</b>
                      </td>
                      <td>
                        <span
                          style={{ fontWeight: "600", color: "var(--primary)" }}
                        >
                          {i.name || "-"}
                        </span>
                      </td>
                      <td>
                        {isSalaryAdvanceCat(i.category) ? (
                          <span
                            className="category-badge"
                            style={{
                              background: "#fef3c7",
                              color: "#b45309",
                              border: "1px solid #fde68a",
                              fontWeight: "700",
                            }}
                          >
                            🤝 {lang === "gu" ? "પગાર એડવાન્સ (ઉપાડ)" : "Salary Advance (Udhaar)"}
                          </span>
                        ) : (
                          <span className="category-badge">
                            🏷️ {categoryDisplay(i.category, lang)}
                          </span>
                        )}
                      </td>
                      <td style={{ color: "var(--text-muted)" }}>
                        {i.notes || "-"}
                      </td>
                      <td
                        className="num font-mono"
                        style={{
                          color: isSalaryAdvanceCat(i.category) ? "#b45309" : "var(--danger)",
                          fontWeight: "700",
                          fontSize: "15px",
                        }}
                      >
                        {cur(i.amount)}
                      </td>
                      <td className="noprint" style={{ textAlign: "center" }}>
                        <button
                          type="button"
                          className="btn-del"
                          title={t("del")}
                          onClick={() => handleDeleteExpense(i._id)}
                        >
                          🗑️
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan="6"
                      style={{
                        textAlign: "center",
                        padding: "35px",
                        color: "var(--text-muted)",
                        fontSize: "14.5px",
                      }}
                    >
                      {t("none")}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                {filterCategory ? (
                  <tr
                    style={{
                      background: "var(--bg-card-subtle)",
                      fontWeight: "800",
                      fontSize: "15px",
                    }}
                  >
                    <th colSpan="4">
                      {isSalaryAdvanceCat(filterCategory) ? "🤝 " : ""}
                      {categoryDisplay(filterCategory, lang)} {t("total")}
                    </th>
                    <th
                      className="num font-mono"
                      style={{
                        color: isSalaryAdvanceCat(filterCategory) ? "#d97706" : "var(--danger)",
                        fontSize: "16px",
                      }}
                    >
                      {cur(report.filteredTotal ?? report.total)}
                    </th>
                    <th className="noprint" />
                  </tr>
                ) : (
                  <>
                    <tr
                      style={{
                        background: "var(--bg-card-subtle)",
                        fontWeight: "800",
                        fontSize: "15px",
                      }}
                    >
                      <th colSpan="4">{lang === "gu" ? "કુલ ધંધાકીય ખર્ચ (એડવાન્સ સિવાય)" : "Total Business Expenses (Excl. Advances)"}</th>
                      <th
                        className="num font-mono"
                        style={{ color: "var(--danger)", fontSize: "16px" }}
                      >
                        {cur(report.total)}
                      </th>
                      <th className="noprint" />
                    </tr>
                    {Number(report.advanceTotal || 0) > 0 && (
                      <tr
                        style={{
                          background: "#fffbeb",
                          fontWeight: "700",
                          fontSize: "14px",
                          color: "#b45309",
                        }}
                      >
                        <th colSpan="4">🤝 {lang === "gu" ? "કુલ પગાર એડવાન્સ / ઉપાડ (કર્મચારી ખાતાવહી)" : "Total Salary Advance / Udhaar (Employee Ledger)"}</th>
                        <th
                          className="num font-mono"
                          style={{ color: "#d97706", fontSize: "15px" }}
                        >
                          {cur(report.advanceTotal)}
                        </th>
                        <th className="noprint" />
                      </tr>
                    )}
                  </>
                )}
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Configure Categories Admin Modal */}
      {showManageModal && (
        <div className="modal-overlay" onClick={() => setShowManageModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                <span>⚙️</span>
                <span>{t("manageCategories")}</span>
              </h3>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: "16px" }}
                onClick={() => setShowManageModal(false)}
              >
                ✕
              </button>
            </div>

            <div className="modal-body">
              <form onSubmit={handleAddCategory} style={{ display: "flex", gap: "8px" }}>
                <input
                  type="text"
                  placeholder={t("newCategoryName")}
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  required
                  style={{ flex: 1 }}
                />
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={savingCat}
                  style={{ whiteSpace: "nowrap" }}
                >
                  <span>➕</span>
                  <span>{t("addCategory")}</span>
                </button>
              </form>

              <div
                style={{
                  fontSize: "13px",
                  fontWeight: "700",
                  color: "var(--text-muted)",
                  marginTop: "14px",
                }}
              >
                {lang === "gu" ? "હાલની કેટેગરીઓ:" : "Configured Categories:"}
              </div>
              <div className="cat-list-box">
                {categoryList.map((cat) => (
                  <div key={cat._id || cat.name} className="cat-list-item">
                    <span>🏷️ {categoryDisplay(cat.name, lang)}</span>
                    {cat._id && (
                      <button
                        type="button"
                        className="btn-del"
                        title="Delete category"
                        onClick={() => handleDeleteCategory(cat._id)}
                      >
                        🗑️
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div style={{ textAlign: "right", marginTop: "14px" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowManageModal(false)}
                >
                  {t("close")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Business Settings Modal */}
      {showBizModal && (
        <div className="modal-overlay" onClick={() => setShowBizModal(false)}>
          <div className="modal-card" style={{ maxWidth: "560px" }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>
                <span>🏢</span>
                <span>{t("businessSettings")}</span>
              </h3>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: "4px 10px", fontSize: "16px" }}
                onClick={() => setShowBizModal(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveBizSettings} className="modal-body">
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <div>
                  <label className="form-label">Business Name (EN)</label>
                  <input
                    type="text"
                    value={bizForm.name}
                    onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="form-label">પેઢીનું નામ (GU)</label>
                  <input
                    type="text"
                    value={bizForm.nameGu}
                    onChange={(e) => setBizForm({ ...bizForm, nameGu: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginTop: "10px" }}>
                <div>
                  <label className="form-label">Tagline (EN)</label>
                  <input
                    type="text"
                    value={bizForm.tagline}
                    onChange={(e) => setBizForm({ ...bizForm, tagline: e.target.value })}
                  />
                </div>
                <div>
                  <label className="form-label">ટેગલાઈન (GU)</label>
                  <input
                    type="text"
                    value={bizForm.taglineGu}
                    onChange={(e) => setBizForm({ ...bizForm, taglineGu: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ marginTop: "10px" }}>
                <label className="form-label">Address / સરનામું</label>
                <input
                  type="text"
                  value={bizForm.address}
                  onChange={(e) => setBizForm({ ...bizForm, address: e.target.value })}
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginTop: "10px" }}>
                <div>
                  <label className="form-label">Phone / Mobile</label>
                  <input
                    type="text"
                    value={bizForm.phone}
                    onChange={(e) => setBizForm({ ...bizForm, phone: e.target.value })}
                  />
                </div>
                <div>
                  <label className="form-label">GSTIN (Optional)</label>
                  <input
                    type="text"
                    value={bizForm.gstin}
                    onChange={(e) => setBizForm({ ...bizForm, gstin: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ marginTop: "10px" }}>
                <label className="form-label">Report Footer Note</label>
                <input
                  type="text"
                  value={bizForm.footerNote}
                  onChange={(e) => setBizForm({ ...bizForm, footerNote: e.target.value })}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowBizModal(false)}
                >
                  {t("close")}
                </button>
                <button type="submit" className="btn-primary" disabled={savingBiz}>
                  <span>💾</span>
                  <span>{savingBiz ? t("saving") : t("saveSettings")}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
