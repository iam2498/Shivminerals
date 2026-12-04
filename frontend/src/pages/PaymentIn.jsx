import React, { useState, useEffect, useMemo } from 'react';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, post, del } from '../api';
import { cur, now, dt, n, formatAccountingNumber } from '../utils';
import BackBar from '../components/BackBar';

export default function PaymentIn() {
  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [parties, setParties] = useState([]);
  const [sites, setSites] = useState([]);
  const [payTargetType, setPayTargetType] = useState('party'); // 'party' | 'site'
  const [siteId, setSiteId] = useState('');
  const [vehiclesList, setVehiclesList] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [loadingPayments, setLoadingPayments] = useState(false);

  const [date, setDate] = useState(now());
  const [vehicleNo, setVehicleNo] = useState('');
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('Cash');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [truckBalance, setTruckBalance] = useState(null);
  const [loadingTruck, setLoadingTruck] = useState(false);

  // Clean vehicle string for flexible matching
  const cleanPlate = (plate) => String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  const loadSites = async () => {
    try {
      const ss = await api('sites');
      setSites(ss || []);
    } catch (err) {
      console.error(err);
    }
  };

  const loadParties = async () => {
    try {
      const ps = await api('parties');
      setParties(ps || []);
    } catch (err) {
      console.error(err);
    }
  };

  const loadVehicles = async () => {
    try {
      const vs = await api('vehicles');
      setVehiclesList(vs || []);
    } catch (err) {
      console.error(err);
    }
  };

  const loadRecentPayments = async () => {
    setLoadingPayments(true);
    try {
      const res = await api('payments?limit=25');
      setRecentPayments(res || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingPayments(false);
    }
  };

  useEffect(() => {
    loadParties();
    loadSites();
    loadVehicles();
    loadRecentPayments();
  }, []);

  // Fetch live ledger balance whenever a vehicle is entered or selected
  useEffect(() => {
    const clean = cleanPlate(vehicleNo);
    if (!clean || clean.length < 3) {
      setTruckBalance(null);
      setLoadingTruck(false);
      return;
    }

    let isMounted = true;
    setLoadingTruck(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api(`vehicle?vehicle=${encodeURIComponent(clean)}&from=2000-01-01`);
        if (isMounted) {
          setTruckBalance(res || null);
        }
      } catch (err) {
        if (isMounted) {
          setTruckBalance(null);
        }
      } finally {
        if (isMounted) {
          setLoadingTruck(false);
        }
      }
    }, 200);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [vehicleNo]);

  // Map of which party owns which truck
  const truckToPartyMap = useMemo(() => {
    const map = {};
    parties.forEach((p) => {
      const pTrucks = p.vehicles || p.trucks || [];
      pTrucks.forEach((tr) => {
        const clean = cleanPlate(tr);
        if (clean) {
          map[clean] = p;
        }
      });
    });
    return map;
  }, [parties]);

  // Unified list of known vehicles for autocomplete datalist
  const knownVehicles = useMemo(() => {
    const seen = new Set();
    const list = [];

    // From parties registered trucks first
    parties.forEach((p) => {
      const pTrucks = p.vehicles || p.trucks || [];
      pTrucks.forEach((tr) => {
        const upper = String(tr || '').trim().toUpperCase();
        if (upper && !seen.has(upper)) {
          seen.add(upper);
          list.push({ veh: upper, partyName: p.name, partyId: p._id });
        }
      });
    });

    // From distinct vehicles API (loads / payments)
    vehiclesList.forEach((v) => {
      const upper = String(v || '').trim().toUpperCase();
      if (upper && !seen.has(upper)) {
        seen.add(upper);
        const matched = truckToPartyMap[cleanPlate(upper)];
        list.push({
          veh: upper,
          partyName: matched ? matched.name : '',
          partyId: matched ? matched._id : '',
        });
      }
    });

    return list;
  }, [parties, vehiclesList, truckToPartyMap]);

  // Check if currently entered vehicle belongs to any party
  const matchedParty = useMemo(() => {
    const clean = cleanPlate(vehicleNo);
    if (!clean) return null;
    return truckToPartyMap[clean] || null;
  }, [vehicleNo, truckToPartyMap]);

  // Selected party object
  const selectedParty = parties.find((p) => p._id === partyId);

  // Target Party (either explicitly selected or matched from truck)
  const activeParty = selectedParty || matchedParty;

  // Truck metrics
  const truckPending = truckBalance ? Number(truckBalance.pending !== undefined ? truckBalance.pending : (truckBalance.closing !== undefined ? truckBalance.closing : 0)) : 0;
  const truckBilling = truckBalance ? Number(truckBalance.totalBilling || truckBalance.debit || 0) : 0;
  const truckPaid = truckBalance ? Number(truckBalance.totalPaid || truckBalance.credit || 0) : 0;
  const hasTruckRecords = Boolean(truckBalance && ((truckBalance.rows && truckBalance.rows.length > 0) || truckBilling > 0 || truckPaid > 0 || truckPending !== 0));

  // Party metrics
  const partyPending = activeParty ? Number(activeParty.pending || 0) : 0;
  const partyTotal = activeParty ? Number(activeParty.total || 0) : 0;
  const partyPaid = activeParty ? Number(activeParty.paid || 0) : 0;

  // Live projection after entering payment amount
  const payAmtNum = Number(amount) || 0;
  const truckProjected = Math.round((truckPending - payAmtNum) * 100) / 100;
  const partyProjected = Math.round((partyPending - payAmtNum) * 100) / 100;

  // Handle vehicle number input and auto-match party
  const handleVehicleChange = (val) => {
    const upperVal = val.toUpperCase();
    setVehicleNo(upperVal);

    const clean = cleanPlate(upperVal);
    if (!clean) return;

    const party = truckToPartyMap[clean];
    if (party) {
      if (party._id !== partyId) {
        setPartyId(party._id);
        toast(
          lang === 'gu'
            ? `🚛 વાહન ${upperVal} "${party.name}" સાથે જોડાયેલ છે (ઓટોમેટિક પસંદ થયેલ)`
            : `🚛 Vehicle ${upperVal} belongs to "${party.name}" (Auto-selected)`
        );
      }
    }
  };

  // Handle quick click on a party's truck pill
  const handleSelectTruck = (truck) => {
    setVehicleNo(truck);
    const clean = cleanPlate(truck);
    const party = truckToPartyMap[clean];
    if (party && party._id !== partyId) {
      setPartyId(party._id);
    }
  };

  // Submit Handler
  const handleSubmit = async (e) => {
    e.preventDefault();
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      toast(
        lang === 'gu'
          ? 'કૃપા કરીને માન્ય જમા રકમ દાખલ કરો'
          : 'Please enter a valid payment amount'
      );
      return;
    }

    if (payTargetType === 'site') {
      if (!siteId) {
        toast(lang === 'gu' ? 'કૃપા કરીને સાઇટ પસંદ કરો' : 'Please select a site');
        return;
      }
      setSaving(true);
      try {
        await post('sites/payments', {
          siteId,
          date,
          amount: numAmount,
          mode,
          notes,
        });
        toast(t('saved'));
        setAmount('');
        setNotes('');
        setSiteId('');
        loadSites();
        loadRecentPayments();
      } catch (err) {
        toast(err.message || 'Error recording site payment');
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanVeh = vehicleNo.trim().toUpperCase();
    if (!partyId && !cleanVeh) {
      toast(
        lang === 'gu'
          ? 'કૃપા કરીને પાર્ટી પસંદ કરો અથવા વાહન નંબર દાખલ કરો'
          : 'Please select either a Party or enter a Truck Number'
      );
      return;
    }

    setSaving(true);
    try {
      await post('payments', {
        date,
        party: partyId || null,
        vehicle: cleanVeh || null,
        amount: numAmount,
        mode,
        notes,
      });

      toast(t('saved'));
      setAmount('');
      setNotes('');
      setVehicleNo('');
      setPartyId('');
      setTruckBalance(null);
      loadParties();
      loadRecentPayments();
      loadVehicles();
    } catch (err) {
      toast(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Delete payment handler
  const handleDeletePayment = async (payId) => {
    if (!window.confirm(t('del'))) return;
    try {
      await del('payments', payId);
      toast(lang === 'gu' ? 'જમા રકમ કાઢી નાખવામાં આવી' : 'Payment entry deleted');
      loadRecentPayments();
      loadParties();
    } catch (err) {
      toast(err.message);
    }
  };

  return (
    <div>
      <BackBar />

      <div className="panel-card">
        <div className="panel-title">
          <span>💰</span>
          <span>{t('pay')} &bull; {lang === 'gu' ? 'જમા રકમ નોંધો (પાર્ટી, ટ્રક અથવા સાઇટ)' : 'Record Inward Payment (Party, Truck or Site)'}</span>
        </div>

        {/* Recipient Target Switcher */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', background: 'var(--bg-main)', padding: '5px', borderRadius: '10px', width: 'fit-content' }}>
          <button
            type="button"
            onClick={() => setPayTargetType('party')}
            style={{
              padding: '6px 14px',
              borderRadius: '7px',
              border: 'none',
              fontSize: '12.5px',
              fontWeight: '700',
              cursor: 'pointer',
              background: payTargetType === 'party' ? 'var(--primary)' : 'transparent',
              color: payTargetType === 'party' ? '#fff' : 'var(--text-main)',
              transition: 'all 0.15s ease',
            }}
          >
            👥 {lang === 'gu' ? 'પાર્ટી / ટ્રક માલિક' : 'Party / Truck Owner'}
          </button>
          <button
            type="button"
            onClick={() => setPayTargetType('site')}
            style={{
              padding: '6px 14px',
              borderRadius: '7px',
              border: 'none',
              fontSize: '12.5px',
              fontWeight: '700',
              cursor: 'pointer',
              background: payTargetType === 'site' ? '#0d9488' : 'transparent',
              color: payTargetType === 'site' ? '#fff' : 'var(--text-main)',
              transition: 'all 0.15s ease',
            }}
          >
            🏗️ {lang === 'gu' ? 'સાઇટ (ડિલિવરી સ્થળ)' : 'Site (Delivery Location)'}
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-grid">
            {/* Date & Time */}
            <div className="form-group">
              <label className="form-label" htmlFor="pay-date">{t('dateTime')}</label>
              <div className="input-wrap">
                <span className="input-icon">📅</span>
                <input
                  id="pay-date"
                  type="datetime-local"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>
            </div>

            {payTargetType === 'site' ? (
              /* Site Select */
              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <label className="form-label" htmlFor="pay-site">
                  <span>🏗️ {t('selectSite')} *</span>
                  {siteId && (
                    <span className="label-hint" style={{ color: 'var(--danger)', fontWeight: '700' }}>
                      {t('due')}: ₹{formatAccountingNumber(sites.find((s) => s._id === siteId)?.remainingOutstanding || 0)}
                    </span>
                  )}
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📍</span>
                  <select
                    id="pay-site"
                    value={siteId}
                    onChange={(e) => setSiteId(e.target.value)}
                    required
                  >
                    <option value="">-- {t('selectSite')} --</option>
                    {sites.map((s) => (
                      <option key={s._id} value={s._id}>
                        {s.name} {s.remainingOutstanding > 0 ? `(Pending: ₹${formatAccountingNumber(s.remainingOutstanding)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : (
              <>
            {/* Truck / Vehicle Number (Optional - Auto selects party if registered) */}
            <div className="form-group">
              <label className="form-label" htmlFor="pay-veh">
                <span>{t('veh')} {lang === 'gu' ? '(ટ્રક)' : ''}</span>
                <span className="label-hint">
                  {lang === 'gu' ? 'વ્યક્તિગત અથવા પાર્ટી ટ્રક' : 'Optional / Individual Truck'}
                </span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">🚛</span>
                <input
                  id="pay-veh"
                  list="pay-veh-datalist"
                  type="text"
                  placeholder={t('vehPlaceholder')}
                  value={vehicleNo}
                  onChange={(e) => handleVehicleChange(e.target.value)}
                  autoComplete="off"
                />
                <datalist id="pay-veh-datalist">
                  {knownVehicles.map((kv) => (
                    <option
                      key={kv.veh}
                      value={kv.veh}
                      label={kv.partyName ? `${kv.veh} (${kv.partyName})` : `${kv.veh} (Individual)`}
                    />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Party Select */}
            <div className="form-group">
              <label className="form-label" htmlFor="pay-party">
                <span>{t('party')}</span>
                <span className="label-hint">
                  {vehicleNo.trim()
                    ? (matchedParty
                        ? (lang === 'gu' ? 'ઓટોમેટિક પસંદ થયેલ' : 'Auto-detected')
                        : (lang === 'gu' ? 'વ્યક્તિગત ટ્રક માટે ખાલી રાખી શકાય' : 'Optional for Individual Truck'))
                    : (lang === 'gu' ? 'પાર્ટી પસંદ કરો *' : 'Select Party *')}
                </span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">👥</span>
                <select
                  id="pay-party"
                  value={partyId}
                  onChange={(e) => setPartyId(e.target.value)}
                >
                  <option value="">
                    {vehicleNo.trim() && !matchedParty
                      ? (lang === 'gu' ? '-- પાર્ટી વિના (સીધા વાહન ખાતે જમા) --' : '-- No Party (Direct Individual Truck Payment) --')
                      : `-- ${t('pick')} --`}
                  </option>
                  {parties.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} {p.phone ? `(${p.phone})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Show party's assigned trucks for quick selection */}
              {selectedParty && selectedParty.vehicles && selectedParty.vehicles.length > 0 && (
                <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                  <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
                    {lang === 'gu' ? 'પાર્ટીના વાહનો:' : 'Party Trucks:'}
                  </span>
                  {selectedParty.vehicles.map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="badge-plate"
                      onClick={() => handleSelectTruck(v)}
                      style={{
                        cursor: 'pointer',
                        fontSize: '11px',
                        padding: '1px 7px',
                        background: cleanPlate(vehicleNo) === cleanPlate(v) ? '#0284c7' : 'inherit',
                        color: cleanPlate(vehicleNo) === cleanPlate(v) ? '#ffffff' : 'inherit',
                        borderColor: cleanPlate(vehicleNo) === cleanPlate(v) ? '#0284c7' : 'inherit',
                      }}
                      title={lang === 'gu' ? `આ વાહન માટે જમા રકમ નોંધો: ${v}` : `Select this truck for payment: ${v}`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Smart Detection Status Badge */}
            {vehicleNo.trim() && (
              <div className="form-group full">
                {matchedParty ? (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: 'rgba(16, 185, 129, 0.12)',
                      border: '1px solid rgba(16, 185, 129, 0.35)',
                      color: '#065f46',
                      fontSize: '13px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontWeight: '600',
                    }}
                  >
                    <span>✅</span>
                    <span>
                      {lang === 'gu'
                        ? `ટ્રક ${vehicleNo} "${matchedParty.name}" સાથે જોડાયેલ છે. આ રકમ પાર્ટી ખાતાવહી અને વાહન રિપોર્ટ બંનેમાં સામાન્ય રીતે જમા થશે.`
                        : `Truck ${vehicleNo} belongs to "${matchedParty.name}". Payment will be recorded under this party ledger and also appear in the truck report.`}
                    </span>
                  </div>
                ) : (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      background: 'rgba(59, 130, 246, 0.1)',
                      border: '1px solid rgba(59, 130, 246, 0.3)',
                      color: '#1e40af',
                      fontSize: '13px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      fontWeight: '600',
                    }}
                  >
                    <span>🚛</span>
                    <span>
                      {lang === 'gu'
                        ? `વ્યક્તિગત વાહન: ${vehicleNo} (કોઈ પાર્ટી સાથે જોડાયેલ નથી — આ એન્ટ્રી સીધી આ ટ્રકના રિપોર્ટમાં જમા થશે).`
                        : `Individual Truck: ${vehicleNo} (No party assigned — this entry will be recorded directly under this truck's report).`}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Pending Balance & Ledger Overview Card */}
            {(activeParty || vehicleNo.trim()) && (
              <div className="form-group full" style={{ marginTop: '2px', marginBottom: '6px' }}>
                <div
                  style={{
                    background: 'var(--bg-card-subtle)',
                    border: '1.5px solid var(--border-color)',
                    borderRadius: '12px',
                    padding: '16px',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                  }}
                >
                  {/* Loading indicator when fetching truck balance */}
                  {loadingTruck && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', color: 'var(--text-muted)', marginBottom: '10px' }}>
                      <span style={{ fontSize: '14px' }}>⏳</span>
                      <span>{lang === 'gu' ? `વાહન ${vehicleNo} નો બાકી હિસાબ ચકાસી રહ્યા છીએ...` : `Checking pending balance for ${vehicleNo}...`}</span>
                    </div>
                  )}

                  {/* Case 1: Individual Truck (No Party Assigned) */}
                  {vehicleNo.trim() && !activeParty && (
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '18px' }}>🚛</span>
                          <div>
                            <span style={{ fontWeight: '800', fontSize: '15px' }}>
                              {lang === 'gu' ? 'વ્યક્તિગત વાહન બાકી હિસાબ' : 'Individual Truck Ledger Balance'}
                            </span>
                            <span className="badge-plate" style={{ marginLeft: '8px', fontSize: '12px' }}>
                              {vehicleNo}
                            </span>
                          </div>
                        </div>
                        {hasTruckRecords && truckPending > 0 && (
                          <button
                            type="button"
                            className="ctrl-btn"
                            onClick={() => setAmount(truckPending.toString())}
                            style={{
                              padding: '6px 14px',
                              fontSize: '12.5px',
                              fontWeight: '700',
                              background: 'rgba(239, 68, 68, 0.12)',
                              color: 'var(--danger)',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                              borderRadius: '8px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            ⚡ {lang === 'gu' ? `આખી બાકી રકમ ભરો: ₹${formatAccountingNumber(truckPending)}` : `Pay Full Due: ₹${formatAccountingNumber(truckPending)}`}
                          </button>
                        )}
                      </div>

                      {hasTruckRecords ? (
                        <div>
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                              gap: '12px',
                              marginBottom: '10px',
                            }}
                          >
                            {/* Pending Balance */}
                            <div
                              style={{
                                padding: '12px 14px',
                                borderRadius: '10px',
                                background: truckPending > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(34, 197, 94, 0.08)',
                                border: `1.5px solid ${truckPending > 0 ? 'rgba(239, 68, 68, 0.25)' : 'rgba(34, 197, 94, 0.25)'}`,
                              }}
                            >
                              <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                                {lang === 'gu' ? 'કુલ બાકી રકમ (Pending Due)' : 'Pending Due Balance'}
                              </div>
                              <div
                                style={{
                                  fontSize: '20px',
                                  fontWeight: '800',
                                  color: truckPending > 0 ? 'var(--danger)' : 'var(--success)',
                                  marginTop: '4px',
                                  fontFamily: 'monospace',
                                }}
                              >
                                {truckPending > 0 ? `₹${formatAccountingNumber(truckPending)}` : (lang === 'gu' ? '₹0.00 (ચૂકતે)' : '₹0.00 (Nil Due)')}
                              </div>
                            </div>

                            {/* Total Billing */}
                            <div
                              style={{
                                padding: '12px 14px',
                                borderRadius: '10px',
                                background: 'var(--bg-main)',
                                border: '1px solid var(--border-color)',
                              }}
                            >
                              <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                                {lang === 'gu' ? 'કુલ બિલિંગ (Total Billing)' : 'Total Billing'}
                              </div>
                              <div
                                style={{
                                  fontSize: '18px',
                                  fontWeight: '700',
                                  color: 'var(--text-main)',
                                  marginTop: '4px',
                                  fontFamily: 'monospace',
                                }}
                              >
                                ₹{formatAccountingNumber(truckBilling)}
                              </div>
                            </div>

                            {/* Total Paid */}
                            <div
                              style={{
                                padding: '12px 14px',
                                borderRadius: '10px',
                                background: 'var(--bg-main)',
                                border: '1px solid var(--border-color)',
                              }}
                            >
                              <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                                {lang === 'gu' ? 'અગાઉ ચૂકવેલ (Total Paid)' : 'Total Paid'}
                              </div>
                              <div
                                style={{
                                  fontSize: '18px',
                                  fontWeight: '700',
                                  color: 'var(--success)',
                                  marginTop: '4px',
                                  fontFamily: 'monospace',
                                }}
                              >
                                ₹{formatAccountingNumber(truckPaid)}
                              </div>
                            </div>
                          </div>

                          {/* Dynamic Live Balance Preview when user is typing payment amount */}
                          {payAmtNum > 0 && (
                            <div
                              style={{
                                padding: '8px 12px',
                                borderRadius: '8px',
                                background: truckProjected === 0 ? 'rgba(34, 197, 94, 0.12)' : truckProjected > 0 ? 'rgba(234, 179, 8, 0.12)' : 'rgba(59, 130, 246, 0.12)',
                                border: `1px solid ${truckProjected === 0 ? 'rgba(34, 197, 94, 0.3)' : truckProjected > 0 ? 'rgba(234, 179, 8, 0.3)' : 'rgba(59, 130, 246, 0.3)'}`,
                                fontSize: '12.5px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '6px',
                              }}
                            >
                              <span>
                                {lang === 'gu' ? 'ચૂકવણી બાદ અંદાજિત સ્થિતિ:' : 'Projected after this payment:'}{' '}
                                <strong>₹{formatAccountingNumber(truckPending)} - ₹{formatAccountingNumber(payAmtNum)}</strong>
                              </span>
                              <span style={{ fontWeight: '800', color: truckProjected === 0 ? 'var(--success)' : truckProjected > 0 ? '#b45309' : 'var(--primary)' }}>
                                {truckProjected === 0
                                  ? (lang === 'gu' ? '✅ સંપૂર્ણ ચૂકતે થશે (Zero Due)' : '✅ Fully Settled (Zero Due)')
                                  : truckProjected > 0
                                  ? (lang === 'gu' ? `⚠️ બાકી રહેશે: ₹${formatAccountingNumber(truckProjected)}` : `⚠️ Remaining Due: ₹${formatAccountingNumber(truckProjected)}`)
                                  : (lang === 'gu' ? `ℹ️ એડવાન્સ જમા: ₹${formatAccountingNumber(Math.abs(truckProjected))}` : `ℹ️ Advance Credit: ₹${formatAccountingNumber(Math.abs(truckProjected))}`)}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : !loadingTruck && (
                        <div style={{ fontSize: '13px', color: 'var(--text-muted)', fontStyle: 'italic', padding: '6px 0' }}>
                          ℹ️ {lang === 'gu' ? `આ વાહન માટે કોઈ અગાઉનો બિલિંગ રેકોર્ડ નથી (નવું વાહન).` : `No previous billing records found for this vehicle (New truck entry).`}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Case 2: Party Selected (With or without truck) */}
                  {activeParty && (
                    <div>
                      {/* Party Header & Quick Fill */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '18px' }}>🏢</span>
                          <div>
                            <span style={{ fontWeight: '800', fontSize: '15px' }}>
                              {activeParty.name} {lang === 'gu' ? 'પાર્ટી ખાતાવહી હિસાબ' : 'Party Ledger Account'}
                            </span>
                            {vehicleNo.trim() && (
                              <span className="badge-plate" style={{ marginLeft: '8px', fontSize: '12px' }}>
                                {vehicleNo}
                              </span>
                            )}
                          </div>
                        </div>
                        {partyPending > 0 && (
                          <button
                            type="button"
                            className="ctrl-btn"
                            onClick={() => setAmount(partyPending.toString())}
                            style={{
                              padding: '6px 14px',
                              fontSize: '12.5px',
                              fontWeight: '700',
                              background: 'rgba(239, 68, 68, 0.12)',
                              color: 'var(--danger)',
                              border: '1px solid rgba(239, 68, 68, 0.35)',
                              borderRadius: '8px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            ⚡ {lang === 'gu' ? `પાર્ટી આખી બાકી ભરો: ₹${formatAccountingNumber(partyPending)}` : `Pay Full Party Due: ₹${formatAccountingNumber(partyPending)}`}
                          </button>
                        )}
                      </div>

                      {/* Party Metrics Grid */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                          gap: '12px',
                          marginBottom: '10px',
                        }}
                      >
                        {/* Party Pending Balance */}
                        <div
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            background: partyPending > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(34, 197, 94, 0.08)',
                            border: `1.5px solid ${partyPending > 0 ? 'rgba(239, 68, 68, 0.25)' : 'rgba(34, 197, 94, 0.25)'}`,
                          }}
                        >
                          <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                            {lang === 'gu' ? 'પાર્ટી કુલ બાકી (Pending Due)' : 'Party Pending Due'}
                          </div>
                          <div
                            style={{
                              fontSize: '20px',
                              fontWeight: '800',
                              color: partyPending > 0 ? 'var(--danger)' : 'var(--success)',
                              marginTop: '4px',
                              fontFamily: 'monospace',
                            }}
                          >
                            {partyPending > 0 ? `₹${formatAccountingNumber(partyPending)}` : (lang === 'gu' ? '₹0.00 (ચૂકતે)' : '₹0.00 (Nil Due)')}
                          </div>
                        </div>

                        {/* Total Billing */}
                        <div
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            background: 'var(--bg-main)',
                            border: '1px solid var(--border-color)',
                          }}
                        >
                          <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                            {lang === 'gu' ? 'કુલ બિલિંગ (Total Billing)' : 'Total Billing'}
                          </div>
                          <div
                            style={{
                              fontSize: '18px',
                              fontWeight: '700',
                              color: 'var(--text-main)',
                              marginTop: '4px',
                              fontFamily: 'monospace',
                            }}
                          >
                            ₹{formatAccountingNumber(partyTotal)}
                          </div>
                        </div>

                        {/* Total Paid */}
                        <div
                          style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            background: 'var(--bg-main)',
                            border: '1px solid var(--border-color)',
                          }}
                        >
                          <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                            {lang === 'gu' ? 'અગાઉ ચૂકવેલ (Total Paid)' : 'Total Paid'}
                          </div>
                          <div
                            style={{
                              fontSize: '18px',
                              fontWeight: '700',
                              color: 'var(--success)',
                              marginTop: '4px',
                              fontFamily: 'monospace',
                            }}
                          >
                            ₹{formatAccountingNumber(partyPaid)}
                          </div>
                        </div>

                        {/* If vehicle is also selected and has truck balance, show specific truck pending too */}
                        {vehicleNo.trim() && hasTruckRecords && (
                          <div
                            style={{
                              padding: '12px 14px',
                              borderRadius: '10px',
                              background: 'rgba(56, 189, 248, 0.08)',
                              border: '1px solid rgba(56, 189, 248, 0.3)',
                            }}
                          >
                            <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                              {lang === 'gu' ? `વાહન બાકી (${vehicleNo})` : `Truck Due (${vehicleNo})`}
                            </div>
                            <div
                              style={{
                                fontSize: '18px',
                                fontWeight: '800',
                                color: truckPending > 0 ? 'var(--danger)' : 'var(--success)',
                                marginTop: '4px',
                                fontFamily: 'monospace',
                              }}
                            >
                              {truckPending > 0 ? `₹${formatAccountingNumber(truckPending)}` : (lang === 'gu' ? '₹0.00 (ચૂકતે)' : '₹0.00 (Nil)')}
                            </div>
                            {truckPending > 0 && truckPending !== partyPending && (
                              <button
                                type="button"
                                onClick={() => setAmount(truckPending.toString())}
                                style={{
                                  fontSize: '11px',
                                  color: 'var(--primary)',
                                  background: 'none',
                                  border: 'none',
                                  textDecoration: 'underline',
                                  cursor: 'pointer',
                                  padding: 0,
                                  marginTop: '4px',
                                  display: 'block',
                                }}
                              >
                                ⚡ {lang === 'gu' ? `માત્ર આ વાહનની રકમ ભરો: ₹${formatAccountingNumber(truckPending)}` : `Pay Truck Due: ₹${formatAccountingNumber(truckPending)}`}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Dynamic Live Balance Preview when user is typing payment amount */}
                      {payAmtNum > 0 && (
                        <div
                          style={{
                            padding: '8px 12px',
                            borderRadius: '8px',
                            background: partyProjected === 0 ? 'rgba(34, 197, 94, 0.12)' : partyProjected > 0 ? 'rgba(234, 179, 8, 0.12)' : 'rgba(59, 130, 246, 0.12)',
                            border: `1px solid ${partyProjected === 0 ? 'rgba(34, 197, 94, 0.3)' : partyProjected > 0 ? 'rgba(234, 179, 8, 0.3)' : 'rgba(59, 130, 246, 0.3)'}`,
                            fontSize: '12.5px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '6px',
                          }}
                        >
                          <span>
                            {lang === 'gu' ? 'પાર્ટી ખાતામાં ચૂકવણી બાદ નવી બાકી રકમ:' : 'Party Balance after this payment:'}{' '}
                            <strong>₹{formatAccountingNumber(partyPending)} - ₹{formatAccountingNumber(payAmtNum)}</strong>
                          </span>
                          <span style={{ fontWeight: '800', color: partyProjected === 0 ? 'var(--success)' : partyProjected > 0 ? '#b45309' : 'var(--primary)' }}>
                            {partyProjected === 0
                              ? (lang === 'gu' ? '✅ ખાતું સંપૂર્ણ ચૂકતે થશે (Zero Due)' : '✅ Fully Settled (Zero Due)')
                              : partyProjected > 0
                              ? (lang === 'gu' ? `⚠️ બાકી રહેશે: ₹${formatAccountingNumber(partyProjected)}` : `⚠️ Remaining Due: ₹${formatAccountingNumber(partyProjected)}`)
                              : (lang === 'gu' ? `ℹ️ એડવાન્સ જમા: ₹${formatAccountingNumber(Math.abs(partyProjected))}` : `ℹ️ Advance Credit: ₹${formatAccountingNumber(Math.abs(partyProjected))}`)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
              </>
            )}

            {/* Amount */}
            <div className="form-group full">
              <label className="form-label" htmlFor="pay-amount">
                <span>{t('amt')} *</span>
                <span className="label-hint">Received Amount (₹)</span>
              </label>
              <div className="input-wrap">
                <span className="input-icon">₹</span>
                <input
                  id="pay-amount"
                  type="number"
                  step="any"
                  placeholder="0.00"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                  style={{ fontSize: '18px', fontWeight: '700' }}
                />
              </div>
            </div>

            {/* Payment Mode */}
            <div className="form-group">
              <label className="form-label" htmlFor="pay-mode">{t('mode')}</label>
              <div className="input-wrap">
                <span className="input-icon">💳</span>
                <select
                  id="pay-mode"
                  value={mode}
                  onChange={(e) => setMode(e.target.value)}
                >
                  <option value="Cash">{t('cash')}</option>
                  <option value="Bank">{t('bank')}</option>
                  <option value="UPI">{t('upi')}</option>
                  <option value="Cheque">{t('chq')}</option>
                </select>
              </div>
            </div>

            {/* Notes */}
            <div className="form-group">
              <label className="form-label" htmlFor="pay-notes">{t('notes')}</label>
              <div className="input-wrap">
                <span className="input-icon">📝</span>
                <input
                  id="pay-notes"
                  type="text"
                  placeholder="Txn ID / Bank name / Notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div style={{ marginTop: '18px' }}>
            <button type="submit" className="btn-primary" disabled={saving}>
              <span>💾</span>
              <span>{saving ? t('saving') : t('save')}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Recent Inward Payments List */}
      <div className="panel-card" style={{ marginTop: '24px' }}>
        <div className="panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>📋</span>
            <span>{lang === 'gu' ? 'તાજેતરની જમા રકમો (Recent Inward Payments)' : 'Recent Inward Payments'}</span>
          </div>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {recentPayments.length} {lang === 'gu' ? 'એન્ટ્રીઓ' : 'Entries'}
          </span>
        </div>

        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: '15%' }}>{t('dateTime')}</th>
                <th style={{ width: '25%' }}>{lang === 'gu' ? 'પાર્ટી / વાહન' : 'Party / Truck'}</th>
                <th style={{ width: '12%' }}>{t('mode')}</th>
                <th style={{ width: '23%' }}>{t('notes')}</th>
                <th style={{ width: '15%', textAlign: 'right' }}>{t('amt')} (₹)</th>
                <th className="noprint" style={{ width: '10%', textAlign: 'center' }}>{t('act')}</th>
              </tr>
            </thead>
            <tbody>
              {recentPayments && recentPayments.length > 0 ? (
                recentPayments.map((p) => {
                  const pName = p.partyName || (typeof p.party === 'object' ? p.party?.name : p.party) || '';
                  const vNo = p.vehicle || p.vehicleNo || '';

                  return (
                    <tr key={p._id}>
                      <td style={{ fontSize: '12px', whiteSpace: 'nowrap' }}>{dt(p.date)}</td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          {p.site || p.siteName ? (
                            <span style={{ fontWeight: '700', color: '#0d9488' }}>
                              🏗️ {p.siteName || (typeof p.site === 'object' ? p.site?.name : p.site)}
                            </span>
                          ) : pName ? (
                            <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>
                              {pName}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '12px' }}>
                              {lang === 'gu' ? 'વ્યક્તિગત વાહન' : 'Individual Truck'}
                            </span>
                          )}

                          {vNo && (
                            <span
                              className="badge-plate"
                              style={{
                                fontSize: '10.5px',
                                padding: '1px 6px',
                                background: '#f0fdf4',
                                borderColor: '#bbf7d0',
                                color: '#166534',
                              }}
                            >
                              🚛 {vNo}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className="badge" style={{ fontSize: '11px', textTransform: 'uppercase' }}>
                          {p.mode || 'Cash'}
                        </span>
                      </td>
                      <td style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                        {p.notes || '-'}
                      </td>
                      <td
                        style={{
                          textAlign: 'right',
                          fontFamily: 'var(--font-mono)',
                          fontWeight: '700',
                          color: '#15803d',
                        }}
                      >
                        ₹ {formatAccountingNumber(p.amount)}
                      </td>
                      <td className="noprint" style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn-del"
                          title={t('del')}
                          onClick={() => handleDeletePayment(p._id)}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                    {loadingPayments ? (lang === 'gu' ? 'લોડ થઈ રહ્યું છે...' : 'Loading...') : t('none')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
