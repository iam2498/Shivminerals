import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { B, useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, getPdfBlob } from '../api';
import { n, cur, dt, today } from '../utils';
import WeighbridgeSlipModal from '../components/WeighbridgeSlipModal';

export default function Home() {
  const { lang, t, biz } = useI18n();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [parties, setParties] = useState([]);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [todaySummary, setTodaySummary] = useState({ totalLoads: 0, totalNetTon: 0, grand: 0 });
  const [selectedSlipLoad, setSelectedSlipLoad] = useState(null);

  // History Search & Filters
  const [searchText, setSearchText] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterType, setFilterType] = useState(''); // '' | 'normal' | 'site'
  const [filterParty, setFilterParty] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const todayStr = today();

  const fetchHistory = async ({
    q = searchText,
    fr = filterFrom,
    to = filterTo,
    et = filterType,
    pt = filterParty,
    pg = page,
  } = {}) => {
    setLoadingHistory(true);
    try {
      const params = new URLSearchParams();
      params.set('skip', String(pg * pageSize));
      params.set('limit', String(pageSize));
      if (q.trim()) params.set('search', q.trim());
      if (fr) params.set('from', fr);
      if (to) params.set('to', to);
      if (et) params.set('entryType', et);
      if (pt) params.set('party', pt);

      const res = await api(`loads/history?${params.toString()}`);
      setHistoryItems(res?.items || []);
      setHistoryTotal(Number(res?.total || 0));
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingHistory(false);
    }
  };

  const buildHistoryPdfUrl = () => {
    const params = new URLSearchParams();
    if (searchText.trim()) params.set('search', searchText.trim());
    if (filterFrom) params.set('from', filterFrom);
    if (filterTo) params.set('to', filterTo);
    if (filterType) params.set('entryType', filterType);
    if (filterParty) params.set('party', filterParty);
    const qs = params.toString();
    return qs ? `loads/history/pdf?${qs}` : 'loads/history/pdf';
  };

  const handleDownloadHistoryPdf = async () => {
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating Truck Load PDF...');
    try {
      const blob = await getPdfBlob(buildHistoryPdfUrl());
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Truck_Load_Report_${filterFrom || 'all'}_${filterTo || 'all'}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!' : 'Truck Load Report PDF downloaded!');
    } catch (err) {
      toast('Failed to download PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintHistoryPdf = async () => {
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે PDF તૈયાર થઈ રહ્યું છે...' : 'Opening Truck Load PDF for printing...');
    try {
      const blob = await getPdfBlob(buildHistoryPdfUrl());
      const blobUrl = window.URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank');
      if (win) {
        win.focus();
      } else {
        window.print();
      }
    } catch {
      window.print();
    }
  };

  useEffect(() => {
    let isMounted = true;
    async function loadInitial() {
      try {
        const [ps, dayData] = await Promise.all([
          api('parties').catch(() => []),
          api(`daywise?from=${todayStr}&to=${todayStr}`).catch(() => null),
        ]);
        if (isMounted) {
          setParties(ps || []);
          if (dayData) {
            setTodaySummary({
              totalLoads: Number(dayData.totalLoads || 0),
              totalNetTon: Number(dayData.totalNetTon || 0),
              grand: Number(dayData.grand || 0),
            });
          }
        }
      } catch (e) {
        console.error(e);
      }
    }
    loadInitial();
    return () => { isMounted = false; };
  }, [todayStr]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchHistory({ pg: page });
    }, 180);
    return () => clearTimeout(timer);
  }, [searchText, filterFrom, filterTo, filterType, filterParty, page]);

  const totalPending = parties.reduce((s, p) => s + (Number(p.pending) || 0), 0);
  const todayLoadsCount = todaySummary.totalLoads;
  const todayTons = todaySummary.totalNetTon;
  const todayAmount = todaySummary.grand;

  const currentTimeStr = new Date().toLocaleDateString(lang === 'gu' ? 'gu-IN' : 'en-IN', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div>
      <div className="dash-welcome">
        <div className="welcome-info">
          <h1>{lang === 'gu' ? (biz?.nameGu || B.nameGu) : (biz?.name || B.name)}</h1>
          <p>{lang === 'gu' ? (biz?.taglineGu || B.taglineGu) : (biz?.tagline || B.tagline)} &bull; {biz?.addr || biz?.address || B.addr}</p>
        </div>
        <div className="live-badge">
          <span className="online-dot" />
          <span>{currentTimeStr}</span>
        </div>
      </div>

      {/* Live KPI Metrics */}
      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-icon blue">🚚</div>
          <div className="stat-meta">
            <span className="stat-label">{t('loads')} ({t('today')})</span>
            <span className="stat-value">{todayLoadsCount}</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon green">⚖️</div>
          <div className="stat-meta">
            <span className="stat-label">{t('net')} ({t('today')})</span>
            <span className="stat-value">
              {n(todayTons)} <small style={{ fontSize: '14px', color: 'var(--text-muted)' }}>Ton</small>
            </span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon amber">💰</div>
          <div className="stat-meta">
            <span className="stat-label">{t('total')} ({t('today')})</span>
            <span className="stat-value">{cur(todayAmount)}</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon rose">⏳</div>
          <div className="stat-meta">
            <span className="stat-label">{t('receivables')}</span>
            <span className="stat-value" style={{ color: 'var(--danger)' }}>{cur(totalPending)}</span>
          </div>
        </div>
      </div>

      {/* Quick Action Navigation Tiles */}
      <div className="section-header">
        <h2 className="section-title">{t('quickTitle')}</h2>
      </div>

      <div className="action-grid">
        <Link className="action-tile" to="/load">
          <div className="tile-icon-box" style={{ color: '#0284c7' }}>🚚</div>
          <div className="tile-label">{t('load')}</div>
          <div className="tile-desc">{t('loadSub')}</div>
        </Link>

        <Link className="action-tile" to="/pay">
          <div className="tile-icon-box" style={{ color: '#10b981' }}>💰</div>
          <div className="tile-label">{t('pay')}</div>
          <div className="tile-desc">{t('paySub')}</div>
        </Link>

        <Link className="action-tile" to="/parties">
          <div className="tile-icon-box" style={{ color: '#6366f1' }}>👥</div>
          <div className="tile-label">{t('parties')}</div>
          <div className="tile-desc">{t('partiesSub')}</div>
        </Link>

        <Link className="action-tile" to="/rep">
          <div className="tile-icon-box" style={{ color: '#8b5cf6' }}>📊</div>
          <div className="tile-label">{t('rep')}</div>
          <div className="tile-desc">{t('repSub')}</div>
        </Link>

        <Link className="action-tile" to="/emp">
          <div className="tile-icon-box" style={{ color: '#0d9488' }}>🧑‍🏭</div>
          <div className="tile-label">{t('emp')}</div>
          <div className="tile-desc">{t('empSub')}</div>
        </Link>

        <Link className="action-tile" to="/exp">
          <div className="tile-icon-box" style={{ color: '#f59e0b' }}>⛽</div>
          <div className="tile-label">{t('exp')}</div>
          <div className="tile-desc">{t('expSub')}</div>
        </Link>
      </div>

      {/* Full Searchable & Filterable Truck Load History */}
      <div className="table-card clean-form">
        <div className="table-toolbar" style={{ flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h3 className="section-title" style={{ margin: 0 }}>
              {lang === 'gu' ? 'ટ્રક લોડ હિસ્ટ્રી' : 'Truck Load History'}
            </h3>
            <span
              style={{
                fontSize: '12px',
                fontWeight: '700',
                padding: '2px 10px',
                borderRadius: '999px',
                background: 'var(--primary-light)',
                color: 'var(--primary-text)',
              }}
            >
              {historyTotal} {lang === 'gu' ? 'એન્ટ્રી' : 'Entries'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              className="ctrl-btn"
              onClick={handleDownloadHistoryPdf}
              disabled={downloadingPdf || loadingHistory}
              style={{
                background: '#10b981',
                borderColor: '#059669',
                color: '#ffffff',
                fontWeight: '700',
              }}
            >
              {downloadingPdf
                ? (lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating...')
                : (lang === 'gu' ? 'PDF ડાઉનલોડ' : 'Download PDF')}
            </button>
            <button
              type="button"
              className="ctrl-btn"
              onClick={handlePrintHistoryPdf}
              disabled={downloadingPdf || loadingHistory}
            >
              {lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}
            </button>
          </div>
        </div>

        {/* Search & Filter Controls */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-color)',
            background: 'var(--bg-card-subtle)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: '10px',
            alignItems: 'end',
          }}
        >
          <div>
            <label className="form-label" htmlFor="hist-search" style={{ fontSize: '12px', marginBottom: '4px' }}>
              {lang === 'gu' ? 'શોધો (વાહન / પાર્ટી / પાસ)' : 'Search (Vehicle / Party / Site / Pass)'}
            </label>
            <input
              id="hist-search"
              type="text"
              placeholder={lang === 'gu' ? 'દા.ત. GJ31T2659...' : 'e.g. GJ31T2659, pass, notes...'}
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setPage(0);
              }}
              style={{ height: '40px', fontSize: '13.5px' }}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="hist-from" style={{ fontSize: '12px', marginBottom: '4px' }}>
              {t('from')}
            </label>
            <input
              id="hist-from"
              type="date"
              value={filterFrom}
              onChange={(e) => {
                setFilterFrom(e.target.value);
                setPage(0);
              }}
              style={{ height: '40px', fontSize: '13.5px' }}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="hist-to" style={{ fontSize: '12px', marginBottom: '4px' }}>
              {t('to')}
            </label>
            <input
              id="hist-to"
              type="date"
              value={filterTo}
              onChange={(e) => {
                setFilterTo(e.target.value);
                setPage(0);
              }}
              style={{ height: '40px', fontSize: '13.5px' }}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="hist-type" style={{ fontSize: '12px', marginBottom: '4px' }}>
              {lang === 'gu' ? 'પ્રકાર' : 'Entry Type'}
            </label>
            <select
              id="hist-type"
              value={filterType}
              onChange={(e) => {
                setFilterType(e.target.value);
                setPage(0);
              }}
              style={{ height: '40px', fontSize: '13.5px' }}
            >
              <option value="">{lang === 'gu' ? 'બધી એન્ટ્રી (All)' : 'All Entries'}</option>
              <option value="normal">{lang === 'gu' ? 'સામાન્ય એન્ટ્રી' : 'Normal Entry'}</option>
              <option value="site">{lang === 'gu' ? 'સાઇટ એન્ટ્રી' : 'Site Entry'}</option>
            </select>
          </div>

          <div>
            <label className="form-label" htmlFor="hist-party" style={{ fontSize: '12px', marginBottom: '4px' }}>
              {t('party')}
            </label>
            <select
              id="hist-party"
              value={filterParty}
              onChange={(e) => {
                setFilterParty(e.target.value);
                setPage(0);
              }}
              style={{ height: '40px', fontSize: '13.5px' }}
            >
              <option value="">{lang === 'gu' ? 'બધી પાર્ટી (All)' : 'All Parties'}</option>
              {parties.map((p) => (
                <option key={p._id} value={p._id}>{p.name}</option>
              ))}
            </select>
          </div>

          {(searchText || filterFrom || filterTo || filterType || filterParty) && (
            <div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSearchText('');
                  setFilterFrom('');
                  setFilterTo('');
                  setFilterType('');
                  setFilterParty('');
                  setPage(0);
                }}
                style={{ height: '40px', width: '100%', padding: '0 12px', fontSize: '13px' }}
              >
                {lang === 'gu' ? 'ફિલ્ટર સાફ કરો' : 'Clear Filters'}
              </button>
            </div>
          )}
        </div>

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('dateTime')}</th>
                <th>{t('veh')}</th>
                <th>{t('party')}</th>
                <th className="num">{t('net')}</th>
                <th className="num">{t('amt')}</th>
                <th className="num">{t('cash')}</th>
                <th className="num">{t('remainingAmt')}</th>
                <th style={{ textAlign: 'center' }}>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {loadingHistory ? (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '28px', color: 'var(--text-muted)' }}>
                    {lang === 'gu' ? 'લોડ થઈ રહ્યું છે...' : 'Loading history...'}
                  </td>
                </tr>
              ) : historyItems.length > 0 ? (
                historyItems.map((l) => {
                  const cVal = Number(l.cash || 0);
                  const oVal = Number(l.online || l.upi || 0);
                  const totalPaid = Number(l.paidAmount) || (cVal + oVal);
                  const rem = Math.max(0, Number(l.amount || 0) - totalPaid);
                  return (
                    <tr key={l._id}>
                      <td>{dt(l.date)}</td>
                      <td>
                        <span className="badge-plate">{l.vehicleNo}</span>
                        {(l.site || l.siteName || l.entryType === 'site') && (
                          <div style={{ fontSize: '11px', color: '#0f766e', marginTop: '2px', fontWeight: '700' }}>
                            Site: {typeof l.site === 'object' ? (l.site?.name || '-') : (l.siteName || l.site || 'Site')}
                          </div>
                        )}
                        {l.royaltyPassNo && (
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '1px' }}>
                            Pass: {l.royaltyPassNo}
                          </div>
                        )}
                      </td>
                      <td><b>{typeof l.party === 'object' ? (l.party?.name || '-') : (l.party || '-')}</b></td>
                      <td className="num font-mono">{n(l.netTon)} t</td>
                      <td className="num font-mono" style={{ color: 'var(--primary)', fontWeight: '700' }}>
                        {l.billingStatus === 'pending' ? (
                          <span style={{ background: '#FEF3C7', color: '#B45309', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: '700' }}>
                            {t('pendingBillingBadge')}
                          </span>
                        ) : l.paidTogether && (!l.amount || Number(l.amount) === 0) ? (
                          <span style={{ background: '#eff6ff', color: '#1d4ed8', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: '700' }}>
                            {lang === 'gu' ? 'સંયુક્ત પેમેન્ટ' : 'Combined'}
                          </span>
                        ) : (
                          cur(l.amount)
                        )}
                      </td>
                      <td className="num font-mono" style={{ color: 'var(--success)' }}>
                        {cVal > 0 && oVal > 0
                          ? `${cur(cVal)} + UPI ${cur(oVal)}`
                          : oVal > 0
                          ? `UPI ${cur(oVal)}${l.upiAccount ? ` (${l.upiAccount})` : ''}`
                          : cVal > 0
                          ? cur(cVal)
                          : '-'}
                      </td>
                      <td
                        className="num font-mono"
                        style={{
                          color: rem > 0 ? 'var(--danger)' : 'var(--success)',
                          fontWeight: rem > 0 ? '700' : '500',
                        }}
                      >
                        {l.billingStatus === 'pending'
                          ? (lang === 'gu' ? 'બાકી' : 'To Settle')
                          : l.paidTogether
                          ? (lang === 'gu' ? 'ચૂકતે' : 'Cleared')
                          : rem > 0
                          ? cur(rem)
                          : 'Nil'}
                      </td>
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="ctrl-btn"
                            style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                            onClick={() => navigate(`/load?edit=${l._id}`, { state: { editLoad: l } })}
                          >
                            {lang === 'gu' ? 'સુધારો' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className="ctrl-btn"
                            style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                            onClick={() => setSelectedSlipLoad(l)}
                          >
                            {t('slip')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="8" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                    {t('none')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {historyTotal > pageSize && (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '12px 18px',
              borderTop: '1px solid var(--border-color)',
              flexWrap: 'wrap',
              gap: '10px',
              fontSize: '13px',
              color: 'var(--text-muted)',
            }}
          >
            <span>
              {lang === 'gu'
                ? `પેજ ${page + 1} / ${Math.ceil(historyTotal / pageSize)} (કુલ ${historyTotal})`
                : `Showing ${page * pageSize + 1}–${Math.min((page + 1) * pageSize, historyTotal)} of ${historyTotal}`}
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="ctrl-btn"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                {lang === 'gu' ? '← અગાઉનું' : '← Previous'}
              </button>
              <button
                type="button"
                className="ctrl-btn"
                disabled={(page + 1) * pageSize >= historyTotal}
                onClick={() => setPage((p) => p + 1)}
              >
                {lang === 'gu' ? 'આગળ →' : 'Next →'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Weighbridge Slip Modal */}
      {selectedSlipLoad && (
        <WeighbridgeSlipModal load={selectedSlipLoad} onClose={() => setSelectedSlipLoad(null)} />
      )}
    </div>
  );
}
