import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, getPdfBlob } from '../api';
import { n, cur, dateOnly, today } from '../utils';
import BackBar from '../components/BackBar';
import PrintHead from '../components/PrintHead';
import DatePresets from '../components/DatePresets';

export default function DaywiseReport() {
  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [fromDate, setFromDate] = useState(today());
  const [toDate, setToDate] = useState(today());
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const loadReport = async (fr = fromDate, to = toDate) => {
    setLoading(true);
    try {
      const data = await api(`daywise?from=${fr}&to=${to}`);
      setReport(data);
    } catch (err) {
      toast(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!report) return;
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...');
    try {
      const url = `daywise/pdf?from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const filename = `Daily_Daybook_${fromDate}_${toDate}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!' : 'Daybook PDF downloaded successfully!');
    } catch (err) {
      console.error('Daywise PDF download error:', err);
      toast('Failed to download PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (!report) return;
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે ઓરિજિનલ PDF તૈયાર થઈ રહ્યું છે...' : 'Opening report PDF for printing...');
    try {
      const url = `daywise/pdf?from=${fromDate}&to=${toDate}`;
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

  useEffect(() => {
    loadReport(today(), today());
  }, []);

  return (
    <div>
      <BackBar to="/rep" label="← Back to Reports" />

      {/* Filter Card */}
      <div className="panel-card noprint">
        <div className="panel-title">
          <span>{t('dayr')}</span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="day-from">{t('from')}</label>
            <div className="input-wrap">
              <input
                id="day-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="day-to">{t('to')}</label>
            <div className="input-wrap">
              <input
                id="day-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
          </div>
        </div>

        <DatePresets
          fromDate={fromDate}
          toDate={toDate}
          onSelect={(f, to) => {
            setFromDate(f);
            setToDate(to);
            loadReport(f, to);
          }}
        />

        <div style={{ marginTop: '16px' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => loadReport(fromDate, toDate)}
          >
            <span>{t('show')}</span>
          </button>
        </div>
      </div>

      {/* Report Output */}
      {report && (
        <div className="panel-card" style={{ marginTop: '20px' }}>
          <PrintHead />

          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px',
            marginBottom: '16px',
          }}>
            <div>
              <h2 style={{ fontSize: '22px', fontWeight: '800' }}>{t('dayr')}</h2>
              <p style={{ color: 'var(--text-muted)', fontSize: '13.5px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span>{dateOnly(fromDate)} &rarr; {dateOnly(toDate)}</span>
                {report?.siteLoads > 0 && (
                  <span style={{ fontSize: '12px', background: '#e0f2fe', color: '#0369a1', padding: '1px 8px', borderRadius: '10px', fontWeight: '700' }}>
                    {report.normalLoads} Normal • {report.siteLoads} Site
                  </span>
                )}
              </p>
            </div>

            <div className="noprint" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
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
                title="Download Daily Daybook A4 PDF"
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
                title="Print Daily Daybook Report"
              >
                <span>{lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}</span>
              </button>
            </div>
          </div>

          {/* Financial Breakdown KPI Cards */}
          <div className="stats-grid" style={{ marginBottom: '20px' }}>
            <div className="stat-card" style={{ borderLeft: '4px solid #10b981' }}>
              <div className="stat-meta">
                <span className="stat-label">{t('cashT')}</span>
                <span className="stat-value" style={{ color: 'var(--success)' }}>{cur(report.cash)}</span>
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: '4px solid #3b82f6' }}>
              <div className="stat-meta">
                <span className="stat-label">{t('upiT')}</span>
                <span className="stat-value" style={{ color: 'var(--primary)' }}>{cur(report.online)}</span>
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: '4px solid #ef4444' }}>
              <div className="stat-meta">
                <span className="stat-label">{t('expT')}</span>
                <span className="stat-value" style={{ color: 'var(--danger)' }}>{cur(report.expense)}</span>
                {report.advance > 0 && (
                  <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {report.generalExpense > 0
                      ? `(${cur(report.generalExpense)} + ${cur(report.advance)} ${t('adv')})`
                      : `(${t('adv')}: ${cur(report.advance)})`
                    }
                  </span>
                )}
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: `4px solid ${report.net >= 0 ? '#10b981' : '#ef4444'}` }}>
              <div className="stat-meta">
                <span className="stat-label">{t('netC')}</span>
                <span className="stat-value" style={{ color: report.net >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                  {cur(report.net)}
                </span>
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: '4px solid #6366f1' }}>
              <div className="stat-meta">
                <span className="stat-label">{t('grand')}</span>
                <span className="stat-value">{cur(report.grand)}</span>
              </div>
            </div>

            <div className="stat-card" style={{ borderLeft: '4px solid #f59e0b' }}>
              <div className="stat-meta">
                <span className="stat-label">{t('debT')}</span>
                <span className="stat-value" style={{ color: report.debit > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                  {cur(report.debit)}
                </span>
              </div>
            </div>

            {/* Final Net Profit Box */}
            <div className="stat-card" style={{ borderLeft: '4px solid #059669', background: 'var(--bg-card)' }}>
              <div className="stat-meta">
                <span className="stat-label" style={{ fontWeight: '700', color: '#059669' }}>
                  {lang === 'gu' ? 'આખરી ચોખ્ખો નફો (NET PROFIT)' : 'FINAL NET PROFIT'}
                </span>
                <span className="stat-value" style={{ color: ((Number(report.grand) || 0) - (Number(report.expense) || 0)) >= 0 ? '#059669' : 'var(--danger)', fontWeight: '800' }}>
                  {cur((Number(report.grand) || 0) - (Number(report.expense) || 0))}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                  {lang === 'gu' ? '(કુલ બિલિંગ − કુલ ખર્ચ)' : '(Total Billing − Total Expenses)'}
                </span>
              </div>
            </div>
          </div>

          {/* Rozmel Entries Table */}
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{t('date')}</th>
                  <th>{t('veh')}</th>
                  <th>{t('pass')}</th>
                  <th className="num">{t('net')}</th>
                  <th className="num">{t('rton')}</th>
                  <th>{t('notes')}</th>
                  <th>{t('party')}</th>
                  <th className="num">{t('amt')}</th>
                  <th className="num">{t('cashnow')}</th>
                  <th className="num">{t('upiAmount')}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows && report.rows.length > 0 ? (
                  report.rows.map((r, idx) => (
                    <tr
                      key={idx}
                      style={r.exp ? { background: 'var(--bg-card-subtle)', color: '#8a5a00' } : {}}
                    >
                      <td>{idx + 1}</td>
                      <td>{dateOnly(r.date)}</td>
                      <td style={{ verticalAlign: 'middle' }}>
                        {r.exp ? (
                          <span
                            className="badge-tag"
                            style={{
                              background: r.adv ? '#fef3c7' : '#fee2e2',
                              color: r.adv ? '#92400e' : '#991b1b',
                              border: `1px solid ${r.adv ? '#fde68a' : '#fecaca'}`,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                            }}
                          >
                            <span>{t(r.vehicle) || r.vehicle}</span>
                          </span>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span className="badge-plate">{r.vehicle}</span>
                            {r.isSite && (
                              <span
                                style={{
                                  fontSize: '10.5px',
                                  fontWeight: '700',
                                  padding: '1px 7px',
                                  borderRadius: '6px',
                                  background: '#ccfbf1',
                                  color: '#0f766e',
                                  border: '1px solid #99f6e4',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                }}
                              >
                                <span>{r.siteName ? `[Site: ${r.siteName}]` : '[Site Entry]'}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={{ color: 'var(--text-muted)' }}>{r.pass || '-'}</td>
                      <td className="num font-mono">{r.mton ? `${n(r.mton)} T` : '-'}</td>
                      <td className="num font-mono">{r.rton ? `${n(r.rton)} T` : '-'}</td>
                      <td style={{ color: 'var(--text-muted)', fontSize: '12.5px' }}>
                        {r.notes || r.remarks ? (
                          <span>{r.notes || r.remarks}</span>
                        ) : r.paidTogether ? (
                          <span
                            style={{
                              fontSize: '11px',
                              background: '#eff6ff',
                              color: '#1d4ed8',
                              border: '1px solid #bfdbfe',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              fontWeight: '700',
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                          >
                            <span>{lang === 'gu' ? 'સંયુક્ત પેમેન્ટ' : 'Combined Paid'}</span>
                          </span>
                        ) : '-'}
                      </td>
                      <td>
                        <b>{r.party || '-'}</b>
                        {r.isSite && r.siteName && r.party && (
                          <div style={{ fontSize: '11px', color: '#0d9488', fontWeight: '600' }}>
                            Site: {r.siteName}
                          </div>
                        )}
                      </td>
                      <td className="num font-mono" style={{ color: r.exp ? 'var(--danger)' : 'var(--primary)', fontWeight: '700' }}>
                        {r.exp ? (
                          `-${cur(r.amount)}`
                        ) : r.isSite && (!r.amount || r.amount === 0) ? (
                          <span
                            style={{
                              fontSize: '11px',
                              background: '#fef3c7',
                              color: '#b45309',
                              border: '1px solid #fde68a',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              fontWeight: '700',
                            }}
                          >
                            Pending
                          </span>
                        ) : (
                          cur(r.amount)
                        )}
                      </td>
                      <td className="num font-mono" style={{ color: 'var(--success)' }}>
                        {r.cash ? cur(r.cash) : '-'}
                      </td>
                      <td className="num font-mono" style={{ color: 'var(--primary)' }}>
                        {r.online ? (
                          <span>
                            {cur(r.online)}
                            {r.upiAccount && (
                              <span style={{ display: 'block', fontSize: '10.5px', color: 'var(--text-muted)' }}>
                                {r.upiAccount}
                              </span>
                            )}
                          </span>
                        ) : '-'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="11" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                      {t('none')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* DAILY CASH SETTLEMENT / CLOSING BALANCE Card */}
          <div
            style={{
              marginTop: '24px',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-lg)',
              background: 'var(--bg-card)',
              overflow: 'hidden',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <div
              style={{
                padding: '12px 18px',
                background: 'var(--bg-card-subtle)',
                borderBottom: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontWeight: '800', fontSize: '15px', color: 'var(--text-main)', letterSpacing: '0.02em' }}>
                  {lang === 'gu' ? 'દૈનિક હિસાબ / આખર સિલક (DAILY CASH SETTLEMENT)' : 'DAILY CASH SETTLEMENT / CLOSING BALANCE'}
                </span>
              </div>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: '600' }}>
                {lang === 'gu' ? 'બિલિંગ અને રોકડ મેળવણી' : 'Billing & Cash Summary'}
              </span>
            </div>

            <div style={{ padding: '18px 20px' }}>
              <div style={{ maxWidth: '680px', marginLeft: 'auto', marginRight: 'auto' }}>
                {/* 1. Total Billing */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px dashed var(--border-color)' }}>
                  <div>
                    <span style={{ fontWeight: '700', color: 'var(--text-main)', fontSize: '14.5px' }}>
                      1. {lang === 'gu' ? 'કુલ વ્યવસાય રકમ (Total Billing)' : 'Total Billing'}
                    </span>
                    {report.debit > 0 && (
                      <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--danger)', marginTop: '2px' }}>
                        {lang === 'gu' ? `(* સહિત ₹${report.debit.toLocaleString('en-IN')} બાકી ઉધાર)` : `(* Incl. ${cur(report.debit)} Credit / Udhaar)`}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <span style={{ color: 'var(--text-muted)', fontWeight: '700', fontSize: '13px' }}>(+)</span>
                    <span className="font-mono" style={{ fontWeight: '700', fontSize: '15.5px' }}>{cur(report.grand)}</span>
                  </div>
                </div>

                {/* 2. Less: Expenses */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: '1px dashed var(--border-color)' }}>
                  <div>
                    <span style={{ fontWeight: '700', color: 'var(--text-main)', fontSize: '14.5px' }}>
                      2. Less: {lang === 'gu' ? 'કુલ ખર્ચ (Expenses)' : 'Expenses'}
                    </span>
                    {report.advance > 0 && (
                      <span style={{ display: 'block', fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        {lang === 'gu' ? `(સહિત ₹${report.advance.toLocaleString('en-IN')} ઉપાડ / એડવાન્સ)` : `(Incl. ${cur(report.advance)} Salary Advance / Udhaar)`}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <span style={{ color: 'var(--danger)', fontWeight: '700', fontSize: '13px' }}>(-)</span>
                    <span className="font-mono" style={{ fontWeight: '700', fontSize: '15.5px', color: 'var(--danger)' }}>
                      {cur(report.expense)}
                    </span>
                  </div>
                </div>

                {/* 3. Net Profit (=) (Green highlighted box) & Two-column summary */}
                {(() => {
                  const grandTotal = Number(report.grand) || 0;
                  const totalExp = Number(report.expense) || 0;
                  const netProfit = grandTotal - totalExp;
                  const totalOnline = Number(report.online) || 0;
                  const totalCash = netProfit - totalOnline;

                  return (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '14px 18px',
                          background: '#ecfdf5',
                          border: '2px solid #10b981',
                          borderRadius: '8px',
                          marginTop: '12px',
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: '900', fontSize: '16.5px', color: '#065f46' }}>
                            <span>3. {lang === 'gu' ? 'ચોખ્ખો નફો (NET PROFIT)' : 'NET PROFIT'}</span>
                          </div>
                          <div style={{ fontSize: '12px', color: '#047857', marginTop: '2px', fontWeight: '600' }}>
                            {lang === 'gu' ? 'કુલ બિલિંગ − કુલ ખર્ચ' : 'Total Billing − Total Expenses'}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                          <span style={{ fontWeight: '800', fontSize: '16px', color: '#047857' }}>(=)</span>
                          <span
                            className="font-mono"
                            style={{
                              fontWeight: '900',
                              fontSize: '22px',
                              color: '#047857',
                            }}
                          >
                            {cur(netProfit)}
                          </span>
                        </div>
                      </div>

                      {/* Colorful Two-Column Summary */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                          gap: '14px',
                          marginTop: '16px',
                        }}
                      >
                        {/* Box 1: Total Cash */}
                        <div
                          style={{
                            background: '#f0fdf4',
                            border: '1.5px solid #86efac',
                            borderRadius: '8px',
                            padding: '14px 18px',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ fontSize: '13px', fontWeight: '800', color: '#166534', letterSpacing: '0.03em' }}>
                            {lang === 'gu' ? 'કુલ રોકડ (TOTAL CASH)' : 'TOTAL CASH'}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#15803d', marginTop: '2px' }}>
                            {lang === 'gu' ? 'ચોખ્ખો નફો − કુલ UPI / ઓનલાઇન' : 'Net Profit − Total UPI / Online Collection'}
                          </div>
                          <div
                            className="font-mono"
                            style={{
                              fontSize: '22px',
                              fontWeight: '900',
                              color: totalCash >= 0 ? '#15803d' : '#b91c1c',
                              marginTop: '8px',
                            }}
                          >
                            {cur(totalCash)}
                          </div>
                        </div>

                        {/* Box 2: Total UPI / Online */}
                        <div
                          style={{
                            background: '#eff6ff',
                            border: '1.5px solid #93c5fd',
                            borderRadius: '8px',
                            padding: '14px 18px',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ fontSize: '13px', fontWeight: '800', color: '#1e40af', letterSpacing: '0.03em' }}>
                            {lang === 'gu' ? 'કુલ UPI / ઓનલાઇન' : 'TOTAL UPI / ONLINE'}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#2563eb', marginTop: '2px' }}>
                            {lang === 'gu' ? 'કુલ UPI / ઓનલાઇન કલેક્શન' : 'Total UPI / Online Collection'}
                          </div>
                          <div
                            className="font-mono"
                            style={{
                              fontSize: '22px',
                              fontWeight: '900',
                              color: '#1d4ed8',
                              marginTop: '8px',
                            }}
                          >
                            {cur(totalOnline)}
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
