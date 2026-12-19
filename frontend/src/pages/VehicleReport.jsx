import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, del, getPdfBlob } from '../api';
import { n, cur, dateOnly, formatAccountingNumber, monthStart, today } from '../utils';
import BackBar from '../components/BackBar';
import DatePresets from '../components/DatePresets';

import './TruckLoad.css';

export default function VehicleReport() {
  const { lang, t, biz } = useI18n();
  const { toast } = useToast();

  const [vehicleList, setVehicleList] = useState([]);
  const [parties, setParties] = useState([]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [showVehSuggestions, setShowVehSuggestions] = useState(false);
  const [vehActiveIdx, setVehActiveIdx] = useState(-1);
  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const cleanPlate = (plate) => String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  useEffect(() => {
    async function fetchInit() {
      try {
        const [vl, ps] = await Promise.all([
          api('vehicles').catch(() => []),
          api('parties').catch(() => []),
        ]);
        setVehicleList(vl || []);
        setParties(ps || []);
      } catch (err) {
        console.error(err);
      }
    }
    fetchInit();
  }, []);

  // Build known vehicles with party names for smart autocomplete
  const knownVehicles = React.useMemo(() => {
    const list = [];
    const seen = new Set();
    parties.forEach((p) => {
      (p.vehicles || p.trucks || []).forEach((tr) => {
        const upper = String(tr).trim().toUpperCase();
        const cleaned = cleanPlate(upper);
        if (cleaned && !seen.has(cleaned)) {
          seen.add(cleaned);
          list.push({ veh: upper, clean: cleaned, partyName: p.name });
        }
      });
    });
    vehicleList.forEach((v) => {
      const upper = String(v || '').trim().toUpperCase();
      const cleaned = cleanPlate(upper);
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        list.push({ veh: upper, clean: cleaned, partyName: '' });
      }
    });
    return list;
  }, [parties, vehicleList]);

  const vehQueryClean = cleanPlate(vehicleNo);
  const vehSuggestions = React.useMemo(() => {
    if (!vehQueryClean) return knownVehicles.slice(0, 10);
    const matches = knownVehicles.filter((kv) => kv.clean.includes(vehQueryClean));
    matches.sort((a, b) => {
      const aScore = a.clean.startsWith(vehQueryClean) ? 0 : a.clean.endsWith(vehQueryClean) ? 1 : 2;
      const bScore = b.clean.startsWith(vehQueryClean) ? 0 : b.clean.endsWith(vehQueryClean) ? 1 : 2;
      if (aScore !== bScore) return aScore - bScore;
      return a.veh.localeCompare(b.veh);
    });
    return matches.slice(0, 10);
  }, [knownVehicles, vehQueryClean]);

  const loadReport = async (v = vehicleNo, fr = fromDate, to = toDate) => {
    if (!v.trim()) {
      toast(lang === 'gu' ? 'વાહન નંબર દાખલ કરો' : 'Enter vehicle number');
      return;
    }
    setLoading(true);
    try {
      const data = await api(`vehicle?vehicle=${encodeURIComponent(v.trim().toUpperCase())}&from=${fr}&to=${to}`);
      setReport(data);
    } catch (err) {
      toast(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (kind, id) => {
    if (!window.confirm(t('del'))) return;
    try {
      await del(kind || 'loads', id);
      toast(lang === 'gu' ? 'એન્ટ્રી કાઢી નાખવામાં આવી' : 'Deleted successfully');
      loadReport();
    } catch (err) {
      toast(err.message);
    }
  };

  const handleDownloadPdf = async () => {
    if (!vehicleNo.trim() || !report) {
      toast(lang === 'gu' ? 'વાહન પસંદ કરો' : 'Select vehicle');
      return;
    }
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...');
    try {
      const url = `vehicle/pdf?vehicle=${encodeURIComponent(vehicleNo.trim().toUpperCase())}&from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const cleanVeh = vehicleNo.trim().toUpperCase().replace(/[^a-zA-Z0-9_\-]/g, '_');
      const filename = `Vehicle_Statement_${cleanVeh}_${fromDate}_${toDate}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!' : 'Vehicle statement PDF downloaded successfully!');
    } catch (err) {
      console.error('PDF download error:', err);
      toast('Failed to download PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (!vehicleNo.trim() || !report) {
      toast(lang === 'gu' ? 'વાહન પસંદ કરો' : 'Select vehicle');
      return;
    }
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે ઓરિજિનલ PDF તૈયાર થઈ રહ્યું છે...' : 'Opening original report PDF for printing...');
    try {
      const url = `vehicle/pdf?vehicle=${encodeURIComponent(vehicleNo.trim().toUpperCase())}&from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const blobUrl = window.URL.createObjectURL(blob);
      const printWin = window.open(blobUrl, '_blank');
      if (printWin) {
        printWin.focus();
      } else {
        window.print();
      }
    } catch (err) {
      console.warn('PDF print preview fallback to browser print:', err);
      window.print();
    }
  };

  return (
    <div className="clean-form">
      <BackBar to="/rep" label="← Back to Reports" />

      {/* Filter Card */}
      <div className="panel-card noprint">
        <div className="panel-title">
          <span>{t('vehr')}</span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="veh-input">
              <span>{t('veh')} <span style={{ color: 'var(--danger)' }}>*</span></span>
              <span className="label-hint">{lang === 'gu' ? 'શોધવા ટાઈપ કરો' : 'Type to search'}</span>
            </label>
            <div className="tl-veh-wrap">
              <input
                id="veh-input"
                type="text"
                autoComplete="off"
                placeholder={t('searchVeh')}
                value={vehicleNo}
                style={{ fontFamily: 'var(--font-mono)', fontWeight: '700', letterSpacing: '0.06em', textTransform: 'uppercase' }}
                onFocus={() => setShowVehSuggestions(true)}
                onBlur={() => {
                  setTimeout(() => {
                    setShowVehSuggestions(false);
                    setVehActiveIdx(-1);
                  }, 150);
                }}
                onChange={(e) => {
                  setVehicleNo(e.target.value.toUpperCase());
                  setShowVehSuggestions(true);
                  setVehActiveIdx(-1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && showVehSuggestions && vehSuggestions.length > 0) {
                    e.preventDefault();
                    setVehActiveIdx((prev) => (prev + 1) % vehSuggestions.length);
                  } else if (e.key === 'ArrowUp' && showVehSuggestions && vehSuggestions.length > 0) {
                    e.preventDefault();
                    setVehActiveIdx((prev) => (prev <= 0 ? vehSuggestions.length - 1 : prev - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    if (showVehSuggestions && vehActiveIdx >= 0 && vehSuggestions[vehActiveIdx]) {
                      const picked = vehSuggestions[vehActiveIdx].veh;
                      setVehicleNo(picked);
                      setShowVehSuggestions(false);
                      setVehActiveIdx(-1);
                      loadReport(picked, fromDate, toDate);
                    } else if (vehicleNo.trim()) {
                      setShowVehSuggestions(false);
                      loadReport(vehicleNo, fromDate, toDate);
                    }
                  } else if (e.key === 'Escape') {
                    setShowVehSuggestions(false);
                    setVehActiveIdx(-1);
                  }
                }}
              />
              {showVehSuggestions && vehSuggestions.length > 0 && !(vehSuggestions.length === 1 && vehSuggestions[0].clean === vehQueryClean) && (
                <div className="tl-veh-dropdown" role="listbox" aria-label="Vehicle suggestions">
                  {vehSuggestions.map((kv, idx) => (
                    <button
                      key={kv.veh}
                      type="button"
                      role="option"
                      aria-selected={idx === vehActiveIdx}
                      className={`tl-veh-item ${idx === vehActiveIdx ? 'active' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setVehicleNo(kv.veh);
                        setShowVehSuggestions(false);
                        setVehActiveIdx(-1);
                        loadReport(kv.veh, fromDate, toDate);
                      }}
                    >
                      <span className="tl-veh-plate">{kv.veh}</span>
                      {kv.partyName && <span className="tl-veh-party">{kv.partyName}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="veh-from">{t('from')}</label>
            <input
              id="veh-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="veh-to">{t('to')}</label>
            <input
              id="veh-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
        </div>

        <DatePresets
          fromDate={fromDate}
          toDate={toDate}
          showAllTime
          onSelect={(f, to) => {
            setFromDate(f);
            setToDate(to);
            if (vehicleNo.trim()) loadReport(vehicleNo, f, to);
          }}
        />

        <div style={{ marginTop: '16px' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => loadReport(vehicleNo, fromDate, toDate)}
            disabled={loading || !vehicleNo.trim()}
          >
            <span>{loading ? (lang === 'gu' ? 'લોડ થઈ રહ્યું છે...' : 'Loading...') : t('show')}</span>
          </button>
        </div>
      </div>

      {/* Report Section matching Parties Report structure */}
      {report && (
        <div style={{ marginTop: '24px' }}>
          {/* Top Report Action Bar */}
          <div
            className="panel-card noprint"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '14px',
              marginBottom: '16px',
              padding: '14px 20px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '17px', fontWeight: '800', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>{lang === 'gu' ? 'વાહન ખાતાવહી સ્ટેટમેન્ટ' : 'VEHICLE STATEMENT / LEDGER'}</span>
                  <span className="badge-plate" style={{ fontSize: '14px', padding: '2px 8px' }}>{report.vehicle}</span>
                </div>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px', fontSize: '13px' }}>
                  <span
                    style={{
                      background: 'var(--bg-card-subtle)',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      border: '1px solid var(--border-color)',
                      color: 'var(--text-muted)',
                      fontWeight: '600',
                    }}
                  >
                    {!fromDate && !toDate
                      ? (lang === 'gu' ? 'અત્યાર સુધીનો બધો રેકોર્ડ' : 'All Time')
                      : `${dateOnly(fromDate)} → ${dateOnly(toDate)}`}
                  </span>
                  <span
                    style={{
                      background: 'var(--bg-card-subtle)',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      border: '1px solid var(--border-color)',
                      color: 'var(--text-muted)',
                      fontWeight: '600',
                    }}
                  >
                    {report.rows?.length || report.loads?.length || 0} {lang === 'gu' ? 'ટ્રિપ્સ' : 'trips'}
                  </span>
                  <span
                    style={{
                      background: (report.pending ?? report.totalPending) > 0 ? '#fef2f2' : '#f0fdf4',
                      color: (report.pending ?? report.totalPending) > 0 ? '#dc2626' : '#16a34a',
                      padding: '2px 8px',
                      borderRadius: '4px',
                      border: `1px solid ${(report.pending ?? report.totalPending) > 0 ? '#fca5a5' : '#bbf7d0'}`,
                      fontWeight: '700',
                    }}
                  >
                    {lang === 'gu' ? 'કુલ બાકી' : 'Final Due'}: ₹ {formatAccountingNumber(report.pending ?? report.totalPending ?? 0)}
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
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
                title="Download Vehicle Statement A4 PDF"
              >
                <span>
                  {downloadingPdf
                    ? (lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...')
                    : (lang === 'gu' ? 'PDF ડાઉનલોડ કરો' : 'Download PDF')}
                </span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrint}
                style={{ fontWeight: '700', padding: '9px 18px' }}
                title="Print Vehicle Statement Report"
              >
                <span>{lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}</span>
              </button>
            </div>
          </div>

          {/* Summary Stat Cards */}
          <div
            className="noprint"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '12px',
              marginBottom: '20px',
            }}
          >
            {/* Total Trips & Weight */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', borderLeft: '4px solid #0284c7' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: '600' }}>
                {lang === 'gu' ? 'કુલ ટ્રિપ્સ અને વજન' : 'Total Trips & Weight'}
              </div>
              <div style={{ fontSize: '18px', fontWeight: '800', marginTop: '4px', color: 'var(--text-main)' }}>
                {report.rows?.length || report.loads?.length || 0} Trips &bull; {Number(report.t?.mton ?? report.totalNetTon ?? 0).toFixed(2)} T
              </div>
            </div>

            {/* Total Billing */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: 'rgba(56, 189, 248, 0.08)', border: '1px solid rgba(56, 189, 248, 0.25)', borderLeft: '4px solid var(--primary)' }}>
              <div style={{ fontSize: '12px', color: 'var(--primary)', fontWeight: '700' }}>
                {lang === 'gu' ? 'કુલ બિલિંગ રકમ' : 'Total Billing Amount'}
              </div>
              <div style={{ fontSize: '20px', fontWeight: '800', marginTop: '4px', color: 'var(--primary)' }}>
                ₹ {formatAccountingNumber(report.t?.debit ?? report.totalBilling)}
              </div>
            </div>

            {/* Total Received (Cash + UPI) */}
            <div style={{ padding: '14px 16px', borderRadius: '10px', background: 'rgba(34, 197, 94, 0.08)', border: '1px solid rgba(34, 197, 94, 0.25)', borderLeft: '4px solid var(--success)' }}>
              <div style={{ fontSize: '12px', color: 'var(--success)', fontWeight: '700' }}>
                {lang === 'gu' ? 'કુલ મળેલ રકમ' : 'Total Payment Received'}
              </div>
              <div style={{ fontSize: '20px', fontWeight: '800', marginTop: '4px', color: 'var(--success)' }}>
                ₹ {formatAccountingNumber(report.t?.credit ?? report.totalPaid)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px', fontWeight: '600' }}>
                Cash: ₹ {formatAccountingNumber(report.totalCash ?? 0)} | Online: ₹ {formatAccountingNumber(report.totalOnline ?? 0)}
              </div>
            </div>

            {/* Total Pending Balance */}
            <div style={{
              padding: '14px 16px',
              borderRadius: '10px',
              background: (report.pending ?? report.totalPending) > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(34, 197, 94, 0.08)',
              border: `1px solid ${(report.pending ?? report.totalPending) > 0 ? 'rgba(239, 68, 68, 0.25)' : 'rgba(34, 197, 94, 0.25)'}`,
              borderLeft: `4px solid ${(report.pending ?? report.totalPending) > 0 ? 'var(--danger)' : 'var(--success)'}`,
            }}>
              <div style={{
                fontSize: '12px',
                color: (report.pending ?? report.totalPending) > 0 ? 'var(--danger)' : 'var(--success)',
                fontWeight: '700',
              }}>
                {lang === 'gu' ? 'કુલ બાકી રકમ (Pending Due)' : 'Total Pending Balance'}
              </div>
              <div style={{
                fontSize: '20px',
                fontWeight: '800',
                marginTop: '4px',
                color: (report.pending ?? report.totalPending) > 0 ? 'var(--danger)' : 'var(--success)',
              }}>
                {(report.pending ?? report.totalPending) > 0
                  ? `₹ ${formatAccountingNumber(report.pending ?? report.totalPending)}`
                  : (lang === 'gu' ? '₹ 0.00 (સંપૂર્ણ ચૂકતે)' : '₹ 0.00 (Nil Due)')}
              </div>
            </div>
          </div>

          {/* On-screen A4 Sheet Container matching official accounting print format */}
          <div id="vehicle-statement-sheet" className="a4-sheet-container a4-landscape">
            {/* Letterhead Top Section */}
            <div className="a4-letterhead">
              <h1 className="a4-biz-name">
                {lang === 'gu' && biz.nameGu ? biz.nameGu : (biz.name || 'SHIV MINERALS')}
              </h1>
              {biz.addr && <p className="a4-biz-addr">{biz.addr}</p>}
              {biz.tel && <p className="a4-biz-phone">Mo: {biz.tel}</p>}
              <div className="a4-title-bar">
                <h2 className="a4-report-title">
                  {lang === 'gu' ? 'વાહન ખાતાવહી સ્ટેટમેન્ટ (VEHICLE STATEMENT)' : 'VEHICLE STATEMENT / LEDGER'}
                </h2>
              </div>
            </div>

            {/* Vehicle Metadata Block */}
            <div className="a4-meta-block">
              <div className="a4-meta-left">
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Vehicle</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val" style={{ fontWeight: '700', fontSize: '13.5px' }}>
                    <span className="badge-plate" style={{ fontSize: '13px', padding: '2px 8px' }}>{report.vehicle}</span>
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Period</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {!fromDate && !toDate
                      ? (lang === 'gu' ? 'અત્યાર સુધીનો બધો રેકોર્ડ' : 'All Time')
                      : `${dateOnly(fromDate)} ${lang === 'gu' ? 'થી' : 'to'} ${dateOnly(toDate)}`}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Trips</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {report.rows?.length || report.loads?.length || 0} Trips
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
                    color: (report.opening || 0) > 0 ? '#b91c1c' : ((report.opening || 0) < 0 ? '#15803d' : '#0f172a'),
                  }}
                >
                  ₹ {formatAccountingNumber(report.opening || 0)}
                </div>
                <div style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '1px' }}>
                  {!fromDate && !toDate
                    ? (lang === 'gu' ? '(શરૂઆતથી અત્યાર સુધી)' : '(From Beginning)')
                    : (lang === 'gu' ? `(${dateOnly(fromDate)} પહેલાં)` : `(Before ${dateOnly(fromDate)})`)}
                </div>
              </div>
            </div>

            {/* Main Ledger Table (8 columns matching Party Statement layout) */}
            <table className="a4-expense-table a4-party-ledger-table">
              <thead>
                <tr>
                  <th style={{ width: '8.5%', textAlign: 'center' }}>{t('date')}</th>
                  <th style={{ width: '27.5%', textAlign: 'center' }}>{t('det')} / {t('party')}</th>
                  <th style={{ width: '11.5%', textAlign: 'center' }}>{t('pass')}</th>
                  <th style={{ width: '10%', textAlign: 'center' }}>{t('rton')}</th>
                  <th style={{ width: '8.5%', textAlign: 'center' }}>MTon</th>
                  <th style={{ width: '11%', textAlign: 'center' }}>{t('deb')} (₹)</th>
                  <th style={{ width: '11%', textAlign: 'center' }}>{t('cre')} (₹)</th>
                  <th style={{ width: '12.5%', textAlign: 'center' }}>{t('bal')} (₹)</th>
                </tr>
              </thead>
              <tbody>
                {report.rows && report.rows.length > 0 ? (
                  report.rows.map((r) => {
                    const cVal = Number(r.cash || 0);
                    const oVal = Number(r.online || r.upi || 0);
                    const veh = r.vehicleNo || r.vehicle || report.vehicle || '';
                    const rawParty = r.partyName && r.partyName !== '-' ? r.partyName : (r.party?.name && r.party?.name !== '-' ? r.party?.name : '');
                    const hasParty = Boolean(rawParty && rawParty !== veh);
                    const displayName = rawParty || veh;
                    const upiAcc = r.upiAccount;

                    return (
                      <tr key={r._id || r.id}>
                        <td className="a4-col-date">{dateOnly(r.date)}</td>
                        <td className="a4-col-notes">
                          {r.kind === 'loads' ? (
                            <>
                              <div style={{ fontWeight: '700', color: 'var(--text-main)' }}>
                                {hasParty ? (
                                  displayName
                                ) : (
                                  <span className="badge-plate" style={{ fontSize: '12px', padding: '1px 6px' }}>
                                    {veh}
                                  </span>
                                )}
                              </div>
                              {r.notes ? (
                                <div style={{ fontSize: '10.5px', color: '#64748b', fontStyle: 'italic', marginTop: '2px' }}>
                                  {r.notes}
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ color: '#15803d', fontWeight: '700' }}>
                                {r.details || (lang === 'gu' ? 'રોકડ જમા' : 'Payment Received')}
                              </span>
                              {hasParty ? (
                                <span className="badge-plate" style={{ fontSize: '10.5px', padding: '1px 6px', background: '#e0f2fe', color: '#0369a1', borderColor: '#bae6fd' }}>
                                  {rawParty}
                                </span>
                              ) : veh ? (
                                <span className="badge-plate" style={{ fontSize: '10.5px', padding: '1px 6px' }}>
                                  {veh}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td className="a4-col-center" style={{ color: 'var(--text-muted)' }}>{r.pass || r.royaltyPassNo || '-'}</td>
                        <td className="a4-col-num">
                          {r.rton ? `${n(r.rton)}` : '-'}
                        </td>
                        <td className="a4-col-num">
                          {r.mton ? `${n(r.mton)}` : '-'}
                        </td>
                        <td className="a4-col-num" style={{ color: r.debit ? '#b91c1c' : 'inherit' }}>
                          {r.debit ? formatAccountingNumber(r.debit) : '-'}
                        </td>
                        <td className="a4-col-num" style={{ color: r.credit ? '#15803d' : 'inherit' }}>
                          {r.credit ? formatAccountingNumber(r.credit) : '-'}
                        </td>
                        <td
                          className="a4-col-num"
                          style={{
                            fontWeight: '700',
                            color: r.balance > 0 ? '#b91c1c' : '#15803d',
                          }}
                        >
                          {formatAccountingNumber(r.balance)}
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="8" className="a4-empty-cell">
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
                  <td className="a4-col-num" style={{ fontWeight: '800' }}>
                    {report.t?.rton ? `${n(report.t.rton)} T` : (report.totalRoyaltyTon ? `${n(report.totalRoyaltyTon)} T` : '-')}
                  </td>
                  <td className="a4-col-num" style={{ fontWeight: '800' }}>
                    {report.t?.mton ? `${n(report.t.mton)} T` : (report.totalNetTon ? `${n(report.totalNetTon)} T` : '-')}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: '#b91c1c' }}>
                    ₹ {formatAccountingNumber(report.t?.debit ?? report.totalBilling)}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: '#15803d' }}>
                    ₹ {formatAccountingNumber(report.t?.credit ?? report.totalPaid)}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: (report.pending ?? report.totalPending) > 0 ? '#b91c1c' : '#15803d' }}>
                    ₹ {formatAccountingNumber(report.pending ?? report.totalPending ?? 0)}
                  </td>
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
