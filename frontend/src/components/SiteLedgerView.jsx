import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, post, put, del, getPdfBlob } from '../api';
import { n, cur, dt, formatAccountingNumber, monthStart, today } from '../utils';
import PrintHead from './PrintHead';
import DatePresets from './DatePresets';

export default function SiteLedgerView({ initialSiteId }) {
  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [sites, setSites] = useState([]);
  const [selectedSiteId, setSelectedSiteId] = useState(initialSiteId || '');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [siteReport, setSiteReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Table filters
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'pending' | 'settled'
  const [tableSearch, setTableSearch] = useState('');

  // Add / Edit Site Modal
  const [showSiteModal, setShowSiteModal] = useState(false);
  const [siteModalMode, setSiteModalMode] = useState('add'); // 'add' | 'edit'
  const [siteFormId, setSiteFormId] = useState('');
  const [siteFormName, setSiteFormName] = useState('');
  const [siteFormContact, setSiteFormContact] = useState('');
  const [siteFormPhone, setSiteFormPhone] = useState('');
  const [siteFormAddress, setSiteFormAddress] = useState('');
  const [siteFormRate, setSiteFormRate] = useState('');
  const [siteFormNotes, setSiteFormNotes] = useState('');
  const [savingSite, setSavingSite] = useState(false);

  // Monthly Settlement Modal
  const [showSettlementModal, setShowSettlementModal] = useState(false);
  const [unsettledData, setUnsettledData] = useState(null);
  const [loadingUnsettled, setLoadingUnsettled] = useState(false);
  const [selectedLoadIds, setSelectedLoadIds] = useState(new Set());
  const [settlementType, setSettlementType] = useState('rate_per_ton'); // 'rate_per_ton' | 'manual_amount'
  const [agreedRate, setAgreedRate] = useState('');
  const [agreedManualAmount, setAgreedManualAmount] = useState('');
  const [settlementNotes, setSettlementNotes] = useState('');
  const [savingSettlement, setSavingSettlement] = useState(false);

  // Site Payment Modal
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [payMode, setPayMode] = useState('Bank / RTGS');
  const [payNotes, setPayNotes] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  // Load registered sites
  const loadSites = async (preferId = null) => {
    try {
      const ss = await api('sites');
      const sorted = (ss || []).sort((a, b) => a.name.localeCompare(b.name));
      setSites(sorted);
      if (preferId) {
        setSelectedSiteId(preferId);
      } else if (sorted.length > 0 && !selectedSiteId) {
        setSelectedSiteId(sorted[0]._id);
      }
      return sorted;
    } catch (err) {
      console.error('Failed to load sites:', err);
      return [];
    }
  };

  // Load site report
  const loadSiteReport = async (sid = selectedSiteId, fr = fromDate, to = toDate) => {
    if (!sid) {
      setSiteReport(null);
      return;
    }
    setLoading(true);
    try {
      const data = await api(`sites/${sid}/report?from=${fr}&to=${to}`);
      setSiteReport(data);
    } catch (err) {
      console.error('Failed to load site report:', err);
      toast('Failed to load site report: ' + (err.message || 'Error'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSites();
  }, []);

  useEffect(() => {
    if (selectedSiteId) {
      loadSiteReport(selectedSiteId, fromDate, toDate);
    }
  }, [selectedSiteId, fromDate, toDate]);

  // Open Add Site Modal
  const handleOpenAddSite = () => {
    setSiteModalMode('add');
    setSiteFormId('');
    setSiteFormName('');
    setSiteFormContact('');
    setSiteFormPhone('');
    setSiteFormAddress('');
    setSiteFormRate('');
    setSiteFormNotes('');
    setShowSiteModal(true);
  };

  // Open Edit Site Modal
  const handleOpenEditSite = () => {
    if (!selectedSiteId || !siteReport?.site) return;
    const s = siteReport.site;
    setSiteModalMode('edit');
    setSiteFormId(s._id);
    setSiteFormName(s.name || '');
    setSiteFormContact(s.contactPerson || '');
    setSiteFormPhone(s.phone || '');
    setSiteFormAddress(s.address || '');
    setSiteFormRate(s.defaultRate ? String(s.defaultRate) : '');
    setSiteFormNotes(s.notes || '');
    setShowSiteModal(true);
  };

  // Delete Site Handler
  const [deletingSite, setDeletingSite] = useState(false);
  const handleDeleteSite = async () => {
    if (!selectedSiteId) return;
    const sName = currentSite?.name || 'Selected Site';
    const confirmText = lang === 'gu'
      ? `શું તમે ખરેખર સાઇટ "${sName}" ડિલીટ કરવા માંગો છો?`
      : `Are you sure you want to delete site "${sName}"?`;
    if (!window.confirm(confirmText)) return;

    setDeletingSite(true);
    try {
      await del(`sites/${selectedSiteId}`);
      toast(lang === 'gu' ? `સાઇટ "${sName}" ડિલીટ થઈ ગઈ!` : `Site "${sName}" deleted successfully!`);
      const ss = await api('sites');
      const sorted = (ss || []).sort((a, b) => a.name.localeCompare(b.name));
      setSites(sorted);
      const nextId = sorted.length > 0 ? sorted[0]._id : '';
      setSelectedSiteId(nextId);
      if (nextId) {
        await loadSiteReport(nextId, fromDate, toDate);
      } else {
        setSiteReport(null);
      }
    } catch (err) {
      toast(err.message || 'Error deleting site');
    } finally {
      setDeletingSite(false);
    }
  };

  // Save Site (Create or Update)
  const handleSaveSite = async (e) => {
    e.preventDefault();
    const cleanName = siteFormName.trim();
    if (!cleanName) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટનું નામ દાખલ કરો' : 'Please enter site name');
      return;
    }
    setSavingSite(true);
    try {
      const payload = {
        name: cleanName,
        contactPerson: siteFormContact.trim(),
        phone: siteFormPhone.trim(),
        address: siteFormAddress.trim(),
        defaultRate: Math.max(0, Number(siteFormRate) || 0),
        notes: siteFormNotes.trim(),
      };

      if (siteModalMode === 'add') {
        const created = await post('sites', payload);
        toast(lang === 'gu' ? `નવી સાઇટ "${created.name}" ઉમેરાઈ!` : `Site "${created.name}" created!`);
        setShowSiteModal(false);
        setSiteFormName('');
        setSiteFormContact('');
        setSiteFormPhone('');
        setSiteFormAddress('');
        setSiteFormRate('');
        setSiteFormNotes('');
        const ss = await api('sites');
        const sorted = (ss || []).sort((a, b) => a.name.localeCompare(b.name));
        setSites(sorted);
        setSelectedSiteId(created._id);
        await loadSiteReport(created._id, fromDate, toDate);
      } else {
        const updated = await put(`sites/${siteFormId}`, payload);
        toast(lang === 'gu' ? `સાઇટ "${updated.name}" અપડેટ થઈ ગઈ!` : `Site "${updated.name}" updated!`);
        setShowSiteModal(false);
        setSiteFormName('');
        setSiteFormContact('');
        setSiteFormPhone('');
        setSiteFormAddress('');
        setSiteFormRate('');
        setSiteFormNotes('');
        const ss = await api('sites');
        const sorted = (ss || []).sort((a, b) => a.name.localeCompare(b.name));
        setSites(sorted);
        await loadSiteReport(updated._id, fromDate, toDate);
      }
    } catch (err) {
      toast(err.message || 'Error saving site');
    } finally {
      setSavingSite(false);
    }
  };

  // Open Monthly Settlement Modal
  const handleOpenSettlement = async () => {
    if (!selectedSiteId) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટ પસંદ કરો' : 'Please select a site');
      return;
    }
    setLoadingUnsettled(true);
    setShowSettlementModal(true);
    try {
      const data = await api(`sites/${selectedSiteId}/unsettled-loads?from=${fromDate}&to=${toDate}`);
      setUnsettledData(data);
      // Select all unsettled loads by default
      const allIds = new Set((data.loads || []).map((l) => l._id));
      setSelectedLoadIds(allIds);

      // Default rate from site
      const currentSite = sites.find((s) => s._id === selectedSiteId);
      if (currentSite && currentSite.defaultRate) {
        setAgreedRate(String(currentSite.defaultRate));
      } else {
        setAgreedRate('');
      }
      setAgreedManualAmount('');
      setSettlementNotes('');
    } catch (err) {
      console.error(err);
      toast('Failed to load unsettled loads: ' + (err.message || 'Error'));
    } finally {
      setLoadingUnsettled(false);
    }
  };

  // Toggle load selection in settlement modal
  const handleToggleLoad = (lid) => {
    setSelectedLoadIds((prev) => {
      const next = new Set(prev);
      if (next.has(lid)) {
        next.delete(lid);
      } else {
        next.add(lid);
      }
      return next;
    });
  };

  // Toggle select all
  const handleToggleSelectAll = () => {
    if (!unsettledData?.loads) return;
    if (selectedLoadIds.size === unsettledData.loads.length) {
      setSelectedLoadIds(new Set());
    } else {
      setSelectedLoadIds(new Set(unsettledData.loads.map((l) => l._id)));
    }
  };

  // Calculate selected loads weight
  const selectedLoadsList = (unsettledData?.loads || []).filter((l) => selectedLoadIds.has(l._id));
  const selectedTotalWeight = selectedLoadsList.reduce((sum, l) => sum + (Number(l.netTon) || 0), 0);
  const selectedTruckCount = selectedLoadsList.length;

  const calculatedBillingAmount =
    settlementType === 'rate_per_ton'
      ? Math.round(selectedTotalWeight * (Number(agreedRate) || 0) * 100) / 100
      : Number(agreedManualAmount) || 0;

  // Confirm & Save Monthly Settlement
  const handleSaveSettlement = async (e) => {
    e.preventDefault();
    if (selectedLoadIds.size === 0) {
      toast(lang === 'gu' ? 'કૃપા કરીને ઓછામાં ઓછો ૧ ટ્રક લોડ પસંદ કરો' : 'Please select at least 1 truck load');
      return;
    }

    if (calculatedBillingAmount <= 0) {
      toast(lang === 'gu' ? 'કૃપા કરીને યોગ્ય બિલિંગ રકમ અથવા પ્રતિ ટન ભાવ દાખલ કરો' : 'Please enter valid billing amount or rate per ton');
      return;
    }

    setSavingSettlement(true);
    try {
      await post('sites/settle', {
        siteId: selectedSiteId,
        fromDate,
        toDate,
        loadIds: Array.from(selectedLoadIds),
        settlementType,
        ratePerTon: settlementType === 'rate_per_ton' ? Number(agreedRate) || 0 : 0,
        billingAmount: calculatedBillingAmount,
        notes: settlementNotes.trim(),
      });

      toast(
        lang === 'gu'
          ? `સાઇટ માસિક હિસાબ સફળતાપૂર્વક સાચવવામાં આવ્યો! (${cur(calculatedBillingAmount)})`
          : `Settlement saved successfully! (${cur(calculatedBillingAmount)})`
      );
      setShowSettlementModal(false);
      await loadSiteReport(selectedSiteId, fromDate, toDate);
      await loadSites();
    } catch (err) {
      toast(err.message || 'Error saving settlement');
    } finally {
      setSavingSettlement(false);
    }
  };

  // Save Site Payment
  const handleSavePayment = async (e) => {
    e.preventDefault();
    const amt = Number(payAmount) || 0;
    if (amt <= 0) {
      toast(lang === 'gu' ? 'કૃપા કરીને યોગ્ય રકમ દાખલ કરો' : 'Please enter valid amount');
      return;
    }

    setSavingPayment(true);
    try {
      await post('sites/payments', {
        siteId: selectedSiteId,
        date: payDate,
        amount: amt,
        mode: payMode,
        notes: payNotes.trim(),
      });

      toast(lang === 'gu' ? `પેમેન્ટ ${cur(amt)} સફળતાપૂર્વક જમા થયું!` : `Payment of ${cur(amt)} recorded!`);
      setShowPaymentModal(false);
      setPayAmount('');
      setPayNotes('');
      await loadSiteReport(selectedSiteId, fromDate, toDate);
      await loadSites();
    } catch (err) {
      toast(err.message || 'Error recording payment');
    } finally {
      setSavingPayment(false);
    }
  };

  // Download PDF
  const handleDownloadPdf = async () => {
    if (!selectedSiteId) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટ પસંદ કરો' : 'Please select a site');
      return;
    }
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'સાઇટ સ્ટેટમેન્ટ PDF બની રહ્યું છે...' : 'Generating site statement PDF...');
    try {
      const url = `sites/${encodeURIComponent(selectedSiteId)}/pdf?from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const sName = siteReport?.site?.name || 'Site';
      const cleanName = sName.replace(/[^a-zA-Z0-9_\-]/g, '_');
      const filename = `Site_Statement_${cleanName}_${fromDate}_${toDate}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'સાઇટ સ્ટેટમેન્ટ PDF ડાઉનલોડ થઈ ગયું!' : 'Site statement PDF downloaded!');
    } catch (err) {
      console.error('PDF error:', err);
      toast('Failed to download site PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  // Print PDF directly
  const handlePrintPdf = async () => {
    if (!selectedSiteId) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટ પસંદ કરો' : 'Please select a site');
      return;
    }
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે PDF તૈયાર થઈ રહ્યું છે...' : 'Preparing PDF for printing...');
    try {
      const url = `sites/${encodeURIComponent(selectedSiteId)}/pdf?from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const blobUrl = window.URL.createObjectURL(blob);
      const printWin = window.open(blobUrl, '_blank');
      if (printWin) {
        printWin.focus();
      } else {
        toast('Popup blocked: please allow popups to open print preview');
      }
    } catch (err) {
      console.error('Print error:', err);
      toast('Failed to print PDF: ' + (err.message || 'Error'));
    }
  };

  // Filter load rows
  const allRows = siteReport?.rows || [];
  const filteredRows = allRows.filter((r) => {
    if (statusFilter === 'pending' && r.billingStatus !== 'pending') return false;
    if (statusFilter === 'settled' && r.billingStatus === 'pending') return false;

    if (!tableSearch.trim()) return true;
    const q = tableSearch.toLowerCase().trim();
    return (
      (r.vehicleNo || '').toLowerCase().includes(q) ||
      (r.party || '').toLowerCase().includes(q) ||
      (r.royaltyPassNo || '').toLowerCase().includes(q) ||
      (r.sandType || '').toLowerCase().includes(q)
    );
  });

  const summary = siteReport?.summary || {};
  const currentSite = siteReport?.site || sites.find((s) => s._id === selectedSiteId);

  return (
    <div className="site-ledger-container">
      {/* Top Site Selection & Toolbar Card */}
      <div className="panel-card noprint" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '16px' }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: '800', margin: '0 0 4px 0' }}>
              <span>{t('siteLedger')}</span>
            </h2>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
              {lang === 'gu'
                ? 'સાઇટ મુજબ તમામ ટ્રકો, રોયલ્ટી ટન, પેન્ડિંગ બિલિંગ, માસિક સેટલમેન્ટ અને બાકી હિસાબ'
                : 'Site-wise truck deliveries, royalty tonnage, pending billing, monthly settlements & balance'}
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={handleOpenAddSite}
              style={{ fontSize: '13px', padding: '8px 14px', background: '#0d9488' }}
            >
              <span>+</span>
              <span>{t('addSite')}</span>
            </button>
            {selectedSiteId && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleOpenEditSite}
                  style={{ fontSize: '13px', padding: '8px 14px' }}
                  title="Edit Site Details"
                >
                  <span>{t('editSite')}</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleDeleteSite}
                  disabled={deletingSite}
                  style={{
                    fontSize: '13px',
                    padding: '8px 14px',
                    color: '#dc2626',
                    borderColor: '#fca5a5',
                  }}
                  title="Delete Site"
                >
                  <span>{deletingSite ? t('deleting') : (lang === 'gu' ? 'સાઇટ ડિલીટ' : 'Delete Site')}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Site Picker & Date Filters */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', alignItems: 'end' }}>
          {/* Site Select */}
          <div className="form-group">
            <label className="form-label" htmlFor="site-select">
              <span>{t('selectSite')} *</span>
              {currentSite?.contactPerson && (
                <span className="label-hint">Contact: {currentSite.contactPerson}</span>
              )}
            </label>
            <div className="input-wrap">
              <select
                id="site-select"
                value={selectedSiteId}
                onChange={(e) => {
                  const sid = e.target.value;
                  setSelectedSiteId(sid);
                  if (sid) {
                    loadSiteReport(sid, fromDate, toDate);
                  }
                }}
                style={{ fontWeight: '700' }}
              >
                {sites.length === 0 ? (
                  <option value="">-- {lang === 'gu' ? 'કોઈ સાઇટ નોંધાયેલ નથી' : 'No sites registered'} --</option>
                ) : (
                  sites.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.name} {s.remainingOutstanding > 0 ? `(Pending: ₹${formatAccountingNumber(s.remainingOutstanding)})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {/* From Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="site-from">{t('from')}</label>
            <div className="input-wrap">
              <input
                id="site-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
          </div>

          {/* To Date */}
          <div className="form-group">
            <label className="form-label" htmlFor="site-to">{t('to')}</label>
            <div className="input-wrap">
              <input
                id="site-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => loadSiteReport(selectedSiteId, fromDate, toDate)}
              disabled={loading}
              style={{ flex: 1, minWidth: '110px' }}
            >
              <span>{loading ? (lang === 'gu' ? 'લોડ થાય છે...' : 'Loading...') : t('show')}</span>
            </button>
          </div>
        </div>

        {/* Date presets */}
        <div style={{ marginTop: '12px' }}>
          <DatePresets
            fromDate={fromDate}
            toDate={toDate}
            showAllTime={true}
            onSelect={(fr, to) => {
              setFromDate(fr);
              setToDate(to);
            }}
          />
        </div>
      </div>

      {/* Main Content Area */}
      {selectedSiteId && siteReport ? (
        <div>
          {/* Site Summary 8-Grid Cards */}
          <div className="site-kpi-grid">
            {/* 1. Site Name & Contact */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid #0d9488' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{t('siteName')}</span>
                <span style={{ fontSize: '11px', background: '#ccfbf1', color: '#0f766e', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  {lang === 'gu' ? 'ડિલિવરી સ્થળ' : 'Site'}
                </span>
              </div>
              <div className="site-kpi-val" style={{ color: '#0d9488', fontSize: '18px' }}>
                {summary.siteName || '-'}
              </div>
              <div className="site-kpi-sub">
                {currentSite?.contactPerson ? `Contact: ${currentSite.contactPerson}` : ''}
                {currentSite?.phone ? ` | Mo: ${currentSite.phone}` : ''}
                {!currentSite?.contactPerson && !currentSite?.phone ? (currentSite?.address || 'Site Registered') : ''}
              </div>
            </div>

            {/* 2. Total Truck Loads */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid var(--primary)' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{lang === 'gu' ? 'કુલ ટ્રક લોડ' : 'Total Truck Loads'}</span>
                <span style={{ fontSize: '11px', background: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  {summary.isPeriod ? (lang === 'gu' ? 'સમયગાળો' : 'Period') : 'Trips'}
                </span>
              </div>
              <div className="site-kpi-val font-mono" style={{ color: 'var(--primary)' }}>
                {n(summary.isPeriod ? (summary.periodLoadsCount ?? summary.periodLoads ?? 0) : summary.totalLoads)}{' '}
                <span style={{ fontSize: '14px', fontWeight: '600' }}>{lang === 'gu' ? 'ટ્રક' : 'Loads'}</span>
              </div>
              <div className="site-kpi-sub">
                {summary.isPeriod
                  ? (lang === 'gu' ? `સમયગાળામાં (${n(summary.totalLoads)} કુલ હિસાબ)` : `In period (${n(summary.totalLoads)} lifetime loads)`)
                  : (lang === 'gu' ? 'આ સાઇટ પર આવેલી ગાડીઓ' : 'Delivered by all truck owners')}
              </div>
            </div>

            {/* 3. Total Net Weight */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid #0284c7' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{lang === 'gu' ? 'કુલ ચોખ્ખું વજન' : 'Total Net Weight'}</span>
                <span style={{ fontSize: '11px', background: '#f0f9ff', color: '#0284c7', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  MTon
                </span>
              </div>
              <div className="site-kpi-val font-mono" style={{ color: '#0284c7' }}>
                {n(summary.isPeriod ? (summary.periodWeight ?? 0) : summary.totalWeight)}{' '}
                <span style={{ fontSize: '14px', fontWeight: '600' }}>T</span>
              </div>
              <div className="site-kpi-sub">
                {summary.isPeriod
                  ? (lang === 'gu' ? `સમયગાળામાં (${n(summary.totalWeight)} T કુલ)` : `In period (${n(summary.totalWeight)} T lifetime)`)
                  : (lang === 'gu' ? 'કુલ ડિલિવરી કરેલ માલ વજન' : 'Actual weighbridge net ton')}
              </div>
            </div>

            {/* 4. Total Royalty Ton */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid #6366f1' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{lang === 'gu' ? 'કુલ રોયલ્ટી ટન' : 'Total Royalty Ton'}</span>
                <span style={{ fontSize: '11px', background: '#eef2ff', color: '#4f46e5', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  Pass Ton
                </span>
              </div>
              <div className="site-kpi-val font-mono" style={{ color: '#6366f1' }}>
                {n(summary.isPeriod ? (summary.periodRoyaltyTon ?? 0) : summary.totalRoyaltyTon)}{' '}
                <span style={{ fontSize: '14px', fontWeight: '600' }}>T</span>
              </div>
              <div className="site-kpi-sub">
                {summary.isPeriod
                  ? (lang === 'gu' ? `સમયગાળામાં (${n(summary.totalRoyaltyTon)} T કુલ)` : `In period (${n(summary.totalRoyaltyTon)} T lifetime)`)
                  : (lang === 'gu' ? 'રોયલ્ટી પાસ મુજબ કુલ ટન' : 'Total royalty tonnage pass')}
              </div>
            </div>

            {/* 5. Total Confirmed Billing */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid var(--success)' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{t('confirmedBilling')}</span>
                <span style={{ fontSize: '11px', background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  {summary.isPeriod ? (lang === 'gu' ? 'સમયગાળો' : 'Period') : 'Settled'}
                </span>
              </div>
              <div className="site-kpi-val font-mono" style={{ color: 'var(--success)' }}>
                {cur(summary.isPeriod ? (summary.periodConfirmedBilling ?? 0) : summary.confirmedBilling)}
              </div>
              <div className="site-kpi-sub">
                {summary.isPeriod
                  ? (lang === 'gu' ? `સમયગાળા બિલિંગ (${cur(summary.confirmedBilling)} કુલ)` : `In period (${cur(summary.confirmedBilling)} lifetime)`)
                  : (lang === 'gu' ? 'કન્ફર્મ / સેટલ થયેલ રકમ' : 'Agreed monthly settlement billing')}
              </div>
            </div>

            {/* 6. Pending Billing Loads */}
            <div
              className="site-kpi-card"
              style={{
                borderLeft: '4px solid #f59e0b',
                background: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '#fffbeb' : undefined,
              }}
            >
              <div className="site-kpi-header">
                <span className="site-kpi-title">{t('pendingLoadsCount')}</span>
                <span
                  style={{
                    fontSize: '11px',
                    background: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '#fef3c7' : '#f1f5f9',
                    color: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '#b45309' : '#64748b',
                    padding: '2px 8px',
                    borderRadius: '12px',
                    fontWeight: '700',
                  }}
                >
                  {(summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? (lang === 'gu' ? 'બાકી' : 'Pending') : 'OK'}
                </span>
              </div>
              <div
                className="site-kpi-val font-mono"
                style={{
                  color: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '#b45309' : 'var(--text-main)',
                }}
              >
                {n(summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads)}{' '}
                <span style={{ fontSize: '14px', fontWeight: '600' }}>{lang === 'gu' ? 'ટ્રક' : 'Loads'}</span>
              </div>
              <div
                className="site-kpi-sub"
                style={{
                  color: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '#b45309' : 'var(--text-muted)',
                  fontWeight: (summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0 ? '700' : '400',
                }}
              >
                {(summary.isPeriod ? (summary.periodPendingBillingLoads ?? 0) : summary.pendingBillingLoads) > 0
                  ? (lang === 'gu'
                      ? `માસિક હિસાબ બાકી (${n(summary.pendingBillingLoads)} કુલ બાકી)`
                      : `Awaiting monthly settlement (${n(summary.pendingBillingLoads)} lifetime)`)
                  : (lang === 'gu' ? 'આ સમયગાળામાં બધા સેટલ થયેલ છે' : 'All delivered loads settled')}
              </div>
            </div>

            {/* 7. Total Payments Received */}
            <div className="site-kpi-card" style={{ borderLeft: '4px solid #1d4ed8' }}>
              <div className="site-kpi-header">
                <span className="site-kpi-title">{lang === 'gu' ? 'મળેલ પેમેન્ટ' : 'Payments Received'}</span>
                <span style={{ fontSize: '11px', background: '#eff6ff', color: '#1d4ed8', padding: '2px 8px', borderRadius: '12px', fontWeight: '700' }}>
                  {summary.isPeriod ? (lang === 'gu' ? 'સમયગાળો' : 'Period') : 'Received'}
                </span>
              </div>
              <div className="site-kpi-val font-mono" style={{ color: '#1d4ed8' }}>
                {cur(summary.isPeriod ? (summary.periodPayments ?? 0) : summary.totalPayments)}
              </div>
              <div className="site-kpi-sub">
                {summary.isPeriod
                  ? (lang === 'gu' ? `સમયગાળામાં (${cur(summary.totalPayments)} કુલ મળેલ)` : `In period (${cur(summary.totalPayments)} lifetime received)`)
                  : (lang === 'gu' ? 'બેંક / ચેક / રોકડ દ્વારા મળેલ' : 'Bank / Online / Cash received')}
              </div>
            </div>

            {/* 8. Remaining Outstanding Balance */}
            <div
              className="site-kpi-card"
              style={{
                borderLeft: `4px solid ${
                  (summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                    ? '#059669'
                    : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                    ? 'var(--danger)'
                    : 'var(--success)'
                }`,
                background:
                  (summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                    ? '#ecfdf5'
                    : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                    ? '#fef2f2'
                    : '#f0fdf4',
              }}
            >
              <div className="site-kpi-header">
                <span className="site-kpi-title">
                  {(summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                    ? 'Customer Advance'
                    : t('siteOutstanding')}
                </span>
                <span
                  style={{
                    fontSize: '11px',
                    background:
                      (summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                        ? '#d1fae5'
                        : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                        ? '#fee2e2'
                        : '#dcfce7',
                    color:
                      (summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                        ? '#047857'
                        : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                        ? '#b91c1c'
                        : '#15803d',
                    padding: '2px 8px',
                    borderRadius: '12px',
                    fontWeight: '700',
                  }}
                >
                  {(summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                    ? (lang === 'gu' ? 'એડવાન્સ' : 'Advance')
                    : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                    ? (lang === 'gu' ? (summary.isPeriod ? 'આખર બાકી' : 'બાકી') : (summary.isPeriod ? 'Closing Due' : 'Due'))
                    : 'Nil'}
                </span>
              </div>
              <div
                className="site-kpi-val font-mono"
                style={{
                  color:
                    (summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                      ? '#059669'
                      : (summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0)) > 0
                      ? 'var(--danger)'
                      : 'var(--success)',
                  fontWeight: '800',
                  fontSize: '22px',
                }}
              >
                {(summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0)) > 0
                  ? `+${cur(summary.isPeriod ? (summary.closingAdvance || 0) : (summary.advanceCredit || 0))}`
                  : cur(summary.isPeriod ? (summary.closingOutstanding || 0) : (summary.remainingOutstanding || 0))}
              </div>
              <div className="site-kpi-sub" style={{ fontWeight: '600' }}>
                {summary.isPeriod
                  ? (lang === 'gu'
                      ? `સમયગાળા આખર સિલક (${(summary.remainingOutstanding || 0) > 0 ? `કુલ લેવાના: ${cur(summary.remainingOutstanding)}` : 'સંપૂર્ણ ચૂકતે'})`
                      : `Period closing position (${(summary.remainingOutstanding || 0) > 0 ? `Lifetime due: ${cur(summary.remainingOutstanding)}` : 'Fully settled'})`)
                  : ((summary.advanceCredit || 0) > 0
                      ? (lang === 'gu' ? 'ગ્રાહકનું એડવાન્સ જમા છે' : 'Customer advance balance')
                      : (summary.remainingOutstanding || 0) > 0
                      ? (lang === 'gu' ? 'આ સાઇટ પાસે લેવાના બાકી નીકળે છે' : 'Outstanding due to collect')
                      : (lang === 'gu' ? 'સંપૂર્ણ હિસાબ ચૂકતે (કોઈ બાકી નથી)' : 'Zero balance - fully cleared'))}
              </div>
            </div>
          </div>

          {/* Period Accounting Summary Banner (Active when date range filtered) */}
          {summary.isPeriod && (
            <div
              className="panel-card"
              style={{
                marginBottom: '16px',
                background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
                border: '1px solid #cbd5e1',
                padding: '16px',
                borderRadius: '12px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontWeight: '700', fontSize: '14px', color: '#1e293b' }}>
                  <span>{lang === 'gu' ? 'સમયગાળા હિસાબ સ્થિતિ (Period Accounting)' : 'Period Financial Position'}</span>
                  <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '500', marginLeft: '6px' }}>
                    ({dt(fromDate)} → {dt(toDate)})
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: '#475569', fontStyle: 'italic' }}>
                  {lang === 'gu' ? 'શરૂઆતની બાકી + નવું બિલિંગ - મળેલ પેમેન્ટ = આખરની બાકી' : 'Opening + Period Billing - Payments = Closing'}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div style={{ background: '#fff', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
                    {lang === 'gu' ? 'શરૂઆતની બાકી (Opening)' : 'Opening Balance'}
                  </div>
                  <div className="font-mono" style={{ fontSize: '18px', fontWeight: '800', color: summary.openingOutstanding > 0 ? '#b91c1c' : '#15803d', marginTop: '4px' }}>
                    {summary.openingAdvance > 0 ? `+${cur(summary.openingAdvance)} Adv` : cur(summary.openingOutstanding || 0)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                    {lang === 'gu' ? 'તારીખ પહેલાંની બાકી' : 'Before period start'}
                  </div>
                </div>

                <div style={{ background: '#fff', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
                    {lang === 'gu' ? 'સમયગાળા બિલિંગ (Billing)' : 'Period Billing'}
                  </div>
                  <div className="font-mono" style={{ fontSize: '18px', fontWeight: '800', color: '#15803d', marginTop: '4px' }}>
                    +{cur(summary.periodConfirmedBilling || 0)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                    {summary.periodLoadsCount ?? summary.periodLoads ?? 0} {lang === 'gu' ? 'ટ્રક' : 'loads'} ({summary.periodWeight || 0} T)
                  </div>
                </div>

                <div style={{ background: '#fff', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
                    {lang === 'gu' ? 'સમયગાળા પેમેન્ટ (Paid)' : 'Period Payments'}
                  </div>
                  <div className="font-mono" style={{ fontSize: '18px', fontWeight: '800', color: '#1d4ed8', marginTop: '4px' }}>
                    -{cur(summary.periodPayments || 0)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                    {lang === 'gu' ? 'મળેલ રકમ' : 'Received in period'}
                  </div>
                </div>

                <div style={{ background: summary.closingOutstanding > 0 ? '#fef2f2' : '#f0fdf4', padding: '12px', borderRadius: '8px', border: `1px solid ${summary.closingOutstanding > 0 ? '#fecaca' : '#bbf7d0'}` }}>
                  <div style={{ fontSize: '11px', color: summary.closingOutstanding > 0 ? '#b91c1c' : '#15803d', fontWeight: '700', textTransform: 'uppercase' }}>
                    {lang === 'gu' ? 'આખરની બાકી (Closing)' : 'Closing Balance'}
                  </div>
                  <div className="font-mono" style={{ fontSize: '18px', fontWeight: '800', color: summary.closingOutstanding > 0 ? '#b91c1c' : '#15803d', marginTop: '4px' }}>
                    {summary.closingAdvance > 0 ? `+${cur(summary.closingAdvance)} Adv` : cur(summary.closingOutstanding || 0)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                    {summary.closingAdvance > 0 ? (lang === 'gu' ? 'ગ્રાહક એડવાન્સ જમા' : 'Customer Advance') : (summary.closingOutstanding > 0 ? (lang === 'gu' ? 'કુલ લેવાના બાકી' : 'Net Due Balance') : (lang === 'gu' ? 'ચૂકતે' : 'Settled'))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Action Buttons Bar */}
          <div
            className="noprint"
            style={{
              display: 'flex',
              gap: '12px',
              flexWrap: 'wrap',
              marginBottom: '20px',
              padding: '12px 16px',
              background: 'var(--bg-card)',
              borderRadius: '12px',
              border: '1px solid var(--border-color)',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {/* Monthly Settlement Button */}
              <button
                type="button"
                className="btn-primary"
                onClick={handleOpenSettlement}
                style={{
                  background: 'linear-gradient(135deg, #0d9488 0%, #0f766e 100%)',
                  boxShadow: '0 2px 6px rgba(13, 148, 136, 0.3)',
                  padding: '9px 18px',
                  fontWeight: '700',
                  fontSize: '13.5px',
                }}
              >
                <span>{t('monthlySettlement')}</span>
                {summary.pendingBillingLoads > 0 && (
                  <span style={{ background: '#fff', color: '#0f766e', padding: '1px 7px', borderRadius: '10px', fontSize: '12px', fontWeight: '800', marginLeft: '4px' }}>
                    {summary.pendingBillingLoads}
                  </span>
                )}
              </button>

              {/* Receive Site Payment Button */}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowPaymentModal(true)}
                style={{
                  borderColor: '#1d4ed8',
                  color: '#1d4ed8',
                  fontWeight: '700',
                  padding: '9px 16px',
                  fontSize: '13.5px',
                }}
              >
                <span>{t('receiveSitePayment')}</span>
              </button>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrintPdf}
                style={{ padding: '8px 14px', fontSize: '13px', fontWeight: '600' }}
              >
                <span>{lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}</span>
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf}
                style={{ padding: '8px 16px', fontSize: '13px', fontWeight: '700' }}
              >
                <span>{downloadingPdf ? 'Downloading...' : (lang === 'gu' ? 'PDF ડાઉનલોડ' : 'Download PDF')}</span>
              </button>
            </div>
          </div>

          {/* Detailed Load History Section */}
          <div className="table-card" style={{ marginBottom: '24px' }}>
            <div className="table-toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <h3 className="section-title" style={{ margin: 0 }}>
                  <span>{lang === 'gu' ? 'સાઇટ ડિલિવરી વિગતવાર હિસાબ (Detailed Loads)' : 'Site Delivery Detailed Load History'}</span>
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {filteredRows.length} {lang === 'gu' ? 'ટ્રક એન્ટ્રીઓ દર્શાવેલ છે' : 'records displayed'}
                </span>
              </div>

              {/* Search & Filter pills */}
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* Search input */}
                <input
                  type="text"
                  placeholder={lang === 'gu' ? 'ગાડી નંબર કે પાર્ટી શોધો...' : 'Search vehicle or party...'}
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    fontSize: '12.5px',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                    minWidth: '200px',
                  }}
                />

                {/* Status Filter Buttons */}
                <div style={{ display: 'flex', border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    style={{
                      padding: '6px 12px',
                      border: 'none',
                      background: statusFilter === 'all' ? 'var(--primary)' : 'transparent',
                      color: statusFilter === 'all' ? '#fff' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                    }}
                  >
                    {lang === 'gu' ? 'બધા' : 'All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('pending')}
                    style={{
                      padding: '6px 12px',
                      border: 'none',
                      background: statusFilter === 'pending' ? '#f59e0b' : 'transparent',
                      color: statusFilter === 'pending' ? '#fff' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                    }}
                  >
                    {lang === 'gu' ? 'બાકી' : 'Pending'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('settled')}
                    style={{
                      padding: '6px 12px',
                      border: 'none',
                      background: statusFilter === 'settled' ? 'var(--success)' : 'transparent',
                      color: statusFilter === 'settled' ? '#fff' : 'var(--text-main)',
                      fontSize: '12px',
                      fontWeight: '600',
                      cursor: 'pointer',
                    }}
                  >
                    {lang === 'gu' ? 'સેટલ' : 'Settled'}
                  </button>
                </div>
              </div>
            </div>

            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: '40px', textAlign: 'center' }}>#</th>
                    <th>{t('date')}</th>
                    <th>{t('veh')}</th>
                    <th>{lang === 'gu' ? 'ટ્રક માલિક (પાર્ટી)' : 'Party / Truck Owner'}</th>
                    <th>{t('pass')}</th>
                    <th className="num">{t('net')}</th>
                    <th>{lang === 'gu' ? 'મટીરીયલ' : 'Material'}</th>
                    <th className="num">{t('amount')}</th>
                    <th style={{ textAlign: 'center' }}>{lang === 'gu' ? 'સ્થિતિ' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.length > 0 ? (
                    filteredRows.map((r, idx) => {
                      const isPending = r.billingStatus === 'pending';
                      return (
                        <tr
                          key={r._id || idx}
                          style={{
                            background: isPending ? '#fef3c715' : undefined,
                          }}
                        >
                          <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>{r.formattedDate || dt(r.date)}</td>
                          <td>
                            <span className="badge-plate">{r.vehicleNo}</span>
                          </td>
                          <td>
                            <b>{r.party || '-'}</b>
                          </td>
                          <td>{r.royaltyPassNo || '-'}</td>
                          <td className="num font-mono" style={{ fontWeight: '600' }}>
                            {n(r.netTon)} T
                          </td>
                          <td>{r.sandType || 'Sand'}</td>
                          <td className="num font-mono" style={{ fontWeight: '700' }}>
                            {isPending ? (
                              <span style={{ color: '#b45309', fontStyle: 'italic' }}>
                                {lang === 'gu' ? 'સેટલમેન્ટ બાકી' : 'Pending'}
                              </span>
                            ) : (
                              <span style={{ color: 'var(--primary)' }}>
                                {cur(r.amount)}
                              </span>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            {isPending ? (
                              <span
                                style={{
                                  background: '#FEF3C7',
                                  color: '#B45309',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  fontSize: '11.5px',
                                  fontWeight: '700',
                                  display: 'inline-block',
                                }}
                              >
                                {t('pendingBillingBadge')}
                              </span>
                            ) : (
                              <span
                                style={{
                                  background: '#DCFCE7',
                                  color: '#15803D',
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  fontSize: '11.5px',
                                  fontWeight: '700',
                                  display: 'inline-block',
                                }}
                              >
                                {t('settledBadge')}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan="9" style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                        {t('none')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Past Monthly Settlements & Payments Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px', marginBottom: '30px' }}>
            {/* Past Monthly Settlements List */}
            <div className="table-card">
              <div className="table-toolbar">
                <h4 style={{ margin: 0, fontSize: '15px', fontWeight: '700' }}>
                  <span>{lang === 'gu' ? 'અગાઉના માસિક સેટલમેન્ટ હિસાબ' : 'Settlement History'}</span>
                </h4>
              </div>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('date')}</th>
                      <th className="num">{lang === 'gu' ? 'ટ્રકો' : 'Trucks'}</th>
                      <th className="num">{lang === 'gu' ? 'કુલ વજન' : 'Total T'}</th>
                      <th className="num">{lang === 'gu' ? 'ભાવ / ટન' : 'Rate/T'}</th>
                      <th className="num">{t('amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(siteReport.settlements || []).length > 0 ? (
                      siteReport.settlements.map((st, i) => (
                        <tr key={st._id || i}>
                          <td>{dt(st.date)}</td>
                          <td className="num font-mono">{st.truckCount}</td>
                          <td className="num font-mono">{n(st.totalWeight)} T</td>
                          <td className="num font-mono">
                            {st.ratePerTon > 0 ? `₹${st.ratePerTon}` : `~₹${st.effectiveRate || '-'}`}
                          </td>
                          <td className="num font-mono" style={{ color: 'var(--success)', fontWeight: '700' }}>
                            {cur(st.billingAmount)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="5" style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                          {lang === 'gu' ? 'હજી સુધી કોઈ સેટલમેન્ટ થયેલ નથી' : 'No settlements recorded yet'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Payments Received for this Site */}
            <div className="table-card">
              <div className="table-toolbar">
                <h4 style={{ margin: 0, fontSize: '15px', fontWeight: '700' }}>
                  <span>{lang === 'gu' ? 'સાઇટ તરફથી મળેલ પેમેન્ટ રસીદ' : 'Site Payments Received'}</span>
                </h4>
              </div>
              <div className="table-responsive">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('date')}</th>
                      <th>{t('mode')}</th>
                      <th>{t('notes')}</th>
                      <th className="num">{t('amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(siteReport.payments || []).length > 0 ? (
                      siteReport.payments.map((p, i) => (
                        <tr key={p._id || i}>
                          <td>{dt(p.date)}</td>
                          <td><span style={{ background: '#e0f2fe', color: '#0369a1', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: '600' }}>{p.mode || 'Bank'}</span></td>
                          <td>{p.notes || '-'}</td>
                          <td className="num font-mono" style={{ color: '#1d4ed8', fontWeight: '700' }}>
                            {cur(p.amount)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan="4" style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                          {lang === 'gu' ? 'હજી સુધી કોઈ પેમેન્ટ જમા નથી' : 'No payments received yet'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : loading ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
          <p style={{ margin: 0, fontWeight: '600' }}>{lang === 'gu' ? 'સાઇટ રિપોર્ટ લોડ થઈ રહ્યો છે...' : 'Loading site report...'}</p>
        </div>
      ) : (
        <div style={{ textAlign: 'center', padding: '60px 20px', background: 'var(--bg-card)', borderRadius: '12px', border: '1px dashed var(--border-color)' }}>
          <h3 style={{ margin: '0 0 8px 0' }}>{lang === 'gu' ? 'સાઇટ પસંદ કરો અથવા નવી સાઇટ ઉમેરો' : 'Select a Site or Register a New One'}</h3>
          <p style={{ margin: '0 0 16px 0', color: 'var(--text-muted)', fontSize: '13px' }}>
            {lang === 'gu' ? 'તમામ ટ્રકો અને રોયલ્ટીનું સાઇટ-વાઈઝ માસિક બિલિંગ અને હિસાબ જોવા માટે સાઇટ પસંદ કરો.' : 'Track site-wise deliveries, weights, royalty tons, monthly settlements and pending payments.'}
          </p>
          <button type="button" className="btn-primary" onClick={handleOpenAddSite}>
            + {t('addSite')}
          </button>
        </div>
      )}

      {/* MODAL 1: Add / Edit Site Modal */}
      {showSiteModal && (
        <div className="modal-overlay modal-backdrop open" onClick={() => setShowSiteModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>
                <span>{siteModalMode === 'add' ? t('addSite') : t('editSite')}</span>
              </h3>
              <button type="button" className="close-btn" onClick={() => setShowSiteModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSaveSite} style={{ padding: '20px' }}>
              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="sf-name"><span>{t('siteName')} *</span></label>
                <div className="input-wrap">
                  <input
                    id="sf-name"
                    type="text"
                    required
                    placeholder={lang === 'gu' ? 'દા.ત. વિજાપુર સાઇટ, મહેસાણા પ્રોજેક્ટ' : 'e.g. Vijapur Site, Mehsana Highway'}
                    value={siteFormName}
                    onChange={(e) => setSiteFormName(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="sf-contact"><span>{lang === 'gu' ? 'સંપર્ક વ્યક્તિ / સાઇટ ઇન્ચાર્જ' : 'Contact Person / Site Incharge'}</span></label>
                <div className="input-wrap">
                  <input
                    id="sf-contact"
                    type="text"
                    placeholder={lang === 'gu' ? 'દા.ત. રમેશભાઈ પટેલ' : 'e.g. Ramesh Patel'}
                    value={siteFormContact}
                    onChange={(e) => setSiteFormContact(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="sf-phone"><span>{lang === 'gu' ? 'મોબાઇલ નંબર' : 'Phone Number'}</span></label>
                  <div className="input-wrap">
                    <input
                      id="sf-phone"
                      type="text"
                      placeholder="9898012345"
                      value={siteFormPhone}
                      onChange={(e) => setSiteFormPhone(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="sf-rate"><span>{lang === 'gu' ? 'મૂળભૂત ભાવ (₹/ટન)' : 'Default Rate (₹/Ton)'}</span></label>
                  <div className="input-wrap">
                    <span className="input-icon">₹</span>
                    <input
                      id="sf-rate"
                      type="number"
                      step="any"
                      min="0"
                      placeholder="450"
                      value={siteFormRate}
                      onChange={(e) => setSiteFormRate(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="sf-address"><span>{lang === 'gu' ? 'ડિલિવરી સ્થળ / સરનામું' : 'Delivery Address / Location'}</span></label>
                <div className="input-wrap">
                  <input
                    id="sf-address"
                    type="text"
                    placeholder={lang === 'gu' ? 'દા.ત. દેવપુરા ચોકડી પાસે, વિજાપુર' : 'e.g. Near Devpura Chokdi, Vijapur'}
                    value={siteFormAddress}
                    onChange={(e) => setSiteFormAddress(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '20px' }}>
                <label className="form-label" htmlFor="sf-notes"><span>{lang === 'gu' ? 'નોંધ / વિગત' : 'Notes / Remarks'}</span></label>
                <div className="input-wrap">
                  <input
                    id="sf-notes"
                    type="text"
                    placeholder={lang === 'gu' ? 'પ્રોજેક્ટ અંગેની અન્ય નોંધ' : 'Additional project notes'}
                    value={siteFormNotes}
                    onChange={(e) => setSiteFormNotes(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowSiteModal(false)}>
                  {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
                </button>
                <button type="submit" className="btn-primary" disabled={savingSite}>
                  {savingSite ? t('saving') : (lang === 'gu' ? 'સાચવો' : 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Monthly Settlement Modal */}
      {showSettlementModal && (
        <div className="modal-overlay modal-backdrop open" onClick={() => setShowSettlementModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '680px', width: '95%' }}>
            <div className="modal-header">
              <div>
                <h3 style={{ margin: 0 }}>
                  <span>{t('monthlySettlement')}</span>
                </h3>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  {currentSite?.name} &bull; {fromDate} to {toDate}
                </span>
              </div>
              <button type="button" className="close-btn" onClick={() => setShowSettlementModal(false)}>✕</button>
            </div>

            <form onSubmit={handleSaveSettlement} style={{ padding: '20px' }}>
              {loadingUnsettled ? (
                <div style={{ textAlign: 'center', padding: '30px' }}>
                  <span>Loading unsettled truck loads...</span>
                </div>
              ) : (
                <div>
                  {/* Unsettled Loads List */}
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontWeight: '700', fontSize: '13px' }}>
                        1. {lang === 'gu' ? 'સેટલમેન્ટ માટે ટ્રક લોડ પસંદ કરો' : 'Select Truck Loads to Settle'} ({selectedLoadIds.size} / {(unsettledData?.loads || []).length})
                      </span>
                      <button
                        type="button"
                        onClick={handleToggleSelectAll}
                        style={{ background: 'none', border: 'none', color: 'var(--primary)', cursor: 'pointer', fontSize: '12px', fontWeight: '600' }}
                      >
                        {selectedLoadIds.size === (unsettledData?.loads || []).length ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>

                    <div
                      style={{
                        maxHeight: '200px',
                        overflowY: 'auto',
                        border: '1px solid var(--border-color)',
                        borderRadius: '8px',
                        background: 'var(--bg-main)',
                      }}
                    >
                      {(unsettledData?.loads || []).length === 0 ? (
                        <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
                          {lang === 'gu' ? 'આ સમયગાળામાં કોઈ બાકી (Unsettled) ટ્રક નથી' : 'No pending unsettled truck loads found for this date range'}
                        </div>
                      ) : (
                        <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                          <thead>
                            <tr style={{ background: 'var(--bg-card)', borderBottom: '1px solid var(--border-color)' }}>
                              <th style={{ padding: '6px 8px', width: '30px', textAlign: 'center' }}>✓</th>
                              <th style={{ padding: '6px 8px', textAlign: 'left' }}>Date</th>
                              <th style={{ padding: '6px 8px', textAlign: 'left' }}>Vehicle</th>
                              <th style={{ padding: '6px 8px', textAlign: 'left' }}>Party (Truck Owner)</th>
                              <th style={{ padding: '6px 8px', textAlign: 'right' }}>Net Ton</th>
                            </tr>
                          </thead>
                          <tbody>
                            {unsettledData.loads.map((l) => {
                              const checked = selectedLoadIds.has(l._id);
                              return (
                                <tr
                                  key={l._id}
                                  onClick={() => handleToggleLoad(l._id)}
                                  style={{
                                    borderBottom: '1px solid var(--border-color)',
                                    cursor: 'pointer',
                                    background: checked ? '#f0fdf4' : 'transparent',
                                  }}
                                >
                                  <td style={{ textAlign: 'center', padding: '6px 8px' }}>
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => {}}
                                      style={{ cursor: 'pointer' }}
                                    />
                                  </td>
                                  <td style={{ padding: '6px 8px' }}>{l.formattedDate || dt(l.date)}</td>
                                  <td style={{ padding: '6px 8px' }}><b>{l.vehicleNo}</b></td>
                                  <td style={{ padding: '6px 8px', color: 'var(--text-muted)' }}>{l.party || '-'}</td>
                                  <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: '700' }}>{n(l.netTon)} T</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {/* Summary of Selection */}
                  <div
                    style={{
                      background: '#F1F5F9',
                      borderRadius: '8px',
                      padding: '10px 14px',
                      display: 'flex',
                      justifyContent: 'space-around',
                      marginBottom: '18px',
                      textAlign: 'center',
                    }}
                  >
                    <div>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>Selected Trucks</span>
                      <strong style={{ fontSize: '15px' }}>{selectedTruckCount} Loads</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>Total Net Weight</span>
                      <strong style={{ fontSize: '15px', color: '#0284c7' }}>{n(selectedTotalWeight)} Ton</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'block' }}>Billing Amount</span>
                      <strong style={{ fontSize: '15px', color: 'var(--success)' }}>{cur(calculatedBillingAmount)}</strong>
                    </div>
                  </div>

                  {/* Settlement Billing Method */}
                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ fontWeight: '700', fontSize: '13px', display: 'block', marginBottom: '8px' }}>
                      2. {lang === 'gu' ? 'બિલિંગ ગણતરી પદ્ધતિ પસંદ કરો' : 'Billing Calculation Method'}
                    </label>

                    <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}>
                        <input
                          type="radio"
                          name="settleType"
                          value="rate_per_ton"
                          checked={settlementType === 'rate_per_ton'}
                          onChange={() => setSettlementType('rate_per_ton')}
                        />
                        <span>{t('ratePerTon')}</span>
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', fontWeight: '600' }}>
                        <input
                          type="radio"
                          name="settleType"
                          value="manual_amount"
                          checked={settlementType === 'manual_amount'}
                          onChange={() => setSettlementType('manual_amount')}
                        />
                        <span>{t('lumpSumAmount')}</span>
                      </label>
                    </div>

                    {settlementType === 'rate_per_ton' ? (
                      <div className="form-group">
                        <label className="form-label" htmlFor="agreed-rate">
                          <span>{t('ratePerTon')} *</span>
                          <span className="label-hint">Total Weight ({n(selectedTotalWeight)} T) × Rate</span>
                        </label>
                        <div className="input-wrap">
                          <span className="input-icon">₹</span>
                          <input
                            id="agreed-rate"
                            type="number"
                            step="any"
                            placeholder="e.g. 450"
                            value={agreedRate}
                            onChange={(e) => setAgreedRate(e.target.value)}
                            required
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="form-group">
                        <label className="form-label" htmlFor="agreed-manual-amt">
                          <span>{t('lumpSumAmount')} *</span>
                          <span className="label-hint">Final Agreed Billing for selected trucks</span>
                        </label>
                        <div className="input-wrap">
                          <span className="input-icon">₹</span>
                          <input
                            id="agreed-manual-amt"
                            type="number"
                            step="any"
                            placeholder="e.g. 150000"
                            value={agreedManualAmount}
                            onChange={(e) => setAgreedManualAmount(e.target.value)}
                            required
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Settlement Notes */}
                  <div className="form-group" style={{ marginBottom: '20px' }}>
                    <label className="form-label" htmlFor="settle-notes">
                      <span>{t('notes')} / Settlement Remarks</span>
                    </label>
                    <div className="input-wrap">
                      <input
                        id="settle-notes"
                        type="text"
                        placeholder="e.g. Monthly bill agreed with Project Manager"
                        value={settlementNotes}
                        onChange={(e) => setSettlementNotes(e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Actions */}
                  <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
                    <button type="button" className="btn-secondary" onClick={() => setShowSettlementModal(false)}>
                      {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={savingSettlement || selectedLoadIds.size === 0 || calculatedBillingAmount <= 0}
                      style={{ background: '#0d9488' }}
                    >
                      {savingSettlement ? t('saving') : t('settleLoads')} ({cur(calculatedBillingAmount)})
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: Receive Site Payment Modal */}
      {showPaymentModal && (
        <div className="modal-overlay modal-backdrop open" onClick={() => setShowPaymentModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '440px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>
                <span>{t('receiveSitePayment')}</span>
              </h3>
              <button type="button" className="close-btn" onClick={() => setShowPaymentModal(false)}>✕</button>
            </div>
            <form onSubmit={handleSavePayment} style={{ padding: '20px' }}>
              <div style={{ background: '#f8fafc', padding: '8px 12px', borderRadius: '8px', marginBottom: '14px', border: '1px solid var(--border-color)' }}>
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Site:</span>
                <strong style={{ display: 'block', fontSize: '14px', color: '#0d9488' }}>{currentSite?.name}</strong>
                <span style={{ fontSize: '11px', color: summary.remainingOutstanding > 0 ? 'var(--danger)' : 'var(--success)' }}>
                  Current Outstanding Due: {cur(summary.remainingOutstanding)}
                </span>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="site-pay-amt"><span>{lang === 'gu' ? 'જમા રકમ (₹)' : 'Payment Amount (₹)'} *</span></label>
                <div className="input-wrap">
                  <span className="input-icon">₹</span>
                  <input
                    id="site-pay-amt"
                    type="number"
                    step="any"
                    required
                    placeholder="Enter amount"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="site-pay-date"><span>{t('date')}</span></label>
                <div className="input-wrap">
                  <input
                    id="site-pay-date"
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="site-pay-mode"><span>{t('mode')}</span></label>
                <div className="input-wrap">
                  <select
                    id="site-pay-mode"
                    value={payMode}
                    onChange={(e) => setPayMode(e.target.value)}
                  >
                    <option value="Bank / RTGS">Bank Transfer / RTGS / NEFT</option>
                    <option value="UPI">UPI / QR Code</option>
                    <option value="Cash">Cash</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '20px' }}>
                <label className="form-label" htmlFor="site-pay-notes"><span>{t('notes')}</span></label>
                <div className="input-wrap">
                  <input
                    id="site-pay-notes"
                    type="text"
                    placeholder="e.g. UTR / Ref No / Received by"
                    value={payNotes}
                    onChange={(e) => setPayNotes(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button type="button" className="btn-secondary" onClick={() => setShowPaymentModal(false)}>
                  {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
                </button>
                <button type="submit" className="btn-primary" disabled={savingPayment} style={{ background: '#1d4ed8' }}>
                  {savingPayment ? t('saving') : (lang === 'gu' ? 'પેમેન્ટ જમા કરો' : 'Record Payment')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

