import React, { useState, useEffect } from 'react';
import { useI18n } from '../i18n';
import { today, monthStart } from '../utils';

export default function DatePresets({
  onSelect,
  onSelectRange,
  fromDate,
  toDate,
  currentPreset = '',
  showAllTime = false,
}) {
  const { lang, t } = useI18n();

  const getRanges = () => {
    const pad = (num) => String(num).padStart(2, '0');
    const now = new Date();
    const todayStr = today();

    const y = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yStr = `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;

    const tmStr = monthStart();

    const lmFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lmLast = new Date(now.getFullYear(), now.getMonth(), 0);
    const lmFromStr = `${lmFirst.getFullYear()}-${pad(lmFirst.getMonth() + 1)}-${pad(lmFirst.getDate())}`;
    const lmToStr = `${lmLast.getFullYear()}-${pad(lmLast.getMonth() + 1)}-${pad(lmLast.getDate())}`;

    return {
      today: { f: todayStr, to: todayStr },
      yesterday: { f: yStr, to: yStr },
      thisMonth: { f: tmStr, to: todayStr },
      lastMonth: { f: lmFromStr, to: lmToStr },
      allTime: { f: '', to: '' },
    };
  };

  const detectPreset = (f, to) => {
    if (f === '' && to === '' && showAllTime) return 'allTime';
    if (!f || !to) return '';
    const ranges = getRanges();
    if (f === ranges.today.f && to === ranges.today.to) return 'today';
    if (f === ranges.yesterday.f && to === ranges.yesterday.to) return 'yesterday';
    if (f === ranges.thisMonth.f && to === ranges.thisMonth.to) return 'thisMonth';
    if (f === ranges.lastMonth.f && to === ranges.lastMonth.to) return 'lastMonth';
    return '';
  };

  const [active, setActive] = useState(() => {
    if (fromDate !== undefined && toDate !== undefined) {
      return detectPreset(fromDate, toDate);
    }
    return currentPreset || '';
  });

  useEffect(() => {
    if (fromDate !== undefined && toDate !== undefined) {
      setActive(detectPreset(fromDate, toDate));
    } else if (currentPreset) {
      setActive(currentPreset);
    }
  }, [fromDate, toDate, currentPreset]);

  const handlePreset = (type) => {
    setActive(type);
    const ranges = getRanges();
    const range = ranges[type] || { f: today(), to: today() };

    if (onSelect) {
      onSelect(range.f, range.to);
    }
    if (onSelectRange) {
      onSelectRange(range.f, range.to);
    }
  };

  const presets = [
    { key: 'today', label: t('today') },
    { key: 'yesterday', label: t('yesterday') },
    { key: 'thisMonth', label: t('thisMonth') },
    { key: 'lastMonth', label: t('lastMonth') },
  ];

  if (showAllTime) {
    presets.push({
      key: 'allTime',
      label: lang === 'gu' ? 'બધો રેકોર્ડ' : 'All Time',
    });
  }

  return (
    <div className="date-presets noprint">
      <span className="preset-label">
        <span>{t('quickDates')}:</span>
      </span>
      <div className="preset-btn-group">
        {presets.map((p) => {
          const isActive = active === p.key;
          return (
            <button
              key={p.key}
              type="button"
              className={`preset-btn ${isActive ? 'preset-btn-active' : ''}`}
              onClick={() => handlePreset(p.key)}
            >
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
