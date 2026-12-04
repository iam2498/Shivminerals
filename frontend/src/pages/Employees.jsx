import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, post, del, getPdfBlob } from '../api';
import { cur, dateOnly, monthStart, today, now, formatAccountingNumber } from '../utils';
import PrintHead from '../components/PrintHead';
import DatePresets from '../components/DatePresets';

export default function Employees() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const initialId = id || searchParams.get('id') || searchParams.get('employee') || '';

  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [employees, setEmployees] = useState([]);
  const [selectedEmpId, setSelectedEmpId] = useState(initialId);
  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [includeExpenses, setIncludeExpenses] = useState(true);
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [biz, setBiz] = useState({
    name: 'SHIV MINERALS',
    nameGu: 'શિવ મિનરલ્સ',
    addr: 'At & Po. Ranasan, Tal. Vijapur, Dist. Mehsana, Gujarat',
    tel: '9898012345',
  });

  // Collapsible panels for quick actions
  const [showAddEmp, setShowAddEmp] = useState(false);
  const [showAddEntry, setShowAddEntry] = useState(false);

  // Form State for Add New Employee
  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpPhone, setNewEmpPhone] = useState('');
  const [newEmpRole, setNewEmpRole] = useState('');
  const [savingEmp, setSavingEmp] = useState(false);

  // Form State for Salary / Advance Entry
  const [entryDate, setEntryDate] = useState(now());
  const [entryType, setEntryType] = useState('earned');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryNotes, setEntryNotes] = useState('');
  const [savingEntry, setSavingEntry] = useState(false);

  const loadEmployees = async () => {
    try {
      const es = await api('employees');
      setEmployees(es || []);
      return es || [];
    } catch (err) {
      console.error(err);
      return [];
    }
  };

  const loadStatement = async (
    eid = selectedEmpId,
    fr = fromDate,
    to = toDate,
    incExp = includeExpenses
  ) => {
    if (!eid) {
      setStatement(null);
      return;
    }
    setLoading(true);
    try {
      const data = await api(
        `empstatement?employee=${eid}&from=${fr}&to=${to}&includeExpenses=${incExp}`
      );
      setStatement(data);
    } catch (err) {
      toast(err.message || 'Failed to load employee statement');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Load business settings for letterhead
    api('settings/business')
      .then((data) => {
        if (data && data.name) {
          setBiz({
            name: data.name,
            nameGu: data.nameGu,
            addr: data.address,
            tel: data.phone,
          });
        }
      })
      .catch((err) => console.log('Business settings load:', err));
  }, []);

  useEffect(() => {
    async function init() {
      const list = await loadEmployees();
      let targetId = initialId;
      if (!targetId && list && list.length > 0) {
        targetId = list[0]._id;
      }
      if (targetId) {
        setSelectedEmpId(targetId);
        loadStatement(targetId, fromDate, toDate, includeExpenses);
      }
    }
    init();
  }, [initialId]);

  const handleDownloadPdf = async () => {
    if (!selectedEmpId || !statement) {
      toast(lang === 'gu' ? 'કર્મચારી પસંદ કરો' : 'Please select an employee');
      return;
    }
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...');
    try {
      const url = `empstatement/pdf?employee=${encodeURIComponent(selectedEmpId)}&from=${fromDate}&to=${toDate}&includeExpenses=${includeExpenses}`;
      const blob = await getPdfBlob(url);
      const empName = statement.employee?.name || 'Employee';
      const cleanName = empName.replace(/[^a-zA-Z0-9_\-]/g, '_');
      const filename = `Employee_Statement_${cleanName}_${fromDate}_${toDate}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!' : 'Employee statement PDF downloaded successfully!');
    } catch (err) {
      console.error('PDF download error:', err);
      toast('Failed to download PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (!selectedEmpId || !statement) {
      toast(lang === 'gu' ? 'કર્મચારી પસંદ કરો' : 'Please select an employee');
      return;
    }
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે ઓરિજિનલ PDF તૈયાર થઈ રહ્યું છે...' : 'Opening original report PDF for printing...');
    try {
      const url = `empstatement/pdf?employee=${encodeURIComponent(selectedEmpId)}&from=${fromDate}&to=${toDate}&includeExpenses=${includeExpenses}`;
      const blob = await getPdfBlob(url);
      const blobUrl = window.URL.createObjectURL(blob);
      const printWin = window.open(blobUrl, '_blank');
      if (printWin) {
        printWin.focus();
      } else {
        toast('Popup blocked: please allow popups to open the PDF print view');
      }
    } catch (err) {
      console.error('Print PDF error:', err);
      toast('Failed to open PDF: ' + (err.message || 'Error'));
    }
  };

  const handleSelectEmployee = (eid) => {
    setSelectedEmpId(eid);
    if (eid) {
      loadStatement(eid, fromDate, toDate, includeExpenses);
    } else {
      setStatement(null);
    }
  };

  const handleToggleExpenses = (checked) => {
    setIncludeExpenses(checked);
    if (selectedEmpId) {
      loadStatement(selectedEmpId, fromDate, toDate, checked);
    }
  };

  const handleAddEmployee = async (e) => {
    e.preventDefault();
    if (!newEmpName.trim()) {
      toast(lang === 'gu' ? 'કર્મચારીનું નામ દાખલ કરો' : 'Employee name is required');
      return;
    }
    setSavingEmp(true);
    try {
      const created = await post('employees', {
        name: newEmpName.trim(),
        phone: newEmpPhone.trim(),
        role: newEmpRole.trim(),
      });
      toast(lang === 'gu' ? 'કર્મચારી ઉમેરાઈ ગયા' : 'Staff member added successfully!');
      setNewEmpName('');
      setNewEmpPhone('');
      setNewEmpRole('');
      setShowAddEmp(false);
      await loadEmployees();
      if (created && created._id) {
        setSelectedEmpId(created._id);
        loadStatement(created._id, fromDate, toDate, includeExpenses);
      }
    } catch (err) {
      toast(err.message || 'Error creating employee');
    } finally {
      setSavingEmp(false);
    }
  };

  const handleAddEntry = async (e) => {
    e.preventDefault();
    if (!selectedEmpId) {
      toast(t('pickemp'));
      return;
    }
    const amt = Number(entryAmount);
    if (!amt || amt <= 0) {
      toast(lang === 'gu' ? 'માન્ય રકમ દાખલ કરો' : 'Enter a valid positive amount');
      return;
    }
    setSavingEntry(true);
    try {
      await post('empentries', {
        employee: selectedEmpId,
        date: entryDate,
        type: entryType,
        amount: amt,
        notes: entryNotes.trim(),
      });
      toast(lang === 'gu' ? 'એન્ટ્રી સચવાઈ ગઈ' : 'Entry saved successfully!');
      setEntryAmount('');
      setEntryNotes('');
      setShowAddEntry(false);
      loadStatement(selectedEmpId, fromDate, toDate, includeExpenses);
    } catch (err) {
      toast(err.message || 'Error saving entry');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleDeleteEntry = async (item) => {
    if (!item || !item._id) return;
    if (item.isExpense) {
      toast(
        lang === 'gu'
          ? 'ખર્ચ એન્ટ્રી બદલવા માટે ખર્ચ મોડ્યુલનો ઉપયોગ કરો'
          : 'To manage or delete expenses, please use the Expenses module'
      );
      return;
    }
    if (!window.confirm(lang === 'gu' ? 'શું તમે આ એન્ટ્રી કાઢી નાખવા માંગો છો?' : 'Are you sure you want to delete this entry?')) {
      return;
    }
    try {
      const endpoint = item.source === 'expense' ? 'expenses' : 'empentries';
      await del(endpoint, item._id);
      toast(lang === 'gu' ? 'એન્ટ્રી કાઢી નાખવામાં આવી' : 'Entry deleted successfully');
      loadStatement(selectedEmpId, fromDate, toDate, includeExpenses);
      loadEmployees();
    } catch (err) {
      toast(err.message);
    }
  };

  const currentEmp = statement?.employee || employees.find((e) => e._id === selectedEmpId);

  return (
    <div>
      {/* Top Header & Action Controls */}
      <div
        className="noprint"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '20px',
        }}
      >
        <div>
          <h1
            style={{
              fontSize: '24px',
              fontWeight: '800',
              margin: '0 0 4px 0',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <span>🧑‍🏭</span>
            <span>{lang === 'gu' ? 'કર્મચારી પાર્ટી લેજર / ખાતાવહી' : 'Employee Party Ledger'}</span>
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
            {lang === 'gu'
              ? 'પગાર, ઉપાડ, ચુકવણી અને ખર્ચ સહિતનો સંપૂર્ણ રિપોર્ટ'
              : 'Complete statement including salary earned, payments, advances, and expenses'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              setShowAddEmp(!showAddEmp);
              setShowAddEntry(false);
            }}
            style={{ padding: '8px 16px', fontSize: '13px', fontWeight: '700' }}
          >
            <span>👤</span>
            <span>{showAddEmp ? (lang === 'gu' ? 'બંધ કરો' : 'Close Form') : `+ ${lang === 'gu' ? 'નવા કર્મચારી' : 'Add Staff'}`}</span>
          </button>

          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setShowAddEntry(!showAddEntry);
              setShowAddEmp(false);
            }}
            style={{ padding: '8px 16px', fontSize: '13px', fontWeight: '700' }}
          >
            <span>💵</span>
            <span>{showAddEntry ? (lang === 'gu' ? 'બંધ કરો' : 'Close Form') : `+ ${lang === 'gu' ? 'પગાર / ઉપાડ એન્ટ્રી' : 'Add Salary/Advance'}`}</span>
          </button>
        </div>
      </div>

      {/* Collapsible: Add New Staff Member */}
      {showAddEmp && (
        <div className="panel-card noprint" style={{ marginBottom: '20px', borderLeft: '4px solid var(--primary)' }}>
          <div className="panel-title" style={{ fontSize: '16px', marginBottom: '14px' }}>
            <span>👤</span>
            <span>{lang === 'gu' ? 'નવા કર્મચારી ઉમેરો' : 'Add New Staff Member'}</span>
          </div>
          <form onSubmit={handleAddEmployee}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="new-emp-name">
                  {lang === 'gu' ? 'કર્મચારીનું નામ' : 'Employee Name'} *
                </label>
                <div className="input-wrap">
                  <span className="input-icon">👤</span>
                  <input
                    id="new-emp-name"
                    type="text"
                    value={newEmpName}
                    onChange={(e) => setNewEmpName(e.target.value)}
                    placeholder="e.g. Ramesh Patel"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="new-emp-phone">
                  {lang === 'gu' ? 'મોબાઈલ નંબર' : 'Phone Number'}
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📞</span>
                  <input
                    id="new-emp-phone"
                    type="tel"
                    value={newEmpPhone}
                    onChange={(e) => setNewEmpPhone(e.target.value)}
                    placeholder="10-digit mobile"
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="new-emp-role">
                  {lang === 'gu' ? 'હોદ્દો / કામ' : 'Designation / Role'}
                </label>
                <div className="input-wrap">
                  <span className="input-icon">💼</span>
                  <input
                    id="new-emp-role"
                    type="text"
                    value={newEmpRole}
                    onChange={(e) => setNewEmpRole(e.target.value)}
                    placeholder="e.g. Operator / Driver / Helper"
                  />
                </div>
              </div>
            </div>

            <div style={{ marginTop: '14px', display: 'flex', gap: '10px' }}>
              <button type="submit" className="btn-primary" disabled={savingEmp}>
                {savingEmp ? (lang === 'gu' ? 'સેવ થઈ રહ્યું છે...' : 'Saving...') : `💾 ${lang === 'gu' ? 'કર્મચારી સેવ કરો' : 'Save Staff'}`}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setShowAddEmp(false)}>
                {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Collapsible: Add Salary / Advance Entry */}
      {showAddEntry && (
        <div className="panel-card noprint" style={{ marginBottom: '20px', borderLeft: '4px solid var(--success)' }}>
          <div className="panel-title" style={{ fontSize: '16px', marginBottom: '14px' }}>
            <span>💵</span>
            <span>{lang === 'gu' ? 'પગાર / ઉપાડ / ચુકવણી એન્ટ્રી ઉમેરો' : 'Add Salary, Advance or Payment Entry'}</span>
          </div>
          <form onSubmit={handleAddEntry}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="entry-emp-select">
                  {lang === 'gu' ? 'કર્મચારી' : 'Employee'} *
                </label>
                <div className="input-wrap">
                  <span className="input-icon">👤</span>
                  <select
                    id="entry-emp-select"
                    value={selectedEmpId}
                    onChange={(e) => setSelectedEmpId(e.target.value)}
                    required
                  >
                    <option value="">-- {t('pickemp')} --</option>
                    {employees.map((e) => (
                      <option key={e._id} value={e._id}>
                        {e.name} {e.role ? `(${e.role})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="entry-type-select">
                  {lang === 'gu' ? 'પ્રકાર' : 'Entry Type'} *
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📋</span>
                  <select
                    id="entry-type-select"
                    value={entryType}
                    onChange={(e) => setEntryType(e.target.value)}
                  >
                    <option value="earned">💼 {lang === 'gu' ? 'પગાર જમા (Earned Salary - Credit)' : 'Salary Earned (Credit)'}</option>
                    <option value="paid">💵 {lang === 'gu' ? 'પગાર ચુકવણી (Salary Paid - Debit)' : 'Salary Paid (Debit)'}</option>
                    <option value="advance">🤝 {lang === 'gu' ? 'ઉપાડ / એડવાન્સ (Advance/Udhaar - Debit)' : 'Advance / Udhaar (Debit)'}</option>
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="entry-dt">
                  {lang === 'gu' ? 'તારીખ અને સમય' : 'Date & Time'}
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📅</span>
                  <input
                    id="entry-dt"
                    type="datetime-local"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="entry-amt">
                  {lang === 'gu' ? 'રકમ (₹)' : 'Amount (₹)'} *
                </label>
                <div className="input-wrap">
                  <span className="input-icon">₹</span>
                  <input
                    id="entry-amt"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={entryAmount}
                    onChange={(e) => setEntryAmount(e.target.value)}
                    placeholder="0.00"
                    required
                  />
                </div>
              </div>

              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <label className="form-label" htmlFor="entry-note">
                  {lang === 'gu' ? 'વિગત / નોંધ' : 'Notes / Remarks'}
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📝</span>
                  <input
                    id="entry-note"
                    type="text"
                    value={entryNotes}
                    onChange={(e) => setEntryNotes(e.target.value)}
                    placeholder="e.g. Diwali advance, Monthly salary, Site allowance"
                  />
                </div>
              </div>
            </div>

            <div style={{ marginTop: '14px', display: 'flex', gap: '10px' }}>
              <button type="submit" className="btn-primary" disabled={savingEntry}>
                {savingEntry ? (lang === 'gu' ? 'સેવ થઈ રહ્યું છે...' : 'Saving...') : `💾 ${lang === 'gu' ? 'એન્ટ્રી સેવ કરો' : 'Save Entry'}`}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setShowAddEntry(false)}>
                {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Main Filter Controller Card */}
      <div className="panel-card noprint" style={{ marginBottom: '20px' }}>
        <div className="form-grid">
          {/* Employee Picker */}
          <div className="form-group">
            <label className="form-label" htmlFor="ledger-emp-select">
              {lang === 'gu' ? 'કર્મચારી પસંદ કરો' : 'Select Employee'} *
            </label>
            <div className="input-wrap">
              <span className="input-icon">👤</span>
              <select
                id="ledger-emp-select"
                value={selectedEmpId}
                onChange={(e) => handleSelectEmployee(e.target.value)}
              >
                <option value="">-- {t('pickemp')} --</option>
                {employees.map((e) => (
                  <option key={e._id} value={e._id}>
                    {e.name} {e.role ? `(${e.role})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* From Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="ledger-from-date">
              {t('from')}
            </label>
            <div className="input-wrap">
              <span className="input-icon">📅</span>
              <input
                id="ledger-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
          </div>

          {/* To Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="ledger-to-date">
              {t('to')}
            </label>
            <div className="input-wrap">
              <span className="input-icon">📅</span>
              <input
                id="ledger-to-date"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Quick Date Presets Capsule */}
        <DatePresets
          fromDate={fromDate}
          toDate={toDate}
          onSelect={(f, to) => {
            setFromDate(f);
            setToDate(to);
            if (selectedEmpId) {
              loadStatement(selectedEmpId, f, to, includeExpenses);
            }
          }}
        />

        {/* Action Controls & Options */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            marginTop: '14px',
            paddingTop: '12px',
            borderTop: '1px solid var(--border-color)',
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '13.5px',
              fontWeight: '700',
              cursor: 'pointer',
              color: 'var(--text-main)',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={includeExpenses}
              onChange={(e) => handleToggleExpenses(e.target.checked)}
              style={{ width: '18px', height: '18px', cursor: 'pointer' }}
            />
            <span>{lang === 'gu' ? 'કર્મચારીના ખર્ચ અને ઉપાડ સામેલ કરો (Include Expenses & Withdrawals)' : 'Include Expenses & Personal Withdrawals'}</span>
          </label>

          <button
            type="button"
            className="btn-primary"
            onClick={() => loadStatement(selectedEmpId, fromDate, toDate, includeExpenses)}
            disabled={loading || !selectedEmpId}
          >
            <span>{loading ? (lang === 'gu' ? 'લોડ થઈ રહ્યું છે...' : 'Loading...') : (lang === 'gu' ? 'ખાતાવહી બતાવો' : 'View Statement')}</span>
          </button>
        </div>
      </div>

      {/* Statement Report Section */}
      {statement && (
        <div>
          {/* Action Bar with Title, Badges & Print / Download Controls */}
          <div
            className="noprint"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
              marginBottom: '16px',
              marginTop: '20px',
            }}
          >
            <div>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: '800' }}>
                {statement.employee?.name} {lang === 'gu' ? 'ખાતાવહી રિપોર્ટ' : 'Statement Report'}
              </h3>
              <div style={{ display: 'flex', gap: '8px', marginTop: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <span
                  style={{
                    background: '#f1f5f9',
                    color: '#475569',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontSize: '12px',
                    fontWeight: '600',
                  }}
                >
                  {dateOnly(fromDate)} &rarr; {dateOnly(toDate)}
                </span>
                <span
                  style={{
                    background: '#f1f5f9',
                    color: '#475569',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    fontSize: '12px',
                    fontWeight: '600',
                  }}
                >
                  {statement.items ? statement.items.length : 0} {lang === 'gu' ? 'એન્ટ્રીઓ' : 'entries'}
                </span>
                <span
                  style={{
                    background: statement.pending > 0 ? '#fef2f2' : '#f0fdf4',
                    color: statement.pending > 0 ? '#dc2626' : '#16a34a',
                    padding: '2px 8px',
                    borderRadius: '4px',
                    border: `1px solid ${statement.pending > 0 ? '#fca5a5' : '#bbf7d0'}`,
                    fontWeight: '700',
                  }}
                >
                  {lang === 'gu' ? 'કુલ બાકી' : 'Final Due'}: {cur(statement.pending)}
                </span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className="btn-primary"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf || loading}
                style={{
                  background: '#10b981',
                  borderColor: '#059669',
                  color: '#ffffff',
                  fontWeight: '700',
                  padding: '9px 18px',
                }}
                title="Download Employee Statement A4 PDF"
              >
                <span>{downloadingPdf ? (lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...') : (lang === 'gu' ? 'PDF ડાઉનલોડ કરો' : 'Download PDF')}</span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrint}
                style={{ fontWeight: '700', padding: '9px 18px' }}
                title="Print Employee Statement Report"
              >
                <span>{lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}</span>
              </button>
            </div>
          </div>

          {/* On-screen A4 Sheet Container matching official accounting print format */}
          <div id="employee-statement-sheet" className="a4-sheet-container">
            {/* Letterhead Top Section */}
            <div className="a4-letterhead">
              <h1 className="a4-biz-name">
                {lang === 'gu' && biz.nameGu ? biz.nameGu : (biz.name || 'SHIV MINERALS')}
              </h1>
              {biz.addr && <p className="a4-biz-addr">{biz.addr}</p>}
              {biz.tel && <p className="a4-biz-phone">Mo: {biz.tel}</p>}
              <div className="a4-title-bar">
                <h2 className="a4-report-title">
                  {lang === 'gu' ? 'કર્મચારી ખાતાવહી સ્ટેટમેન્ટ (EMPLOYEE STATEMENT)' : 'EMPLOYEE STATEMENT / PARTY LEDGER'}
                </h2>
              </div>
            </div>

            {/* Employee Metadata Block */}
            <div className="a4-meta-block">
              <div className="a4-meta-left">
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Employee</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val" style={{ fontWeight: '700', fontSize: '13.5px' }}>
                    {statement.employee?.name}
                    {statement.employee?.role && (
                      <span style={{ fontWeight: '500', color: '#64748b', marginLeft: '6px', fontSize: '12px' }}>
                        [{statement.employee.role}]
                      </span>
                    )}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Phone</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {statement.employee?.phone || '-'}
                    {statement.employee?.phone && (
                      <span className="noprint" style={{ marginLeft: '8px' }}>
                        <a href={`tel:${statement.employee.phone}`} className="action-icon-btn" title="Call" style={{ marginRight: '4px' }}>📞</a>
                        <a href={`https://wa.me/91${statement.employee.phone}`} target="_blank" rel="noreferrer" className="action-icon-btn" title="WhatsApp">💬</a>
                      </span>
                    )}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Address</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">{statement.employee?.address || '-'}</span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Period</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {dateOnly(fromDate)} {lang === 'gu' ? 'થી' : 'to'} {dateOnly(toDate)}
                  </span>
                </div>
              </div>
              <div className="a4-meta-right" style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: '#64748b' }}>
                  {lang === 'gu' ? 'શરૂઆતની બાકી (ઓપનિંગ)' : 'Opening Balance'}
                </div>
                <div
                  style={{
                    fontSize: '18px',
                    fontWeight: '800',
                    fontFamily: 'var(--font-mono)',
                    marginTop: '2px',
                    color: statement.opening > 0 ? '#b91c1c' : (statement.opening < 0 ? '#15803d' : '#0f172a'),
                  }}
                >
                  ₹ {formatAccountingNumber(statement.opening)}
                </div>
                <div style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '1px' }}>
                  {lang === 'gu' ? `(${dateOnly(fromDate)} પહેલાં)` : `(Before ${dateOnly(fromDate)})`}
                </div>
              </div>
            </div>

            {/* Main Ledger Table (6 columns with accounting borders - Optimized for single-line fit) */}
            <table className="a4-expense-table a4-party-ledger-table">
              <thead>
                <tr>
                  <th style={{ width: '10%', textAlign: 'left' }}>{t('date')}</th>
                  <th style={{ width: '36%', textAlign: 'left' }}>{lang === 'gu' ? 'વિગત / વર્ણન' : 'Details / Particulars'}</th>
                  <th style={{ width: '14%', textAlign: 'left' }}>{lang === 'gu' ? 'પ્રકાર' : 'Type'}</th>
                  <th style={{ width: '13%', textAlign: 'right' }}>{lang === 'gu' ? 'જમા (Credit)' : 'Credit (₹)'}</th>
                  <th style={{ width: '13%', textAlign: 'right' }}>{lang === 'gu' ? 'ઉધાર (Debit)' : 'Debit (₹)'}</th>
                  <th style={{ width: '14%', textAlign: 'right' }}>{lang === 'gu' ? 'બાકી બેલેન્સ' : 'Balance (₹)'}</th>
                  <th className="noprint" style={{ width: '28px', textAlign: 'center' }}>✕</th>
                </tr>
              </thead>
              <tbody>
                {statement.items && statement.items.length > 0 ? (
                  (() => {
                    let runningBal = Number(statement.opening || 0);
                    return statement.items.map((i) => {
                      const isEarned = i.type === 'earned';
                      const amt = Number(i.amount || 0);
                      if (isEarned) {
                        runningBal += amt;
                      } else {
                        runningBal -= amt;
                      }

                      return (
                        <tr key={i._id}>
                          <td className="a4-col-date">{dateOnly(i.date)}</td>
                          <td className="a4-col-notes">
                            {i.isExpense ? (
                              <span>
                                <b style={{ color: '#b91c1c' }}>{i.category}</b>
                                {i.notes && <span style={{ color: '#475569', marginLeft: '6px' }}>({i.notes})</span>}
                              </span>
                            ) : i.type === 'earned' ? (
                              <span>
                                <b style={{ color: '#15803d' }}>{lang === 'gu' ? 'પગાર જમા' : 'Salary Earned'}</b>
                                {i.notes && <span style={{ color: '#475569', marginLeft: '6px' }}>({i.notes})</span>}
                              </span>
                            ) : i.type === 'paid' ? (
                              <span>
                                <b style={{ color: '#0284c7' }}>{lang === 'gu' ? 'પગાર ચુકવણી' : 'Salary Paid'}</b>
                                {i.notes && <span style={{ color: '#475569', marginLeft: '6px' }}>({i.notes})</span>}
                              </span>
                            ) : (
                              <span>
                                <b style={{ color: '#d97706' }}>{lang === 'gu' ? 'ઉપાડ / એડવાન્સ' : 'Advance / Udhaar'}</b>
                                {i.notes && <span style={{ color: '#475569', marginLeft: '6px' }}>({i.notes})</span>}
                              </span>
                            )}
                          </td>
                          <td>
                            {i.isExpense ? (
                              <span
                                style={{
                                  background: '#ffe4e6',
                                  color: '#be123c',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                }}
                              >
                                {lang === 'gu' ? 'ખર્ચ' : 'Expense'}
                              </span>
                            ) : i.type === 'earned' ? (
                              <span
                                style={{
                                  background: '#dcfce7',
                                  color: '#15803d',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                }}
                              >
                                {lang === 'gu' ? 'પગાર' : 'Salary'}
                              </span>
                            ) : i.type === 'paid' ? (
                              <span
                                style={{
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                }}
                              >
                                {lang === 'gu' ? 'ચુકવણી' : 'Payment'}
                              </span>
                            ) : (
                              <span
                                style={{
                                  background: '#fef3c7',
                                  color: '#b45309',
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  fontSize: '11px',
                                  fontWeight: '700',
                                }}
                              >
                                {lang === 'gu' ? 'ઉપાડ' : 'Advance'}
                              </span>
                            )}
                          </td>
                          <td className="a4-col-debit" style={{ color: isEarned ? '#15803d' : 'inherit', fontWeight: isEarned ? '700' : 'normal' }}>
                            {isEarned ? formatAccountingNumber(amt) : '-'}
                          </td>
                          <td className="a4-col-debit" style={{ color: !isEarned ? '#b91c1c' : 'inherit', fontWeight: !isEarned ? '700' : 'normal' }}>
                            {!isEarned ? formatAccountingNumber(amt) : '-'}
                          </td>
                          <td
                            className="a4-col-debit"
                            style={{
                              fontWeight: '700',
                              color: runningBal > 0 ? '#b91c1c' : '#15803d',
                            }}
                          >
                            {formatAccountingNumber(runningBal)}
                          </td>
                          <td className="noprint" style={{ textAlign: 'center' }}>
                            {!i.isExpense ? (
                              <button
                                type="button"
                                className="btn-del"
                                title={t('del')}
                                onClick={() => handleDeleteEntry(i)}
                              >
                                ✕
                              </button>
                            ) : (
                              <Link
                                to={`/exp?staff=${encodeURIComponent(statement.employee?.name || '')}`}
                                title={lang === 'gu' ? 'ખર્ચ મોડ્યુલ જુઓ' : 'View in Expense Module'}
                                style={{ textDecoration: 'none', fontSize: '11px', color: 'var(--primary)', fontWeight: '600' }}
                              >
                                View
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    });
                  })()
                ) : (
                  <tr>
                    <td colSpan="7" className="a4-empty-cell">
                      {t('none')}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="a4-total-row">
                  <td colSpan="3" className="a4-total-label">
                    {t('total')}:
                  </td>
                  <td className="a4-total-amount" style={{ color: '#15803d' }}>
                    ₹ {formatAccountingNumber(statement.earned)}
                  </td>
                  <td className="a4-total-amount" style={{ color: '#b91c1c' }}>
                    ₹ {formatAccountingNumber(statement.totalDebit || statement.paid + statement.advance + (statement.expenses || 0))}
                  </td>
                  <td className="a4-total-amount" style={{ color: statement.pending > 0 ? '#b91c1c' : '#15803d' }}>
                    ₹ {formatAccountingNumber(statement.pending)}
                  </td>
                  <td className="noprint" />
                </tr>
              </tfoot>
            </table>

            {/* Bottom Footer: Page No at bottom right */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px', paddingTop: '8px' }}>
              <span className="a4-page-num" style={{ fontSize: '11.5px', color: '#64748b' }}>
                Page No: 1 of 1
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
