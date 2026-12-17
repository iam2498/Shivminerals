import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, post, put } from '../api';
import { n, cur, dt, now } from '../utils';
import BackBar from '../components/BackBar';
import WeighbridgeSlipModal from '../components/WeighbridgeSlipModal';
import './TruckLoad.css';

export default function TruckLoad() {
  const { lang, t } = useI18n();
  const { toast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [parties, setParties] = useState([]);
  const [sites, setSites] = useState([]);
  const [recentLoads, setRecentLoads] = useState([]);
  const [selectedSlipLoad, setSelectedSlipLoad] = useState(null);
  const [saving, setSaving] = useState(false);
  const [editingLoadId, setEditingLoadId] = useState(null);

  // Form State
  const [entryMode, setEntryMode] = useState('normal'); // 'normal' | 'site'
  const [date, setDate] = useState(now());
  const [vehicleNo, setVehicleNo] = useState('');
  const [partyId, setPartyId] = useState('');
  const [siteId, setSiteId] = useState('');
  const [paidTogether, setPaidTogether] = useState(false); // Truck payment paid together with 2+ trucks
  const [pendingBilling, setPendingBilling] = useState(false);
  const [sandType, setSandType] = useState('Sand / રેતી');
  const [royaltyPassNo, setRoyaltyPassNo] = useState('');
  const [emptyKg, setEmptyKg] = useState('0');
  const [loadedKg, setLoadedKg] = useState('0');
  const [royaltyTon, setRoyaltyTon] = useState('');
  const [mTon, setMTon] = useState('');
  const [userEditedMTon, setUserEditedMTon] = useState(false);
  const [amount, setAmount] = useState('');
  const [cash, setCash] = useState('');
  const [online, setOnline] = useState('');
  const [upiAccount, setUpiAccount] = useState('');
  const [remaining, setRemaining] = useState('');
  const [manualFlags, setManualFlags] = useState({
    amount: false,
    cash: false,
    online: false,
    remaining: false,
  });
  const [district, setDistrict] = useState('');
  const [notes, setNotes] = useState('');

  // Quick Add Site Modal State
  const [showAddSiteModal, setShowAddSiteModal] = useState(false);
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteContact, setNewSiteContact] = useState('');
  const [newSitePhone, setNewSitePhone] = useState('');
  const [newSiteAddress, setNewSiteAddress] = useState('');
  const [newSiteRate, setNewSiteRate] = useState('');
  const [savingNewSite, setSavingNewSite] = useState(false);
  const [recentSearch, setRecentSearch] = useState('');

  // Load parties, sites and recent loads
  const loadData = async () => {
    try {
      const [ps, rls, ss] = await Promise.all([
        api('parties').catch(() => []),
        api('loads?limit=30').catch(() => []),
        api('sites').catch(() => []),
      ]);
      setParties(ps || []);
      setRecentLoads(rls || []);
      setSites(ss || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const toDateTimeLocal = (d) => {
    if (!d) return now();
    try {
      const s = String(d).trim();
      let parseable = s;
      if (s.includes('T') && !s.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(s)) {
        parseable = s + 'Z';
      }
      const dateObj = new Date(parseable);
      if (isNaN(dateObj.getTime())) return now();
      const pad = (v) => String(v).padStart(2, '0');
      return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
    } catch {
      return now();
    }
  };

  const resetFormFields = () => {
    setEditingLoadId(null);
    setDate(now());
    setVehicleNo('');
    setPartyId('');
    setSiteId('');
    setPaidTogether(false);
    setPendingBilling(false);
    setSandType('Sand / રેતી');
    setLoadedKg('0');
    setEmptyKg('0');
    setRoyaltyPassNo('');
    setRoyaltyTon('');
    setMTon('');
    setUserEditedMTon(false);
    setAmount('');
    setCash('');
    setOnline('');
    setUpiAccount('');
    setRemaining('');
    setManualFlags({ amount: false, cash: false, online: false, remaining: false });
    setDistrict('');
    setNotes('');
  };

  const startEditLoad = (l) => {
    if (!l || !l._id) return;
    if (l.settlementId) {
      toast(
        lang === 'gu'
          ? 'આ લોડ પહેલેથી જ સાઇટ સેટલમેન્ટમાં સામેલ છે, તેને એડિટ કરી શકાય નહીં.'
          : 'This load is already included in a Site Settlement and cannot be edited.'
      );
      return;
    }
    const mode = l.entryType === 'site' || l.site ? 'site' : 'normal';
    setEditingLoadId(l._id);
    setEntryMode(mode);
    setDate(toDateTimeLocal(l.date));
    setVehicleNo(String(l.vehicleNo || '').toUpperCase());
    setPartyId(typeof l.party === 'object' ? (l.party?._id || '') : (l.party || ''));
    setSiteId(typeof l.site === 'object' ? (l.site?._id || '') : (l.site || ''));
    setPaidTogether(Boolean(l.paidTogether));
    setSandType(l.sandType || 'Sand / રેતી');
    setRoyaltyPassNo(l.royaltyPassNo || '');
    const rTon = Number(l.royaltyTon || l.rton || 0);
    setRoyaltyTon(rTon > 0 ? String(rTon) : '');
    const netT = Number(l.netTon || l.mton || 0);
    setMTon(netT > 0 ? String(netT) : '');
    setUserEditedMTon(false);

    const aVal = Number(l.amount || 0);
    const cVal = Number(l.cash || 0);
    const oVal = Number(l.online || l.upi || 0);
    const rVal = Number(l.remaining ?? Math.max(0, aVal - (cVal + oVal)));

    setAmount(aVal > 0 ? String(aVal) : '');
    setCash(cVal > 0 ? String(cVal) : (aVal > 0 ? '0' : ''));
    setOnline(oVal > 0 ? String(oVal) : (aVal > 0 ? '0' : ''));
    setRemaining(rVal > 0 ? String(rVal) : (aVal > 0 ? '0' : ''));
    setManualFlags({
      amount: aVal > 0,
      cash: cVal > 0 || aVal > 0,
      online: oVal > 0 || aVal > 0,
      remaining: rVal > 0 || aVal > 0,
    });
    setUpiAccount(l.upiAccount || '');
    setNotes(l.notes || l.remarks || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const stateLoad = location.state?.editLoad;
    const editId = searchParams.get('edit');
    if (stateLoad && stateLoad._id) {
      startEditLoad(stateLoad);
    } else if (editId) {
      api(`loads/${editId}`)
        .then((doc) => {
          if (doc && doc._id) startEditLoad(doc);
        })
        .catch((err) => toast(err.message || 'Failed to load entry for editing'));
    }
  }, [location.state, searchParams]);

  // Helpers for financial calculations
  const isEntered = (v) => v !== '' && v !== null && v !== undefined;
  const toNum = (v) => (isEntered(v) ? (Number(v) || 0) : 0);
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const numToStr = (n) => (round2(n)).toString();

  // Live Calculations
  const eVal = 0;
  const fVal = 0;
  const actualTon = mTon !== '' ? (Number(mTon) || 0) : 0;
  const amtVal = toNum(amount);
  const cashVal = toNum(cash);
  const onlineVal = toNum(online);
  const remVal = toNum(remaining);
  const totalPaidVal = cashVal + onlineVal;

  // Conflict & Negative Validation
  let conflictMsg = '';
  if (amtVal < 0 || cashVal < 0 || onlineVal < 0 || remVal < 0) {
    conflictMsg = lang === 'gu' ? 'નાણાકીય રકમ ઋણ (Negative) ન હોઈ શકે' : 'Amounts cannot be negative';
  } else if (
    isEntered(amount) &&
    isEntered(cash) &&
    isEntered(online) &&
    isEntered(remaining)
  ) {
    const compSum = round2(cashVal + onlineVal + remVal);
    if (Math.abs(amtVal - compSum) > 0.01) {
      conflictMsg = lang === 'gu'
        ? `કુલ રકમ (₹${amtVal}) એ રોકડ (₹${cashVal}) + UPI (₹${onlineVal}) + બાકી (₹${remVal}) = ₹${compSum} સાથે મેળ ખાતી નથી.`
        : `Total Amount (₹${amtVal}) does not match Cash (₹${cashVal}) + UPI (₹${onlineVal}) + Remaining (₹${remVal}) = ₹${compSum}.`;
    }
  }

  const handleMTonChange = (val) => {
    setMTon(val);
    setUserEditedMTon(true);
  };

  // Dynamic Financial Calculation Engine
  // Rule: Total Amount = Cash Received + UPI / Online + Remaining Amount
  // Satisfies Cases 1 through 5 and all dynamic bidirectional input rules
  const handleFinancialChange = (field, rawVal) => {
    const val = rawVal !== undefined && rawVal !== null ? String(rawVal).trim() : '';
    const newManual = { ...manualFlags, [field]: isEntered(val) };

    let nextAmount = field === 'amount' ? val : amount;
    let nextCash = field === 'cash' ? val : cash;
    let nextOnline = field === 'online' ? val : online;
    let nextRemaining = field === 'remaining' ? val : remaining;

    const mAmount = newManual.amount && isEntered(nextAmount);
    const mCash = newManual.cash && isEntered(nextCash);
    const mOnline = newManual.online && isEntered(nextOnline);
    const mRem = newManual.remaining && isEntered(nextRemaining);

    // Case 1: All three components entered -> calculate Total Amount automatically
    if (mCash && mOnline && mRem) {
      const sum = round2(toNum(nextCash) + toNum(nextOnline) + toNum(nextRemaining));
      nextAmount = numToStr(sum);
      newManual.amount = false;
    } else if (!mAmount) {
      // Branch A: Total Amount is NOT entered manually (or was cleared)
      // Case 3: Cash & Remaining entered, UPI empty -> Total = Cash + Remaining, UPI stays empty
      const hasAny = mCash || mOnline || mRem;
      if (hasAny) {
        const sum = round2(
          (mCash ? toNum(nextCash) : 0) +
          (mOnline ? toNum(nextOnline) : 0) +
          (mRem ? toNum(nextRemaining) : 0)
        );
        nextAmount = numToStr(sum);
      } else {
        nextAmount = '';
      }
      if (!mCash) nextCash = '';
      if (!mOnline) nextOnline = '';
      if (!mRem) nextRemaining = '';
    } else {
      // Branch B: Total Amount is entered manually
      const tot = toNum(nextAmount);
      const manualCount = (mCash ? 1 : 0) + (mOnline ? 1 : 0) + (mRem ? 1 : 0);

      if (manualCount === 2) {
        // Exactly 1 component missing -> calculate it
        if (!mCash) {
          const diff = round2(tot - (toNum(nextOnline) + toNum(nextRemaining)));
          nextCash = numToStr(Math.max(0, diff));
        } else if (!mOnline) {
          // Case 4: Total, Cash & Remaining entered -> UPI = Total - (Cash + Rem)
          const diff = round2(tot - (toNum(nextCash) + toNum(nextRemaining)));
          nextOnline = numToStr(Math.max(0, diff));
        } else if (!mRem) {
          const diff = round2(tot - (toNum(nextCash) + toNum(nextOnline)));
          nextRemaining = numToStr(Math.max(0, diff));
        }
      } else if (manualCount === 1) {
        // 1 component entered, 2 missing
        if (mCash) {
          // Case 2: Total & Cash entered -> calculate UPI, keep remaining empty
          const diff = round2(tot - toNum(nextCash));
          nextOnline = numToStr(Math.max(0, diff));
          nextRemaining = '';
        } else if (mOnline) {
          // Case 5: Total & UPI entered -> calculate Cash, keep remaining empty
          const diff = round2(tot - toNum(nextOnline));
          nextCash = numToStr(Math.max(0, diff));
          nextRemaining = '';
        } else if (mRem) {
          // Total & Remaining entered -> calculate Cash, keep UPI empty
          const diff = round2(tot - toNum(nextRemaining));
          nextCash = numToStr(Math.max(0, diff));
          nextOnline = '';
        }
      } else if (manualCount === 0) {
        nextCash = '';
        nextOnline = '';
        nextRemaining = '';
      }
    }

    setAmount(nextAmount);
    setCash(nextCash);
    setOnline(nextOnline);
    setRemaining(nextRemaining);
    setManualFlags(newManual);

    if (toNum(nextOnline) > 0 && !upiAccount) {
      setUpiAccount('Shiv minerals account');
    }
  };

  // Quick Action Buttons
  const handleSetFullPayment = () => {
    const tot = toNum(amount);
    if (tot > 0) {
      const totStr = numToStr(tot);
      setCash(totStr);
      setOnline('0');
      setRemaining('0');
      setManualFlags({ amount: true, cash: true, online: true, remaining: true });
    }
  };

  const handleSetFullUPI = () => {
    const tot = toNum(amount);
    if (tot > 0) {
      const totStr = numToStr(tot);
      setCash('0');
      setOnline(totStr);
      setRemaining('0');
      setManualFlags({ amount: true, cash: true, online: true, remaining: true });
      if (!upiAccount) setUpiAccount('Shiv minerals account');
    }
  };

  const handleSetFullCredit = () => {
    const tot = toNum(amount);
    if (tot > 0) {
      const totStr = numToStr(tot);
      setCash('0');
      setOnline('0');
      setRemaining(totStr);
      setManualFlags({ amount: true, cash: true, online: true, remaining: true });
    }
  };

  const selectedParty = parties.find((p) => p._id === partyId);

  // Clean vehicle string for flexible matching
  const cleanPlate = (plate) => String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Detect which party owns the currently typed vehicle
  const matchedParty = parties.find((p) => {
    const clean = cleanPlate(vehicleNo);
    if (!clean) return false;
    const pTrucks = p.vehicles || p.trucks || [];
    return pTrucks.some((tr) => cleanPlate(tr) === clean);
  });

  // Handle party change (optional)
  const handlePartyChange = (selectedId) => {
    setPartyId(selectedId);
    const p = parties.find((item) => item._id === selectedId);
    if (p && p.lastRate && !amount && actualTon > 0) {
      const autoAmt = Math.round(actualTon * Number(p.lastRate) * 100) / 100;
      if (autoAmt > 0) {
        setAmount(String(autoAmt));
        if (!userEditedPayment) {
          setCash(String(autoAmt));
          setRemaining('0');
        }
      }
    }
  };

  // Handle vehicle number input and auto-match party
  const handleVehicleChange = (val) => {
    const upperVal = val.toUpperCase();
    setVehicleNo(upperVal);

    if (entryMode === 'site') {
      // In Site Entry mode, party is optional and user decides whether to associate a truck owner
      return;
    }

    const clean = cleanPlate(upperVal);
    if (!clean) return;

    // Search if any party has registered this vehicle
    const foundParty = parties.find((p) => {
      const pTrucks = p.vehicles || p.trucks || [];
      return pTrucks.some((tr) => cleanPlate(tr) === clean);
    });

    if (foundParty && foundParty._id !== partyId) {
      handlePartyChange(foundParty._id);
      toast(
        lang === 'gu'
          ? `🚛 વાહન ${upperVal} "${foundParty.name}" પાર્ટી સાથે જોડાયું!`
          : `🚛 Vehicle ${upperVal} auto-matched to: ${foundParty.name}`
      );
    }
  };

  // Quick Site Create Handler
  const handleCreateSite = async (e) => {
    e.preventDefault();
    if (!newSiteName.trim()) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટનું નામ દાખલ કરો' : 'Please enter site name');
      return;
    }
    setSavingNewSite(true);
    try {
      const created = await post('sites', {
        name: newSiteName.trim(),
        contactPerson: newSiteContact.trim(),
        phone: newSitePhone.trim(),
        address: newSiteAddress.trim(),
        defaultRate: Number(newSiteRate) || 0,
      });
      toast(lang === 'gu' ? `નવી સાઇટ "${created.name}" ઉમેરાઈ!` : `Site "${created.name}" created!`);
      setSites((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setSiteId(created._id);
      setShowAddSiteModal(false);
      setNewSiteName('');
      setNewSiteContact('');
      setNewSitePhone('');
      setNewSiteAddress('');
      setNewSiteRate('');
    } catch (err) {
      toast(err.message || 'Error saving site');
    } finally {
      setSavingNewSite(false);
    }
  };

  // Submit Handler
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!vehicleNo.trim()) {
      toast(lang === 'gu' ? 'કૃપા કરીને વાહન નંબર દાખલ કરો' : 'Please enter vehicle number');
      return;
    }

    if (entryMode === 'site' && !siteId) {
      toast(lang === 'gu' ? 'કૃપા કરીને સાઇટ પસંદ કરો (સાઇટ એન્ટ્રી માટે ફરજિયાત છે)' : 'Please select a Site (Mandatory for Site Entry mode)');
      return;
    }

    if (entryMode === 'normal' && !paidTogether && (!amount || toNum(amount) <= 0)) {
      toast(lang === 'gu' ? 'કૃપા કરીને રકમ દાખલ કરો અથવા સંયુક્ત પેમેન્ટ વિકલ્પ પસંદ કરો' : 'Please enter Total Amount or check Combined Multi-truck Payment option');
      return;
    }

    if (conflictMsg) {
      toast(conflictMsg);
      return;
    }

    setSaving(true);
    try {
      const selectedSite = sites.find((s) => s._id === siteId);
      const computedRate = actualTon > 0 && amtVal > 0 ? Math.round((amtVal / actualTon) * 100) / 100 : 0;
      
      const isSitePending = entryMode === 'site' && amtVal === 0;

      const payload = {
        entryType: entryMode,
        date,
        vehicleNo: vehicleNo.trim().toUpperCase(),
        party: partyId || null,
        site: entryMode === 'site' ? (siteId || null) : null,
        siteName: entryMode === 'site' ? (selectedSite?.name || '') : '',
        paidTogether: entryMode === 'normal' ? paidTogether : false,
        billingStatus: entryMode === 'site'
          ? (amtVal === 0 ? 'pending' : 'settled')
          : (paidTogether ? (amtVal > 0 ? 'billed' : 'clubbed') : 'billed'),
        sandType,
        royaltyPassNo,
        emptyKg: 0,
        loadedKg: 0,
        netTon: actualTon,
        mton: actualTon,
        royaltyTon: Number(royaltyTon) || 0,
        rate: isSitePending ? 0 : computedRate,
        amount: isSitePending ? 0 : amtVal,
        cash: isSitePending ? 0 : cashVal,
        online: isSitePending ? 0 : onlineVal,
        upi: isSitePending ? 0 : onlineVal,
        upiAccount: upiAccount.trim(),
        paidAmount: isSitePending ? 0 : totalPaidVal,
        remaining: isSitePending ? 0 : (paidTogether && !remaining ? 0 : remVal),
        district: '',
        notes,
        remarks: notes,
      };

      const savedLoad = editingLoadId
        ? await put(`loads/${editingLoadId}`, payload)
        : await post('loads', payload);
      toast(
        editingLoadId
          ? (lang === 'gu' ? 'એન્ટ્રી સફળતાપૂર્વક અપડેટ થઈ ગઈ!' : 'Entry updated successfully!')
          : t('saved')
      );

      const wasEditing = Boolean(editingLoadId);
      resetFormFields();
      if (wasEditing && searchParams.get('edit')) {
        navigate('/load', { replace: true });
      }

      // Open slip modal for immediate print or WhatsApp share
      if (!wasEditing) {
        setSelectedSlipLoad(savedLoad);
      }

      // Refresh recent loads
      loadData();
    } catch (err) {
      toast(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Collect all known vehicles from parties and recent loads for datalist autocomplete
  const knownVehicles = [];
  const seenVehicles = new Set();

  parties.forEach((p) => {
    const pTrucks = p.vehicles || p.trucks || [];
    pTrucks.forEach((tr) => {
      const upper = String(tr).trim().toUpperCase();
      if (upper && !seenVehicles.has(upper)) {
        seenVehicles.add(upper);
        knownVehicles.push({
          veh: upper,
          partyName: p.name,
        });
      }
    });
  });

  recentLoads.forEach((l) => {
    const upper = String(l.vehicleNo || '').trim().toUpperCase();
    if (upper && !seenVehicles.has(upper)) {
      seenVehicles.add(upper);
      knownVehicles.push({
        veh: upper,
        partyName: l.party?.name || '',
      });
    }
  });

  return (
    <div className="tl-page">
      <BackBar />

      <div className="tl-surface">
        {/* Page Header */}
        <div className="tl-header">
          <div className="tl-header-text">
            <h1 className="tl-title">
              {lang === 'gu' ? 'નવી ટ્રક એન્ટ્રી' : 'New Truck Entry'}
            </h1>
            <p className="tl-subtitle">
              {lang === 'gu'
                ? '* નિશાની વાળા ખાના ફરજિયાત છે. બાકીની વિગતો વૈકલ્પિક છે.'
                : 'Fill the fields marked *. Everything else is optional.'}
            </p>
          </div>

          {/* Segmented Entry Mode Switch */}
          <div className="tl-segmented noprint" role="tablist" aria-label="Entry Mode">
            <button
              type="button"
              className={`tl-seg-btn ${entryMode === 'normal' ? 'active' : ''}`}
              onClick={() => {
                setEntryMode('normal');
                setSiteId('');
              }}
            >
              {lang === 'gu' ? 'સામાન્ય એન્ટ્રી' : 'Normal Entry'}
            </button>
            <button
              type="button"
              className={`tl-seg-btn ${entryMode === 'site' ? 'active' : ''}`}
              onClick={() => {
                setEntryMode('site');
                setPaidTogether(false);
              }}
            >
              {lang === 'gu' ? 'સાઇટ એન્ટ્રી' : 'Site Entry'}
            </button>
          </div>
        </div>

        {/* Editing Mode Banner */}
        {editingLoadId && (
          <div className="tl-edit-banner">
            <span>
              {lang === 'gu'
                ? `એન્ટ્રી સુધારો મોડ: ${vehicleNo || ''}`
                : `Editing Entry: ${vehicleNo || ''}`}
            </span>
            <button
              type="button"
              className="tl-link-btn"
              onClick={() => {
                resetFormFields();
                if (searchParams.get('edit')) {
                  navigate('/load', { replace: true });
                }
              }}
            >
              {lang === 'gu' ? 'રદ કરો' : 'Cancel Edit'}
            </button>
          </div>
        )}

        {/* Site Entry Mode Notice Banner */}
        {entryMode === 'site' && (
          <div className="tl-site-banner">
            <span>
              {lang === 'gu'
                ? 'સાઇટ એન્ટ્રી મોડ: ગ્રાહક સાઇટ ડિલિવરી (માસિક સેટલમેન્ટ માટે)'
                : 'Site Entry Mode: Delivery to Customer Site (Billed in Monthly Settlement)'}
            </span>
            <span>
              {lang === 'gu' ? 'સાઇટ ફરજિયાત • રકમ વૈકલ્પિક' : 'Site Mandatory • Payment Optional'}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Section 1 - 1 Truck */}
          <section className="tl-section">
            <div className="tl-section-head">
              <span className="tl-step-num">1</span>
              <h2 className="tl-section-title">{lang === 'gu' ? 'ટ્રક' : 'Truck'}</h2>
            </div>

            <div className="tl-fields">
              <div className="tl-grid-2">
                {/* Vehicle Number * */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-veh">
                    <span>
                      {t('veh')} <span className="tl-req">*</span>
                    </span>
                    <span className="tl-hint">
                      {lang === 'gu' ? 'કેપિટલ અક્ષરો' : 'Capital letters'}
                    </span>
                  </label>
                  <input
                    id="load-veh"
                    list="load-veh-datalist"
                    className="tl-input tl-input-primary tl-input-plate"
                    type="text"
                    placeholder="GJ02AB1234"
                    value={vehicleNo}
                    onChange={(e) => handleVehicleChange(e.target.value)}
                    required
                  />
                  <datalist id="load-veh-datalist">
                    {knownVehicles.map((kv) => (
                      <option
                        key={kv.veh}
                        value={kv.veh}
                        label={kv.partyName ? `${kv.veh} (${kv.partyName})` : kv.veh}
                      />
                    ))}
                  </datalist>
                  {matchedParty && (
                    <div className="tl-match-note">
                      {lang === 'gu'
                        ? `આ વાહન "${matchedParty.name}" પાર્ટીનું છે (આપમેળે પસંદ કરેલ)`
                        : `Belongs to: ${matchedParty.name} (Auto-matched)`}
                    </div>
                  )}
                </div>

                {/* Date & Time */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-date">
                    <span>{t('dateTime')}</span>
                    <span className="tl-hint">
                      {lang === 'gu' ? 'આપમેળે ભરેલ' : 'Auto-filled'}
                    </span>
                  </label>
                  <input
                    id="load-date"
                    className="tl-input"
                    type="datetime-local"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className={entryMode === 'site' ? 'tl-grid-2' : ''}>
                {/* Site Select (Mandatory in Site Entry Mode) */}
                {entryMode === 'site' && (
                  <div className="tl-field">
                    <label className="tl-label" htmlFor="load-site">
                      <span>
                        {t('site')} <span className="tl-req">*</span>
                      </span>
                      <button
                        type="button"
                        className="tl-link-btn"
                        onClick={() => setShowAddSiteModal(true)}
                      >
                        + {t('addSite')}
                      </button>
                    </label>
                    <select
                      id="load-site"
                      className="tl-select"
                      value={siteId}
                      required
                      onChange={(e) => setSiteId(e.target.value)}
                    >
                      <option value="">
                        -- {lang === 'gu' ? 'સાઇટ પસંદ કરો (ફરજિયાત)' : 'Select Site (Mandatory)'} --
                      </option>
                      {sites.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name} {s.contactPerson ? `(${s.contactPerson})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Party Name */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-party">
                    <span>{t('party')}</span>
                    {matchedParty && partyId === matchedParty._id ? (
                      <span className="tl-hint" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
                        {lang === 'gu' ? 'આપમેળે પસંદ' : 'Auto-matched'}
                      </span>
                    ) : (
                      <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                    )}
                  </label>
                  <select
                    id="load-party"
                    className="tl-select"
                    value={partyId}
                    onChange={(e) => handlePartyChange(e.target.value)}
                  >
                    <option value="">
                      {entryMode === 'site'
                        ? `-- ${lang === 'gu' ? 'ટ્રક માલિક પસંદ કરો (વૈકલ્પિક)' : 'Select Truck Owner (Optional)'} --`
                        : `-- ${t('optionalParty')} --`}
                    </option>
                    {parties.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} {p.phone ? `(${p.phone})` : ''}
                      </option>
                    ))}
                  </select>
                  {selectedParty && selectedParty.pending > 0 && (
                    <div className="tl-due-note">
                      {t('pend')}: {cur(selectedParty.pending)}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Section 2 - 2 Material & Weight */}
          <section className="tl-section">
            <div className="tl-section-head">
              <span className="tl-step-num">2</span>
              <h2 className="tl-section-title">
                {lang === 'gu' ? 'માલ અને વજન' : 'Material & Weight'}
              </h2>
            </div>

            <div className="tl-grid-4">
              {/* Sand / Material Type */}
              <div className="tl-field">
                <label className="tl-label" htmlFor="load-sand">
                  <span>{t('sand')}</span>
                </label>
                <input
                  id="load-sand"
                  className="tl-input"
                  type="text"
                  value={sandType}
                  onChange={(e) => setSandType(e.target.value)}
                />
              </div>

              {/* Net Weight (MTon) * */}
              <div className="tl-field">
                <label className="tl-label" htmlFor="load-mton">
                  <span>
                    {lang === 'gu' ? 'ચોખ્ખું વજન (MTon)' : 'Net Weight (MTon)'}{' '}
                    {entryMode === 'normal' && <span className="tl-req">*</span>}
                  </span>
                  <span className="tl-hint">
                    {lang === 'gu' ? 'ટનમાં (MT)' : 'in Tons (MT)'}
                  </span>
                </label>
                <input
                  id="load-mton"
                  className="tl-input tl-input-primary"
                  type="number"
                  step="any"
                  placeholder="0.00"
                  inputMode="decimal"
                  value={mTon}
                  onChange={(e) => handleMTonChange(e.target.value)}
                  required={entryMode === 'normal'}
                />
              </div>

              {/* Royalty No */}
              <div className="tl-field">
                <label className="tl-label" htmlFor="load-pass">
                  <span>{t('pass')}</span>
                  <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                </label>
                <input
                  id="load-pass"
                  className="tl-input"
                  type="text"
                  placeholder={lang === 'gu' ? 'દા.ત. 0213' : 'e.g. 0213'}
                  value={royaltyPassNo}
                  onChange={(e) => setRoyaltyPassNo(e.target.value)}
                />
              </div>

              {/* Royalty Ton */}
              <div className="tl-field">
                <label className="tl-label" htmlFor="load-rton">
                  <span>{t('rton')}</span>
                  <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                </label>
                <input
                  id="load-rton"
                  className="tl-input"
                  type="number"
                  step="any"
                  placeholder="0.00"
                  inputMode="decimal"
                  value={royaltyTon}
                  onChange={(e) => setRoyaltyTon(e.target.value)}
                />
              </div>
            </div>
          </section>

          {/* Section 3 - 3 Payment */}
          <section className="tl-section">
            <div className="tl-section-head">
              <span className="tl-step-num">3</span>
              <h2 className="tl-section-title">{lang === 'gu' ? 'પેમેન્ટ' : 'Payment'}</h2>
            </div>

            <div className="tl-fields">
              {/* Combined / Multi-Truck Payment Checkbox (Normal Entry) */}
              {entryMode === 'normal' && (
                <label
                  htmlFor="load-paid-together"
                  className={`tl-check-box ${paidTogether ? 'checked' : ''}`}
                >
                  <span className="tl-check-left">
                    <input
                      type="checkbox"
                      id="load-paid-together"
                      className="tl-checkbox"
                      checked={paidTogether}
                      onChange={(e) => {
                        const chk = e.target.checked;
                        setPaidTogether(chk);
                        if (chk) {
                          setAmount('');
                          setCash('0');
                          setOnline('');
                          setRemaining('0');
                        }
                      }}
                    />
                    <span className="tl-check-title">
                      {lang === 'gu'
                        ? '૨ કે તેથી વધુ ટ્રક માટે એક જ પેમેન્ટ'
                        : 'One payment for 2 or more trucks'}
                    </span>
                  </span>
                  <span className="tl-check-sub">
                    {lang === 'gu'
                      ? 'જો માલિકે ઘણી ટ્રકોનું પેમેન્ટ એકસાથે ચૂકવ્યું હોય તો આ ટીક કરો.'
                      : 'Tick this if the owner paid for many trucks together.'}
                  </span>
                </label>
              )}

              {/* Total Amount, Cash, UPI, Remaining (4-column desktop grid) */}
              <div className="tl-grid-4">
                {/* Total Amount (₹) * */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-amount">
                    <span>
                      {t('totalAmount')}{' '}
                      {entryMode === 'normal' && !paidTogether && <span className="tl-req">*</span>}
                    </span>
                    <span className="tl-hint">
                      {entryMode === 'site'
                        ? (lang === 'gu' ? 'વૈકલ્પિક' : 'Optional')
                        : paidTogether
                        ? (lang === 'gu' ? 'વૈકલ્પિક' : 'Optional')
                        : (lang === 'gu' ? 'બિલ રકમ' : 'Bill Amount')}
                    </span>
                  </label>
                  <input
                    id="load-amount"
                    className="tl-input tl-input-primary"
                    type="number"
                    step="any"
                    placeholder="0"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => handleFinancialChange('amount', e.target.value)}
                    required={entryMode === 'normal' && !paidTogether}
                  />
                </div>

                {/* Cash Received (₹) */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-cash">
                    <span>{t('cashAmount')}</span>
                    <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                  </label>
                  <input
                    id="load-cash"
                    className="tl-input"
                    type="number"
                    step="any"
                    placeholder="0"
                    inputMode="decimal"
                    value={cash}
                    onChange={(e) => handleFinancialChange('cash', e.target.value)}
                  />
                </div>

                {/* UPI / Online (₹) */}
                <div className="tl-field">
                  <label className="tl-label" htmlFor="load-online">
                    <span>{t('upiAmount')}</span>
                    <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                  </label>
                  <input
                    id="load-online"
                    className="tl-input"
                    type="number"
                    step="any"
                    placeholder="0"
                    inputMode="decimal"
                    value={online}
                    onChange={(e) => handleFinancialChange('online', e.target.value)}
                  />
                </div>

                {/* Remaining Amount (auto) - Read-only highlighted green box */}
                <div className="tl-field">
                  <div className="tl-label">
                    <span>{lang === 'gu' ? 'બાકી રકમ (ઓટો)' : 'Remaining Amount (auto)'}</span>
                  </div>
                  <div className={`tl-remaining-box ${remVal > 0 ? 'has-due' : ''}`}>
                    <span className="tl-remaining-status">
                      {remVal > 0 ? (lang === 'gu' ? 'બાકી' : 'Due') : (lang === 'gu' ? 'ચૂકતે' : 'Cleared')}
                    </span>
                    <span className="tl-remaining-val">
                      {remVal > 0 ? cur(remVal) : 'Nil'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Financial Discrepancy / Conflict Warning Banner */}
              {conflictMsg && (
                <div className="tl-alert-error">{conflictMsg}</div>
              )}

              {/* Payment Status & Quick Action Banner */}
              {amtVal > 0 && (
                <div className="tl-status-bar">
                  <div>
                    {remVal === 0 ? (
                      <span style={{ color: 'var(--success-text)' }}>
                        {lang === 'gu' ? 'સંપૂર્ણ ચૂકતે: ' : 'Full Payment: '}
                        {cashVal > 0 && onlineVal > 0
                          ? `Cash ₹${n(cashVal)} + UPI ₹${n(onlineVal)}${upiAccount ? ` (${upiAccount})` : ''} = ₹${n(amtVal)}`
                          : onlineVal > 0
                          ? `UPI ₹${n(onlineVal)}${upiAccount ? ` (${upiAccount})` : ''} = ₹${n(amtVal)}`
                          : `Cash ₹${n(amtVal)}`}
                      </span>
                    ) : totalPaidVal === 0 ? (
                      <span style={{ color: 'var(--danger-text)' }}>
                        {lang === 'gu'
                          ? `સંપૂર્ણ ઉધાર: ₹${n(remVal)} બાકી`
                          : `Full Credit / Udhaar: ₹${n(remVal)} Due`}
                      </span>
                    ) : (
                      <span style={{ color: 'var(--accent-text)' }}>
                        {lang === 'gu' ? 'અંશતઃ ચુકવણી: ' : 'Partial Payment: '}
                        {`Paid ₹${n(totalPaidVal)} | Due ₹${n(remVal)}`}
                      </span>
                    )}
                  </div>

                  <div className="tl-status-actions">
                    <button
                      type="button"
                      className={`tl-mini-btn ${remVal === 0 && onlineVal === 0 && cashVal > 0 ? 'active-success' : ''}`}
                      onClick={handleSetFullPayment}
                    >
                      {lang === 'gu' ? 'સંપૂર્ણ રોકડ' : 'Full Cash'}
                    </button>
                    <button
                      type="button"
                      className={`tl-mini-btn ${remVal === 0 && cashVal === 0 && onlineVal > 0 ? 'active-primary' : ''}`}
                      onClick={handleSetFullUPI}
                    >
                      {lang === 'gu' ? 'સંપૂર્ણ UPI' : 'Full UPI'}
                    </button>
                    <button
                      type="button"
                      className={`tl-mini-btn ${totalPaidVal === 0 && amtVal > 0 ? 'active-danger' : ''}`}
                      onClick={handleSetFullCredit}
                    >
                      {lang === 'gu' ? 'સંપૂર્ણ બાકી' : 'Full Due'}
                    </button>
                  </div>
                </div>
              )}

              {/* Site Entry Pending Billing Banner when amount is not entered */}
              {entryMode === 'site' && amtVal === 0 && (
                <div className="tl-alert-warn">
                  {lang === 'gu'
                    ? 'રકમ ખાલી છે — આ સાઇટ લોડ "Pending Billing" તરીકે સાચવવામાં આવશે અને માસિક સેટલમેન્ટ વખતે બિલ થશે.'
                    : 'Amount left blank — this site load will be saved as Pending Billing for Monthly Settlement.'}
                </div>
              )}

              {/* UPI Account / Bank Note + Quick-fill chips */}
              <div className="tl-field">
                <label className="tl-label" htmlFor="load-upi-account">
                  <span>{t('upiAccount')}</span>
                  <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
                </label>
                <input
                  id="load-upi-account"
                  className="tl-input"
                  type="text"
                  placeholder={t('upiAccountPlaceholder')}
                  value={upiAccount}
                  onChange={(e) => setUpiAccount(e.target.value)}
                />
                <div className="tl-chips">
                  {['Shiv minerals account', 'Personal A/c', 'Google Pay', 'PhonePe'].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className={`tl-chip ${upiAccount === chip ? 'active' : ''}`}
                      onClick={() => setUpiAccount(chip)}
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Section 4 - Notes & Remarks */}
          <section className="tl-section tl-section-last">
            <div className="tl-section-head">
              <span className="tl-step-num">4</span>
              <h2 className="tl-section-title">
                {lang === 'gu' ? 'નોંધ અને રીમાર્કસ' : 'Notes & Remarks'}
              </h2>
            </div>

            <div className="tl-field">
              <label className="tl-label" htmlFor="load-notes">
                <span>{lang === 'gu' ? 'નોંધ / રીમાર્કસ' : 'Notes & Remarks'}</span>
                <span className="tl-hint">{lang === 'gu' ? 'વૈકલ્પિક' : 'Optional'}</span>
              </label>
              <input
                id="load-notes"
                className="tl-input"
                type="text"
                placeholder={
                  lang === 'gu'
                    ? 'કોઈ ખાસ નોંધ અથવા રીમાર્કસ'
                    : 'Enter remarks or notes (e.g. combined payment info)'
                }
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </section>

          {/* Inline Form Actions (no sticky bar) */}
          <div className="tl-actions noprint">
            <button
              type="submit"
              className="tl-save-btn"
              disabled={saving}
            >
              {saving
                ? t('saving')
                : editingLoadId
                ? (lang === 'gu' ? 'એન્ટ્રી અપડેટ કરો' : 'Update Entry')
                : entryMode === 'site'
                ? (lang === 'gu' ? 'સાઇટ એન્ટ્રી સાચવો' : 'Save Entry')
                : (lang === 'gu' ? 'એન્ટ્રી સાચવો' : 'Save Entry')}
            </button>

            {editingLoadId && (
              <button
                type="button"
                className="tl-cancel-btn"
                onClick={() => {
                  resetFormFields();
                  if (searchParams.get('edit')) {
                    navigate('/load', { replace: true });
                  }
                }}
              >
                {lang === 'gu' ? 'રદ કરો' : 'Cancel Edit'}
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Recent Loads List Table */}
      <div className="table-card">
        <div className="table-toolbar" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <h3 className="section-title" style={{ margin: 0 }}>{t('recent')}</h3>
          <input
            type="text"
            className="tl-input"
            value={recentSearch}
            onChange={(e) => setRecentSearch(e.target.value)}
            placeholder={lang === 'gu' ? 'વાહન, પાર્ટી કે સાઇટ શોધો...' : 'Search vehicle, party, site, pass...'}
            style={{ maxWidth: '280px', height: '38px', fontSize: '13.5px' }}
          />
        </div>
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('dateTime')}</th>
                <th>{t('veh')}</th>
                <th>{t('party')}</th>
                <th className="num">{lang === 'gu' ? 'ચોખ્ખું વજન (ટન)' : 'Net Weight'}</th>
                <th className="num">{t('totalAmount')}</th>
                <th className="num">{t('cashnow')}</th>
                <th className="num">{t('remainingAmt')}</th>
                <th style={{ textAlign: 'center' }}>{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const q = recentSearch.trim().toLowerCase();
                const filteredRecent = q
                  ? recentLoads.filter((l) => {
                      const v = String(l.vehicleNo || '').toLowerCase();
                      const p = String(typeof l.party === 'object' ? (l.party?.name || '') : (l.party || '')).toLowerCase();
                      const s = String(typeof l.site === 'object' ? (l.site?.name || '') : (l.siteName || l.site || '')).toLowerCase();
                      const pass = String(l.royaltyPassNo || '').toLowerCase();
                      return v.includes(q) || p.includes(q) || s.includes(q) || pass.includes(q);
                    })
                  : recentLoads;

                return filteredRecent.length > 0 ? (
                filteredRecent.map((l) => {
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
                          <div style={{ fontSize: '11px', color: '#0f766e', marginTop: '2px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '3px' }}>
                            <span>🏗️</span>
                            <span>{typeof l.site === 'object' ? (l.site?.name || '-') : (l.siteName || l.site || 'Site')}</span>
                          </div>
                        )}
                        {l.royaltyPassNo && (
                          <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                            Pass: {l.royaltyPassNo}
                          </div>
                        )}
                      </td>
                      <td><b>{typeof l.party === 'object' ? (l.party?.name || '-') : (l.party || '-')}</b></td>
                      <td className="num font-mono">
                        <div>{n(l.netTon || l.mton)} t</div>
                        {Number(l.royaltyTon || l.rton || 0) > 0 && (
                          <div style={{ fontSize: '11px', color: '#0284c7', fontWeight: '600' }}>
                            R: {n(l.royaltyTon || l.rton)} t
                          </div>
                        )}
                      </td>
                      <td className="num font-mono" style={{ color: 'var(--primary)', fontWeight: '700' }}>
                        {l.billingStatus === 'pending' ? (
                          <span style={{ background: '#FEF3C7', color: '#B45309', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: '700' }}>
                            ⏳ {t('pendingBillingBadge')}
                          </span>
                        ) : l.paidTogether && (!l.amount || Number(l.amount) === 0) ? (
                          <span style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', padding: '2px 6px', borderRadius: '4px', fontSize: '11px', fontWeight: '700' }}>
                            🤝 {lang === 'gu' ? 'સંયુક્ત પેમેન્ટ' : 'Combined Paid'}
                          </span>
                        ) : (
                          cur(l.amount)
                        )}
                      </td>
                      <td className="num font-mono" style={{ color: 'var(--success)' }}>
                        {l.billingStatus === 'pending' ? (
                          <span style={{ color: 'var(--text-muted)', fontSize: '12px' }}>-</span>
                        ) : l.paidTogether && (!l.cash || Number(l.cash) === 0) && (!l.online || Number(l.online) === 0) ? (
                          <span style={{ color: '#1d4ed8', fontSize: '11.5px', fontWeight: '600' }}>
                            {lang === 'gu' ? 'સાથે ચૂકવેલ' : 'Paid Together'}
                          </span>
                        ) : cVal > 0 && oVal > 0 ? (
                          <span>
                            💵 {cur(cVal)} + 📱 {cur(oVal)}
                            {l.upiAccount ? <small style={{ display: 'block', fontSize: '11px', color: 'var(--text-muted)' }}>({l.upiAccount})</small> : null}
                          </span>
                        ) : oVal > 0 ? (
                          <span>
                            📱 {cur(oVal)}
                            {l.upiAccount ? <small style={{ display: 'block', fontSize: '11px', color: 'var(--text-muted)' }}>({l.upiAccount})</small> : null}
                          </span>
                        ) : cVal > 0 ? (
                          <span>💵 {cur(cVal)}</span>
                        ) : '-'}
                      </td>
                      <td
                        className="num font-mono"
                        style={{
                          color: rem > 0 ? 'var(--danger)' : 'var(--success)',
                          fontWeight: rem > 0 ? '700' : '500',
                        }}
                      >
                        {l.billingStatus === 'pending' ? (
                          <span style={{ color: '#D97706', fontSize: '11px', fontWeight: '600' }}>{lang === 'gu' ? 'સેટલમેન્ટ બાકી' : 'To Settle'}</span>
                        ) : l.paidTogether ? (
                          <span style={{ color: 'var(--success)', fontSize: '11.5px', fontWeight: '700' }}>✓ {lang === 'gu' ? 'ચૂકતે' : 'Cleared'}</span>
                        ) : rem > 0 ? (
                          cur(rem)
                        ) : (
                          lang === 'gu' ? 'ચૂકતે' : 'Nil'
                        )}
                      </td>
                      <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="ctrl-btn"
                            style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                            onClick={() => startEditLoad(l)}
                          >
                            ✏️ {lang === 'gu' ? 'સુધારો' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            className="ctrl-btn"
                            style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                            onClick={() => setSelectedSlipLoad(l)}
                          >
                            🖨️ {t('slip')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="10" style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                    {t('none')}
                  </td>
                </tr>
              );
              })()}
            </tbody>
          </table>
        </div>
      </div>

      {/* Weighbridge Slip Modal */}
      {selectedSlipLoad && (
        <WeighbridgeSlipModal load={selectedSlipLoad} onClose={() => setSelectedSlipLoad(null)} />
      )}

      {/* Quick Add Site Modal */}
      {showAddSiteModal && (
        <div className="modal-overlay modal-backdrop open" onClick={() => setShowAddSiteModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
            <div className="modal-header">
              <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>🏗️</span>
                <span>{t('addSite')}</span>
              </h3>
              <button
                type="button"
                className="close-btn"
                onClick={() => setShowAddSiteModal(false)}
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleCreateSite} style={{ padding: '20px' }}>
              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="new-site-name">
                  <span>{t('siteName')} *</span>
                </label>
                <div className="input-wrap">
                  <span className="input-icon">🏗️</span>
                  <input
                    id="new-site-name"
                    type="text"
                    required
                    placeholder="e.g. Vijapur Site, Mehsana Highway"
                    value={newSiteName}
                    onChange={(e) => setNewSiteName(e.target.value)}
                    autoFocus
                  />
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '14px' }}>
                <label className="form-label" htmlFor="new-site-contact">
                  <span>Contact Person / Manager</span>
                </label>
                <div className="input-wrap">
                  <span className="input-icon">👤</span>
                  <input
                    id="new-site-contact"
                    type="text"
                    placeholder="e.g. Ramesh Patel"
                    value={newSiteContact}
                    onChange={(e) => setNewSiteContact(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                <div className="form-group">
                  <label className="form-label" htmlFor="new-site-phone">
                    <span>Phone Number</span>
                  </label>
                  <div className="input-wrap">
                    <span className="input-icon">📞</span>
                    <input
                      id="new-site-phone"
                      type="text"
                      placeholder="9898012345"
                      value={newSitePhone}
                      onChange={(e) => setNewSitePhone(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="new-site-rate">
                    <span>Default Rate (₹/Ton)</span>
                  </label>
                  <div className="input-wrap">
                    <span className="input-icon">₹</span>
                    <input
                      id="new-site-rate"
                      type="number"
                      step="any"
                      placeholder="450"
                      value={newSiteRate}
                      onChange={(e) => setNewSiteRate(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: '20px' }}>
                <label className="form-label" htmlFor="new-site-address">
                  <span>Delivery Address / Location</span>
                </label>
                <div className="input-wrap">
                  <span className="input-icon">📍</span>
                  <input
                    id="new-site-address"
                    type="text"
                    placeholder="e.g. Near Devpura Chokdi, Vijapur"
                    value={newSiteAddress}
                    onChange={(e) => setNewSiteAddress(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowAddSiteModal(false)}
                >
                  {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={savingNewSite}
                >
                  {savingNewSite ? t('saving') : (lang === 'gu' ? 'સાઇટ સાચવો' : 'Save Site')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
