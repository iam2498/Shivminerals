import React from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';
import BackBar from '../components/BackBar';

export default function ReportsHub() {
  const { lang, t } = useI18n();

  const reports = [
    {
      id: 'party-ledger',
      to: '/stmt',
      code: '01',
      title: t('ledger'),
      desc:
        lang === 'gu'
          ? 'પાર્ટી મુજબ ડિસ્પેચ ટ્રીપ, પેમેન્ટ રસીદ અને બાકી ખાતાવહી હિસાબ'
          : 'Party-wise load trips, payments received & pending account balance',
      tag: lang === 'gu' ? 'પાર્ટી ખાતું' : 'Dispatch & Accounts',
      accent: '#0284c7',
      bg: '#e0f2fe',
    },
    {
      id: 'site-ledger',
      to: '/stmt?view=site',
      code: '02',
      title: lang === 'gu' ? 'સાઇટ ખાતાવહી અને માસિક સેટલમેન્ટ' : 'Site Ledger & Monthly Settlement',
      desc:
        lang === 'gu'
          ? 'સાઇટ મુજબ ટ્રક ડિલિવરી, રોયલ્ટી ટન, પેન્ડિંગ બિલિંગ અને માસિક સેટલમેન્ટ'
          : 'Site-wise truck deliveries, royalty tons, pending billing & monthly settlements',
      tag: lang === 'gu' ? 'સાઇટ બિલિંગ' : 'Site Billing & Delivery',
      accent: '#0d9488',
      bg: '#ccfbf1',
    },
    {
      id: 'vehicle-report',
      to: '/veh',
      code: '03',
      title: t('vehr'),
      desc:
        lang === 'gu'
          ? 'વાહન નંબર મુજબ ટ્રીપ હિસાબ, રોયલ્ટી ટન અને રોકડ કલેક્શન'
          : 'Vehicle-wise load trips, royalty tons, billing & spot cash',
      tag: lang === 'gu' ? 'ગાડી ટ્રીપ' : 'Fleet & Trips',
      accent: '#0d9488',
      bg: '#ccfbf1',
    },
    {
      id: 'daily-daybook',
      to: '/day',
      code: '04',
      title: t('dayr'),
      desc:
        lang === 'gu'
          ? 'દૈનિક કુલ આવક, રોકડ હિસાબ, ડીઝલ અને સાઇટ રોજમેળ'
          : 'Daily cash collection, dispatch revenue, diesel & site rozmel',
      tag: lang === 'gu' ? 'દૈનિક રોજમેળ' : 'Daily Cashbook',
      accent: '#6366f1',
      bg: '#e0e7ff',
    },
    {
      id: 'employee-ledger',
      to: '/emp',
      code: '05',
      title: lang === 'gu' ? 'કર્મચારી પાર્ટી લેજર' : 'Employee Party Ledger',
      desc:
        lang === 'gu'
          ? 'સ્ટાફ પગાર જમા, રોકડ ચુકવણી, ઉપાડ અને ખર્ચ સંપૂર્ણ ખાતાવહી'
          : 'Staff salary earned, cash payments, advances & expense ledger',
      tag: lang === 'gu' ? 'સ્ટાફ ખાતાવહી' : 'Staff & Payroll',
      accent: '#f59e0b',
      bg: '#fef3c7',
    },
    {
      id: 'expense-report',
      to: '/exp',
      code: '06',
      title: t('expReport'),
      desc:
        lang === 'gu'
          ? 'કેટેગરી મુજબ ખર્ચ, સાઇટ મેન્ટેનન્સ અને સ્ટાફ A4 PDF રિપોર્ટ'
          : 'Category-wise expenses, diesel, repairs & official A4 report',
      tag: lang === 'gu' ? 'ખર્ચ અને A4 PDF' : 'Expenses & A4 PDF',
      accent: '#e11d48',
      bg: '#ffe4e6',
    },
  ];

  return (
    <div className="reports-hub-container">
      <BackBar to="/" label={lang === 'gu' ? '← ડેશબોર્ડ પર પાછા જાઓ' : '← Back to Dashboard'} />

      {/* Hero Welcome Card */}
      <div className="reports-hub-hero">
        <div>
          <h1 className="reports-hub-title">
            <span>{t('rep')}</span>
          </h1>
          <p className="reports-hub-subtitle">
            {lang === 'gu'
              ? 'બિઝનેસના તમામ એકાઉન્ટિંગ, વાહન ટ્રીપ, રોજમેળ અને સ્ટાફ રિપોર્ટ્સ'
              : 'Access financial statements, vehicle dispatches, daily cash rozmel, staff payroll & expenses.'}
          </p>
        </div>
        <div className="reports-hub-badge">
          <span>{lang === 'gu' ? '6 રિપોર્ટ મોડ્યુલ્સ' : '6 Active Modules'}</span>
        </div>
      </div>

      {/* Modern Reports Card Grid */}
      <div className="reports-hub-grid">
        {reports.map((r) => (
          <Link
            key={r.id}
            to={r.to}
            className="report-card"
            style={{
              '--card-accent': r.accent,
              '--card-bg': r.bg,
            }}
          >
            <div>
              <div className="report-card-header">
                <div className="report-card-icon-box" style={{ fontSize: '16px', fontWeight: '800', fontFamily: 'monospace' }}>{r.code}</div>
                <span className="report-card-tag">{r.tag}</span>
              </div>
              <div className="report-card-body">
                <h3 className="report-card-title">{r.title}</h3>
                <p className="report-card-desc">{r.desc}</p>
              </div>
            </div>

            <div className="report-card-footer">
              <span className="report-card-action">
                <span>{lang === 'gu' ? 'રિપોર્ટ જુઓ' : 'Open Report'}</span>
                <span className="report-card-arrow">&rarr;</span>
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
