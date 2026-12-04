import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useToast } from '../components/Toast';
import { api, post, put, del, getPdfBlob } from '../api';
import { n, cur, dateOnly, formatAccountingNumber, monthStart, today } from '../utils';
import PrintHead from '../components/PrintHead';
import DatePresets from '../components/DatePresets';
import BackBar from '../components/BackBar';
import SiteLedgerView from '../components/SiteLedgerView';

export default function Parties() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialPartyId = id || searchParams.get('id') || searchParams.get('party') || '';
  const initialViewMode = searchParams.get('view') === 'site' || searchParams.get('tab') === 'site' ? 'site' : 'party';
  const initialSiteId = searchParams.get('site') || '';

  const { lang, t } = useI18n();
  const { toast } = useToast();

  const [viewMode, setViewMode] = useState(initialViewMode);
  const [parties, setParties] = useState([]);
  const [selectedPartyId, setSelectedPartyId] = useState(initialPartyId);
  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [statement, setStatement] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Business letterhead info
  const [biz, setBiz] = useState({
    name: 'SHIV MINERALS',
    nameGu: 'શિવ મિનરલ્સ',
    addr: 'Survey No 84, Devpura, Vijapur, Mahesana, Gujarat 382870',
    tel: '9898012345',
  });

  // Collapsible panels
  const [showAddParty, setShowAddParty] = useState(false);

  // Form State for Add New Party
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [trucks, setTrucks] = useState([]);
  const [truckInput, setTruckInput] = useState('');
  const [savingParty, setSavingParty] = useState(false);

  // Form State for Edit Party Modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editId, setEditId] = useState('');
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editOpeningBalance, setEditOpeningBalance] = useState('0');
  const [editTrucks, setEditTrucks] = useState([]);
  const [editTruckInput, setEditTruckInput] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Search & Filter state for Directory
  const [searchQuery, setSearchQuery] = useState('');
  const [directoryFilter, setDirectoryFilter] = useState('all'); // 'all' | 'pending' | 'trucks' | 'no-trucks'
  const [expandedPartyIds, setExpandedPartyIds] = useState(new Set());

  const toggleExpandParty = (partyId) => {
    setExpandedPartyIds((prev) => {
      const next = new Set(prev);
      if (next.has(partyId)) {
        next.delete(partyId);
      } else {
        next.add(partyId);
      }
      return next;
    });
  };

  const expandAllParties = () => {
    setExpandedPartyIds(new Set(parties.map((p) => p._id)));
  };

  const collapseAllParties = () => {
    setExpandedPartyIds(new Set());
  };

  const getInitials = (str) => {
    if (!str) return 'P';
    const parts = str.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return str.slice(0, 2).toUpperCase();
  };

  const handleViewLedger = (pid) => {
    setSelectedPartyId(pid);
    loadStatement(pid, fromDate, toDate);
    const ledgerEl = document.getElementById('party-statement-report-section');
    if (ledgerEl) {
      ledgerEl.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const loadParties = async () => {
    try {
      const ps = await api('parties');
      setParties(ps || []);
      return ps || [];
    } catch (err) {
      console.error(err);
      return [];
    }
  };

  const loadStatement = async (pid = selectedPartyId, fr = fromDate, to = toDate) => {
    if (!pid) {
      setStatement(null);
      return;
    }
    setLoading(true);
    try {
      const data = await api(`statement?party=${pid}&from=${fr}&to=${to}`);
      setStatement(data);
    } catch (err) {
      toast(err.message || 'Failed to load statement');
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
      .catch(() => {});

    async function init() {
      const ps = await loadParties();
      let targetId = initialPartyId;
      if (!targetId && ps && ps.length > 0) {
        targetId = ps[0]._id;
      }
      if (targetId) {
        setSelectedPartyId(targetId);
        loadStatement(targetId, fromDate, toDate);
      }
    }
    init();
  }, [initialPartyId]);

  const handlePartyChange = (pid) => {
    setSelectedPartyId(pid);
    if (pid) {
      loadStatement(pid, fromDate, toDate);
    } else {
      setStatement(null);
    }
  };

  const cleanPlate = (plate) => String(plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Validate if a vehicle is already assigned to another party
  const validateVehicleConflict = (vehiclePlate, excludePartyId = null) => {
    const clean = cleanPlate(vehiclePlate);
    if (!clean) return null;
    return parties.find((p) => {
      if (excludePartyId && p._id === excludePartyId) return false;
      const pTrucks = p.vehicles || p.trucks || [];
      return pTrucks.some((v) => cleanPlate(v) === clean);
    });
  };

  const handleAddTruck = () => {
    if (!truckInput.trim()) return;
    const items = truckInput
      .toUpperCase()
      .split(/[,;\s]+/)
      .map((v) => v.trim())
      .filter((v) => v.length > 0);

    const validItems = [];
    for (const item of items) {
      if (trucks.includes(item)) continue;

      const conflictingParty = validateVehicleConflict(item);
      if (conflictingParty) {
        const confirmTransfer = window.confirm(
          lang === 'gu'
            ? `⚠️ વાહન "${item}" પહેલાંથી "${conflictingParty.name}" પાર્ટીમાં જોડાયેલ છે!\n\nશું તમે આ વાહનને "${conflictingParty.name}" થી હટાવીને આ પાર્ટી સાથે જોડવા (Reassign કરવા) માંગો છો?`
            : `⚠️ Vehicle "${item}" is already assigned to party "${conflictingParty.name}"!\n\nDo you want to reassign/transfer this vehicle from "${conflictingParty.name}" to this party?`
        );
        if (!confirmTransfer) {
          toast(
            lang === 'gu'
              ? `વાહન ${item} "${conflictingParty.name}" પાસે જ રહેશે`
              : `Vehicle ${item} was not added (remains with ${conflictingParty.name})`
          );
          continue;
        }
      }
      validItems.push(item);
    }

    if (validItems.length > 0) {
      setTrucks((prev) => {
        const updated = [...prev];
        for (const item of validItems) {
          if (!updated.includes(item)) updated.push(item);
        }
        return updated;
      });
    }
    setTruckInput('');
  };

  const handleRemoveTruck = (idxToRemove) => {
    setTrucks((prev) => prev.filter((_, idx) => idx !== idxToRemove));
  };

  const handleAddEditTruck = () => {
    if (!editTruckInput.trim()) return;
    const items = editTruckInput
      .toUpperCase()
      .split(/[,;\s]+/)
      .map((v) => v.trim())
      .filter((v) => v.length > 0);

    const validItems = [];
    for (const item of items) {
      if (editTrucks.includes(item)) continue;

      const conflictingParty = validateVehicleConflict(item, editId);
      if (conflictingParty) {
        const confirmTransfer = window.confirm(
          lang === 'gu'
            ? `⚠️ વાહન "${item}" પહેલાંથી "${conflictingParty.name}" પાર્ટીમાં જોડાયેલ છે!\n\nશું તમે આ વાહનને "${conflictingParty.name}" થી હટાવીને આ પાર્ટી સાથે જોડવા (Reassign કરવા) માંગો છો?`
            : `⚠️ Vehicle "${item}" is already assigned to party "${conflictingParty.name}"!\n\nDo you want to reassign/transfer this vehicle from "${conflictingParty.name}" to this party?`
        );
        if (!confirmTransfer) {
          toast(
            lang === 'gu'
              ? `વાહન ${item} "${conflictingParty.name}" પાસે જ રહેશે`
              : `Vehicle ${item} was not added (remains with ${conflictingParty.name})`
          );
          continue;
        }
      }
      validItems.push(item);
    }

    if (validItems.length > 0) {
      setEditTrucks((prev) => {
        const updated = [...prev];
        for (const item of validItems) {
          if (!updated.includes(item)) updated.push(item);
        }
        return updated;
      });
    }
    setEditTruckInput('');
  };

  const handleRemoveEditTruck = (idxToRemove) => {
    setEditTrucks((prev) => prev.filter((_, idx) => idx !== idxToRemove));
  };

  const handleAddParty = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      toast(lang === 'gu' ? 'પાર્ટીનું નામ જરૂરી છે' : 'Party name is required');
      return;
    }

    // Process any unadded text in truck input
    let currentTrucks = [...trucks];
    if (truckInput.trim()) {
      const items = truckInput
        .toUpperCase()
        .split(/[,;\s]+/)
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
      for (const item of items) {
        if (!currentTrucks.includes(item)) {
          const conflictingParty = validateVehicleConflict(item);
          if (conflictingParty) {
            const confirmTransfer = window.confirm(
              lang === 'gu'
                ? `⚠️ વાહન "${item}" પહેલાંથી "${conflictingParty.name}" પાર્ટીમાં જોડાયેલ છે!\n\nશું તમે આ વાહનને "${conflictingParty.name}" થી હટાવીને આ નવી પાર્ટી સાથે જોડવા માંગો છો?`
                : `⚠️ Vehicle "${item}" is already assigned to party "${conflictingParty.name}"!\n\nDo you want to reassign/transfer this vehicle from "${conflictingParty.name}" to this party?`
            );
            if (!confirmTransfer) {
              toast(lang === 'gu' ? `વાહન ${item} ઉમેરવાનું રદ કર્યું` : `Cancelled vehicle ${item}`);
              return;
            }
          }
          currentTrucks.push(item);
        }
      }
    }

    setSavingParty(true);
    try {
      const created = await post('parties', {
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        openingBalance: Number(openingBalance) || 0,
        vehicles: currentTrucks,
        trucks: currentTrucks,
        reassign: true,
      });

      toast(t('saved'));
      setName('');
      setPhone('');
      setAddress('');
      setOpeningBalance('0');
      setTrucks([]);
      setTruckInput('');
      setShowAddParty(false);

      const ps = await loadParties();
      const targetId = created?._id || (ps && ps[0]?._id);
      if (targetId) {
        setSelectedPartyId(targetId);
        loadStatement(targetId, fromDate, toDate);
      }
    } catch (err) {
      toast(err.message || 'Error creating party');
    } finally {
      setSavingParty(false);
    }
  };

  const handleOpenEdit = (p) => {
    if (!p) return;
    setEditId(p._id);
    setEditName(p.name || '');
    setEditPhone(p.phone || '');
    setEditAddress(p.address || '');
    setEditOpeningBalance(String(p.openingBalance ?? 0));
    setEditTrucks(p.vehicles || p.trucks || []);
    setEditTruckInput('');
    setShowEditModal(true);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editName.trim()) {
      toast(lang === 'gu' ? 'પાર્ટીનું નામ જરૂરી છે' : 'Party name is required');
      return;
    }

    // Process any unadded text in edit truck input
    let currentEditTrucks = [...editTrucks];
    if (editTruckInput.trim()) {
      const items = editTruckInput
        .toUpperCase()
        .split(/[,;\s]+/)
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
      for (const item of items) {
        if (!currentEditTrucks.includes(item)) {
          const conflictingParty = validateVehicleConflict(item, editId);
          if (conflictingParty) {
            const confirmTransfer = window.confirm(
              lang === 'gu'
                ? `⚠️ વાહન "${item}" પહેલાંથી "${conflictingParty.name}" પાર્ટીમાં જોડાયેલ છે!\n\nશું તમે આ વાહનને "${conflictingParty.name}" થી હટાવીને આ પાર્ટી સાથે જોડવા માંગો છો?`
                : `⚠️ Vehicle "${item}" is already assigned to party "${conflictingParty.name}"!\n\nDo you want to reassign/transfer this vehicle from "${conflictingParty.name}" to this party?`
            );
            if (!confirmTransfer) {
              toast(lang === 'gu' ? `વાહન ${item} ઉમેરવાનું રદ કર્યું` : `Cancelled vehicle ${item}`);
              return;
            }
          }
          currentEditTrucks.push(item);
        }
      }
    }

    setSavingEdit(true);
    try {
      await put(`parties/${editId}`, {
        name: editName.trim(),
        phone: editPhone.trim(),
        address: editAddress.trim(),
        openingBalance: Number(editOpeningBalance) || 0,
        vehicles: currentEditTrucks,
        trucks: currentEditTrucks,
        reassign: true,
      });
      toast(lang === 'gu' ? 'પાર્ટી વિગત સેવ થઈ ગઈ' : 'Party updated successfully!');
      setShowEditModal(false);
      await loadParties();
      await loadStatement(editId, fromDate, toDate);
    } catch (err) {
      toast(err.message || 'Error updating party');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (kind, itemId) => {
    if (!window.confirm(t('del'))) return;
    try {
      await del(kind, itemId);
      toast(lang === 'gu' ? 'એન્ટ્રી કાઢી નાખવામાં આવી' : 'Deleted successfully');
      loadStatement(selectedPartyId, fromDate, toDate);
    } catch (err) {
      toast(err.message || 'Delete failed');
    }
  };

  const handleDownloadPdf = async () => {
    if (!selectedPartyId || !statement) {
      toast(t('pick'));
      return;
    }
    setDownloadingPdf(true);
    toast(lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...');
    try {
      const url = `statement/pdf?party=${encodeURIComponent(selectedPartyId)}&from=${fromDate}&to=${toDate}`;
      const blob = await getPdfBlob(url);
      const pName = statement.party?.name || 'Party';
      const cleanName = pName.replace(/[^a-zA-Z0-9_\-]/g, '_');
      const filename = `Party_Statement_${cleanName}_${fromDate}_${toDate}.pdf`;
      const blobUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(blobUrl);
      toast(lang === 'gu' ? 'PDF સફળતાપૂર્વક ડાઉનલોડ થઈ ગયું!' : 'Party statement PDF downloaded successfully!');
    } catch (err) {
      console.error('PDF download error:', err);
      toast('Failed to download PDF: ' + (err.message || 'Error'));
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    if (!selectedPartyId || !statement) {
      toast(t('pick'));
      return;
    }
    toast(lang === 'gu' ? 'પ્રિન્ટ માટે ઓરિજિનલ PDF તૈયાર થઈ રહ્યું છે...' : 'Opening original report PDF for printing...');
    try {
      const url = `statement/pdf?party=${encodeURIComponent(selectedPartyId)}&from=${fromDate}&to=${toDate}`;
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

  const filteredParties = parties.filter((p) => {
    const q = searchQuery.toLowerCase().trim();
    const cleanQ = q.replace(/[^a-z0-9]/g, '');

    const pTrucks = p.vehicles || p.trucks || [];

    if (directoryFilter === 'pending' && !(Number(p.pending) > 0)) return false;
    if (directoryFilter === 'trucks' && pTrucks.length === 0) return false;
    if (directoryFilter === 'no-trucks' && pTrucks.length > 0) return false;

    if (!q) return true;

    const hasVehMatch = pTrucks.some((v) => {
      const vClean = String(v).toLowerCase().replace(/[^a-z0-9]/g, '');
      return vClean.includes(cleanQ) || String(v).toLowerCase().includes(q);
    });

    return (
      (p.name || '').toLowerCase().includes(q) ||
      (p.phone || '').toLowerCase().includes(q) ||
      (p.address || '').toLowerCase().includes(q) ||
      hasVehMatch
    );
  });

  const totalReceivables = parties.reduce((sum, p) => sum + (Number(p.pending) || 0), 0);
  const totalPartyTrucks = parties.reduce((sum, p) => sum + ((p.vehicles || p.trucks || []).length), 0);
  const partiesWithPending = parties.filter((p) => (Number(p.pending) || 0) > 0).length;
  const partiesWithTrucks = parties.filter((p) => (p.vehicles || p.trucks || []).length > 0).length;

  return (
    <div>
      <BackBar />

      {/* Top Navigation Switcher: Party Ledger (Truck Owners) vs. Site Ledger */}
      <div
        className="noprint"
        style={{
          display: 'flex',
          background: 'var(--bg-card)',
          padding: '6px',
          borderRadius: '12px',
          border: '1px solid var(--border-color)',
          gap: '8px',
          marginBottom: '20px',
          width: 'fit-content',
        }}
      >
        <button
          type="button"
          onClick={() => {
            setViewMode('party');
            setSearchParams({ view: 'party' });
          }}
          style={{
            padding: '8px 18px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13.5px',
            fontWeight: '700',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: viewMode === 'party' ? 'var(--primary)' : 'transparent',
            color: viewMode === 'party' ? '#fff' : 'var(--text-main)',
            boxShadow: viewMode === 'party' ? '0 2px 6px rgba(2, 132, 199, 0.3)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <span>{lang === 'gu' ? 'ટ્રક માલિક (પાર્ટી ખાતાવહી)' : 'Party Ledger (Truck Owners)'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setViewMode('site');
            setSearchParams({ view: 'site' });
          }}
          style={{
            padding: '8px 18px',
            borderRadius: '8px',
            border: 'none',
            fontSize: '13.5px',
            fontWeight: '700',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: viewMode === 'site' ? '#0d9488' : 'transparent',
            color: viewMode === 'site' ? '#fff' : 'var(--text-main)',
            boxShadow: viewMode === 'site' ? '0 2px 6px rgba(13, 148, 136, 0.3)' : 'none',
            transition: 'all 0.15s ease',
          }}
        >
          <span>{lang === 'gu' ? 'સાઇટ ખાતાવહી અને માસિક સેટલમેન્ટ' : 'Site Ledger & Monthly Settlement'}</span>
        </button>
      </div>

      {viewMode === 'site' ? (
        <SiteLedgerView initialSiteId={initialSiteId} />
      ) : (
        <>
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
            }}
          >
            <span>{lang === 'gu' ? 'પાર્ટી ખાતાવહી • સ્ટેટમેન્ટ' : 'Statement / Ledger • Party Ledger'}</span>
          </h1>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)' }}>
            {lang === 'gu'
              ? 'પાર્ટી મુજબ ડિસ્પેચ ટ્રીપ, રોયલ્ટી ટન, પેમેન્ટ રસીદ અને બાકી ખાતાવહી હિસાબ'
              : 'Party-wise load trips, payments received, royalty tons & pending account ledger'}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => setShowAddParty(!showAddParty)}
            style={{ padding: '8px 16px', fontSize: '13px', fontWeight: '700' }}
          >
            <span>
              {showAddParty
                ? (lang === 'gu' ? 'બંધ કરો' : 'Close Form')
                : `+ ${lang === 'gu' ? 'નવી પાર્ટી' : 'Add New Party'}`}
            </span>
          </button>
        </div>
      </div>

      {/* Collapsible: Add New Party Panel */}
      {showAddParty && (
        <div className="panel-card noprint" style={{ marginBottom: '20px', borderLeft: '4px solid var(--primary)' }}>
          <div className="panel-title" style={{ fontSize: '16px', marginBottom: '14px' }}>
            <span>{t('addp')}</span>
          </div>

          <form onSubmit={handleAddParty}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label" htmlFor="party-name">{t('name')} *</label>
                <div className="input-wrap">
                  <input
                    id="party-name"
                    type="text"
                    placeholder="e.g. Ramesh Bhai / Somnath Infra"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="party-phone">{t('phone')}</label>
                <div className="input-wrap">
                  <input
                    id="party-phone"
                    type="tel"
                    placeholder="Mobile number"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="party-address">{t('addr')}</label>
                <div className="input-wrap">
                  <input
                    id="party-address"
                    type="text"
                    placeholder="Village / City / Location"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="party-open">{t('open')}</label>
                <div className="input-wrap">
                  <input
                    id="party-open"
                    type="number"
                    step="any"
                    placeholder="0.00"
                    value={openingBalance}
                    onChange={(e) => setOpeningBalance(e.target.value)}
                  />
                </div>
              </div>

              {/* Party Trucks / Vehicles for Auto-matching */}
              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <label className="form-label" htmlFor="party-trucks">
                  <span>{t('partyTrucks')}</span>
                  <span className="label-hint">
                    {trucks.length > 0
                      ? `${trucks.length} ${lang === 'gu' ? 'વાહનો ઉમેરેલ છે' : 'trucks added'}`
                      : (lang === 'gu' ? 'વાહનો ઉમેરો (આપમેળે પાર્ટી પસંદગી માટે)' : 'Add trucks for auto-selection')}
                  </span>
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <div className="input-wrap" style={{ flex: 1 }}>
                    <input
                      id="party-trucks"
                      type="text"
                      placeholder={t('trucksPlaceholder')}
                      value={truckInput}
                      onChange={(e) => setTruckInput(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddTruck();
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleAddTruck}
                    style={{ padding: '0 16px', fontWeight: '700' }}
                  >
                    {t('addTruck')}
                  </button>
                </div>
                {trucks.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                    {trucks.map((v, idx) => (
                      <span
                        key={v}
                        className="badge-plate"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontSize: '12px',
                          padding: '3px 8px',
                        }}
                      >
                        <span>{v}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTruck(idx)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--danger)',
                            fontWeight: '800',
                            padding: '0 2px',
                            fontSize: '12px',
                            lineHeight: 1,
                          }}
                          title="Remove truck"
                        >
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div style={{ marginTop: '16px', display: 'flex', gap: '10px' }}>
              <button type="submit" className="btn-primary" disabled={savingParty}>
                <span>{savingParty ? t('saving') : t('save')}</span>
              </button>
              <button type="button" className="btn-secondary" onClick={() => setShowAddParty(false)}>
                {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Registered Parties Directory */}
      <div className="party-directory-card noprint">
        {/* Top Bar with Title and Quick Controls */}
        <div className="party-dir-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '800', color: 'var(--text-main)' }}>
                {t('allParties')} ({parties.length})
              </h2>
              <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '2px' }}>
                {lang === 'gu'
                  ? 'વાહનો જોવા અથવા રિપોર્ટ લોડ કરવા માટે પાર્ટી પર ક્લિક કરો • ડિરેક્ટરી અને હિસાબ'
                  : 'Click any party row to view associated trucks and load report • Complete party directory'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={expandedPartyIds.size === filteredParties.length && filteredParties.length > 0 ? collapseAllParties : expandAllParties}
              style={{ padding: '7px 14px', fontSize: '12px', fontWeight: '700' }}
              title={expandedPartyIds.size === filteredParties.length ? t('collapseAll') : t('expandAll')}
            >
              {expandedPartyIds.size === filteredParties.length && filteredParties.length > 0
                ? `▲ ${t('collapseAll')}`
                : `▼ ${t('expandAll')}`}
            </button>
          </div>
        </div>

          {/* Quick KPI Stat Summary Cards */}
          <div className="party-dir-kpi-grid">
            <div className="party-dir-kpi-card" style={{ borderLeft: '4px solid #6366f1' }}>
              <div className="party-dir-kpi-info">
                <span className="party-dir-kpi-label">{lang === 'gu' ? 'કુલ પાર્ટીઓ' : 'Total Parties'}</span>
                <span className="party-dir-kpi-val">{parties.length}</span>
              </div>
            </div>

            <div className="party-dir-kpi-card" style={{ borderLeft: '4px solid #0284c7' }}>
              <div className="party-dir-kpi-info">
                <span className="party-dir-kpi-label">{lang === 'gu' ? 'જોડાયેલ વાહનો' : 'Assigned Trucks'}</span>
                <span className="party-dir-kpi-val font-mono">{totalPartyTrucks}</span>
              </div>
            </div>

            <div className="party-dir-kpi-card" style={{ borderLeft: '4px solid #ef4444' }}>
              <div className="party-dir-kpi-info">
                <span className="party-dir-kpi-label">{t('receivables')}</span>
                <span className="party-dir-kpi-val font-mono" style={{ color: 'var(--danger)' }}>
                  {cur(totalReceivables)}
                </span>
              </div>
            </div>

            <div className="party-dir-kpi-card" style={{ borderLeft: '4px solid #10b981' }}>
              <div className="party-dir-kpi-info">
                <span className="party-dir-kpi-label">{lang === 'gu' ? 'ક્લીયર ખાતા' : 'Settled Accounts'}</span>
                <span className="party-dir-kpi-val font-mono" style={{ color: 'var(--success)' }}>
                  {parties.length - partiesWithPending} <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>/ {parties.length}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Filter Chips & Search Bar */}
          <div className="party-dir-filter-bar">
            <div className="party-dir-filter-chips">
              <button
                type="button"
                className={`party-dir-filter-chip ${directoryFilter === 'all' ? 'active' : ''}`}
                onClick={() => setDirectoryFilter('all')}
              >
                {t('filterAll')} ({parties.length})
              </button>
              <button
                type="button"
                className={`party-dir-filter-chip ${directoryFilter === 'pending' ? 'active' : ''}`}
                onClick={() => setDirectoryFilter('pending')}
              >
                {t('filterPending')} ({partiesWithPending})
              </button>
              <button
                type="button"
                className={`party-dir-filter-chip ${directoryFilter === 'trucks' ? 'active' : ''}`}
                onClick={() => setDirectoryFilter('trucks')}
              >
                {t('filterWithTrucks')} ({partiesWithTrucks})
              </button>
              <button
                type="button"
                className={`party-dir-filter-chip ${directoryFilter === 'no-trucks' ? 'active' : ''}`}
                onClick={() => setDirectoryFilter('no-trucks')}
              >
                {t('filterNoTrucks')} ({parties.length - partiesWithTrucks})
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '260px', flex: '1', maxWidth: '380px' }}>
              <div className="input-wrap" style={{ width: '100%' }}>
                <input
                  type="text"
                  placeholder={lang === 'gu' ? 'નામ, ફોન, ગામ કે વાહન નંબર...' : 'Search party, mobile, city, or truck...'}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    style={{
                      position: 'absolute',
                      right: '10px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      color: 'var(--text-muted)',
                      fontWeight: '700',
                      fontSize: '13px',
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Parties Table with Expandable Vehicle Drawers */}
          <div className="table-responsive" style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
            <table className="data-table" style={{ margin: 0 }}>
              <thead>
                <tr>
                  <th style={{ minWidth: '220px' }}>{t('party')} &amp; {t('truckCount')}</th>
                  <th>{t('phone')}</th>
                  <th>{t('addr')}</th>
                  <th className="num">{t('total')}</th>
                  <th className="num">{t('paid')}</th>
                  <th className="num">{t('pend')}</th>
                  <th style={{ textAlign: 'center', width: '80px' }}>{t('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {filteredParties.length > 0 ? (
                  filteredParties.map((p) => {
                    const isExpanded = expandedPartyIds.has(p._id);
                    const pTrucks = p.vehicles || p.trucks || [];

                    return (
                      <React.Fragment key={p._id}>
                        <tr
                          className={`party-table-row ${isExpanded ? 'is-expanded' : ''} ${selectedPartyId === p._id ? 'is-selected' : ''}`}
                          onClick={() => {
                            toggleExpandParty(p._id);
                            if (selectedPartyId !== p._id) {
                              setSelectedPartyId(p._id);
                              loadStatement(p._id, fromDate, toDate);
                            }
                          }}
                          title={lang === 'gu' ? 'વાહનો જોવા અને રિપોર્ટ લોડ કરવા માટે ક્લિક કરો' : 'Click to view trucks & load statement'}
                        >
                          <td>
                            <div className="party-name-cell">
                              <span className="party-expand-icon" aria-hidden="true">
                                {isExpanded ? '▼' : '▶'}
                              </span>

                              <div className="party-avatar">
                                {getInitials(p.name)}
                              </div>

                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <span className="party-title-text">{p.name}</span>
                                  <span
                                    className={`party-truck-count-pill ${pTrucks.length > 0 ? 'has-trucks' : ''}`}
                                    title={`${pTrucks.length} ${t('truckCount')}`}
                                  >
                                    {pTrucks.length} {t('truckCount')}
                                  </span>
                                </div>
                                {Number(p.openingBalance) > 0 && (
                                  <div style={{ fontSize: '11px', color: 'var(--text-light)', marginTop: '2px' }}>
                                    {t('open')}: {cur(p.openingBalance)}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          <td onClick={(e) => e.stopPropagation()}>
                            {p.phone ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span className="font-mono" style={{ fontSize: '13px' }}>{p.phone}</span>
                                <a
                                  href={`tel:${p.phone}`}
                                  className="action-icon-btn"
                                  title="Call"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ fontSize: '11px', fontWeight: '700', width: 'auto', padding: '0 6px', color: '#0284c7' }}
                                >
                                  Call
                                </a>
                                <a
                                  href={`https://wa.me/91${p.phone}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="action-icon-btn"
                                  title="WhatsApp"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{ fontSize: '11px', fontWeight: '700', width: 'auto', padding: '0 6px', color: '#16a34a' }}
                                >
                                  WA
                                </a>
                              </div>
                            ) : (
                              <span style={{ color: 'var(--text-muted)' }}>-</span>
                            )}
                          </td>

                          <td>
                            <span style={{ color: p.address ? 'var(--text-main)' : 'var(--text-muted)', fontSize: '13px' }}>
                              {p.address || '-'}
                            </span>
                          </td>

                          <td className="num font-mono">{cur(p.total)}</td>

                          <td className="num font-mono" style={{ color: 'var(--success)' }}>
                            {cur(p.paid)}
                          </td>

                          <td className="num font-mono">
                            {Number(p.pending) > 0 ? (
                              <span style={{ color: 'var(--danger)', fontWeight: '800' }}>
                                {cur(p.pending)}
                              </span>
                            ) : (
                              <span style={{ color: 'var(--success)', fontWeight: '700' }}>
                                ₹0 <span style={{ fontSize: '11px', opacity: 0.8 }}>(Clear)</span>
                              </span>
                            )}
                          </td>

                          <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="action-icon-btn"
                              title={lang === 'gu' ? 'પાર્ટી અને વાહનો એડિટ કરો' : 'Edit Party & Trucks'}
                              onClick={() => handleOpenEdit(p)}
                              style={{ fontSize: '11px', fontWeight: '700', width: 'auto', padding: '0 8px' }}
                            >
                              {lang === 'gu' ? 'બદલો' : 'Edit'}
                            </button>
                          </td>
                        </tr>

                        {/* Inline Expandable Drawer Row */}
                        {isExpanded && (
                          <tr key={`${p._id}-expanded`} className="party-expand-row">
                            <td colSpan="7">
                              <div className="party-expand-drawer">
                                <div className="party-drawer-header">
                                  <div className="party-drawer-title">
                                    <span>{t('registeredTrucks')}</span>
                                    <span
                                      style={{
                                        fontSize: '11.5px',
                                        background: '#6366f1',
                                        color: '#ffffff',
                                        padding: '2px 9px',
                                        borderRadius: '12px',
                                        fontWeight: '800',
                                      }}
                                    >
                                      {pTrucks.length}
                                    </span>
                                    <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 'normal' }}>
                                      ({lang === 'gu'
                                        ? 'કાંટા પર આ ગાડી આવતાં આપમેળે આ પાર્ટી પસંદ થશે'
                                        : 'Automatically links truck loads to this party during weighbridge entry'})
                                    </span>
                                  </div>

                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    style={{ padding: '6px 14px', fontSize: '12px', fontWeight: '700' }}
                                    onClick={() => handleOpenEdit(p)}
                                  >
                                    + {pTrucks.length > 0 ? (lang === 'gu' ? 'વાહનો ઉમેરો / બદલો' : 'Add / Manage Trucks') : (lang === 'gu' ? 'વાહન ઉમેરો' : 'Add Trucks')}
                                  </button>
                                </div>

                                {pTrucks.length > 0 ? (
                                  <div className="party-plates-grid">
                                    {pTrucks.map((v) => (
                                      <div key={v} className="party-license-plate" title={`Registered Truck: ${v}`}>
                                        <div className="party-plate-ind">
                                          <span>IND</span>
                                        </div>
                                        <div className="party-plate-num">
                                          <span>{v}</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="party-empty-trucks-box">
                                    <div>
                                      <div style={{ fontWeight: '700', color: 'var(--text-main)' }}>
                                        {t('noTrucksAssigned')}
                                      </div>
                                      <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                        {t('addTrucksPrompt')}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                <div className="party-drawer-footer">
                                  <div className="party-drawer-stats">
                                    <div className="party-drawer-stat-item">
                                      {t('open')}: <b>{cur(p.openingBalance || 0)}</b>
                                    </div>
                                    <div className="party-drawer-stat-item">
                                      {t('total')}: <b>{cur(p.total)}</b>
                                    </div>
                                    <div className="party-drawer-stat-item">
                                      {t('paid')}: <b style={{ color: 'var(--success)' }}>{cur(p.paid)}</b>
                                    </div>
                                    <div className="party-drawer-stat-item">
                                      {t('pend')}:{' '}
                                      <b style={{ color: Number(p.pending) > 0 ? 'var(--danger)' : 'var(--success)' }}>
                                        {cur(p.pending)}
                                      </b>
                                    </div>
                                  </div>

                                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                                    <button
                                      type="button"
                                      className="btn-primary"
                                      style={{ padding: '6px 14px', fontSize: '12.5px', fontWeight: '700' }}
                                      onClick={() => handleViewLedger(p._id)}
                                    >
                                      {lang === 'gu' ? 'ખાતાવહી જુઓ' : 'View Full Ledger'}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan="7" style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-main)' }}>
                        {lang === 'gu' ? 'કોઈ પાર્ટી મળી નથી' : 'No parties found'}
                      </div>
                      <div style={{ fontSize: '13px', marginTop: '4px' }}>
                        {searchQuery
                          ? (lang === 'gu'
                            ? `"${searchQuery}" શોધ પરિણામમાં કોઈ પાર્ટી અથવા વાહન મળ્યું નથી.`
                            : `No parties or trucks matched "${searchQuery}".`)
                          : (lang === 'gu' ? 'પાર્ટીઓ ઉમેરવા માટે "+ નવી પાર્ટી" પર ક્લિક કરો.' : 'Click "+ Add New Party" to create one.')}
                      </div>
                      {searchQuery && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setSearchQuery('')}
                          style={{ marginTop: '12px', fontSize: '12px' }}
                        >
                          {lang === 'gu' ? 'સર્ચ ક્લિયર કરો' : 'Clear search'}
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

      {/* Filter Card (Statement / Ledger • Party Ledger) */}
      <div id="party-statement-report-section" className="panel-card noprint">
        <div className="panel-title">
          <span>{t('stmt')} &bull; {t('ledger')}</span>
        </div>

        <div className="form-grid">
          <div className="form-group">
            <label className="form-label" htmlFor="stmt-party">{t('party')} *</label>
            <div className="input-wrap">
              <select
                id="stmt-party"
                value={selectedPartyId}
                onChange={(e) => handlePartyChange(e.target.value)}
              >
                <option value="">-- {t('pick')} --</option>
                {parties.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} {p.phone ? `(${p.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="stmt-from">{t('from')}</label>
            <div className="input-wrap">
              <input
                id="stmt-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="stmt-to">{t('to')}</label>
            <div className="input-wrap">
              <input
                id="stmt-to"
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
            if (selectedPartyId) loadStatement(selectedPartyId, f, to);
          }}
        />

        <div style={{ marginTop: '16px' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => loadStatement(selectedPartyId, fromDate, toDate)}
            disabled={loading || !selectedPartyId}
          >
            <span>{loading ? (lang === 'gu' ? 'લોડ થઈ રહ્યું છે...' : 'Loading...') : t('show')}</span>
          </button>
        </div>
      </div>

      {/* Statement Report Section matching Employee Expense Report structure */}
      {statement && (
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
                <div style={{ fontSize: '17px', fontWeight: '800', color: 'var(--text-main)' }}>
                  {lang === 'gu' ? 'પાર્ટી ખાતાવહી સ્ટેટમેન્ટ' : 'PARTY STATEMENT / LEDGER'} &bull; {statement.party?.name}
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
                    {dateOnly(fromDate)} &rarr; {dateOnly(toDate)}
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
                    {statement.rows?.length || 0} {lang === 'gu' ? 'એન્ટ્રીઓ' : 'entries'}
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
                  {statement.party?.vehicles && statement.party.vehicles.length > 0 && (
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
                      {statement.party.vehicles.length} {lang === 'gu' ? 'વાહનો' : 'Trucks'}
                    </span>
                  )}
                </div>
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
                title="Download Party Statement A4 PDF"
              >
                <span>{downloadingPdf ? (lang === 'gu' ? 'PDF બની રહ્યું છે...' : 'Generating PDF...') : (lang === 'gu' ? 'PDF ડાઉનલોડ કરો' : 'Download PDF')}</span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={handlePrint}
                style={{ fontWeight: '700', padding: '9px 18px' }}
                title="Print Party Statement Report"
              >
                <span>{lang === 'gu' ? 'પ્રિન્ટ રિપોર્ટ' : 'Print Report'}</span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                onClick={() => handleOpenEdit(statement.party)}
                style={{ padding: '9px 16px', fontWeight: '700' }}
                title="Edit Party Details & Opening Balance"
              >
                <span>{lang === 'gu' ? 'પાર્ટી બદલો' : 'Edit Party'}</span>
              </button>
            </div>
          </div>

          {/* On-screen A4 Sheet Container matching official accounting print format */}
          <div id="party-statement-sheet" className="a4-sheet-container a4-landscape">
            {/* Letterhead Top Section */}
            <div className="a4-letterhead">
              <h1 className="a4-biz-name">
                {lang === 'gu' && biz.nameGu ? biz.nameGu : (biz.name || 'SHIV MINERALS')}
              </h1>
              {biz.addr && <p className="a4-biz-addr">{biz.addr}</p>}
              {biz.tel && <p className="a4-biz-phone">Mo: {biz.tel}</p>}
              <div className="a4-title-bar">
                <h2 className="a4-report-title">
                  {lang === 'gu' ? 'પાર્ટી ખાતાવહી સ્ટેટમેન્ટ (PARTY STATEMENT)' : 'PARTY STATEMENT / LEDGER'}
                </h2>
              </div>
            </div>

            {/* Party Metadata Block */}
            <div className="a4-meta-block">
              <div className="a4-meta-left">
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Party</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val" style={{ fontWeight: '700', fontSize: '13.5px' }}>
                    {statement.party?.name}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Phone</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">
                    {statement.party?.phone || '-'}
                    {statement.party?.phone && (
                      <span className="noprint" style={{ marginLeft: '8px' }}>
                        <a href={`tel:${statement.party.phone}`} className="action-icon-btn" title="Call" style={{ fontSize: '11px', fontWeight: '700', width: 'auto', padding: '0 6px', color: '#0284c7', marginRight: '4px' }}>Call</a>
                        <a href={`https://wa.me/91${statement.party.phone}`} target="_blank" rel="noreferrer" className="action-icon-btn" title="WhatsApp" style={{ fontSize: '11px', fontWeight: '700', width: 'auto', padding: '0 6px', color: '#16a34a' }}>WA</a>
                      </span>
                    )}
                  </span>
                </div>
                <div className="a4-meta-row">
                  <span className="a4-meta-lbl">Address</span>
                  <span className="a4-meta-colon">:</span>
                  <span className="a4-meta-val">{statement.party?.address || '-'}</span>
                </div>
                {statement.party?.vehicles && statement.party.vehicles.length > 0 && (
                  <div className="a4-meta-row">
                    <span className="a4-meta-lbl">{lang === 'gu' ? 'વાહનો' : 'Trucks'}</span>
                    <span className="a4-meta-colon">:</span>
                    <span className="a4-meta-val" style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', alignItems: 'center' }}>
                      <span style={{ fontWeight: '700', marginRight: '4px' }}>
                        {statement.party.vehicles.length} {lang === 'gu' ? 'વાહનો' : 'Trucks'}:
                      </span>
                      {statement.party.vehicles.map((v) => (
                        <span key={v} className="badge-plate" style={{ fontSize: '11px', padding: '1px 6px' }}>
                          {v}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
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

            {/* Main Ledger Table (8 columns with accounting borders - Optimized for single-line fit) */}
            <table className="a4-expense-table a4-party-ledger-table">
              <thead>
                <tr>
                  <th style={{ width: '8.5%', textAlign: 'center' }}>{t('date')}</th>
                  <th style={{ width: '27.5%', textAlign: 'center' }}>{t('det')} / Vehicle</th>
                  <th style={{ width: '11.5%', textAlign: 'center' }}>{t('pass')}</th>
                  <th style={{ width: '10%', textAlign: 'center' }}>{t('rton')}</th>
                  <th style={{ width: '8.5%', textAlign: 'center' }}>MTon</th>
                  <th style={{ width: '11%', textAlign: 'center' }}>{t('deb')} (₹)</th>
                  <th style={{ width: '11%', textAlign: 'center' }}>{t('cre')} (₹)</th>
                  <th style={{ width: '12.5%', textAlign: 'center' }}>{t('bal')} (₹)</th>
                  <th className="noprint" style={{ width: '28px', textAlign: 'center' }}>✕</th>
                </tr>
              </thead>
              <tbody>
                {/* In-Range Transactions */}
                {statement.rows && statement.rows.length > 0 ? (
                  statement.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="a4-col-date">{dateOnly(r.date)}</td>
                      <td className="a4-col-notes">
                        {r.kind === 'loads' ? (
                          <span className="badge-plate" style={{ fontSize: '11px', padding: '2px 6px' }}>{r.details}</span>
                        ) : (
                          <span style={{ color: '#15803d', fontWeight: '700' }}>
                            {r.details || (lang === 'gu' ? 'રોકડ જમા' : 'Payment Received')}
                          </span>
                        )}
                      </td>
                      <td className="a4-col-center" style={{ color: 'var(--text-muted)' }}>{r.pass || '-'}</td>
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
                      <td className="a4-col-num" style={{
                        fontWeight: '700',
                        color: r.balance > 0 ? '#b91c1c' : '#15803d',
                      }}>
                        {formatAccountingNumber(r.balance)}
                      </td>
                      <td className="noprint" style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          className="btn-del"
                          title={t('del')}
                          onClick={() => handleDelete(r.kind, r.id)}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="9" className="a4-empty-cell">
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
                    {statement.t?.rton ? `${n(statement.t.rton)} T` : '-'}
                  </td>
                  <td className="a4-col-num" style={{ fontWeight: '800' }}>
                    {statement.t?.mton ? `${n(statement.t.mton)} T` : '-'}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: '#b91c1c' }}>
                    ₹ {formatAccountingNumber(statement.t?.debit)}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: '#15803d' }}>
                    ₹ {formatAccountingNumber(statement.t?.credit)}
                  </td>
                  <td className="a4-col-num a4-total-amount" style={{ color: statement.pending > 0 ? '#b91c1c' : '#15803d' }}>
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

      {/* Edit Party Modal */}
      {showEditModal && (
        <div
          className="noprint"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 1100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setShowEditModal(false)}
        >
          <div
            className="panel-card"
            style={{
              maxWidth: '520px',
              width: '100%',
              margin: 0,
              boxShadow: 'var(--shadow-lg), 0 20px 25px -5px rgba(0, 0, 0, 0.3)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="panel-title" style={{ fontSize: '18px', marginBottom: '16px' }}>
              <span>
                {lang === 'gu'
                  ? 'પાર્ટી વિગત અને શરૂઆતની બાકી (Opening Balance) સુધારો'
                  : 'Edit Party & Opening Balance'}
              </span>
            </div>

            <form onSubmit={handleSaveEdit}>
              <div className="form-grid" style={{ gridTemplateColumns: '1fr' }}>
                <div className="form-group">
                  <label className="form-label">{t('name')} *</label>
                  <div className="input-wrap">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">{t('phone')}</label>
                  <div className="input-wrap">
                    <input
                      type="tel"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">{t('addr')}</label>
                  <div className="input-wrap">
                    <input
                      type="text"
                      value={editAddress}
                      onChange={(e) => setEditAddress(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">{t('open')}</label>
                  <div className="input-wrap">
                    <input
                      type="number"
                      step="any"
                      value={editOpeningBalance}
                      onChange={(e) => setEditOpeningBalance(e.target.value)}
                    />
                  </div>
                  <small style={{ color: 'var(--text-muted)', fontSize: '12px', marginTop: '4px', display: 'block' }}>
                    {lang === 'gu'
                      ? 'આ સોફ્ટવેર શરૂ કરતા પહેલાં પાર્ટીની બાકી રકમ. જો નવો ગ્રાહક હોય તો 0 રાખો.'
                      : 'Prior debt before using this software. Enter 0 for a new customer.'}
                  </small>
                </div>

                {/* Edit Party Trucks / Vehicles */}
                <div className="form-group">
                  <label className="form-label">
                    <span>{t('partyTrucks')}</span>
                    <span className="label-hint">
                      {editTrucks.length > 0
                        ? `${editTrucks.length} ${lang === 'gu' ? 'વાહનો' : 'trucks'}`
                        : (lang === 'gu' ? 'વાહનો ઉમેરો' : 'Add trucks for auto-selection')}
                    </span>
                  </label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <div className="input-wrap" style={{ flex: 1 }}>
                      <input
                        type="text"
                        placeholder={t('trucksPlaceholder')}
                        value={editTruckInput}
                        onChange={(e) => setEditTruckInput(e.target.value.toUpperCase())}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddEditTruck();
                          }
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={handleAddEditTruck}
                      style={{ padding: '0 16px', fontWeight: '700' }}
                    >
                      {t('addTruck')}
                    </button>
                  </div>
                  {editTrucks.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' }}>
                      {editTrucks.map((v, idx) => (
                        <span
                          key={v}
                          className="badge-plate"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            fontSize: '12px',
                            padding: '3px 8px',
                          }}
                        >
                          <span>{v}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveEditTruck(idx)}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: 'var(--danger)',
                              fontWeight: '800',
                              padding: '0 2px',
                              fontSize: '12px',
                              lineHeight: 1,
                            }}
                            title="Remove truck"
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ marginTop: '20px', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowEditModal(false)}
                >
                  {lang === 'gu' ? 'રદ કરો' : 'Cancel'}
                </button>
                <button type="submit" className="btn-primary" disabled={savingEdit}>
                  <span>{savingEdit ? t('saving') : t('save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
