/**
 * Live Editable A4 Invoice Sheet Controller
 * Supports 2-click date range calendar, room options dropdown,
 * Qty, Cash & Online subcolumns, real-time GST calculations,
 * and automatic checkout -> invoice date synchronization.
 */

const InvoiceEditor = {
  settings: null,
  currentInvoiceId: null,
  items: [],
  autosaveTimer: null,
  isDirty: false,
  lastSavedPayloadStr: null,
  isSaving: false,
  queuedSave: false,
  manualGrandTotalOverride: null,

  // 2-Click Date Range / Advance Calendar Controller
  datePicker: {
    activeRowIndex: null,
    mode: 'range', // 'range' (checkin/checkout) or 'advance'
    step: 1, // 1 = selecting checkin, 2 = selecting checkout
    tempCheckin: null,
    viewYear: 2026,
    viewMonth: 10, // 0-based: 10 = Nov

    open(rowIndex, triggerEl) {
      this.mode = 'range';
      this.activeRowIndex = rowIndex;
      this.step = 1;
      const it = InvoiceEditor.items[rowIndex];
      const rawIn = (it && it.checkin) ? it.checkin : Utils.getTodayDMY();
      this.tempCheckin = Utils.dmyToISO(rawIn);

      if (this.tempCheckin) {
        const parts = this.tempCheckin.split('-');
        if (parts.length === 3) {
          this.viewYear = parseInt(parts[0], 10);
          this.viewMonth = parseInt(parts[1], 10) - 1;
        }
      }

      this.render();

      const pop = document.getElementById('date-range-popover');
      const rect = triggerEl.getBoundingClientRect();
      const popLeft = Math.max(10, Math.min(window.innerWidth - 270, rect.left + window.scrollX - 40));
      const popTop = rect.bottom + window.scrollY + 6;

      pop.style.left = `${popLeft}px`;
      pop.style.top = `${popTop}px`;
      pop.style.display = 'block';
    },

    openForAdvance(rowIndex, triggerEl) {
      this.mode = 'advance';
      this.activeRowIndex = rowIndex;
      this.step = 1;
      const it = InvoiceEditor.items[rowIndex];
      const rawAdv = (it && it.advance_date) ? it.advance_date : Utils.getTodayDMY();
      const iso = Utils.dmyToISO(rawAdv);

      if (iso) {
        const parts = iso.split('-');
        if (parts.length === 3) {
          this.viewYear = parseInt(parts[0], 10);
          this.viewMonth = parseInt(parts[1], 10) - 1;
        }
      }

      this.render();

      const pop = document.getElementById('date-range-popover');
      const rect = triggerEl.getBoundingClientRect();
      const popLeft = Math.max(10, Math.min(window.innerWidth - 270, rect.left + window.scrollX - 80));
      const popTop = rect.bottom + window.scrollY + 6;

      pop.style.left = `${popLeft}px`;
      pop.style.top = `${popTop}px`;
      pop.style.display = 'block';
    },

    close() {
      const pop = document.getElementById('date-range-popover');
      if (pop) pop.style.display = 'none';
      this.activeRowIndex = null;
      this.step = 1;
      this.mode = 'range';
    },

    prevMonth() {
      this.viewMonth--;
      if (this.viewMonth < 0) {
        this.viewMonth = 11;
        this.viewYear--;
      }
      this.render();
    },

    nextMonth() {
      this.viewMonth++;
      if (this.viewMonth > 11) {
        this.viewMonth = 0;
        this.viewYear++;
      }
      this.render();
    },

    render() {
      const monthNames = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
      ];
      document.getElementById('cal-month-year').textContent = `${monthNames[this.viewMonth]} ${this.viewYear}`;

      const statusEl = document.getElementById('cal-status');
      if (this.mode === 'advance') {
        const it = InvoiceEditor.items[this.activeRowIndex];
        const advDateStr = it && it.advance_date ? it.advance_date : 'None';
        statusEl.textContent = `Select Advance Date (Current: ${advDateStr})`;
      } else if (this.step === 1) {
        statusEl.textContent = "Click 1: Select Check-in Date";
      } else {
        const dmyIn = Utils.isoToDMY(this.tempCheckin);
        statusEl.textContent = `Check-in: ${dmyIn} • Click 2: Select Check-out Date`;
      }

      const grid = document.getElementById('cal-days-grid');
      const dayHeaders = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
        .map(d => `<div class="popover-day-name">${d}</div>`).join('');

      const firstDay = new Date(this.viewYear, this.viewMonth, 1).getDay();
      const daysInMonth = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();

      let daysHtml = dayHeaders;

      // Empty lead cells
      for (let i = 0; i < firstDay; i++) {
        daysHtml += '<div class="popover-day-cell empty"></div>';
      }

      const activeItem = InvoiceEditor.items[this.activeRowIndex];
      const curCheckinISO = (this.step === 2) ? this.tempCheckin : (activeItem ? Utils.dmyToISO(activeItem.checkin) : null);
      const curCheckoutISO = activeItem ? Utils.dmyToISO(activeItem.checkout) : null;
      const curAdvanceISO = (this.mode === 'advance' && activeItem && activeItem.advance_date) ? Utils.dmyToISO(activeItem.advance_date) : null;

      for (let day = 1; day <= daysInMonth; day++) {
        const mStr = String(this.viewMonth + 1).padStart(2, '0');
        const dStr = String(day).padStart(2, '0');
        const iso = `${this.viewYear}-${mStr}-${dStr}`;

        let cls = 'popover-day-cell';
        if (this.mode === 'advance') {
          if (iso === curAdvanceISO) {
            cls += ' selected-in';
          }
        } else {
          if (iso === curCheckinISO) {
            cls += ' selected-in';
          } else if (this.step === 1 && iso === curCheckoutISO) {
            cls += ' selected-out';
          } else if (this.step === 1 && curCheckinISO && curCheckoutISO && iso > curCheckinISO && iso < curCheckoutISO) {
            cls += ' in-range';
          }
        }

        daysHtml += `<div class="${cls}" data-date="${iso}">${day}</div>`;
      }

      grid.innerHTML = daysHtml;
    },

    onDateClick(dateStr) {
      if (this.activeRowIndex === null || !InvoiceEditor.items[this.activeRowIndex]) return;

      if (this.mode === 'advance') {
        const advDMY = Utils.isoToDMY(dateStr);
        const it = InvoiceEditor.items[this.activeRowIndex];
        it.advance_date = advDMY;

        // Update table cell in DOM
        const rowEl = document.querySelector(`tr.data-row[data-index="${this.activeRowIndex}"]`);
        if (rowEl) {
          const dateDisp = rowEl.querySelector('.advance-date-display');
          if (dateDisp) {
            dateDisp.textContent = advDMY;
            dateDisp.title = `Advance paid on ${advDMY}`;
          }
        }

        this.close();
        InvoiceEditor.showToast(`Advance Date: ${advDMY}`);
        InvoiceEditor.scheduleAutosave(250);
        return;
      }

      if (this.step === 1) {
        // First click: sets Check-in
        this.tempCheckin = dateStr;
        this.step = 2;
        this.render();
      } else {
        // Second click: sets Check-out
        let checkinISO = this.tempCheckin;
        let checkoutISO = dateStr;

        if (checkoutISO < checkinISO) {
          // If clicked before checkin, make this the new checkin
          this.tempCheckin = checkoutISO;
          this.render();
          return;
        }

        const checkinDMY = Utils.isoToDMY(checkinISO);
        const checkoutDMY = Utils.isoToDMY(checkoutISO);

        const it = InvoiceEditor.items[this.activeRowIndex];
        it.checkin = checkinDMY;
        it.checkout = checkoutDMY;

        // AUTOMATIC REQUIREMENT: Checkout date logic reflects the invoice date always automatically
        document.getElementById('inp-invoice-date').value = checkoutDMY;

        // Update table cells in DOM
        const rowEl = document.querySelector(`tr.data-row[data-index="${this.activeRowIndex}"]`);
        if (rowEl) {
          const inInp = rowEl.querySelector('.cell-checkin');
          const outInp = rowEl.querySelector('.cell-checkout');
          if (inInp) inInp.value = checkinDMY;
          if (outInp) outInp.value = checkoutDMY;
        }

        this.close();
        InvoiceEditor.showToast(`Dates: ${checkinDMY} to ${checkoutDMY} (Invoice Date updated)`);
        InvoiceEditor.scheduleAutosave(250);
      }
    }
  },

  updateAutosaveStatus(state, label) {
    const el = document.getElementById('autosave-status');
    if (!el) return;

    el.className = `autosave-pill ${state}`;
    let iconHtml = '';
    let title = '';

    if (state === 'saved') {
      iconHtml = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      `;
      title = 'All changes saved to Supabase Cloud';
    } else if (state === 'saving') {
      iconHtml = `
        <svg class="autosave-spinner" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <circle cx="12" cy="12" r="9" stroke-opacity="0.25"></circle>
          <path d="M12 3a9 9 0 0 1 9 9" stroke-linecap="round"></path>
        </svg>
      `;
      title = 'Saving changes to Supabase...';
    } else if (state === 'unsaved') {
      iconHtml = `<span class="autosave-dot"></span>`;
      title = 'Unsaved changes (autosaving shortly...)';
    } else if (state === 'error') {
      iconHtml = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
      `;
      title = 'Save failed. Click to retry saving.';
    }

    el.innerHTML = `
      <span class="autosave-icon">${iconHtml}</span>
      <span class="autosave-text">${Utils.escapeHtml(label || (state === 'saved' ? 'Saved' : state))}</span>
    `;
    el.title = title;
  },

  scheduleAutosave(delay = 1200) {
    this.isDirty = true;
    this.updateAutosaveStatus('unsaved', 'Unsaved...');

    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
    }

    this.autosaveTimer = setTimeout(() => {
      this.saveInvoice({ silent: true });
    }, delay);
  },

  async init() {
    await this.loadSettings();
    this.renderBillToFields();
    await this.resetToNewInvoice();
    this.bindEvents();
    this.bindEditFormatModal();
    this.bindDatePickerEvents();
  },

  async loadSettings() {
    try {
      if (window.AppDB) {
        this.settings = await window.AppDB.getSettings();
      } else {
        const res = await fetch('/api/settings');
        const data = await res.json();
        if (data.success) this.settings = data.data;
      }
      this.renderHotelHeader();
    } catch (e) {
      console.error('Error loading settings:', e);
    }
  },

  renderHotelHeader() {
    if (!this.settings) return;
    document.getElementById('hdr-hotel-name').textContent = this.settings.hotel_name || "NAYAK'S SUJAY";
    document.getElementById('hdr-tagline').textContent = (this.settings.tagline || "EXPERIENCE THE DIVINE COMFORT").toUpperCase();
    document.getElementById('hdr-address').textContent = this.settings.address;
    document.getElementById('hdr-gstin').textContent = `GSTIN ${this.settings.gstin}`;
    document.getElementById('hdr-phone').textContent = this.settings.phone;
    document.getElementById('hdr-email').textContent = this.settings.email;
    document.getElementById('hdr-website').textContent = this.settings.website;
    document.getElementById('inp-place-of-supply').value = this.settings.place_of_supply || 'Karnataka (29)';
    document.getElementById('lbl-cgst-rate').textContent = this.settings.cgst_rate || '2.5';
    document.getElementById('lbl-sgst-rate').textContent = this.settings.sgst_rate || '2.5';
    document.getElementById('inp-notes').value = this.settings.notes_default || 'Thanks for your business.';
    document.getElementById('lbl-signatory-title').textContent = this.settings.signatory_title || 'Authorized Signatory';
  },

  getRoomPresets() {
    if (this.settings && Array.isArray(this.settings.room_presets) && this.settings.room_presets.length > 0) {
      return this.settings.room_presets;
    }
    return [
      'A/C DELUXE ROOM',
      'NON A/C DELUXE ROOM',
      'DOUBLE BEDROOM',
      'FOUR BEDROOM',
      'SUITE ROOM'
    ];
  },

  DEFAULT_BILL_TO_FORMAT: [
    { id: 'name', key: 'customer_name', label: 'Customer / Guest Name', placeholder: 'Customer / Guest Name *', required: true, bold: true, width: '100%', deletable: false },
    { id: 'address', key: 'customer_address', label: 'Address / City, State', placeholder: 'Address / City, State', required: false, bold: false, width: '68%', deletable: true },
    { id: 'pincode', key: 'customer_pincode', label: 'Pincode', placeholder: 'Pincode', required: false, bold: false, width: '30%', deletable: true },
    { id: 'gstin', key: 'customer_gstin', label: 'GSTIN', placeholder: 'Enter GSTIN', prefix: 'GSTIN:', required: false, bold: true, width: '240px', uppercase: true, deletable: true }
  ],

  getBillToFormat() {
    try {
      const saved = localStorage.getItem('nayak_bill_to_format');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.warn('Error reading bill_to_format:', e);
    }
    return JSON.parse(JSON.stringify(this.DEFAULT_BILL_TO_FORMAT));
  },

  saveBillToFormat(formatList) {
    try {
      localStorage.setItem('nayak_bill_to_format', JSON.stringify(formatList));
    } catch (e) {
      console.error('Error saving bill_to_format:', e);
    }
    this.renderBillToFields();
  },

  renderBillToFields(currentValues = null) {
    const root = document.getElementById('bill-to-fields-root');
    if (!root) return;

    // Capture currently entered values if not explicitly provided
    const vals = currentValues || {};
    if (!currentValues) {
      const nameInp = document.getElementById('inp-customer-name');
      if (nameInp) vals.customer_name = nameInp.value;
      const gstinInp = document.getElementById('inp-customer-gstin');
      if (gstinInp) vals.customer_gstin = gstinInp.value;
      const allInps = root.querySelectorAll('input');
      allInps.forEach(inp => {
        if (inp.dataset.key) vals[inp.dataset.key] = inp.value;
        if (inp.id) vals[inp.id] = inp.value;
      });
    }

    const fields = this.getBillToFormat();
    let html = '';

    let i = 0;
    while (i < fields.length) {
      const f = fields[i];
      const nextF = fields[i + 1];

      // Pair adjacent half-row fields (e.g. Address & Pincode)
      if (f.width !== '100%' && f.id !== 'gstin' && nextF && nextF.width !== '100%' && nextF.id !== 'gstin') {
        const val1 = vals[`inp-billto-${f.id}`] !== undefined ? vals[`inp-billto-${f.id}`] : (vals[f.key] || vals[f.id] || '');
        const val2 = vals[`inp-billto-${nextF.id}`] !== undefined ? vals[`inp-billto-${nextF.id}`] : (vals[nextF.key] || vals[nextF.id] || '');
        html += `
          <div style="display: flex; gap: 8px; margin-bottom: 2px;">
            <input type="text" id="inp-billto-${f.id}" class="inline-input ${f.bold ? 'bold' : ''}" style="flex: 3;" placeholder="${Utils.escapeHtml(f.placeholder || f.label)}" value="${Utils.escapeHtml(val1)}" data-key="${f.key || f.id}" />
            <input type="text" id="inp-billto-${nextF.id}" class="inline-input ${nextF.bold ? 'bold' : ''}" style="flex: 1; max-width: 140px;" placeholder="${Utils.escapeHtml(nextF.placeholder || nextF.label)}" value="${Utils.escapeHtml(val2)}" data-key="${nextF.key || nextF.id}" />
          </div>
        `;
        i += 2;
        continue;
      }

      const val = vals[`inp-billto-${f.id}`] !== undefined ? vals[`inp-billto-${f.id}`] : (vals[f.key] || vals[f.id] || '');

      if (f.id === 'name' || f.key === 'customer_name') {
        html += `
          <input type="text" id="inp-customer-name" class="inline-input bold" style="font-size: 13px; margin-bottom: 2px;" placeholder="${Utils.escapeHtml(f.placeholder || f.label)}" value="${Utils.escapeHtml(val)}" data-key="customer_name" />
        `;
      } else if (f.id === 'gstin' || f.key === 'customer_gstin') {
        html += `
          <div class="bill-to-gstin-row" style="display: flex; align-items: center; gap: 6px; margin-top: 2px;">
            <span style="font-weight: 700; color: #111;">${Utils.escapeHtml(f.prefix || 'GSTIN:')}</span>
            <input type="text" id="inp-customer-gstin" class="inline-input bold" style="width: ${f.width || '240px'}; text-transform: uppercase;" placeholder="${Utils.escapeHtml(f.placeholder || 'Enter GSTIN')}" value="${Utils.escapeHtml(val)}" data-key="customer_gstin" />
          </div>
        `;
      } else {
        html += `
          <div class="bill-to-custom-row" style="display: flex; align-items: center; gap: 6px; margin-bottom: 2px;">
            ${f.label ? `<span style="font-size: 11px; font-weight: 600; color: #444; white-space: nowrap;">${Utils.escapeHtml(f.label)}:</span>` : ''}
            <input type="text" id="inp-billto-${f.id}" class="inline-input ${f.bold ? 'bold' : ''}" style="flex: 1; ${f.uppercase ? 'text-transform: uppercase;' : ''}" placeholder="${Utils.escapeHtml(f.placeholder || f.label)}" value="${Utils.escapeHtml(val)}" data-key="${f.key || f.id}" />
          </div>
        `;
      }
      i++;
    }

    root.innerHTML = html;
  },

  async resetToNewInvoice() {
    this.currentInvoiceId = null;
    this.manualGrandTotalOverride = null;
    this.isDirty = false;
    this.lastSavedPayloadStr = null;
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }
    this.updateAutosaveStatus('saved', 'Ready');

    const deleteBtn = document.getElementById('btn-delete-bill');
    if (deleteBtn) deleteBtn.style.display = 'none';

    const today = Utils.getTodayDMY();

    try {
      if (window.AppDB) {
        const nextInfo = await window.AppDB.getNextInvoiceNumber();
        if (nextInfo && nextInfo.invoice_number) {
          document.getElementById('inp-invoice-number').value = nextInfo.invoice_number;
        }
      } else {
        const res = await fetch('/api/invoices/next-number');
        const data = await res.json();
        if (data.success) {
          document.getElementById('inp-invoice-number').value = data.invoice_number;
        }
      }
    } catch (e) {
      console.error('Error getting next invoice number:', e);
      this.updateAutosaveStatus('error', 'DB Offline');
    }

    // Invoice Date matches Checkout Date in DD-MM-YYYY
    document.getElementById('inp-invoice-date').value = today;
    document.getElementById('inp-terms').value = (this.settings && this.settings.terms_default) || 'Due on Receipt';

    // Reset Bill To fields cleanly
    this.renderBillToFields({});

    const presets = this.getRoomPresets();

    // Default 1st row with Cash 2350, Online 0, Advance 0, Qty 1
    this.items = [{
      description: presets[0] || 'A/C DELUXE ROOM',
      checkin: today,
      checkout: today,
      qty: 1,
      cash: 2350.00,
      online: 0.00,
      advance: 0.00,
      advance_date: '',
      amount: 2350.00
    }];

    this.renderTableRows();
    this.recalculate();
    const nameInp = document.getElementById('inp-customer-name');
    if (nameInp) nameInp.focus();
  },

  renderTableRows() {
    const tbody = document.getElementById('excel-table-body');
    const presets = this.getRoomPresets();

    tbody.innerHTML = this.items.map((it, idx) => {
      const rowTotal = Math.round(((parseFloat(it.cash) || 0) + (parseFloat(it.online) || 0) + (parseFloat(it.advance) || 0)) * (parseInt(it.qty) || 1) * 100) / 100;
      return `
        <tr class="data-row" data-index="${idx}">
          <td style="text-align: center; color: #555; width: 32px; padding: 4px 1px; font-weight: 500;">
            <div class="slno-wrapper" style="display: flex; align-items: center; justify-content: center; gap: 2px;">
              <span class="row-index-num" style="font-size: 11px;">${idx + 1}</span>
              ${this.items.length > 1 ? `
                <button type="button" class="row-delete-btn" data-index="${idx}" title="Delete this room" aria-label="Delete room ${idx + 1}">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    <line x1="10" y1="11" x2="10" y2="17"></line>
                    <line x1="14" y1="11" x2="14" y2="17"></line>
                  </svg>
                </button>
              ` : ''}
            </div>
          </td>
          
          <!-- Room Description Combobox with quick dropdown showing all presets (175px) -->
          <td style="width: 175px; padding: 4px;">
            <div class="room-desc-wrapper">
              <input type="text" class="inline-input cell-desc bold" data-index="${idx}" value="${Utils.escapeHtml(it.description)}" placeholder="Select or enter room..." autocomplete="off" />
              <button type="button" class="btn-room-dropdown" data-index="${idx}" title="Click to view all room presets">▼</button>
              <div class="room-options-menu" id="room-menu-${idx}">
                ${presets.map(p => `
                  <div class="room-option-item" data-index="${idx}" data-val="${Utils.escapeHtml(p)}">${Utils.escapeHtml(p)}</div>
                `).join('')}
              </div>
            </div>
          </td>

          <!-- Check-in (75px, zero clipping) -->
          <td style="width: 75px; padding: 4px 1px;">
            <input type="text" class="inline-input cell-checkin" data-index="${idx}" value="${it.checkin}" style="text-align: center; cursor: pointer; font-size: 10px; padding: 2px 0; width: 100%; box-sizing: border-box;" title="Click to select Check-in & Check-out dates on calendar" readonly />
          </td>

          <!-- Check-out (75px, zero clipping, auto-updates invoice date) -->
          <td style="width: 75px; padding: 4px 1px;">
            <input type="text" class="inline-input cell-checkout" data-index="${idx}" value="${it.checkout}" style="text-align: center; cursor: pointer; font-size: 10px; padding: 2px 0; width: 100%; box-sizing: border-box;" title="Click to select Check-in & Check-out dates on calendar" readonly />
          </td>

          <!-- Qty (32px) -->
          <td style="width: 32px; text-align: center; padding: 4px 1px;">
            <input type="number" min="1" class="inline-input cell-qty" data-index="${idx}" value="${it.qty || 1}" style="text-align: center; padding: 2px 0; width: 100%;" />
          </td>

          <!-- Cash (64px, right-aligned, spinners removed) -->
          <td style="width: 64px; text-align: right; padding: 4px 2px;">
            <input type="number" step="0.01" min="0" class="inline-input cell-cash bold" data-index="${idx}" value="${it.cash !== undefined ? it.cash : 0}" style="text-align: right; font-size: 11.5px; padding: 2px 2px; width: 100%;" placeholder="0" />
          </td>

          <!-- Online (64px, right-aligned, spinners removed) -->
          <td style="width: 64px; text-align: right; padding: 4px 2px;">
            <input type="number" step="0.01" min="0" class="inline-input cell-online bold" data-index="${idx}" value="${it.online !== undefined ? it.online : 0}" style="text-align: right; font-size: 11.5px; padding: 2px 2px; width: 100%;" placeholder="0" />
          </td>

          <!-- Advance (93px, date on top, yellow calendar button + input) -->
          <td style="width: 93px; padding: 2px 3px; vertical-align: middle; box-sizing: border-box;">
            <div class="advance-cell-container" style="display: flex; flex-direction: column; width: 100%;">
              <div class="advance-date-display" data-index="${idx}" title="${it.advance_date ? 'Advance paid on ' + it.advance_date : ''}">${it.advance_date || ''}</div>
              <div style="display: flex; align-items: center; gap: 3px; width: 100%;">
                <button type="button" class="btn-advance-calendar" data-index="${idx}" title="Select Advance payment date">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
                    <line x1="16" y1="2" x2="16" y2="6"></line>
                    <line x1="8" y1="2" x2="8" y2="6"></line>
                    <line x1="3" y1="10" x2="21" y2="10"></line>
                  </svg>
                </button>
                <input type="number" step="0.01" min="0" class="inline-input cell-advance bold" data-index="${idx}" value="${it.advance !== undefined ? it.advance : 0}" style="flex: 1; min-width: 0; text-align: right; font-size: 11.5px; padding: 2px 2px; width: 100%;" placeholder="0" />
              </div>
            </div>
          </td>

          <!-- Row Total (110px, editable and automatic) -->
          <td class="cell-row-total" style="width: 110px; text-align: right; font-weight: 700; color: #111; padding: 3px 6px 3px 2px; white-space: nowrap; font-size: 11.5px; box-sizing: border-box; overflow: hidden; border-right: none !important;">
            <div style="display: flex; align-items: center; justify-content: flex-end; gap: 2px; width: 100%;">
              <span style="font-size: 11px; color: #444;">₹</span>
              <input type="number" step="0.01" min="0" class="inline-input cell-row-total-inp bold" data-index="${idx}" value="${rowTotal}" style="width: 80px; text-align: right; font-size: 11.5px; padding: 2px 2px;" placeholder="0" title="Calculates automatically from Cash + Online + Advance. You can also edit directly." />
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  updateRowTotalCell(idx) {
    const it = this.items[idx];
    if (!it) return;
    const rowTotal = Math.round(((parseFloat(it.cash) || 0) + (parseFloat(it.online) || 0) + (parseFloat(it.advance) || 0)) * (parseInt(it.qty) || 1) * 100) / 100;
    it.amount = rowTotal;
    const rowEl = document.querySelector(`tr.data-row[data-index="${idx}"]`);
    if (rowEl) {
      const totalInp = rowEl.querySelector('.cell-row-total-inp');
      if (totalInp && document.activeElement !== totalInp) {
        totalInp.value = rowTotal;
      }
    }
  },

  addRow() {
    const lastRow = this.items[this.items.length - 1];
    const checkin = lastRow ? lastRow.checkin : Utils.getTodayDMY();
    const checkout = lastRow ? lastRow.checkout : Utils.getTodayDMY();
    const presets = this.getRoomPresets();
    const defaultDesc = presets[0] || 'A/C DELUXE ROOM';

    // Checkout date always reflects invoice date
    document.getElementById('inp-invoice-date').value = checkout;
    this.manualGrandTotalOverride = null;

    this.items.push({
      description: defaultDesc,
      checkin: checkin,
      checkout: checkout,
      qty: 1,
      cash: 2350.00,
      online: 0.00,
      advance: 0.00,
      advance_date: '',
      amount: 2350.00
    });

    this.renderTableRows();
    this.recalculate();
    this.scheduleAutosave(250);

    const inputs = document.querySelectorAll('.cell-desc');
    if (inputs.length > 0) {
      inputs[inputs.length - 1].focus();
      inputs[inputs.length - 1].select();
    }
  },

  deleteRow(index) {
    if (this.items.length <= 1) return;
    if (this.datePicker && this.datePicker.close) {
      this.datePicker.close();
    }
    this.manualGrandTotalOverride = null;
    this.items.splice(index, 1);

    // Update invoice date to reflect last row checkout date if present
    if (this.items.length > 0) {
      const lastRow = this.items[this.items.length - 1];
      if (lastRow && lastRow.checkout) {
        const invDateEl = document.getElementById('inp-invoice-date');
        if (invDateEl) invDateEl.value = lastRow.checkout;
      }
    }

    this.renderTableRows();
    this.recalculate();
    this.scheduleAutosave(250);
    this.showToast('Room removed');
  },

  recalculate() {
    let subtotal = 0;
    let totalCash = 0;
    let totalOnline = 0;
    let totalAdvance = 0;

    this.items.forEach((it, idx) => {
      const q = parseInt(it.qty, 10) || 1;
      const c = parseFloat(it.cash) || 0;
      const o = parseFloat(it.online) || 0;
      const a = parseFloat(it.advance) || 0;
      const rowAmt = Math.round((c + o + a) * q * 100) / 100;
      it.amount = rowAmt;

      totalCash += (c * q);
      totalOnline += (o * q);
      totalAdvance += (a * q);
      subtotal += rowAmt;

      const rowEl = document.querySelector(`tr.data-row[data-index="${idx}"]`);
      if (rowEl) {
        const totalInp = rowEl.querySelector('.cell-row-total-inp');
        if (totalInp && document.activeElement !== totalInp) {
          totalInp.value = rowAmt;
        }
      }
    });

    subtotal = Math.round(subtotal * 100) / 100;
    totalCash = Math.round(totalCash * 100) / 100;
    totalOnline = Math.round(totalOnline * 100) / 100;
    totalAdvance = Math.round(totalAdvance * 100) / 100;

    const cgstRate = parseFloat(this.settings ? this.settings.cgst_rate : 2.5) || 2.5;
    const sgstRate = parseFloat(this.settings ? this.settings.sgst_rate : 2.5) || 2.5;

    const cgstAmt = Math.round(subtotal * (cgstRate / 100.0) * 100) / 100;
    const sgstAmt = Math.round(subtotal * (sgstRate / 100.0) * 100) / 100;
    const autoGrandTotal = Math.round((subtotal + cgstAmt + sgstAmt) * 100) / 100;

    const grandTotal = (this.manualGrandTotalOverride !== null && this.manualGrandTotalOverride !== undefined && this.manualGrandTotalOverride > 0)
      ? this.manualGrandTotalOverride
      : autoGrandTotal;

    document.getElementById('val-subtotal').textContent = Utils.formatCurrency(subtotal);
    document.getElementById('val-cgst').textContent = Utils.formatCurrency(cgstAmt);
    document.getElementById('val-sgst').textContent = Utils.formatCurrency(sgstAmt);
    
    const totalInp = document.getElementById('inp-grand-total');
    if (totalInp && document.activeElement !== totalInp) {
      totalInp.value = Utils.formatCurrency(grandTotal);
    }

    document.getElementById('val-words').textContent = Utils.numberToWords(grandTotal);
    
    let summaryText = `Cash Total: ₹ ${Utils.formatCurrency(totalCash)}  |  Online Total: ₹ ${Utils.formatCurrency(totalOnline)}`;
    if (totalAdvance > 0) {
      summaryText += `  |  Advance Total: ₹ ${Utils.formatCurrency(totalAdvance)}`;
    }
    document.getElementById('val-cash-online-summary').textContent = summaryText;

    this.currentTotals = { subtotal, totalCash, totalOnline, totalAdvance, cgstRate, cgstAmt, sgstRate, sgstAmt, grandTotal };

    // Live-sync active receipt card in sidebar to immediately reflect recalculated total
    if (this.currentInvoiceId) {
      const activeCard = document.querySelector(`.receipt-card[data-id="${this.currentInvoiceId}"]`) || document.querySelector('.receipt-card.active');
      if (activeCard) {
        const amtSpan = activeCard.querySelector('.receipt-card-header span:last-child');
        if (amtSpan) {
          amtSpan.textContent = `₹ ${Utils.formatCurrency(grandTotal)}`;
        }
      }
    }
  },

  bindEvents() {
    // Action bar buttons
    document.getElementById('btn-new-bill').addEventListener('click', () => {
      this.resetToNewInvoice();
      this.showToast('New bill created');
    });

    document.getElementById('btn-save-bill').addEventListener('click', () => {
      this.saveInvoice();
    });

    document.getElementById('btn-download-pdf').addEventListener('click', () => {
      this.downloadPdf();
    });

    document.getElementById('btn-print').addEventListener('click', () => {
      this.printInvoice();
    });

    // Delete current bill button
    document.getElementById('btn-delete-bill').addEventListener('click', () => {
      if (this.currentInvoiceId && window.SidebarArchive) {
        window.SidebarArchive.deleteBill(
          this.currentInvoiceId,
          document.getElementById('inp-invoice-number').value
        );
      }
    });

    // Add row button
    document.getElementById('btn-add-row').addEventListener('click', () => {
      this.addRow();
    });

    // Table delegated input events
    const tbody = document.getElementById('excel-table-body');

    tbody.addEventListener('input', (e) => {
      const idx = parseInt(e.target.dataset.index, 10);
      if (isNaN(idx) || !this.items[idx]) return;

      if (e.target.classList.contains('cell-desc')) {
        this.items[idx].description = e.target.value;
      } else if (e.target.classList.contains('cell-checkin')) {
        this.items[idx].checkin = e.target.value;
      } else if (e.target.classList.contains('cell-checkout')) {
        this.items[idx].checkout = e.target.value;
        // Automatic reflection: Checkout date updates invoice date
        document.getElementById('inp-invoice-date').value = e.target.value;
      } else if (e.target.classList.contains('cell-qty')) {
        this.items[idx].qty = parseInt(e.target.value, 10) || 1;
        this.manualGrandTotalOverride = null;
        this.updateRowTotalCell(idx);
        this.recalculate();
      } else if (e.target.classList.contains('cell-cash')) {
        this.items[idx].cash = parseFloat(e.target.value) || 0;
        this.manualGrandTotalOverride = null;
        this.updateRowTotalCell(idx);
        this.recalculate();
      } else if (e.target.classList.contains('cell-online')) {
        this.items[idx].online = parseFloat(e.target.value) || 0;
        this.manualGrandTotalOverride = null;
        this.updateRowTotalCell(idx);
        this.recalculate();
      } else if (e.target.classList.contains('cell-advance')) {
        this.items[idx].advance = parseFloat(e.target.value) || 0;
        this.manualGrandTotalOverride = null;
        this.updateRowTotalCell(idx);
        this.recalculate();
      } else if (e.target.classList.contains('cell-row-total-inp')) {
        const newRowTotal = parseFloat(e.target.value) || 0;
        const q = parseInt(this.items[idx].qty, 10) || 1;
        const c = parseFloat(this.items[idx].cash) || 0;
        const a = parseFloat(this.items[idx].advance) || 0;
        // Adjust online payment so cash + online + advance equals total / qty
        const newOnline = Math.max(0, Math.round(((newRowTotal / q) - c - a) * 100) / 100);
        this.items[idx].online = newOnline;
        const rowEl = document.querySelector(`tr.data-row[data-index="${idx}"]`);
        if (rowEl) {
          const onlineInp = rowEl.querySelector('.cell-online');
          if (onlineInp) onlineInp.value = newOnline;
        }
        this.items[idx].amount = newRowTotal;
        this.manualGrandTotalOverride = null;
        this.recalculate();
      }
    });

    // Table delegated click events (Dropdown menu, Calendar opener, Advance calendar, Delete button)
    tbody.addEventListener('click', (e) => {
      // 0. Advance calendar button
      const advBtn = e.target.closest('.btn-advance-calendar');
      if (advBtn) {
        const idx = parseInt(advBtn.dataset.index, 10);
        this.datePicker.openForAdvance(idx, advBtn);
        e.stopPropagation();
        return;
      }
      // 1. Room Preset dropdown button
      const dropBtn = e.target.closest('.btn-room-dropdown');
      if (dropBtn) {
        const idx = parseInt(dropBtn.dataset.index, 10);
        const menu = document.getElementById(`room-menu-${idx}`);
        // Close other menus first
        document.querySelectorAll('.room-options-menu').forEach(m => {
          if (m !== menu) m.classList.remove('open');
        });
        if (menu) menu.classList.toggle('open');
        e.stopPropagation();
        return;
      }

      // 2. Room Preset item selection
      const itemEl = e.target.closest('.room-option-item');
      if (itemEl) {
        const idx = parseInt(itemEl.dataset.index, 10);
        const val = itemEl.dataset.val;
        if (this.items[idx]) {
          this.items[idx].description = val;
          const rowEl = document.querySelector(`tr.data-row[data-index="${idx}"]`);
          if (rowEl) {
            const descInp = rowEl.querySelector('.cell-desc');
            if (descInp) descInp.value = val;
          }
        }
        itemEl.closest('.room-options-menu').classList.remove('open');
        this.scheduleAutosave(250);
        e.stopPropagation();
        return;
      }

      // 3. Date picker trigger on Check-in or Check-out cells
      if (e.target.classList.contains('cell-checkin') || e.target.classList.contains('cell-checkout')) {
        const idx = parseInt(e.target.dataset.index, 10);
        this.datePicker.open(idx, e.target);
        e.stopPropagation();
        return;
      }

      // 4. Delete row button
      const delBtn = e.target.closest('.row-delete-btn');
      if (delBtn) {
        const idx = parseInt(delBtn.dataset.index, 10);
        this.deleteRow(idx);
        e.stopPropagation();
        return;
      }
    });

    // Keydown navigation: Auto add row on Enter / Tab in last online cell
    tbody.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
        if (e.target.classList.contains('cell-online')) {
          const idx = parseInt(e.target.dataset.index, 10);
          if (idx === this.items.length - 1) {
            e.preventDefault();
            this.addRow();
          }
        }
      }
    });

    // Global click listener to close popovers and dropdowns
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.room-desc-wrapper')) {
        document.querySelectorAll('.room-options-menu').forEach(m => m.classList.remove('open'));
      }
      if (!e.target.closest('#date-range-popover') &&
          !e.target.classList.contains('cell-checkin') &&
          !e.target.classList.contains('cell-checkout') &&
          !e.target.closest('.btn-advance-calendar')) {
        this.datePicker.close();
      }
    });

    // Hotkeys: Ctrl+S (Save), Ctrl+P (Print), Ctrl+N (New)
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this.saveInvoice();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        this.printInvoice();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        this.resetToNewInvoice();
      }
    });

    // Sheet-level input tracking for smart debounced autosave
    const sheet = document.getElementById('invoice-sheet');
    if (sheet) {
      sheet.addEventListener('input', () => {
        this.scheduleAutosave(1200);
      });
      sheet.addEventListener('change', () => {
        this.scheduleAutosave(300);
      });
    }

    // Allow user to manually change total amount if needed
    const totalInp = document.getElementById('inp-grand-total');
    if (totalInp) {
      totalInp.addEventListener('focus', () => {
        const cur = (this.currentTotals && this.currentTotals.grandTotal !== undefined) ? this.currentTotals.grandTotal : 0;
        totalInp.value = cur;
        totalInp.select();
      });

      totalInp.addEventListener('input', (e) => {
        const raw = e.target.value.replace(/,/g, '').trim();
        const num = parseFloat(raw);
        if (!isNaN(num)) {
          this.manualGrandTotalOverride = Math.round(num * 100) / 100;
          if (this.currentTotals) {
            this.currentTotals.grandTotal = this.manualGrandTotalOverride;
          }
          document.getElementById('val-words').textContent = Utils.numberToWords(this.manualGrandTotalOverride);
          if (this.currentInvoiceId) {
            const activeCard = document.querySelector(`.receipt-card[data-id="${this.currentInvoiceId}"]`) || document.querySelector('.receipt-card.active');
            if (activeCard) {
              const amtSpan = activeCard.querySelector('.receipt-card-header span:last-child');
              if (amtSpan) {
                amtSpan.textContent = `₹ ${Utils.formatCurrency(this.manualGrandTotalOverride)}`;
              }
            }
          }
          this.scheduleAutosave(350);
        }
      });

      totalInp.addEventListener('blur', () => {
        if (totalInp.value.trim() === '') {
          this.manualGrandTotalOverride = null;
          this.recalculate();
        } else {
          const cur = (this.currentTotals && this.currentTotals.grandTotal !== undefined) ? this.currentTotals.grandTotal : 0;
          totalInp.value = Utils.formatCurrency(cur);
        }
      });
    }

    // Manual click on autosave badge to save / retry immediately
    const statusPill = document.getElementById('autosave-status');
    if (statusPill) {
      statusPill.addEventListener('click', () => {
        this.saveInvoice({ silent: false, force: true });
      });
    }

    // Unsaved changes warning on tab close
    window.addEventListener('beforeunload', (e) => {
      if (this.isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  },

  bindDatePickerEvents() {
    document.getElementById('cal-prev-month').addEventListener('click', (e) => {
      e.stopPropagation();
      this.datePicker.prevMonth();
    });

    document.getElementById('cal-next-month').addEventListener('click', (e) => {
      e.stopPropagation();
      this.datePicker.nextMonth();
    });

    document.getElementById('cal-cancel-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.datePicker.close();
    });

    document.getElementById('cal-days-grid').addEventListener('click', (e) => {
      const cell = e.target.closest('.popover-day-cell');
      if (cell && cell.dataset.date) {
        e.stopPropagation();
        this.datePicker.onDateClick(cell.dataset.date);
      }
    });
  },

  renderBillToEditorList(fields) {
    const listEl = document.getElementById('fmt-billto-fields-list');
    if (!listEl) return;

    listEl.innerHTML = fields.map((f, idx) => `
      <div class="fmt-billto-item" data-id="${f.id}" data-idx="${idx}" style="display: flex; align-items: center; gap: 8px; background: #F9FAFB; padding: 6px 8px; border: 1px solid #E5E7EB; border-radius: 4px;">
        <span style="font-size: 11px; font-weight: 700; color: #555; width: 65px;">${f.deletable === false ? 'Primary *' : 'Field'}</span>
        <input type="text" class="form-control fmt-field-label" value="${Utils.escapeHtml(f.label || '')}" placeholder="Label (e.g. Phone)" style="flex: 1; font-size: 11px; padding: 4px 6px; height: 26px;" />
        <input type="text" class="form-control fmt-field-placeholder" value="${Utils.escapeHtml(f.placeholder || '')}" placeholder="Placeholder text" style="flex: 1; font-size: 11px; padding: 4px 6px; height: 26px;" />
        <select class="form-control fmt-field-width" style="width: 95px; font-size: 11px; padding: 2px 4px; height: 26px;">
          <option value="100%" ${f.width === '100%' ? 'selected' : ''}>Full Row</option>
          <option value="50%" ${f.width !== '100%' ? 'selected' : ''}>Half Row</option>
        </select>
        ${f.deletable !== false ? `
          <button type="button" class="btn-del-billto-field" data-id="${f.id}" style="color: #AA0000; border: none; background: transparent; padding: 0 6px; font-size: 18px; cursor: pointer; line-height: 1;" title="Delete this field from invoice">&times;</button>
        ` : '<span style="width: 22px;"></span>'}
      </div>
    `).join('');
  },

  bindEditFormatModal() {
    const modal = document.getElementById('modal-edit-format');
    let currentFields = [];

    document.getElementById('btn-open-edit-format').addEventListener('click', () => {
      const s = this.settings || {};
      document.getElementById('fmt-hotel-name').value = s.hotel_name || '';
      document.getElementById('fmt-address').value = s.address || '';
      document.getElementById('fmt-gstin').value = s.gstin || '';
      document.getElementById('fmt-phone').value = s.phone || '';
      document.getElementById('fmt-email').value = s.email || '';
      document.getElementById('fmt-website').value = s.website || '';
      document.getElementById('fmt-cgst-rate').value = s.cgst_rate || 2.5;
      document.getElementById('fmt-sgst-rate').value = s.sgst_rate || 2.5;
      document.getElementById('fmt-prefix').value = s.invoice_prefix || 'INV-';
      document.getElementById('fmt-presets').value = (s.room_presets || []).join('\n');
      document.getElementById('fmt-terms').value = s.terms_default || 'Due on Receipt';
      document.getElementById('fmt-signatory').value = s.signatory_title || 'Authorized Signatory';
      document.getElementById('fmt-notes').value = s.notes_default || 'Thanks for your business.';

      currentFields = this.getBillToFormat();
      this.renderBillToEditorList(currentFields);

      modal.classList.add('open');
    });

    const closeModal = () => modal.classList.remove('open');
    document.getElementById('btn-close-edit-format').addEventListener('click', closeModal);
    document.getElementById('btn-cancel-edit-format').addEventListener('click', closeModal);

    // Bill To: Add Field button
    const btnAddField = document.getElementById('btn-add-billto-field');
    if (btnAddField) {
      btnAddField.addEventListener('click', () => {
        const fieldName = prompt('Enter label for new field (e.g. Phone Number, Aadhaar / ID, Vehicle No):', 'Phone Number');
        if (!fieldName || !fieldName.trim()) return;
        const cleanName = fieldName.trim();
        const newId = 'custom_' + Date.now();
        currentFields.push({
          id: newId,
          key: newId,
          label: cleanName,
          placeholder: `Enter ${cleanName}`,
          required: false,
          bold: false,
          width: '100%',
          deletable: true
        });
        this.renderBillToEditorList(currentFields);
      });
    }

    // Bill To: Reset Default button
    const btnResetFmt = document.getElementById('btn-reset-billto-format');
    if (btnResetFmt) {
      btnResetFmt.addEventListener('click', () => {
        if (confirm('Reset "Bill To" fields back to default (Guest Name, Address, Pincode, GSTIN)?')) {
          currentFields = JSON.parse(JSON.stringify(this.DEFAULT_BILL_TO_FORMAT));
          this.renderBillToEditorList(currentFields);
        }
      });
    }

    // Bill To: Delete Field button
    const listEl = document.getElementById('fmt-billto-fields-list');
    if (listEl) {
      listEl.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.btn-del-billto-field');
        if (delBtn) {
          const fid = delBtn.dataset.id;
          currentFields = currentFields.filter(f => f.id !== fid);
          this.renderBillToEditorList(currentFields);
        }
      });
    }

    document.getElementById('btn-save-edit-format').addEventListener('click', async () => {
      // 1. Gather configured Bill To fields
      const updatedFields = [];
      const itemEls = document.querySelectorAll('.fmt-billto-item');
      itemEls.forEach(row => {
        const id = row.dataset.id;
        const label = row.querySelector('.fmt-field-label').value.trim();
        const placeholder = row.querySelector('.fmt-field-placeholder').value.trim();
        const width = row.querySelector('.fmt-field-width').value;
        const existing = currentFields.find(x => x.id === id) || {};

        updatedFields.push({
          id: id,
          key: existing.key || id,
          label: label || 'Field',
          placeholder: placeholder || label,
          required: existing.required || false,
          bold: existing.bold || false,
          prefix: existing.prefix,
          uppercase: existing.uppercase || false,
          width: width,
          deletable: existing.deletable !== false
        });
      });

      this.saveBillToFormat(updatedFields);

      // 2. Gather hotel profile & presets
      const presets = document.getElementById('fmt-presets').value
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);

      const payload = {
        hotel_name: document.getElementById('fmt-hotel-name').value.trim(),
        address: document.getElementById('fmt-address').value.trim(),
        gstin: document.getElementById('fmt-gstin').value.trim(),
        phone: document.getElementById('fmt-phone').value.trim(),
        email: document.getElementById('fmt-email').value.trim(),
        website: document.getElementById('fmt-website').value.trim(),
        cgst_rate: parseFloat(document.getElementById('fmt-cgst-rate').value) || 2.5,
        sgst_rate: parseFloat(document.getElementById('fmt-sgst-rate').value) || 2.5,
        invoice_prefix: document.getElementById('fmt-prefix').value.trim(),
        room_presets: presets,
        terms_default: document.getElementById('fmt-terms').value.trim(),
        signatory_title: document.getElementById('fmt-signatory').value.trim(),
        notes_default: document.getElementById('fmt-notes').value.trim()
      };

      try {
        if (window.AppDB) {
          this.settings = await window.AppDB.updateSettings(payload);
        } else {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (data.success) this.settings = data.data;
        }
        this.renderHotelHeader();
        this.renderTableRows();
        this.recalculate();
        closeModal();
        this.showToast('Format & section settings updated!');
      } catch (e) {
        console.error(e);
        alert('Failed to save format settings');
      }
    });
  },

  async getPayload() {
    const fields = this.getBillToFormat();
    let customerName = 'Valued Guest';
    let customerGstin = '';
    let customerAddress = '';
    let customerPincode = '';
    const customFields = {};

    fields.forEach(f => {
      if (f.id === 'name' || f.key === 'customer_name') {
        const el = document.getElementById('inp-customer-name');
        if (el) customerName = el.value.trim() || 'Valued Guest';
      } else if (f.id === 'gstin' || f.key === 'customer_gstin') {
        const el = document.getElementById('inp-customer-gstin');
        if (el) customerGstin = el.value.trim();
      } else if (f.id === 'address' || f.key === 'customer_address') {
        const el = document.getElementById(`inp-billto-${f.id}`);
        if (el) customerAddress = el.value.trim();
      } else if (f.id === 'pincode' || f.key === 'customer_pincode') {
        const el = document.getElementById(`inp-billto-${f.id}`);
        if (el) customerPincode = el.value.trim();
      } else {
        const el = document.getElementById(`inp-billto-${f.id}`);
        if (el) customFields[f.label || f.id] = el.value.trim();
      }
    });

    // Clean lightweight address packaging for Supabase
    let packagedAddress = customerAddress;
    if (Object.keys(customFields).length > 0 || customerPincode) {
      packagedAddress = JSON.stringify({
        address: customerAddress,
        pincode: customerPincode,
        custom: customFields
      });
    }

    const currentGrandTotal = (this.manualGrandTotalOverride !== null && this.manualGrandTotalOverride !== undefined && this.manualGrandTotalOverride > 0)
      ? this.manualGrandTotalOverride
      : (this.currentTotals ? this.currentTotals.grandTotal : 0);

    return {
      invoice_number: document.getElementById('inp-invoice-number').value.trim(),
      invoice_date: document.getElementById('inp-invoice-date').value,
      place_of_supply: document.getElementById('inp-place-of-supply').value.trim(),
      customer_name: customerName,
      customer_address: packagedAddress,
      customer_pincode: customerPincode,
      customer_gstin: customerGstin,
      cgst_rate: this.settings ? this.settings.cgst_rate : 2.5,
      sgst_rate: this.settings ? this.settings.sgst_rate : 2.5,
      notes: document.getElementById('inp-notes').value.trim(),
      grand_total: currentGrandTotal,
      items: this.items
    };
  },

  async saveInvoice(options = {}) {
    if (this.autosaveTimer) {
      clearTimeout(this.autosaveTimer);
      this.autosaveTimer = null;
    }

    if (this.isSaving) {
      this.queuedSave = true;
      return null;
    }

    const payload = await this.getPayload();
    const payloadStr = JSON.stringify(payload);

    // If nothing changed since last save and invoice already exists, skip redundant network call
    if (this.currentInvoiceId && this.lastSavedPayloadStr === payloadStr && !options.force) {
      this.isDirty = false;
      this.updateAutosaveStatus('saved', 'Saved');
      return { id: this.currentInvoiceId, invoice_number: payload.invoice_number };
    }

    this.isSaving = true;
    this.updateAutosaveStatus('saving', 'Saving...');

    try {
      if (window.AppDB) {
        const saved = await window.AppDB.saveInvoice(payload, this.currentInvoiceId);
        if (saved) {
          this.currentInvoiceId = saved.id;
          this.lastSavedPayloadStr = payloadStr;
          this.isDirty = false;

          const deleteBtn = document.getElementById('btn-delete-bill');
          if (deleteBtn) deleteBtn.style.display = 'inline-flex';
          document.getElementById('inp-invoice-number').value = saved.invoice_number;

          this.updateAutosaveStatus('saved', 'Saved');

          if (!options.silent) {
            this.showToast(`Bill #${saved.invoice_number} saved to Supabase!`);
          }

          if (window.SidebarArchive) {
            window.SidebarArchive.loadRecentReceipts();
            window.SidebarArchive.loadArchiveTree();
          }
          return saved;
        }
      } else {
        let res;
        if (this.currentInvoiceId) {
          res = await fetch(`/api/invoices/${this.currentInvoiceId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
        } else {
          res = await fetch('/api/invoices', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
        }
        const data = await res.json();
        if (data.success && data.data) {
          this.currentInvoiceId = data.data.id;
          this.lastSavedPayloadStr = payloadStr;
          this.isDirty = false;

          const deleteBtn = document.getElementById('btn-delete-bill');
          if (deleteBtn) deleteBtn.style.display = 'inline-flex';
          document.getElementById('inp-invoice-number').value = data.data.invoice_number;

          this.updateAutosaveStatus('saved', 'Saved');

          if (!options.silent) {
            this.showToast(`Bill #${data.data.invoice_number} saved!`);
          }

          if (window.SidebarArchive) {
            window.SidebarArchive.loadRecentReceipts();
          }
          return data.data;
        }
      }
      this.updateAutosaveStatus('error', 'Save failed');
      if (!options.silent) {
        this.showToast('Failed to save invoice', 'error');
      }
      return null;
    } catch (e) {
      console.error('Save error:', e);
      this.updateAutosaveStatus('error', 'Retry save');
      if (!options.silent) {
        this.showToast('Error saving: ' + e.message, 'error');
      }
      return null;
    } finally {
      this.isSaving = false;
      if (this.queuedSave) {
        this.queuedSave = false;
        setTimeout(() => this.saveInvoice(options), 150);
      }
    }
  },

  async downloadPdf() {
    let inv = await this.saveInvoice({ force: true });
    if (!inv && this.currentInvoiceId) {
      inv = { id: this.currentInvoiceId, invoice_number: document.getElementById('inp-invoice-number').value.trim() };
    }
    const invNum = (inv && inv.invoice_number) ? inv.invoice_number : (document.getElementById('inp-invoice-number').value.trim() || 'INV');
    const sheet = document.getElementById('invoice-sheet');
    this.showToast('Generating official A4 PDF...');

    if (window.html2pdf) {
      sheet.classList.add('pdf-exporting');

      // 1. Temporarily replace all inputs in sheet with clean typography text spans (ZERO input boxes!)
      const swaps = [];
      const allInputs = sheet.querySelectorAll('input, textarea');

      allInputs.forEach(inp => {
        const span = document.createElement('span');
        let val = inp.value.trim();
        if (inp.classList.contains('cell-advance')) {
          const advNum = parseFloat(val) || 0;
          val = advNum > 0 ? Utils.formatCurrency(advNum) : '0';
        } else if (inp.classList.contains('cell-row-total-inp')) {
          const totalNum = parseFloat(val) || 0;
          val = Utils.formatCurrency(totalNum);
        } else if (inp.id === 'inp-grand-total') {
          const cleanNum = parseFloat(val.replace(/,/g, '')) || 0;
          val = Utils.formatCurrency(cleanNum);
        }
        const isBold = inp.classList.contains('bold') || window.getComputedStyle(inp).fontWeight >= 600;
        span.className = 'pdf-clean-text' + (isBold ? ' bold' : '');
        span.textContent = val; // Clean text only, zero placeholders!
        span.style.cssText = `
          display: inline-block;
          font-family: inherit;
          font-size: ${window.getComputedStyle(inp).fontSize};
          font-weight: ${isBold ? '700' : '400'};
          color: #111111;
          text-align: ${inp.style.textAlign || window.getComputedStyle(inp).textAlign};
          text-transform: ${inp.style.textTransform || window.getComputedStyle(inp).textTransform};
          line-height: 1.35;
          background: transparent !important;
          border: none !important;
          outline: none !important;
          padding: 0;
          margin: 0;
          box-shadow: none !important;
        `;
        if (inp.style.width) span.style.width = inp.style.width;
        if (inp.style.flex) span.style.flex = inp.style.flex;
        if (inp.style.maxWidth) span.style.maxWidth = inp.style.maxWidth;

        inp.style.display = 'none';
        inp.parentNode.insertBefore(span, inp);
        swaps.push({ inp, span });
      });

      // Hide GSTIN row if empty
      const gstinInp = document.getElementById('inp-customer-gstin');
      const gstinRow = sheet.querySelector('.bill-to-gstin-row');
      let gstinRowHidden = false;
      if (gstinInp && !gstinInp.value.trim() && gstinRow) {
        gstinRow.style.display = 'none';
        gstinRowHidden = true;
      }

      // Hide add-row bar, room dropdowns and calendar buttons during PDF capture
      const uiHiddenEls = [];
      sheet.querySelectorAll('.add-row-bar, .btn-room-dropdown, .btn-advance-calendar, .row-delete-btn, .room-options-menu').forEach(el => {
        if (el.style.display !== 'none') {
          el.style.display = 'none';
          uiHiddenEls.push(el);
        }
      });

      const opt = {
        margin: 0,
        filename: `Nayak_Sujay_${invNum}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          scrollX: 0,
          scrollY: 0
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      };

      try {
        await html2pdf().set(opt).from(sheet).save();
        this.showToast(`Downloaded Nayak_Sujay_${invNum}.pdf`);
      } catch (err) {
        console.error('html2pdf error:', err);
        window.print();
      } finally {
        // Restore all inputs and UI elements
        swaps.forEach(({ inp, span }) => {
          inp.style.display = '';
          span.remove();
        });
        if (gstinRowHidden && gstinRow) {
          gstinRow.style.display = '';
        }
        uiHiddenEls.forEach(el => {
          el.style.display = '';
        });
        sheet.classList.remove('pdf-exporting');
      }
    } else {
      window.print();
    }
  },

  async printInvoice() {
    await this.saveInvoice({ force: true });
    window.print();
  },

  loadInvoiceIntoSheet(inv) {
    this.currentInvoiceId = inv.id;
    const deleteBtn = document.getElementById('btn-delete-bill');
    if (deleteBtn) deleteBtn.style.display = 'inline-flex';

    const invDateDMY = Utils.isoToDMY(inv.invoice_date);

    document.getElementById('inp-invoice-number').value = inv.invoice_number;
    document.getElementById('inp-invoice-date').value = invDateDMY;
    document.getElementById('inp-place-of-supply').value = inv.place_of_supply || 'Karnataka (29)';
    
    // Parse packaged address if structured JSON
    let addr = inv.customer_address || '';
    let pin = inv.customer_pincode || '';
    let custom = {};
    if (typeof addr === 'string' && addr.startsWith('{')) {
      try {
        const parsed = JSON.parse(addr);
        addr = parsed.address || '';
        pin = parsed.pincode || pin;
        custom = parsed.custom || {};
      } catch (e) {
        // keep addr as raw
      }
    }

    const currentVals = {
      customer_name: inv.customer_name || '',
      customer_gstin: inv.customer_gstin || '',
      customer_address: addr,
      customer_pincode: pin,
      ...custom
    };

    // Re-render Bill To fields with these loaded values
    this.renderBillToFields(currentVals);

    document.getElementById('inp-notes').value = inv.notes || 'Thanks for your business.';

    this.items = (inv.items && inv.items.length > 0) ? inv.items.map(it => {
      const cin = Utils.isoToDMY(it.checkin || inv.invoice_date);
      const cout = Utils.isoToDMY(it.checkout || inv.invoice_date);
      const cash = it.cash !== undefined ? it.cash : (it.amount || 0);
      const online = it.online !== undefined ? it.online : 0;
      const advance = it.advance !== undefined ? it.advance : 0;
      const qty = it.qty || 1;
      const rowAmt = it.amount || Math.round(((parseFloat(cash) || 0) + (parseFloat(online) || 0) + (parseFloat(advance) || 0)) * qty * 100) / 100;
      return {
        description: it.description || it.room || 'A/C DELUXE ROOM',
        checkin: cin,
        checkout: cout,
        qty: qty,
        cash: cash,
        online: online,
        advance: advance,
        advance_date: it.advance_date || '',
        amount: rowAmt
      };
    }) : [{
      description: 'A/C DELUXE ROOM',
      checkin: invDateDMY,
      checkout: invDateDMY,
      qty: 1,
      cash: inv.subtotal,
      online: 0,
      advance: 0,
      advance_date: '',
      amount: inv.subtotal
    }];

    this.manualGrandTotalOverride = (inv.grand_total !== undefined && inv.grand_total !== null && !isNaN(inv.grand_total) && parseFloat(inv.grand_total) > 0)
      ? parseFloat(inv.grand_total)
      : null;

    // Last row's checkout reflects invoice date
    if (this.items.length > 0) {
      document.getElementById('inp-invoice-date').value = this.items[this.items.length - 1].checkout;
    }

    this.renderTableRows();
    this.recalculate();
    this.isDirty = false;
    this.getPayload().then(p => {
      this.lastSavedPayloadStr = JSON.stringify(p);
      this.updateAutosaveStatus('saved', 'Saved');
    });
    this.showToast(`Loaded Bill ${inv.invoice_number}`);
  },

  showToast(msg) {
    const toast = document.getElementById('toast-msg');
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => {
      toast.classList.remove('show');
    }, 2500);
  }
};

window.InvoiceEditor = InvoiceEditor;

document.addEventListener('DOMContentLoaded', () => {
  InvoiceEditor.init();
});
