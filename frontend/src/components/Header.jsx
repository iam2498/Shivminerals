import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { useI18n } from '../i18n';
import { useToast } from './Toast';
import { put, ENDPOINTS } from '../api';

export default function Header() {
  const { lang, setLang, theme, toggleTheme, t, biz, refreshBiz } = useI18n();
  const { toast } = useToast();

  const [showBizModal, setShowBizModal] = useState(false);
  const [savingBiz, setSavingBiz] = useState(false);
  const [bizForm, setBizForm] = useState({
    name: '',
    nameGu: '',
    tagline: '',
    taglineGu: '',
    address: '',
    phone: '',
    gstin: '',
    footerNote: '',
  });

  const openBizModal = () => {
    setBizForm({
      name: biz?.name || '',
      nameGu: biz?.nameGu || '',
      tagline: biz?.tagline || '',
      taglineGu: biz?.taglineGu || '',
      address: biz?.addr || biz?.address || '',
      phone: biz?.tel || biz?.phone || '',
      gstin: biz?.gstin || '',
      footerNote: biz?.footerNote || '',
    });
    setShowBizModal(true);
  };

  const handleSaveBizSettings = async (e) => {
    e.preventDefault();
    setSavingBiz(true);
    try {
      await put(ENDPOINTS.settingsBusiness, bizForm);
      toast(t('settingsSaved') || 'Settings saved!');
      if (refreshBiz) await refreshBiz();
      setShowBizModal(false);
    } catch (err) {
      toast(err.message);
    } finally {
      setSavingBiz(false);
    }
  };

  return (
    <>
      <header className="app-header">
        <div className="header-container">
          {/* Brand & Status */}
          <NavLink to="/" className="brand-wrapper" id="home">
            <div className="brand-logo-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 3h15v13H1z" />
                <path d="M16 8h4l3 3v5h-7V8z" />
                <circle cx="5.5" cy="18.5" r="2.5" />
                <circle cx="18.5" cy="18.5" r="2.5" />
              </svg>
            </div>
            <div className="brand-text-col">
              <span className="brand-title">{biz?.name || 'SHIV MINERALS'}</span>
              <span className="brand-subtitle">
                <span className="online-dot" title="Database Connected" />
                <span>Weighbridge &bull; Vijapur</span>
              </span>
            </div>
          </NavLink>

          {/* Desktop Navigation Pills (Clean text, no emoji clutter) */}
          <nav className="header-nav">
            <NavLink to="/" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('home')}
            </NavLink>
            <NavLink to="/load" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('load')}
            </NavLink>
            <NavLink to="/pay" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('pay')}
            </NavLink>
            <NavLink to="/parties" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('parties')}
            </NavLink>
            <NavLink to="/rep" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('rep')}
            </NavLink>
            <NavLink to="/emp" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('emp')}
            </NavLink>
            <NavLink to="/exp" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {t('exp')}
            </NavLink>
          </nav>

          {/* Controls: Business Settings, Theme & Language Switchers */}
          <div className="header-actions">
            <button
              type="button"
              className="ctrl-btn icon-only"
              onClick={openBizModal}
              title={t('businessSettings') || 'Business Settings'}
              aria-label="Business Settings"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
            <button
              type="button"
              className="ctrl-btn icon-only"
              id="tb"
              onClick={toggleTheme}
              title={theme === 'dark' ? t('lightMode') : t('darkMode')}
              aria-label="Toggle Theme"
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
            <button
              type="button"
              className="ctrl-btn"
              id="lb"
              onClick={setLang}
              title="Switch Language"
            >
              {lang === 'en' ? 'ગુજરાતી' : 'English'}
            </button>
          </div>
        </div>
      </header>

      {/* Global Business Settings Modal */}
      {showBizModal && (
        <div className="modal-overlay" onClick={() => setShowBizModal(false)}>
          <div className="modal-card" style={{ maxWidth: '560px' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 style={{ margin: 0 }}>{t('businessSettings') || 'Business Settings'}</h3>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '4px 10px', fontSize: '16px' }}
                onClick={() => setShowBizModal(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveBizSettings} className="modal-body">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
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

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '10px' }}>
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

              <div style={{ marginTop: '10px' }}>
                <label className="form-label">Address / સરનામું</label>
                <input
                  type="text"
                  value={bizForm.address}
                  onChange={(e) => setBizForm({ ...bizForm, address: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '10px' }}>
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

              <div style={{ marginTop: '10px' }}>
                <label className="form-label">Report Footer Note</label>
                <input
                  type="text"
                  value={bizForm.footerNote}
                  onChange={(e) => setBizForm({ ...bizForm, footerNote: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '16px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowBizModal(false)}
                >
                  {t('close')}
                </button>
                <button type="submit" className="btn-primary" disabled={savingBiz}>
                  <span>{savingBiz ? t('saving') : t('saveSettings')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
