import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';

// Prevent mouse wheel and trackpad gestures from automatically changing number input values
window.addEventListener(
  'wheel',
  (e) => {
    const isNumberInput = (el) => el && el.tagName === 'INPUT' && el.type === 'number';

    // 1. If cursor is over any number input
    if (isNumberInput(e.target)) {
      e.preventDefault();
      e.target.blur();

      // Forward scroll to parent container or window so page scrolls naturally
      let parent = e.target.parentElement;
      let scrollable = window;
      while (parent && parent !== document.body && parent !== document.documentElement) {
        const style = window.getComputedStyle(parent);
        if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
          if (parent.scrollHeight > parent.clientHeight) {
            scrollable = parent;
            break;
          }
        }
        parent = parent.parentElement;
      }

      if (scrollable === window) {
        window.scrollBy({ top: e.deltaY, left: e.deltaX, behavior: 'auto' });
      } else {
        scrollable.scrollBy({ top: e.deltaY, left: e.deltaX, behavior: 'auto' });
      }
      return;
    }

    // 2. If a number input is currently focused while scrolling elsewhere
    const active = document.activeElement;
    if (isNumberInput(active)) {
      active.blur();
    }
  },
  { capture: true, passive: false }
);

// Prevent Up/Down arrow keys from incrementing/decrementing number inputs for strict manual entry
window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'number') {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
    }
  }
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
