/**
 * Smart Expense Visualizer
 *
 * Frontend-only expense dashboard. All data lives in this browser's
 * localStorage. Money is computed in centavos (integers) to avoid
 * floating-point drift; dates are local calendar dates (YYYY-MM-DD).
 */
(() => {
    'use strict';

    // ------------------------------------------------------------------
    // Constants
    // ------------------------------------------------------------------

    const KEYS = {
        expenses: 'expenses',
        categories: 'categories',
        budgets: 'budgets',
        colors: 'categoryColors',
        theme: 'theme',
        sampleBudgets: 'sampleBudgets'
    };

    const DEFAULT_CATEGORIES = ['Hosting', 'Tools', 'Software', 'Courses', 'Other'];
    const FIXED_SLOTS = { Hosting: 1, Tools: 2, Software: 3, Courses: 4 };
    const CUSTOM_SLOTS = [5, 6, 7];
    const MAX_CATEGORY_LENGTH = 20;
    const MAX_AMOUNT_CENTS = 9999999999; // ₱99,999,999.99

    const money = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
    const moneyWhole = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', minimumFractionDigits: 0, maximumFractionDigits: 0 });
    const percent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

    // ------------------------------------------------------------------
    // Small helpers
    // ------------------------------------------------------------------

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    const esc = (value) => String(value).replace(/[&<>"']/g, (ch) => ESC[ch]);

    const toCents = (pesos) => Math.round(Number(pesos) * 100);
    const fmt = (cents) => money.format(cents / 100);
    const fmtWhole = (cents) => moneyWhole.format(Math.round(cents / 100));
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    const icon = (id, cls = 'h-4 w-4') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;

    const pad = (n) => String(n).padStart(2, '0');
    const todayISO = () => {
        const d = new Date();
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    const currentMonthKey = () => todayISO().slice(0, 7);
    const monthKeyOf = (iso) => iso.slice(0, 7);
    const parseISO = (iso) => {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, m - 1, d);
    };
    const isValidISO = (s) => {
        if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
        const d = parseISO(s);
        return d.getFullYear() === Number(s.slice(0, 4)) &&
            d.getMonth() + 1 === Number(s.slice(5, 7)) &&
            d.getDate() === Number(s.slice(8, 10));
    };
    const shiftMonth = (key, n) => {
        const [y, m] = key.split('-').map(Number);
        const d = new Date(y, m - 1 + n, 1);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    };
    const monthName = (key, opts = { month: 'long', year: 'numeric' }) => {
        const [y, m] = key.split('-').map(Number);
        return new Date(y, m - 1, 1).toLocaleDateString('en-US', opts);
    };
    const daysInMonth = (key) => {
        const [y, m] = key.split('-').map(Number);
        return new Date(y, m, 0).getDate();
    };
    const fmtDate = (iso, opts = { month: 'short', day: 'numeric' }) => parseISO(iso).toLocaleDateString('en-US', opts);

    const newId = () => (window.crypto && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

    /** Parse a peso amount typed by a person ("1,250.50", "₱99") into centavos, or NaN. */
    const parseAmount = (raw) => {
        const s = String(raw).replace(/[₱,\s]/g, '').replace(/^PHP/i, '');
        if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
        const cents = Math.round(parseFloat(s) * 100);
        return cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : NaN;
    };

    // ------------------------------------------------------------------
    // Storage (defensive: corrupted or blocked storage never breaks the app)
    // ------------------------------------------------------------------

    function read(key, fallback, isValid) {
        try {
            const raw = localStorage.getItem(key);
            if (raw === null) return fallback;
            const value = JSON.parse(raw);
            return isValid(value) ? value : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function write(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            toast('Couldn’t save. Browser storage is full or blocked.');
            return false;
        }
    }

    function remove(key) {
        try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
    }

    const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

    function normalizeExpense(e) {
        if (!isPlainObject(e)) return null;
        const description = typeof e.description === 'string' ? e.description.trim() : '';
        const category = typeof e.category === 'string' ? e.category.trim() : '';
        const cents = toCents(e.amount);
        if (!description || !category || !isValidISO(e.date) || !Number.isFinite(cents) || cents <= 0) return null;
        const out = { id: String(e.id ?? newId()), description, amount: cents / 100, category, date: e.date };
        if (e.sample) out.sample = true;
        if (e.createdAt) out.createdAt = String(e.createdAt);
        return out;
    }

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------

    const state = {
        expenses: [],
        categories: [],
        budgets: {},
        colors: {},
        month: currentMonthKey(),
        sort: { key: 'date', dir: 'desc' },
        search: '',
        filterCat: '',
        editingId: null,
        budgetDraft: null,
        highlightId: null,
        lastCategory: ''
    };

    function load() {
        state.expenses = read(KEYS.expenses, [], Array.isArray).map(normalizeExpense).filter(Boolean);

        const cats = read(KEYS.categories, DEFAULT_CATEGORIES.slice(), Array.isArray)
            .filter((c) => typeof c === 'string' && c.trim())
            .map((c) => c.trim());
        state.categories = dedupeCategories(cats.length ? cats : DEFAULT_CATEGORIES.slice());

        // Categories used by expenses but missing from the list (older data).
        state.expenses.forEach((e) => {
            if (!findCategory(e.category)) insertCategory(e.category);
        });

        const budgets = read(KEYS.budgets, {}, isPlainObject);
        state.budgets = {};
        Object.keys(budgets).forEach((k) => {
            const cents = toCents(budgets[k]);
            if (Number.isFinite(cents) && cents > 0) state.budgets[k] = cents / 100;
        });

        state.colors = read(KEYS.colors, {}, isPlainObject);
    }

    const saveExpenses = () => write(KEYS.expenses, state.expenses);
    const saveCategories = () => write(KEYS.categories, state.categories);
    const saveBudgets = () => write(KEYS.budgets, state.budgets);
    const saveColors = () => write(KEYS.colors, state.colors);

    function dedupeCategories(list) {
        const seen = new Set();
        return list.filter((c) => {
            const k = c.toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
    }

    const findCategory = (name, list = state.categories) =>
        list.find((c) => c.toLowerCase() === String(name).trim().toLowerCase());

    /** Insert a category before "Other", so Other stays last. */
    function insertCategory(name, list = state.categories) {
        const i = list.findIndex((c) => c === 'Other');
        if (i === -1) list.push(name); else list.splice(i, 0, name);
    }

    // ------------------------------------------------------------------
    // Category colours: stored per category, never reassigned by rank
    // ------------------------------------------------------------------

    const PALETTE = [
        { slot: 1, name: 'Blue' }, { slot: 2, name: 'Orange' }, { slot: 3, name: 'Aqua' }, { slot: 4, name: 'Yellow' },
        { slot: 5, name: 'Magenta' }, { slot: 6, name: 'Green' }, { slot: 7, name: 'Violet' }, { slot: 'other', name: 'Gray' }
    ];
    const isSlot = (slot) => PALETTE.some((p) => p.slot === slot);
    const slotVar = (slot) => (slot === 'other' ? 'var(--c-other)' : `var(--c${slot})`);
    const slotName = (slot) => (PALETTE.find((p) => p.slot === slot) || PALETTE[PALETTE.length - 1]).name;

    /** First free palette slot: the default's own slot, then custom slots, then any. */
    function pickSlot(cat, taken) {
        if (FIXED_SLOTS[cat] && !taken.has(FIXED_SLOTS[cat])) return FIXED_SLOTS[cat];
        if (cat === 'Other') return 'other';
        return CUSTOM_SLOTS.find((s) => !taken.has(s)) || [1, 2, 3, 4, 5, 6, 7].find((s) => !taken.has(s)) || 'other';
    }

    function slotOf(cat) {
        let slot = state.colors[cat];
        if (!isSlot(slot)) {
            const taken = new Set(Object.entries(state.colors)
                .filter(([c]) => c !== cat && state.categories.includes(c))
                .map(([, s]) => s));
            slot = pickSlot(cat, taken);
            state.colors[cat] = slot;
            saveColors();
        }
        return slot;
    }

    const colorOf = (cat) => slotVar(slotOf(cat));

    // ------------------------------------------------------------------
    // Derived data
    // ------------------------------------------------------------------

    function monthData(key) {
        const list = state.expenses.filter((e) => monthKeyOf(e.date) === key);
        const byCat = {};
        let total = 0;
        list.forEach((e) => {
            const c = toCents(e.amount);
            total += c;
            byCat[e.category] = (byCat[e.category] || 0) + c;
        });
        return { list, total, byCat };
    }

    const budgetCents = (cat) => toCents(state.budgets[cat] || 0);
    const totalBudgetCents = () => state.categories.reduce((sum, c) => sum + budgetCents(c), 0);

    // ------------------------------------------------------------------
    // Rendering
    // ------------------------------------------------------------------

    function render() {
        renderMonth();
        renderStatus();
        renderCategories();
        renderTrend();
        renderCategorySelects();
        renderTransactions();
        renderSampleUI();
    }

    function renderMonth() {
        const isCurrent = state.month === currentMonthKey();
        $$('.month-label').forEach((el) => { el.textContent = monthName(state.month); });
        $$('.month-today').forEach((el) => el.classList.toggle('hidden', isCurrent));
        $('[data-month-name]').textContent = monthName(state.month, { month: 'long' });
        document.title = `${monthName(state.month)} · Smart Expense Visualizer`;
    }

    function setStat(n, { label, value, note = '', critical = false, valueIcon = '' }) {
        $(`#stat${n}Label`).textContent = label;
        const v = $(`#stat${n}Value`);
        v.innerHTML = `${valueIcon}<span>${esc(value)}</span>`;
        v.classList.toggle('is-critical', critical);
        const noteEl = $(`#stat${n}Note`);
        noteEl.innerHTML = note;
    }

    function renderStatus() {
        const key = state.month;
        const cur = monthData(key);
        const prevKey = shiftMonth(key, -1);
        const prev = monthData(prevKey);
        const budget = totalBudgetCents();
        const nowKey = currentMonthKey();
        const isCurrent = key === nowKey;
        const isFuture = key > nowKey;
        const dim = daysInMonth(key);
        const today = new Date().getDate();
        const dayOfMonth = isCurrent ? today : (isFuture ? 0 : dim);

        $('#spentTotal').textContent = fmt(cur.total);
        $('#spentOfBudget').textContent = budget ? `of ${fmt(budget)} budget` : '';

        // Budget meter with a pace marker (where even spending would put you today)
        const meter = $('#budgetMeter');
        const pace = $('#paceMarker');
        const meterText = $('#budgetMeterText');
        const track = meter.parentElement;
        if (budget) {
            const used = cur.total / budget;
            track.classList.remove('hidden');
            meter.style.width = `${Math.min(100, used * 100)}%`;
            meter.classList.toggle('is-over', used > 1);
            if (isCurrent) {
                pace.classList.remove('hidden');
                pace.style.left = `calc(${(dayOfMonth / dim) * 100}% - 1px)`;
            } else {
                pace.classList.add('hidden');
            }
            const parts = [`${percent.format(used * 100)}% of budget used`];
            if (isCurrent) parts.push(`the line marks today, ${Math.round((dayOfMonth / dim) * 100)}% through the month`);
            meterText.textContent = parts.join(' · ');
        } else {
            track.classList.add('hidden');
            meterText.innerHTML = `No budget set for this month. <button type="button" class="font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400" data-action="edit-budgets">Set budgets</button>`;
        }

        // 1: Remaining / over budget
        if (budget) {
            const rem = budget - cur.total;
            if (rem >= 0) {
                let note = isFuture ? 'Available for the month' : 'Left unspent';
                if (isCurrent) {
                    const daysLeft = dim - today + 1;
                    note = `${fmt(Math.floor(rem / daysLeft))} a day for ${plural(daysLeft, 'day')}, including today`;
                }
                setStat(1, { label: 'Remaining', value: fmt(rem), note: esc(note) });
            } else {
                setStat(1, { label: 'Over budget', value: fmt(-rem), critical: true, valueIcon: icon('i-alert', 'h-[18px] w-[18px]'), note: 'Total spending is past the monthly budget' });
            }
        } else {
            setStat(1, { label: 'Remaining', value: '—', note: 'Set budgets to see what’s left' });
        }

        // 2: Comparison with the previous month (same point in the month, when current)
        const prevName = monthName(prevKey, { month: 'long' });
        let prevCompare = prev.total;
        let prevNote = `${fmt(prev.total)} in ${prevName}`;
        if (isCurrent) {
            const cutoff = Math.min(today, daysInMonth(prevKey));
            prevCompare = prev.list.filter((e) => Number(e.date.slice(8, 10)) <= cutoff)
                .reduce((s, e) => s + toCents(e.amount), 0);
            prevNote = `${fmt(prevCompare)} by ${monthName(prevKey, { month: 'short' })} ${cutoff}`;
        }
        if (prevCompare === 0) {
            setStat(2, { label: `vs ${prevName}`, value: '—', note: esc(isCurrent ? `No spending by this point in ${prevName}` : `No spending in ${prevName}`) });
        } else {
            const delta = (cur.total - prevCompare) / prevCompare;
            const up = delta > 0;
            const value = `${up ? '+' : delta < 0 ? '−' : ''}${percent.format(Math.abs(delta) * 100)}%`;
            setStat(2, {
                label: `vs ${prevName}`,
                value,
                valueIcon: delta === 0 ? '' : icon(up ? 'i-up' : 'i-down', 'h-[18px] w-[18px] text-slate-400'),
                note: esc(`${up ? 'More' : delta < 0 ? 'Less' : 'Same'} than ${prevNote}`)
            });
        }

        // 3: Projection (current), daily average (past), nothing yet (future)
        if (isCurrent && cur.total === 0) {
            setStat(3, { label: 'Projected month-end', value: '—', note: 'Add expenses to see a projection' });
        } else if (isCurrent) {
            const projected = dayOfMonth > 0 ? Math.round((cur.total / dayOfMonth) * dim) : 0;
            let note = 'At the current daily pace';
            let critical = false;
            if (budget && projected > budget) {
                note = `${icon('i-alert', 'h-3.5 w-3.5 inline -mt-0.5')} About ${esc(fmtWhole(projected - budget))} over budget at this pace`;
                critical = true;
            } else if (budget) {
                note = 'Within budget at this pace';
            }
            setStat(3, { label: 'Projected month-end', value: fmtWhole(projected), note: critical ? `<span class="is-critical">${note}</span>` : note });
        } else if (isFuture) {
            setStat(3, { label: 'Projected month-end', value: '—', note: 'This month hasn’t started' });
        } else {
            setStat(3, { label: 'Daily average', value: fmt(Math.round(cur.total / dim)), note: esc(`${plural(cur.list.length, 'expense')} over ${dim} days`) });
        }
    }

    function categoryOrder(byCat) {
        return state.categories.slice().sort((a, b) => {
            const d = (byCat[b] || 0) - (byCat[a] || 0);
            if (d) return d;
            if (a === 'Other') return 1;
            if (b === 'Other') return -1;
            return state.categories.indexOf(a) - state.categories.indexOf(b);
        });
    }

    function renderCategories() {
        const editing = !!state.budgetDraft;
        $('#categoryList').classList.toggle('hidden', editing);
        $('#shareBar').classList.toggle('hidden', editing);
        $('#budgetForm').classList.toggle('hidden', !editing);
        const editBtn = $('#editBudgetsBtn');
        editBtn.classList.toggle('hidden', editing);
        if (editing) { renderBudgetEditor(); return; }

        const { total, byCat } = monthData(state.month);
        const order = categoryOrder(byCat);

        $('#shareBar').innerHTML = order
            .filter((c) => byCat[c])
            .map((c) => `<span data-cat="${esc(c)}" style="flex-grow:${byCat[c]};background:${colorOf(c)}" title="${esc(c)}: ${esc(fmt(byCat[c]))}"></span>`)
            .join('');

        $('#categoryList').innerHTML = order.map((c) => {
            const spent = byCat[c] || 0;
            const budget = budgetCents(c);
            const share = total ? (spent / total) * 100 : 0;
            const over = budget && spent > budget;
            const fillPct = budget ? Math.min(100, (spent / budget) * 100) : (total ? share : 0);
            const fillColor = over ? 'var(--critical)' : colorOf(c);
            let status = '<span class="muted">No budget</span>';
            if (budget && over) status = `<span class="is-critical inline-flex items-center gap-1 font-medium">${icon('i-alert', 'h-3.5 w-3.5')}Over by ${esc(fmt(spent - budget))}</span>`;
            else if (budget) status = `<span class="muted">${esc(fmt(budget - spent))} left</span>`;
            const pressed = state.filterCat === c;
            return `<li class="cat-row${pressed ? ' is-active' : ''}" data-cat="${esc(c)}">
                <button type="button" class="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 rounded-lg px-2 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 ${pressed ? 'bg-indigo-50/70 dark:bg-indigo-950/40' : ''}"
                        data-filter-cat="${esc(c)}" aria-pressed="${pressed}"
                        aria-label="${esc(`${c}: ${fmt(spent)}${budget ? ` of ${fmt(budget)} budget${over ? ', over budget' : ''}` : ''}. Show only ${c} transactions`)}">
                    <span class="flex min-w-0 items-center gap-2.5">
                        <span class="cat-dot" style="background:${colorOf(c)}"></span>
                        <span class="truncate text-sm font-medium">${esc(c)}</span>
                        ${spent ? `<span class="text-xs muted tabular-nums">${percent.format(share)}%</span>` : ''}
                    </span>
                    <span class="text-sm tabular-nums"><span class="font-semibold">${esc(fmt(spent))}</span>${budget ? `<span class="muted"> / ${esc(fmtWhole(budget))}</span>` : ''}</span>
                    <span class="cat-track"><span class="cat-fill" style="width:${fillPct}%;background:${fillColor}"></span></span>
                    <span class="text-right text-xs tabular-nums">${status}</span>
                </button>
            </li>`;
        }).join('');

        $('#categoryList').classList.toggle('cat-list-focused', !!state.filterCat);
    }

    function trendWindow() {
        const now = currentMonthKey();
        let end = now;
        if (state.month > now || state.month < shiftMonth(now, -5)) end = state.month;
        return [-5, -4, -3, -2, -1, 0].map((i) => shiftMonth(end, i));
    }

    function renderTrend() {
        const months = trendWindow();
        const totals = months.map((k) => monthData(k).total);
        const budget = totalBudgetCents();
        const max = Math.max(...totals, budget, 1);
        const scale = max * 1.15;
        const allZero = totals.every((t) => t === 0);

        const cols = months.map((k, i) => {
            const t = totals[i];
            const selected = k === state.month;
            const over = budget && t > budget;
            const h = t ? Math.max(1.5, (t / scale) * 100) : 0;
            const label = `${monthName(k)}: ${fmt(t)}${budget ? `, ${over ? 'over' : 'within'} the ${fmt(budget)} budget` : ''}`;
            return `<button type="button" class="trend-col${selected ? ' is-selected' : ''}" data-month="${k}"
                        aria-pressed="${selected}" aria-label="${esc(label)}" data-tip="${esc(`${monthName(k, { month: 'short', year: 'numeric' })} · ${fmt(t)}${over ? ' · over budget' : ''}`)}">
                    ${selected && t ? `<span class="trend-value ${over ? 'is-critical' : ''}" style="top:${100 - h}%">${esc(fmtWhole(t))}</span>` : ''}
                    <span class="trend-bar" style="height:${h}%"></span>
                </button>`;
        }).join('');

        const budgetLine = budget
            ? `<div class="trend-budget" style="bottom:${(budget / scale) * 100}%" aria-hidden="true"><span class="bg-white px-1 dark:bg-slate-900">Budget ${esc(fmtWhole(budget))}</span></div>`
            : '';

        $('#trendChart').innerHTML = `
            <div class="trend-plot">${budgetLine}${cols}
                ${allZero ? '<p class="absolute inset-0 flex items-center justify-center px-6 text-center text-sm muted">No spending recorded in these months yet.</p>' : ''}
            </div>
            <div class="trend-labels" aria-hidden="true">${months.map((k) => `<span class="${k === state.month ? 'is-selected' : ''}">${esc(monthName(k, { month: 'short' }))}</span>`).join('')}</div>`;
    }

    function renderCategorySelects() {
        const formSel = $('#category');
        const keep = formSel.value || state.lastCategory;
        formSel.innerHTML = `<option value="" disabled>Choose…</option>` +
            state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
        formSel.value = findCategory(keep) || '';
        if (!formSel.value) formSel.selectedIndex = 0;

        const filterSel = $('#filterCategory');
        if (state.filterCat && !findCategory(state.filterCat)) state.filterCat = '';
        filterSel.innerHTML = `<option value="">All categories</option>` +
            state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
        filterSel.value = state.filterCat;
    }

    function visibleExpenses() {
        const q = state.search.trim().toLowerCase();
        let list = monthData(state.month).list;
        if (state.filterCat) list = list.filter((e) => e.category === state.filterCat);
        if (q) {
            list = list.filter((e) =>
                e.description.toLowerCase().includes(q) ||
                e.category.toLowerCase().includes(q) ||
                e.amount.toFixed(2).includes(q.replace(/[₱,]/g, '')));
        }
        const { key, dir } = state.sort;
        const sign = dir === 'asc' ? 1 : -1;
        return list.slice().sort((a, b) => {
            let d;
            if (key === 'amount') d = toCents(a.amount) - toCents(b.amount);
            else if (key === 'date') d = a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
            else d = a[key].localeCompare(b[key], undefined, { sensitivity: 'base' });
            return d * sign;
        });
    }

    function rowHTML(e) {
        const fullDate = fmtDate(e.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
        return `<tr data-id="${esc(e.id)}" class="${e.id === state.highlightId ? 'is-new' : ''}">
            <td class="c-date whitespace-nowrap muted"><time datetime="${e.date}" title="${esc(fullDate)}">${esc(fmtDate(e.date))}</time></td>
            <td class="c-desc"><span class="font-medium text-slate-900 dark:text-slate-100">${esc(e.description)}</span>${e.sample ? ' <span class="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">Sample</span>' : ''}</td>
            <td class="c-meta muted"><span class="inline-flex items-center gap-1.5">${esc(fmtDate(e.date))} · <span class="cat-dot !h-2 !w-2" style="background:${colorOf(e.category)}"></span>${esc(e.category)}</span></td>
            <td class="c-cat"><span class="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300"><span class="cat-dot" style="background:${colorOf(e.category)}"></span>${esc(e.category)}</span></td>
            <td class="c-amount text-right font-medium tabular-nums">${esc(fmt(toCents(e.amount)))}</td>
            <td class="c-actions">
                <div class="row-actions">
                    <button type="button" class="icon-btn h-8 w-8" data-edit="${esc(e.id)}" aria-label="${esc(`Edit ${e.description}`)}" title="Edit">${icon('i-pencil')}</button>
                    <button type="button" class="icon-btn h-8 w-8 hover:!text-red-600 dark:hover:!text-red-400" data-delete="${esc(e.id)}" aria-label="${esc(`Delete ${e.description}`)}" title="Delete">${icon('i-trash')}</button>
                </div>
            </td>
        </tr>`;
    }

    function editRowHTML(e) {
        const opts = state.categories.map((c) => `<option value="${esc(c)}" ${c === e.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
        return `<tr data-id="${esc(e.id)}" class="is-editing bg-indigo-50/50 dark:bg-indigo-950/30">
            <td colspan="5">
                <form class="edit-form grid grid-cols-2 gap-2 md:grid-cols-[8.5rem_minmax(0,2fr)_minmax(0,1fr)_8rem_auto] md:items-center" novalidate aria-label="${esc(`Edit ${e.description}`)}">
                    <label class="sr-only" for="edit-date">Date</label>
                    <input id="edit-date" name="date" type="date" class="field" value="${e.date}">
                    <label class="sr-only" for="edit-desc">Description</label>
                    <input id="edit-desc" name="description" type="text" class="field col-span-2 md:col-span-1 order-first md:order-none" maxlength="80" value="${esc(e.description)}" autocomplete="off">
                    <label class="sr-only" for="edit-cat">Category</label>
                    <select id="edit-cat" name="category" class="field">${opts}</select>
                    <label class="sr-only" for="edit-amount">Amount in pesos</label>
                    <input id="edit-amount" name="amount" type="text" inputmode="decimal" class="field text-right tabular-nums" value="${e.amount.toFixed(2)}" autocomplete="off">
                    <div class="col-span-2 flex justify-end gap-1 md:col-span-1">
                        <button type="button" class="btn-ghost" data-cancel-edit>Cancel</button>
                        <button type="submit" class="btn-primary"><svg class="icon h-4 w-4" aria-hidden="true"><use href="#i-check"/></svg>Save</button>
                    </div>
                    <p class="edit-error col-span-2 hidden text-xs font-medium text-red-600 md:col-span-5 dark:text-red-400" role="alert"></p>
                </form>
            </td>
        </tr>`;
    }

    function renderTransactions() {
        const monthList = monthData(state.month).list;
        const list = visibleExpenses();
        const body = $('#txBody');
        const empty = $('#txEmpty');
        const filtered = !!(state.search.trim() || state.filterCat);

        body.innerHTML = list.map((e) => (e.id === state.editingId ? editRowHTML(e) : rowHTML(e))).join('');
        state.highlightId = null;

        // Sort indicators
        $$('.tx-table th[data-col]').forEach((th) => {
            const col = th.dataset.col;
            th.setAttribute('aria-sort', state.sort.key === col ? (state.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
            const use = th.querySelector('.sort-icon use');
            if (use) use.setAttribute('href', state.sort.key === col ? (state.sort.dir === 'asc' ? '#i-chev-up' : '#i-chev-down') : '#i-sort');
        });

        // Span line: names the range in view and how much of it is shown
        const mName = monthName(state.month, { month: 'long' });
        let span = `${plural(monthList.length, 'expense')} in ${monthName(state.month)}`;
        if (filtered) span = `Showing ${list.length} of ${plural(monthList.length, 'expense')} in ${mName}`;
        if (list.length > 1) {
            const dates = list.map((e) => e.date).sort();
            const first = fmtDate(dates[0]);
            const last = fmtDate(dates[dates.length - 1]);
            if (first !== last) span += ` · ${first} – ${last}`;
        }
        $('#txSpan').textContent = span;

        const total = list.reduce((s, e) => s + toCents(e.amount), 0);
        $('#txTotal').textContent = fmt(total);
        $('#txCount').textContent = filtered ? 'Filtered total' : `${mName} total`;
        $('#txFooter').classList.toggle('hidden', list.length === 0);
        $('.tx-table thead').classList.toggle('hidden', list.length === 0);

        if (list.length) {
            empty.classList.add('hidden');
            empty.innerHTML = '';
        } else if (filtered) {
            empty.classList.remove('hidden');
            const what = [state.search.trim() && `“${esc(state.search.trim())}”`, state.filterCat && esc(state.filterCat)].filter(Boolean).join(' in ');
            empty.innerHTML = `<p class="text-sm font-medium">No expenses match ${what}</p>
                <p class="mt-1 text-sm muted">Try another search, or clear the filters to see all of ${esc(mName)}.</p>
                <button type="button" class="btn-secondary mt-4" data-action="clear-filters">Clear filters</button>`;
        } else if (state.expenses.length === 0) {
            empty.classList.remove('hidden');
            empty.innerHTML = `<p class="text-sm font-medium">No expenses yet</p>
                <p class="mx-auto mt-1 max-w-sm text-sm muted">Add your first expense with the form above. Or load sample data to see how budgets, trends and filters work.</p>
                <button type="button" class="btn-secondary mt-4" data-action="sample">${icon('i-sample')}Load sample data</button>`;
        } else {
            empty.classList.remove('hidden');
            empty.innerHTML = `<p class="text-sm font-medium">Nothing spent in ${esc(monthName(state.month))}</p>
                <p class="mt-1 text-sm muted">Expenses you add with a date in this month will show up here.</p>`;
        }
    }

    function renderSampleUI() {
        const hasSample = state.expenses.some((e) => e.sample);
        $('#sampleBanner').classList.toggle('hidden', !hasSample);
        $('[data-sample-label]').textContent = hasSample ? 'Remove sample data' : 'Load sample data';
    }

    // ------------------------------------------------------------------
    // Validation
    // ------------------------------------------------------------------

    function validate({ description, amount, category, date }) {
        const errors = {};
        const desc = description.trim();
        const cents = parseAmount(amount);
        if (!desc) errors.description = 'Enter a description, like “AWS Lightsail”.';
        if (Number.isNaN(cents)) errors.amount = amount.trim() ? 'Enter an amount greater than ₱0, with up to two decimals.' : 'Enter an amount.';
        if (!findCategory(category)) errors.category = 'Choose a category.';
        if (!isValidISO(date)) errors.date = 'Choose a valid date.';
        return { errors, value: { description: desc, cents, category: findCategory(category), date } };
    }

    function showFieldErrors(fields, errors, errorEl) {
        let first = null;
        Object.entries(fields).forEach(([name, el]) => {
            const bad = !!errors[name];
            el.setAttribute('aria-invalid', String(bad));
            if (bad && !first) first = el;
        });
        const messages = Object.values(errors);
        errorEl.textContent = messages[0] || '';
        errorEl.classList.toggle('hidden', !messages.length);
        if (first) first.focus();
        return !messages.length;
    }

    // ------------------------------------------------------------------
    // Actions
    // ------------------------------------------------------------------

    function addExpense(e) {
        e.preventDefault();
        const fields = { description: $('#description'), amount: $('#amount'), category: $('#category'), date: $('#date') };
        const { errors, value } = validate({
            description: fields.description.value,
            amount: fields.amount.value,
            category: fields.category.value,
            date: fields.date.value
        });
        if (!showFieldErrors(fields, errors, $('#formError'))) return;

        const expense = {
            id: newId(),
            description: value.description,
            amount: value.cents / 100,
            category: value.category,
            date: value.date,
            createdAt: new Date().toISOString()
        };
        state.expenses.push(expense);
        if (!saveExpenses()) { state.expenses.pop(); return; }

        state.lastCategory = value.category;
        state.highlightId = expense.id;
        fields.description.value = '';
        fields.amount.value = '';
        fields.description.focus();

        const targetMonth = monthKeyOf(value.date);
        if (targetMonth !== state.month) {
            toast(`Added to ${monthName(targetMonth)}.`, {
                action: { label: 'View', fn: () => { state.month = targetMonth; state.highlightId = expense.id; render(); } }
            });
        }
        render();
    }

    function startEdit(id) {
        state.editingId = id;
        renderTransactions();
        const input = $('#edit-desc');
        if (input) { input.focus(); input.select(); }
    }

    function cancelEdit() {
        const id = state.editingId;
        state.editingId = null;
        renderTransactions();
        const btn = id && $(`[data-edit="${CSS.escape(id)}"]`);
        if (btn) btn.focus();
    }

    function saveEdit(form) {
        const id = state.editingId;
        const idx = state.expenses.findIndex((x) => x.id === id);
        if (idx === -1) { cancelEdit(); return; }
        const fields = { description: form.description, amount: form.amount, category: form.category, date: form.date };
        const { errors, value } = validate({
            description: fields.description.value,
            amount: fields.amount.value,
            category: fields.category.value,
            date: fields.date.value
        });
        if (!showFieldErrors(fields, errors, form.querySelector('.edit-error'))) return;

        const before = { ...state.expenses[idx] };
        state.expenses[idx] = { ...before, description: value.description, amount: value.cents / 100, category: value.category, date: value.date };
        if (!saveExpenses()) { state.expenses[idx] = before; return; }
        state.editingId = null;
        state.highlightId = id;

        const movedTo = monthKeyOf(value.date);
        if (movedTo !== state.month) toast(`Moved to ${monthName(movedTo)}.`, { action: { label: 'View', fn: () => { state.month = movedTo; state.highlightId = id; render(); } } });
        else toast('Changes saved.');
        render();
        const btn = $(`[data-edit="${CSS.escape(id)}"]`);
        if (btn) btn.focus();
    }

    function deleteExpense(id) {
        const idx = state.expenses.findIndex((x) => x.id === id);
        if (idx === -1) return;
        const [removed] = state.expenses.splice(idx, 1);
        if (!saveExpenses()) { state.expenses.splice(idx, 0, removed); return; }
        if (state.editingId === id) state.editingId = null;
        render();
        // The row is gone: keep keyboard focus nearby instead of dropping it on <body>
        const rows = $$('#txBody tr[data-id]');
        const next = rows[Math.min(idx, rows.length - 1)];
        const target = next ? next.querySelector('[data-delete]') : $('#txHeading');
        if (target === $('#txHeading')) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
        toast(`Deleted “${removed.description}”.`, {
            action: {
                label: 'Undo',
                fn: () => {
                    state.expenses.splice(Math.min(idx, state.expenses.length), 0, removed);
                    saveExpenses();
                    state.highlightId = removed.id;
                    render();
                }
            }
        });
    }

    function setSort(key) {
        if (state.sort.key === key) {
            state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            state.sort = { key, dir: key === 'date' || key === 'amount' ? 'desc' : 'asc' };
        }
        renderTransactions();
    }

    function setMonth(key) {
        state.month = key;
        state.editingId = null;
        render();
    }

    function toggleFilterCategory(cat) {
        state.filterCat = state.filterCat === cat ? '' : cat;
        renderCategories();
        renderCategorySelects();
        renderTransactions();
        const btn = $(`[data-filter-cat="${CSS.escape(cat)}"]`);
        if (btn) btn.focus();
    }

    // Categories & budgets editor -----------------------------------------
    //
    // Edits happen on a draft; nothing is stored until "Save changes".
    // Every category can be renamed, recoloured, reordered or removed.

    let rowSeq = 0;
    const newRowKey = () => `r${++rowSeq}`;
    const draftRow = (key) => state.budgetDraft.rows.find((r) => r.key === key);
    const liveRows = () => state.budgetDraft.rows.filter((r) => !r.deleted);

    function openBudgetEditor() {
        const usage = {};
        state.expenses.forEach((e) => { usage[e.category] = (usage[e.category] || 0) + 1; });
        state.budgetDraft = {
            usage,
            openColor: null,
            rows: state.categories.map((c) => ({
                key: newRowKey(),
                original: c,
                name: c,
                budget: state.budgets[c] ? String(state.budgets[c]) : '',
                slot: slotOf(c),
                deleted: false,
                moveTo: null
            }))
        };
        setCategoryMessage('', '');
        renderCategories();
        const first = $('#budgetEditList [data-name]');
        if (first) first.focus();
    }

    function closeBudgetEditor() {
        state.budgetDraft = null;
        setCategoryMessage('', '');
        renderCategories();
        $('#editBudgetsBtn').focus();
    }

    /** Copy what the person typed into the draft before re-rendering the editor. */
    function syncDraftFromInputs() {
        if (!state.budgetDraft) return;
        $$('#budgetEditList [data-row]').forEach((li) => {
            const row = draftRow(li.dataset.row);
            if (!row) return;
            const name = li.querySelector('[data-name]');
            const budget = li.querySelector('[data-budget]');
            const move = li.querySelector('[data-move]');
            if (name) row.name = name.value;
            if (budget) row.budget = budget.value;
            if (move) row.moveTo = move.value;
        });
    }

    function renderBudgetEditor() {
        const draft = state.budgetDraft;
        const live = liveRows();
        $('#budgetEditList').innerHTML = draft.rows.map((row) => {
            const label = row.name.trim() || row.original || 'new category';
            if (row.deleted) {
                const used = row.original ? draft.usage[row.original] || 0 : 0;
                const options = live.map((r) => `<option value="${r.key}" ${r.key === row.moveTo ? 'selected' : ''}>${esc(r.name.trim() || 'Untitled')}</option>`).join('');
                return `<li class="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5" data-row="${row.key}">
                    <span class="cat-dot opacity-40" style="background:${slotVar(row.slot)}"></span>
                    <span class="text-sm muted line-through">${esc(label)}</span>
                    <span class="text-xs muted">Will be removed</span>
                    ${used ? `<label class="flex items-center gap-2 text-xs muted sm:ml-auto">Move ${plural(used, 'expense')} to
                        <select class="field h-8 w-auto py-0 text-xs" data-move>${options}</select></label>` : '<span class="sm:ml-auto"></span>'}
                    <button type="button" class="btn-ghost ml-auto h-8 px-2.5 text-xs sm:ml-0" data-restore aria-label="${esc(`Keep ${label}`)}">Undo</button>
                </li>`;
            }
            const i = live.indexOf(row);
            const open = draft.openColor === row.key;
            const swatches = open
                ? `<div class="mt-2 flex flex-wrap gap-2 pl-1" role="radiogroup" aria-label="${esc(`Colour for ${label}`)}">${PALETTE.map((p) => `<button type="button" role="radio" class="swatch" aria-checked="${p.slot === row.slot}" tabindex="${p.slot === row.slot ? 0 : -1}" aria-label="${p.name}" title="${p.name}" data-pick-slot="${p.slot}" style="background:${slotVar(p.slot)}"></button>`).join('')}</div>`
                : '';
            return `<li class="py-2.5" data-row="${row.key}">
                <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)_9rem_auto]">
                    <button type="button" class="swatch-btn" data-color-toggle aria-expanded="${open}" aria-label="${esc(`Colour for ${label}: ${slotName(row.slot)}. Change colour`)}" title="Change colour">
                        <span class="cat-dot !h-3.5 !w-3.5" style="background:${slotVar(row.slot)}"></span>
                    </button>
                    <input type="text" class="field" data-name maxlength="${MAX_CATEGORY_LENGTH}" value="${esc(row.name)}" placeholder="Category name" autocomplete="off" aria-label="${esc(`Name of category ${i + 1}`)}">
                    <div class="relative col-span-2 col-start-2 row-start-2 sm:col-span-1 sm:col-start-auto sm:row-start-auto">
                        <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm muted">₱</span>
                        <input type="text" inputmode="decimal" class="field pl-7 text-right tabular-nums" data-budget placeholder="No budget" value="${esc(row.budget)}" autocomplete="off" aria-label="${esc(`Monthly budget for ${label}`)}">
                    </div>
                    <div class="flex items-center">
                        <button type="button" class="icon-btn h-8 w-8" data-move-row="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(`Move ${label} up`)}" title="Move up">${icon('i-chev-up')}</button>
                        <button type="button" class="icon-btn h-8 w-8" data-move-row="1" ${i === live.length - 1 ? 'disabled' : ''} aria-label="${esc(`Move ${label} down`)}" title="Move down">${icon('i-chev-down')}</button>
                        <button type="button" class="icon-btn h-8 w-8 hover:!text-red-600 dark:hover:!text-red-400" data-delete-row aria-label="${esc(`Remove ${label}`)}" title="Remove">${icon('i-trash')}</button>
                    </div>
                </div>
                ${swatches}
            </li>`;
        }).join('');
    }

    function focusInRow(key, selector) {
        const li = $(`#budgetEditList [data-row="${key}"]`);
        const el = li && (li.querySelector(`${selector}:not([disabled])`) || li.querySelector('[data-name], [data-restore]'));
        if (el) el.focus();
    }

    function handleEditorClick(e) {
        const li = e.target.closest('[data-row]');
        if (!li || !state.budgetDraft) return;
        const row = draftRow(li.dataset.row);
        const draft = state.budgetDraft;
        syncDraftFromInputs();

        if (e.target.closest('[data-color-toggle]')) {
            draft.openColor = draft.openColor === row.key ? null : row.key;
            renderBudgetEditor();
            focusInRow(row.key, draft.openColor ? '.swatch[aria-checked="true"]' : '[data-color-toggle]');
        } else if (e.target.closest('[data-pick-slot]')) {
            const raw = e.target.closest('[data-pick-slot]').dataset.pickSlot;
            row.slot = raw === 'other' ? 'other' : Number(raw);
            draft.openColor = null;
            renderBudgetEditor();
            focusInRow(row.key, '[data-color-toggle]');
        } else if (e.target.closest('[data-move-row]')) {
            const dir = Number(e.target.closest('[data-move-row]').dataset.moveRow);
            const rows = draft.rows;
            const from = rows.indexOf(row);
            let to = from + dir;
            while (rows[to] && rows[to].deleted) to += dir;
            if (!rows[to]) return;
            [rows[from], rows[to]] = [rows[to], rows[from]];
            renderBudgetEditor();
            focusInRow(row.key, `[data-move-row="${dir}"]`);
        } else if (e.target.closest('[data-delete-row]')) {
            const live = liveRows();
            if (live.length === 1) { setCategoryMessage('Keep at least one category.', 'error'); return; }
            if (!row.original) {
                draft.rows = draft.rows.filter((r) => r !== row);
                renderBudgetEditor();
                setCategoryMessage(`Removed “${row.name.trim() || 'new category'}”.`, '');
                $('#newCategory').focus();
                return;
            }
            row.deleted = true;
            const others = live.filter((r) => r !== row);
            const fallback = others.find((r) => r.name.trim().toLowerCase() === 'other') || others[0];
            row.moveTo = fallback.key;
            if (draft.openColor === row.key) draft.openColor = null;
            renderBudgetEditor();
            const used = draft.usage[row.original] || 0;
            setCategoryMessage(used ? `“${row.name.trim()}” will be removed when you save. Choose where its ${plural(used, 'expense')} go.` : `“${row.name.trim()}” will be removed when you save.`, '');
            focusInRow(row.key, used ? '[data-move]' : '[data-restore]');
        } else if (e.target.closest('[data-restore]')) {
            row.deleted = false;
            row.moveTo = null;
            renderBudgetEditor();
            setCategoryMessage('', '');
            focusInRow(row.key, '[data-name]');
        }
    }

    function handleEditorKeydown(e) {
        const swatch = e.target.closest('.swatch');
        if (swatch && ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            const all = $$('.swatch', swatch.parentElement);
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
            all[(all.indexOf(swatch) + step + all.length) % all.length].focus();
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            if (state.budgetDraft && state.budgetDraft.openColor) {
                const key = state.budgetDraft.openColor;
                syncDraftFromInputs();
                state.budgetDraft.openColor = null;
                renderBudgetEditor();
                focusInRow(key, '[data-color-toggle]');
            } else {
                closeBudgetEditor();
            }
        }
    }

    function saveBudgetEditor(e) {
        e.preventDefault();
        syncDraftFromInputs();
        const draft = state.budgetDraft;
        const live = liveRows();
        if (!live.length) { setCategoryMessage('Keep at least one category.', 'error'); return; }

        let error = null;
        let bad = null;
        const seen = new Set();
        live.forEach((row) => {
            const li = $(`#budgetEditList [data-row="${row.key}"]`);
            const nameEl = li.querySelector('[data-name]');
            const budgetEl = li.querySelector('[data-budget]');
            const name = row.name.trim().replace(/\s+/g, ' ');
            let msg = null;
            if (!name) msg = 'Every category needs a name.';
            else if (name.length > MAX_CATEGORY_LENGTH) msg = `Keep names to ${MAX_CATEGORY_LENGTH} characters or fewer.`;
            else if (seen.has(name.toLowerCase())) msg = `Two categories are named “${name}”. Give each a different name.`;
            seen.add(name.toLowerCase());
            nameEl.setAttribute('aria-invalid', String(!!msg));
            if (msg && !error) { error = msg; bad = nameEl; }
            row.cleanName = name;

            const raw = row.budget.trim();
            row.cents = raw ? parseAmount(raw) : 0;
            const budgetBad = Number.isNaN(row.cents);
            budgetEl.setAttribute('aria-invalid', String(budgetBad));
            if (budgetBad && !error) { error = 'Budgets must be amounts above ₱0, with up to two decimals. Leave a field empty for no budget.'; bad = budgetEl; }
        });
        if (error) { setCategoryMessage(error, 'error'); bad.focus(); return; }

        const snapshot = {
            expenses: state.expenses.map((x) => ({ ...x })),
            categories: state.categories.slice(),
            budgets: { ...state.budgets },
            colors: { ...state.colors },
            filterCat: state.filterCat
        };

        // Old name -> new name, for renamed categories and for removed ones (their destination).
        const rename = {};
        live.forEach((r) => { if (r.original) rename[r.original] = r.cleanName; });
        let moved = 0;
        draft.rows.filter((r) => r.deleted && r.original).forEach((r) => {
            const target = draftRow(r.moveTo);
            const dest = target && !target.deleted ? target : live[0];
            rename[r.original] = dest.cleanName;
            moved += draft.usage[r.original] || 0;
        });
        const mapName = (n) => (n && rename[n]) || n;

        state.expenses.forEach((x) => { x.category = mapName(x.category); });
        state.categories = live.map((r) => r.cleanName);
        state.budgets = {};
        state.colors = {};
        live.forEach((r) => {
            if (r.cents) state.budgets[r.cleanName] = r.cents / 100;
            state.colors[r.cleanName] = r.slot;
        });
        state.filterCat = state.categories.includes(mapName(state.filterCat)) ? mapName(state.filterCat) : '';
        state.lastCategory = mapName($('#category').value || state.lastCategory);
        $('#category').value = '';
        state.editingId = null;

        saveExpenses();
        saveCategories();
        saveBudgets();
        saveColors();
        remove(KEYS.sampleBudgets);
        state.budgetDraft = null;
        setCategoryMessage('', '');
        render();
        toast(moved ? `Categories saved. Moved ${plural(moved, 'expense')}.` : 'Categories saved.', {
            timeout: 8000,
            action: {
                label: 'Undo',
                fn: () => {
                    Object.assign(state, snapshot);
                    saveExpenses(); saveCategories(); saveBudgets(); saveColors();
                    render();
                }
            }
        });
        $('#editBudgetsBtn').focus();
    }

    function setCategoryMessage(text, type) {
        const el = $('#newCategoryMsg');
        el.textContent = text;
        el.className = 'mt-1.5 min-h-[1rem] text-xs ' +
            (type === 'error' ? 'text-red-600 dark:text-red-400' : type === 'success' ? 'text-emerald-700 dark:text-emerald-400' : 'muted');
    }

    function addCategory() {
        const input = $('#newCategory');
        const name = input.value.trim().replace(/\s+/g, ' ');
        const draft = state.budgetDraft;
        syncDraftFromInputs();
        const live = liveRows();
        const clash = live.find((r) => r.name.trim().toLowerCase() === name.toLowerCase());
        input.setAttribute('aria-invalid', 'false');
        let msg = null;
        if (!name) msg = 'Type a category name first.';
        else if (name.length > MAX_CATEGORY_LENGTH) msg = `Keep it to ${MAX_CATEGORY_LENGTH} characters or fewer.`;
        else if (clash) msg = `“${clash.name.trim()}” already exists.`;
        if (msg) { setCategoryMessage(msg, 'error'); input.setAttribute('aria-invalid', 'true'); input.focus(); return; }

        const taken = new Set(live.map((r) => r.slot));
        const row = { key: newRowKey(), original: null, name, budget: '', slot: pickSlot(name, taken), deleted: false, moveTo: null };
        const otherIdx = draft.rows.findIndex((r) => !r.deleted && r.name.trim().toLowerCase() === 'other');
        if (otherIdx === -1) draft.rows.push(row); else draft.rows.splice(otherIdx, 0, row);
        input.value = '';
        renderBudgetEditor();
        setCategoryMessage(`Added “${name}”. Save to keep it.`, 'success');
        focusInRow(row.key, '[data-budget]');
    }

    // Data menu: CSV, sample data, delete all ------------------------------

    function csvCell(value) {
        let s = String(value);
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
        if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
        return s;
    }

    function exportCSV() {
        if (!state.expenses.length) { toast('Nothing to export yet.'); return; }
        const rows = [['Date', 'Description', 'Category', 'Amount (PHP)']];
        state.expenses.slice().sort((a, b) => a.date.localeCompare(b.date))
            .forEach((e) => rows.push([e.date, e.description, e.category, e.amount.toFixed(2)]));
        const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `expenses-${todayISO()}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Exported ${plural(state.expenses.length, 'expense')}.`);
    }

    function parseCSV(text) {
        const rows = [];
        let row = [];
        let cell = '';
        let quoted = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (quoted) {
                if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
                else if (ch === '"') quoted = false;
                else cell += ch;
            } else if (ch === '"') quoted = true;
            else if (ch === ',') { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                row.push(cell); rows.push(row); row = []; cell = '';
            } else cell += ch;
        }
        if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
        return rows.filter((r) => r.some((c) => c.trim() !== ''));
    }

    async function importCSV(file) {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast('That file is larger than 5 MB. Choose a smaller CSV.'); return; }
        let text;
        try { text = await file.text(); } catch (e) { toast('Couldn’t read that file.'); return; }
        const rows = parseCSV(text.replace(/^﻿/, ''));
        if (!rows.length) { toast('That CSV is empty.'); return; }

        let cols = { date: 0, description: 1, category: 2, amount: 3 };
        const header = rows[0].map((h) => h.trim().toLowerCase());
        if (header.some((h) => h.startsWith('date')) && header.some((h) => h.startsWith('amount'))) {
            cols = {
                date: header.findIndex((h) => h.startsWith('date')),
                description: header.findIndex((h) => h.startsWith('desc')),
                category: header.findIndex((h) => h.startsWith('cat')),
                amount: header.findIndex((h) => h.startsWith('amount'))
            };
            rows.shift();
        }

        const existing = new Set(state.expenses.map((e) => `${e.date}|${e.description}|${e.category}|${toCents(e.amount)}`));
        const unquote = (s) => (/^'[=+\-@]/.test(s) ? s.slice(1) : s);
        let added = 0;
        let skipped = 0;
        let latest = '';
        rows.forEach((r) => {
            const date = (r[cols.date] || '').trim();
            const description = unquote((r[cols.description] || '').trim()).slice(0, 80);
            let category = unquote((r[cols.category] || '').trim()).replace(/\s+/g, ' ') || 'Other';
            const cents = parseAmount(r[cols.amount] || '');
            if (!isValidISO(date) || !description || Number.isNaN(cents)) { skipped++; return; }
            if (category.length > MAX_CATEGORY_LENGTH) category = category.slice(0, MAX_CATEGORY_LENGTH).trim();
            const known = findCategory(category);
            if (known) category = known; else insertCategory(category);
            const k = `${date}|${description}|${category}|${cents}`;
            if (existing.has(k)) { skipped++; return; }
            existing.add(k);
            state.expenses.push({ id: newId(), description, amount: cents / 100, category, date, createdAt: new Date().toISOString() });
            added++;
            if (date > latest) latest = date;
        });

        if (!added) { toast(`No new expenses found${skipped ? ` (${plural(skipped, 'row')} skipped)` : ''}.`); return; }
        saveExpenses();
        saveCategories();
        if (!monthData(state.month).list.length && latest) state.month = monthKeyOf(latest);
        render();
        toast(`Imported ${plural(added, 'expense')}${skipped ? `, skipped ${plural(skipped, 'row')} (invalid or duplicate)` : ''}.`);
    }

    /** Small deterministic PRNG so the sample data is stable between loads. */
    function mulberry32(seed) {
        return () => {
            seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
            let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    function loadSampleData() {
        const rand = mulberry32(20261227);
        const jitter = (base, spread) => Math.round((base + (rand() - 0.5) * 2 * spread) * 100) / 100;
        const today = todayISO();
        const nowKey = currentMonthKey();
        const items = [];
        const add = (monthKey, day, description, category, amount) => {
            const d = Math.min(day, daysInMonth(monthKey));
            const date = `${monthKey}-${pad(d)}`;
            if (date > today) return;
            items.push({ id: newId(), description, category, amount, date, sample: true, createdAt: new Date().toISOString() });
        };

        for (let i = 5; i >= 0; i--) {
            const k = shiftMonth(nowKey, -i);
            const growth = 1 + (5 - i) * 0.04;
            add(k, 2, 'AWS Lightsail', 'Hosting', jitter(1450 * growth, 120));
            add(k, 3, 'DigitalOcean droplet', 'Hosting', 620);
            if (i % 3 === 0) add(k, 14, 'Domain renewal (.dev)', 'Hosting', 780);
            add(k, 5, 'GitHub Copilot', 'Tools', 560);
            add(k, 9, 'Notion Plus', 'Tools', 570);
            if (i % 2 === 0) add(k, 18, 'JetBrains All Products', 'Tools', 1450);
            add(k, 7, 'Figma Professional', 'Software', 900);
            add(k, 11, 'ChatGPT Plus', 'Software', 1150);
            if (i === 0 || i === 3) add(k, 21, 'Adobe Creative Cloud', 'Software', 2350);
            if (i === 0) add(k, 24, 'Mobbin yearly', 'Software', 1690);
            if (i % 2 === 1) add(k, 12, 'Udemy course', 'Courses', jitter(549, 100));
            if (i === 1 || i === 4) add(k, 16, 'Frontend Masters', 'Courses', 2200);
            add(k, 15, 'Coworking day passes', 'Other', jitter(900, 300));
            if (i % 2 === 0) add(k, 25, 'Mobile data top-up', 'Other', 499);
        }

        state.expenses.push(...items);
        items.forEach((x) => { if (!findCategory(x.category)) insertCategory(x.category); });
        saveExpenses();
        saveCategories();

        if (!Object.keys(state.budgets).length) {
            state.budgets = { Hosting: 3500, Tools: 3000, Software: 4500, Courses: 2500, Other: 1800 };
            Object.keys(state.budgets).forEach((c) => { if (!state.categories.includes(c)) delete state.budgets[c]; });
            saveBudgets();
            write(KEYS.sampleBudgets, true);
        }
        state.month = nowKey;
        render();
        toast(`Loaded ${plural(items.length, 'sample expense')} across 6 months.`);
    }

    function removeSampleData() {
        const before = state.expenses.length;
        state.expenses = state.expenses.filter((e) => !e.sample);
        saveExpenses();
        if (read(KEYS.sampleBudgets, false, (v) => v === true)) {
            state.budgets = {};
            saveBudgets();
            remove(KEYS.sampleBudgets);
        }
        render();
        toast(`Removed ${plural(before - state.expenses.length, 'sample expense')}.`);
    }

    function deleteAllData() {
        const dialog = $('#confirmDialog');
        if (typeof dialog.showModal !== 'function') return;
        dialog.returnValue = '';
        dialog.showModal();
        dialog.addEventListener('close', function onClose() {
            dialog.removeEventListener('close', onClose);
            if (dialog.returnValue !== 'confirm') return;
            const snapshot = { expenses: state.expenses, categories: state.categories, budgets: state.budgets, colors: state.colors };
            [KEYS.expenses, KEYS.categories, KEYS.budgets, KEYS.colors, KEYS.sampleBudgets].forEach(remove);
            state.expenses = [];
            state.categories = DEFAULT_CATEGORIES.slice();
            state.budgets = {};
            state.colors = {};
            state.filterCat = '';
            state.search = '';
            $('#searchInput').value = '';
            state.budgetDraft = null;
            state.editingId = null;
            render();
            toast('All data deleted.', {
                timeout: 8000,
                action: {
                    label: 'Undo',
                    fn: () => {
                        Object.assign(state, snapshot);
                        saveExpenses(); saveCategories(); saveBudgets(); saveColors();
                        render();
                    }
                }
            });
        });
    }

    // ------------------------------------------------------------------
    // Toasts
    // ------------------------------------------------------------------

    function toast(message, { action = null, timeout = 5000 } = {}) {
        const host = $('#toasts');
        while (host.children.length >= 3) host.firstElementChild.remove();
        const el = document.createElement('div');
        el.className = 'toast';
        const text = document.createElement('span');
        text.textContent = message;
        el.appendChild(text);
        let timer;
        const dismiss = () => {
            clearTimeout(timer);
            el.classList.add('is-leaving');
            setTimeout(() => el.remove(), 200);
        };
        if (action) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = action.label;
            btn.addEventListener('click', () => { dismiss(); action.fn(); });
            el.appendChild(btn);
        }
        const close = document.createElement('button');
        close.type = 'button';
        close.setAttribute('aria-label', 'Dismiss notification');
        close.className = '!text-current opacity-60 hover:opacity-100';
        close.innerHTML = icon('i-x', 'h-3.5 w-3.5');
        close.addEventListener('click', dismiss);
        el.appendChild(close);
        // Pause while hovered or focused so the action stays reachable
        const start = () => { timer = setTimeout(dismiss, timeout); };
        el.addEventListener('mouseenter', () => clearTimeout(timer));
        el.addEventListener('mouseleave', start);
        el.addEventListener('focusin', () => clearTimeout(timer));
        el.addEventListener('focusout', start);
        host.appendChild(el);
        start();
    }

    // ------------------------------------------------------------------
    // Theme
    // ------------------------------------------------------------------

    function updateThemeButton() {
        const dark = document.documentElement.classList.contains('dark');
        $('#themeToggle').setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    }

    function toggleTheme() {
        const dark = document.documentElement.classList.toggle('dark');
        try { localStorage.setItem(KEYS.theme, dark ? 'dark' : 'light'); } catch (e) { /* ignore */ }
        updateThemeButton();
    }

    // ------------------------------------------------------------------
    // Data menu
    // ------------------------------------------------------------------

    function openMenu() {
        const menu = $('#dataMenu');
        menu.hidden = false;
        $('#dataMenuBtn').setAttribute('aria-expanded', 'true');
        const first = menu.querySelector('[role="menuitem"]');
        if (first) first.focus();
    }

    function closeMenu(returnFocus) {
        const menu = $('#dataMenu');
        if (menu.hidden) return;
        menu.hidden = true;
        $('#dataMenuBtn').setAttribute('aria-expanded', 'false');
        if (returnFocus) $('#dataMenuBtn').focus();
    }

    function runAction(action) {
        switch (action) {
            case 'export': exportCSV(); break;
            case 'import': $('#importFile').click(); break;
            case 'sample':
                if (state.expenses.some((e) => e.sample)) removeSampleData(); else loadSampleData();
                break;
            case 'remove-sample': removeSampleData(); break;
            case 'clear': deleteAllData(); break;
            case 'edit-budgets': openBudgetEditor(); $('#catHeading').scrollIntoView({ block: 'center' }); break;
            case 'clear-filters':
                state.search = '';
                state.filterCat = '';
                $('#searchInput').value = '';
                renderCategories();
                renderCategorySelects();
                renderTransactions();
                $('#searchInput').focus();
                break;
            default: break;
        }
    }

    function focusQuickAdd() {
        const form = $('#expenseForm');
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        form.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
        $('#description').focus({ preventScroll: true });
    }

    // ------------------------------------------------------------------
    // Events
    // ------------------------------------------------------------------

    function bindEvents() {
        $('#expenseForm').addEventListener('submit', addExpense);
        $('#expenseForm').addEventListener('input', (e) => {
            if (e.target.getAttribute('aria-invalid') === 'true') {
                e.target.setAttribute('aria-invalid', 'false');
                if (!$('#expenseForm [aria-invalid="true"]')) $('#formError').classList.add('hidden');
            }
        });

        $('#addExpenseBtn').addEventListener('click', focusQuickAdd);
        $('#themeToggle').addEventListener('click', toggleTheme);

        $$('[data-month-step]').forEach((btn) => btn.addEventListener('click', () => setMonth(shiftMonth(state.month, Number(btn.dataset.monthStep)))));
        $$('[data-month-today]').forEach((btn) => btn.addEventListener('click', () => setMonth(currentMonthKey())));

        // Trend bars: open month; tooltip on hover and focus
        const trend = $('#trendChart');
        trend.addEventListener('click', (e) => {
            const col = e.target.closest('[data-month]');
            if (col) setMonth(col.dataset.month);
        });
        const showTip = (col) => {
            hideTip();
            if (!col) return;
            const plot = trend.querySelector('.trend-plot');
            const bar = col.querySelector('.trend-bar');
            const tip = document.createElement('div');
            tip.className = 'trend-tip';
            tip.setAttribute('aria-hidden', 'true');
            tip.textContent = col.dataset.tip;
            const pr = plot.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const x = br.left + br.width / 2 - pr.left;
            tip.style.left = `${Math.max(48, Math.min(pr.width - 48, x))}px`;
            tip.style.top = `${br.top - pr.top}px`;
            plot.appendChild(tip);
        };
        const hideTip = () => { const t = trend.querySelector('.trend-tip'); if (t) t.remove(); };
        trend.addEventListener('mouseover', (e) => { const col = e.target.closest('[data-month]'); if (col) showTip(col); });
        trend.addEventListener('mouseleave', hideTip);
        trend.addEventListener('focusin', (e) => showTip(e.target.closest('[data-month]')));
        trend.addEventListener('focusout', hideTip);

        // Categories: click filters transactions; hover/focus highlights the share bar
        const catList = $('#categoryList');
        catList.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-filter-cat]');
            if (btn) toggleFilterCategory(btn.dataset.filterCat);
        });
        const highlight = (cat) => {
            const bar = $('#shareBar');
            bar.classList.toggle('is-focused', !!cat);
            $$('span', bar).forEach((s) => s.classList.toggle('is-active', s.dataset.cat === cat));
        };
        catList.addEventListener('mouseover', (e) => { const row = e.target.closest('[data-cat]'); highlight(row ? row.dataset.cat : null); });
        catList.addEventListener('mouseleave', () => highlight(null));
        catList.addEventListener('focusin', (e) => { const row = e.target.closest('[data-cat]'); highlight(row ? row.dataset.cat : null); });
        catList.addEventListener('focusout', () => highlight(null));

        $('#editBudgetsBtn').addEventListener('click', openBudgetEditor);
        $('#cancelBudgetsBtn').addEventListener('click', closeBudgetEditor);
        $('#budgetForm').addEventListener('submit', saveBudgetEditor);
        $('#addCategoryBtn').addEventListener('click', addCategory);
        $('#newCategory').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); addCategory(); }
        });
        $('#budgetEditList').addEventListener('click', handleEditorClick);
        $('#budgetForm').addEventListener('keydown', handleEditorKeydown);

        // Transactions
        let searchTimer;
        $('#searchInput').addEventListener('input', (e) => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => { state.search = e.target.value; renderTransactions(); }, 120);
        });
        $('#filterCategory').addEventListener('change', (e) => {
            state.filterCat = e.target.value;
            renderCategories();
            renderTransactions();
        });
        $$('.sort-btn').forEach((btn) => btn.addEventListener('click', () => setSort(btn.dataset.sort)));

        const txBody = $('#txBody');
        txBody.addEventListener('click', (e) => {
            const edit = e.target.closest('[data-edit]');
            const del = e.target.closest('[data-delete]');
            if (edit) startEdit(edit.dataset.edit);
            else if (del) deleteExpense(del.dataset.delete);
            else if (e.target.closest('[data-cancel-edit]')) cancelEdit();
        });
        txBody.addEventListener('submit', (e) => {
            if (e.target.matches('.edit-form')) { e.preventDefault(); saveEdit(e.target); }
        });
        txBody.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && state.editingId) { e.preventDefault(); cancelEdit(); }
        });

        // Delegated data-action buttons (empty states, banner, meter text)
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-action]');
            if (!btn) return;
            const inMenu = btn.closest('#dataMenu');
            if (inMenu) closeMenu(false);
            runAction(btn.dataset.action);
        });

        // Data menu
        $('#dataMenuBtn').addEventListener('click', () => ($('#dataMenu').hidden ? openMenu() : closeMenu(true)));
        $('#dataMenu').addEventListener('keydown', (e) => {
            const items = $$('#dataMenu [role="menuitem"]');
            const i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
            else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
            else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
            else if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
            else if (e.key === 'Tab') closeMenu(false);
        });
        document.addEventListener('pointerdown', (e) => {
            if (!e.target.closest('#dataMenu, #dataMenuBtn')) closeMenu(false);
        });
        $('#importFile').addEventListener('change', (e) => {
            importCSV(e.target.files[0]);
            e.target.value = '';
        });

        // Keyboard shortcuts: N = new expense, / = search
        document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
            const t = e.target;
            if (t.closest && t.closest('input, textarea, select, [contenteditable="true"], dialog')) return;
            if (e.key === 'n' || e.key === 'N') { e.preventDefault(); focusQuickAdd(); }
            else if (e.key === '/') { e.preventDefault(); $('#searchInput').focus(); }
        });

        // Follow the OS theme until the person picks one
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        mq.addEventListener('change', (e) => {
            let saved = null;
            try { saved = localStorage.getItem(KEYS.theme); } catch (err) { /* ignore */ }
            if (saved) return;
            document.documentElement.classList.toggle('dark', e.matches);
            updateThemeButton();
        });

        // Keep several open tabs in sync
        window.addEventListener('storage', (e) => {
            if ([KEYS.expenses, KEYS.categories, KEYS.budgets, KEYS.colors].includes(e.key)) {
                load();
                render();
            }
        });

        // Roll over to the new month if the page stays open past midnight
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                const dateInput = $('#date');
                if (dateInput.value < todayISO() && dateInput.dataset.auto === 'true') dateInput.value = todayISO();
                renderStatus();
            }
        });
        $('#date').addEventListener('input', (e) => { e.target.dataset.auto = 'false'; });
    }

    // ------------------------------------------------------------------
    // Start
    // ------------------------------------------------------------------

    function init() {
        load();
        const dateInput = $('#date');
        dateInput.value = todayISO();
        dateInput.dataset.auto = 'true';
        updateThemeButton();
        bindEvents();
        render();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
