import { B, t } from './i18n';

// Number & Currency formatting (en-IN max 2 decimal places)
export const n = (x) => Number(x || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const cur = (x) => '₹' + Number(x || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const formatAccountingNumber = (x) => Number(x || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const round_half_up = (val, decimals = 2) => Math.round((Number(val) || 0) * Math.pow(10, decimals)) / Math.pow(10, decimals);

// Date & Time formatting
export const dateOnly = (d) => {
  if (!d) return '-';
  try {
    const s = String(d).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, day] = s.split('-');
      return `${day}/${m}/${y.slice(-2)}`;
    }
    let parseable = s;
    if (s.includes('T') && !s.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(s)) {
      parseable = s + 'Z';
    }
    const dateObj = new Date(parseable);
    return isNaN(dateObj.getTime()) ? s : dateObj.toLocaleDateString('en-IN', { dateStyle: 'short' });
  } catch {
    return String(d);
  }
};

export const formatDMY = (d) => {
  if (!d) return '-';
  try {
    const s = String(d).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const [y, m, day] = s.split('-');
      return `${day}-${m}-${y}`;
    }
    let parseable = s;
    if (s.includes('T') && !s.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(s)) {
      parseable = s + 'Z';
    }
    const dateObj = new Date(parseable);
    if (!isNaN(dateObj.getTime())) {
      const dd = String(dateObj.getDate()).padStart(2, '0');
      const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
      const yyyy = dateObj.getFullYear();
      return `${dd}-${mm}-${yyyy}`;
    }
    return s;
  } catch {
    return String(d);
  }
};

export const dt = (d) => {
  if (!d) return '-';
  try {
    const s = String(d).trim();
    let parseable = s;
    if (s.includes('T') && !s.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(s)) {
      parseable = s + 'Z';
    }
    const dateObj = new Date(parseable);
    return isNaN(dateObj.getTime()) ? s : dateObj.toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return String(d);
  }
};

export const now = () => {
  const d = new Date();
  const pad = (num) => String(num).padStart(2, '0');
  const yyyy = d.getFullYear();
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const hh = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
};

export const today = () => {
  const d = new Date();
  const pad = (num) => String(num).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Sanitize string for clean, safe filenames across OSes
export const sanitizeFilename = (name) => {
  return String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '') || 'Report';
};

// Export element to A4 PDF using html2pdf.js (Fallback client-side exporter)
export async function exportHtmlToPdf(element, filename) {
  const html2pdfModule = await import('html2pdf.js');
  const html2pdf = html2pdfModule.default || html2pdfModule;
  const opt = {
    margin: [10, 10, 10, 10], // 10mm margins on all sides
    filename: filename,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      letterRendering: true,
      scrollY: 0,
      windowWidth: 794, // Standard A4 210mm width at 96 DPI to avoid horizontal stretching
    },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    pagebreak: { mode: ['avoid-all', 'css', 'legacy'] },
  };
  return html2pdf().set(opt).from(element).save();
}

export const monthStart = () => {
  const d = new Date();
  const pad = (num) => String(num).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
};

// Generates WhatsApp share text for Weighbridge Computerized Slip
export const generateWhatsAppSlip = (load, lang = 'en') => {
  const partyName = typeof load.party === 'object' ? (load.party?.name || '-') : (load.party || '-');
  const cashVal = Number(load.cash || 0);
  const upiVal = Number(load.online || load.upi || 0);
  const totalPaid = Number(load.paidAmount) || (cashVal + upiVal);
  const remDue = Math.max(0, (Number(load.amount) || 0) - totalPaid);
  return `*${lang === 'gu' ? B.nameGu : B.name}*
${lang === 'gu' ? B.taglineGu : B.tagline}
${B.addr}
Mo: ${B.tel}
--------------------------------
*${t('slip', lang)}*
${t('date', lang)}: ${dt(load.date)}
${t('veh', lang)}: *${load.vehicleNo || '-'}*
${t('party', lang)}: *${partyName}*
${t('sand', lang)}: ${load.sandType || 'Sand'}
${t('pass', lang)}: ${load.royaltyPassNo || '-'}
--------------------------------
${t('full', lang)}: *${n(load.loadedKg)} kg*
${t('empty', lang)}: *${n(load.emptyKg)} kg*
*${t('net', lang)}: ${n(load.netTon)} Ton*
${Number(load.rate || 0) > 0 ? `${t('rate', lang)}: ₹${n(load.rate)}/Ton\n` : ''}*${t('amt', lang)}: ₹${n(load.amount)}*
${cashVal > 0 ? `${lang === 'gu' ? 'રોકડ' : 'Cash Received'}: ₹${n(cashVal)}\n` : ''}${upiVal > 0 ? `${lang === 'gu' ? 'UPI મળેલ' : 'UPI Received'}: ₹${n(upiVal)}${load.upiAccount ? ` (${load.upiAccount})` : ''}\n` : ''}${remDue > 0 ? `${lang === 'gu' ? 'બાકી રકમ' : 'Remaining Due'}: ₹${n(remDue)}\n` : ''}--------------------------------
${lang === 'gu' ? 'કમ્પ્યુટરાઇઝ્ડ વજન પહોંચ સ્લિપ' : 'Computerized Weighbridge Slip'}`;
};
