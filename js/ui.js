// js/ui.js — ФИНАЛЬНАЯ ВЕРСИЯ
// ★ ДОБАВЛЕНО: onSupersetDateChange (была пропущена).
// ★ ДОБАВЛЕНО: renderMissingPools() — карточка отсутствующих валидаций на странице Уведомления.
// ★ ИСПРАВЛЕНО: Проценты по типам ошибок считаются от общего числа фрагментов.
// ★ ИСПРАВЛЕНО: renderUpcomingEvents корректно показывает пересекающиеся отпуска.
// ★ ПРОЕКТЫ В СУПЕРСЕТЕ: фильтруются через state.superset._mainProjects в superset.js.
// ★ ИСПРАВЛЕНО (целевое качество): учитывает выбранный проект (state.currentTab).
// ★ ИСПРАВЛЕНО (целевое качество): учитывает фильтры сверху по пулу (state.filterState.pool)
//    и по датам (filterDateFrom / filterDateTo). Нормы пересобираются по отфильтрованным
//    строкам rawSuperset2/rawSuperset3 с дедупликацией по проекту (Set) — как в buildNorms.

import { state, ITEMS_PER_PAGE, MAIN_ITEMS_PER_PAGE } from './state.js';
import { applyFilters, matchesTab } from './data.js';
import {
    formatDate, updateLabel, escapeHtml, destroyChart, getVal, getValidationUrl,
    parseExcelDate, parseNorm
} from './utils.js';
import { applyFeedbackFilters } from './feedback.js';
import {
    applySupersetFilters, formatPeriod, getNormForDate, getNormsForPeriod,
    addNormEntry, getTable1Config, getTable2Config, getTable3Config, getTable4Config,
    getQualityDiscrepancies
} from './superset.js';

const CHART_COLORS = ['#f9d7d7', '#fce4c8', '#e1d9f9', '#d3e9fb', '#d4ebd9'];

const dataLabelsPlugin = {
    id: 'dataLabels',
    afterDatasetsDraw(chart) {
        const { ctx } = chart;
        ctx.save();
        chart.data.datasets.forEach((dataset, i) => {
            const meta = chart.getDatasetMeta(i);
            if (!meta.hidden && dataset.showLabels !== false && meta.type === 'bar') {
                meta.data.forEach((element, index) => {
                    const val = dataset.data[index];
                    if (val != null && val !== 0 && typeof val === 'number') {
                        const height = element.base - element.y;
                        if (height < 15) return;

                        ctx.fillStyle = '#1f1f1f';
                        ctx.font = 'bold 11px sans-serif';
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';

                        let displayVal = dataset.isPercentage ? Number(val).toFixed(2) + '%' : val;
                        ctx.fillText(displayVal, element.x, element.y + (height / 2));
                    }
                });
            }
        });
        ctx.restore();
    }
};
Chart.register(dataLabelsPlugin);

export function switchMenu(menuId, btn) {
    state.currentMenu = menuId;
    document.querySelectorAll('.nav-icon').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');

    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    const sec = document.getElementById('section-' + menuId);
    if (sec) sec.classList.add('active');

    const topBar = document.getElementById('topBar');
    if (topBar) {
        topBar.style.display = (menuId === 'main') ? 'flex' : 'none';
    }

    if (menuId === 'main') {
        triggerFilterUpdate();
        applySupersetFilters();
        renderSupersetPage();
    }
    if (menuId === 'errors') renderErrorsTable();
    if (menuId === 'feedback') {
        if (window.renderCalendar) window.renderCalendar();
    }
    if (menuId === 'notifications') {
        renderNotificationsTable();
    }
}

export function switchTab(tabId, btn) {
    state.currentTab = tabId;
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    if (btn) btn.classList.add('active');

    state.pagination.mainData = 1;
    state.pagination.superset1 = 1;
    state.pagination.superset2 = 1;
    state.pagination.superset3 = 1;
    state.pagination.superset4 = 1;

    if (state.currentMenu === 'main') {
        triggerFilterUpdate();
        applySupersetFilters();
        renderSupersetPage();
    }
    if (state.currentMenu === 'errors') renderErrorsTable();
    if (state.currentMenu === 'notifications') renderNotificationsTable();
}

export function buildProjectTabs() {
    const tabsContainer = document.getElementById('projectTabs');
    if (!tabsContainer) return;

    const projectSet = new Set();
    for (const r of state.processedData) {
        if (!r.project) continue;
        const name = String(r.project).replace(/_validate$/, '').trim();
        if (name) projectSet.add(name);
    }

    const supersetProjects = new Set();
    for (const arr of [state.rawSuperset1, state.rawSuperset2, state.rawSuperset3]) {
        for (const r of arr) {
            const proj = getVal(r, 'Проект');
            if (proj) supersetProjects.add(String(proj).trim());
        }
    }
    for (const sp of supersetProjects) {
        if (!sp.endsWith('_validate')) continue;
        const parent = sp.substring(0, sp.length - '_validate'.length).trim();
        if (projectSet.has(parent)) projectSet.add(sp);
    }

    const projects = Array.from(projectSet).sort();
    state.projects = projects;

    if (projects.length <= 1) {
        tabsContainer.style.display = 'none';
        tabsContainer.innerHTML = '';
        state.currentTab = 'all';
        return;
    }

    tabsContainer.style.display = 'flex';
    if (state.currentTab !== 'all' && !projects.includes(state.currentTab)) state.currentTab = 'all';

    let html = '<div class="tab ' + (state.currentTab === 'all' ? 'active' : '') + '" data-tab="all">Все</div>';
    for (const p of projects) {
        const safe = escapeHtml(p);
        const active = state.currentTab === p ? 'active' : '';
        html += '<div class="tab ' + active + '" data-tab="' + safe + '">' + safe + '</div>';
    }
    tabsContainer.innerHTML = html;
}

export function renderMarkersTasksStatus() {
    const container = document.getElementById('markersStatusList');
    if (!container) return;
    if (!state.rawMarkers || state.rawMarkers.length === 0) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }

    const valKeys = new Set();
    for (const v of state.rawValidation) {
        const taskId = getVal(v, 'task_id');
        const markerId = getVal(v, 'marker_id');
        if (taskId != null && markerId != null) {
            valKeys.add(String(taskId).trim() + '|' + String(markerId).trim());
        }
    }

    const tasksMap = new Map();
    for (const m of state.rawMarkers) {
        const taskName = getVal(m, 'Задача');
        if (!taskName) continue;
        const taskId = getVal(m, 'ID задачи');
        const markerId = getVal(m, 'ID разметчика');
        const key = (taskId != null && markerId != null)
            ? String(taskId).trim() + '|' + String(markerId).trim()
            : null;
        if (!tasksMap.has(taskName)) tasksMap.set(taskName, { pairs: new Set(), matched: new Set() });
        const entry = tasksMap.get(taskName);
        if (key) {
            entry.pairs.add(key);
            if (valKeys.has(key)) entry.matched.add(key);
        }
    }

    const tasks = [];
    for (const [name, entry] of tasksMap) {
        tasks.push({
            name,
            hasVal: entry.matched.size > 0,
            totalPairs: entry.pairs.size,
            matchedPairs: entry.matched.size
        });
    }

    tasks.sort((a, b) => {
        if (a.hasVal === b.hasVal) return a.name.localeCompare(b.name);
        return a.hasVal ? 1 : -1;
    });

    const withVal = tasks.filter(t => t.hasVal).length;
    const withoutVal = tasks.length - withVal;

    let html = '<div class="markers-status-summary">'
        + '<span style="color:var(--success)">✅ ' + withVal + '</span>'
        + '<span style="color:var(--danger)">❌ ' + withoutVal + '</span>'
        + '<span style="margin-left:auto; color:var(--muted)">Всего задач: ' + tasks.length + '</span>'
        + '</div><ul class="markers-status-items">';
    for (const t of tasks) {
        const icon = t.hasVal ? '✅' : '❌';
        const cls = t.hasVal ? 'ok' : 'bad';
        const pairsInfo = t.totalPairs > 0
            ? '<span class="markers-status-pairs">(' + t.matchedPairs + '/' + t.totalPairs + ')</span>'
            : '';
        html += '<li class="markers-status-item ' + cls + '" title="' + escapeHtml(t.name) + '">'
            + '<span class="markers-status-icon">' + icon + '</span>'
            + '<span class="markers-status-name">' + escapeHtml(t.name) + '</span>'
            + pairsInfo + '</li>';
    }
    html += '</ul>';

    container.innerHTML = html;
    container.style.display = 'block';
}

export function toggleDropdown(id) {
    const dropdown = document.getElementById(id + '_dropdown');
    if (!dropdown) return;
    const isOpen = dropdown.classList.contains('open');
    document.querySelectorAll('.ms-dropdown').forEach(d => d.classList.remove('open'));
    if (!isOpen) {
        dropdown.classList.add('open');
        const searchInput = dropdown.querySelector('.ms-search');
        if (searchInput) {
            searchInput.value = '';
            filterMsOptions(searchInput);
            setTimeout(() => searchInput.focus(), 50);
        }
    }
}

export function filterMsOptions(inputEl) {
    const dropdown = inputEl.closest('.ms-dropdown');
    if (!dropdown) return;
    const items = dropdown.querySelectorAll('.ms-item');
    const query = inputEl.value.toLowerCase();
    for (const item of items) {
        if (item.classList.contains('ms-all')) continue;
        item.style.display = item.textContent.toLowerCase().includes(query) ? 'flex' : 'none';
    }
}

export function toggleAll(containerId, stateKey) {
    const allCheckbox = document.getElementById(containerId + '_all');
    const checkboxes = document.querySelectorAll('#' + containerId + '_options input[type="checkbox"]');

    const setRef = stateKey === 'tasks' ? state.superset.filters.tasks : state.filterState[stateKey];
    if (!setRef) return;

    setRef.clear();
    for (const cb of checkboxes) {
        cb.checked = allCheckbox.checked;
        if (cb.checked) setRef.add(cb.value);
    }
    updateLabel(containerId, stateKey);

    if (stateKey === 'tasks') {
        state.pagination.superset1 = 1;
        state.pagination.superset2 = 1;
        state.pagination.superset3 = 1;
        state.pagination.superset4 = 1;
        applySupersetFilters();
        renderSupersetPage();
        return;
    }

    if (stateKey === 'feedbackPool') {
        applyFeedbackFilters();
    } else {
        const excl = ['fbFormPools', 'feedbackGroup', 'fbRecordMarkers', 'fbMarkerFilter'];
        if (!excl.includes(stateKey)) triggerFilterUpdate();
    }
}

export function onOptionChange(containerId, stateKey, value, isChecked) {
    if (isChecked) state.filterState[stateKey].add(value);
    else state.filterState[stateKey].delete(value);
    const allCheckbox = document.getElementById(containerId + '_all');
    const checkboxes = document.querySelectorAll('#' + containerId + '_options input[type="checkbox"]');
    allCheckbox.checked = Array.from(checkboxes).every(cb => cb.checked);
    updateLabel(containerId, stateKey);

    if (stateKey === 'feedbackPool') {
        applyFeedbackFilters();
    } else {
        const excl = ['fbFormPools', 'feedbackGroup', 'fbRecordMarkers', 'fbMarkerFilter'];
        if (!excl.includes(stateKey)) triggerFilterUpdate();
    }
}

export function populateMultiSelect(containerId, stateKey, values) {
    const optionsContainer = document.getElementById(containerId + '_options');
    if (!optionsContainer) return;
    state.filterState[stateKey].clear();
    document.getElementById(containerId + '_all').checked = false;
    optionsContainer.innerHTML = values.map(val => {
        const safe = escapeHtml(val);
        return `<label class="ms-item"><input type="checkbox" value="${safe}" onchange="onOptionChange('${containerId}', '${stateKey}', this.value, this.checked)"><span style="word-break: break-word;" title="${safe}">${safe}</span></label>`;
    }).join('');
    updateLabel(containerId, stateKey);
}

export function populateAllMultiSelects() {
    const pools = [...new Set(state.processedData.map(r => r.pool).filter(Boolean))].sort();
    const markers = [...new Set(state.processedData.map(r => r.marker).filter(Boolean))].sort();
    populateMultiSelect('msPool', 'pool', pools);
    populateMultiSelect('msMarker', 'marker', markers);
    populateMultiSelect('msResult', 'result', ['Ошибка', 'Рекомендация', 'Ошибки не выявлены']);
    populateMultiSelect('msFbPool', 'feedbackPool', pools);
    populateMultiSelect('msFbFormPools', 'fbFormPools', pools);
    populateMultiSelect('msFbRecordMarkers', 'fbRecordMarkers', markers);
    populateMultiSelect('msFbMarkerFilter', 'fbMarkerFilter', markers);
}

export function populateRecDatalists() {
    const projects = new Set();
    const pools = new Set();
    const markers = new Set();
    const validators = new Set();

    for (const r of state.processedData) {
        if (r.project) {
            const p = r.project.replace(/_validate$/, '').trim();
            if (p) projects.add(p);
        }
        if (r.pool) pools.add(r.pool);
        if (r.marker) markers.add(r.marker);
        if (r.validator) validators.add(r.validator);
    }

    const fill = (id, set) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = Array.from(set).sort().map(v => `<option value="${escapeHtml(v)}">`).join('');
    };

    fill('recProjectsList', projects);
    fill('recPoolsList', pools);
    fill('recMarkersList', markers);
    fill('recValidatorsList', validators);
    fill('qualProjectList', projects);
    fill('qualPoolList', pools);
}

export function addRecRow() {
    const tbody = document.getElementById('recTableBody');
    if (!tbody) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td><input type="date" class="rec-date" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><input type="text" class="rec-project" list="recProjectsList" placeholder="Проект" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><input type="text" class="rec-pool" list="recPoolsList" placeholder="Пул" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><input type="text" class="rec-marker" list="recMarkersList" placeholder="Почта" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><input type="text" class="rec-item" placeholder="item_id" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><input type="text" class="rec-interval" placeholder="0:00-1:00" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td><textarea class="rec-comment" placeholder="Текст комментария" rows="3"></textarea></td>
        <td><input type="text" class="rec-validator" list="recValidatorsList" placeholder="Почта" style="padding:8px; width:100%; border:1px solid #ddd; border-radius:6px;"></td>
        <td style="text-align:center; vertical-align:middle;"><button class="icon-btn danger" onclick="this.closest('tr').remove()" title="Удалить"><svg width="18" height="18" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg></button></td>
    `;
    tbody.appendChild(tr);
}

export function changePage(tableKey, page) {
    state.pagination[tableKey] = page;
    if (tableKey === 'mainData') buildTable();
    else if (tableKey === 'superset1') renderSupersetTable1();
    else if (tableKey === 'superset2') renderSupersetTable2();
    else if (tableKey === 'superset3') renderSupersetTable3();
    else if (tableKey === 'superset4') renderSupersetTable4();
}

function renderPaginationControls(controlsId, infoId, totalItems, tableKey) {
    const container = document.getElementById(controlsId);
    const info = document.getElementById(infoId);
    if (!container || !info) return;

    const limit = tableKey === 'mainData' ? MAIN_ITEMS_PER_PAGE : ITEMS_PER_PAGE;
    const totalPages = Math.ceil(totalItems / limit) || 1;
    let currentPage = state.pagination[tableKey] || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;
    state.pagination[tableKey] = currentPage;

    const start = totalItems === 0 ? 0 : (currentPage - 1) * limit + 1;
    const end = Math.min(currentPage * limit, totalItems);
    if (info) info.textContent = totalItems === 0 ? 'Показано 0 из 0' : `Показано ${start}-${end} из ${totalItems}`;

    let html = '';
    html += `<button class="page-btn" ${currentPage === 1 ? 'disabled' : ''} onclick="changePage('${tableKey}', ${currentPage - 1})">&lt;</button>`;

    for (let i = 1; i <= totalPages; i++) {
        if (totalPages > 7 && i > 2 && i < totalPages - 1 && Math.abs(i - currentPage) > 1) {
            if (i === 3) html += `<span style="padding: 0 5px; color: var(--muted); align-self: center;">...</span>`;
            continue;
        }
        html += `<button class="page-btn ${currentPage === i ? 'active' : ''}" onclick="changePage('${tableKey}', ${i})">${i}</button>`;
    }

    html += `<button class="page-btn" ${currentPage === totalPages ? 'disabled' : ''} onclick="changePage('${tableKey}', ${currentPage + 1})">&gt;</button>`;

    container.innerHTML = html;
}

export function triggerFilterUpdate() {
    if (state.currentMenu !== 'main') return;
    applyFilters();
    updateKPI();
    buildQualityChart();
    buildErrorChart();
    buildPoolQualityChart();
    buildDayQualityChart();
    buildErrorsByMarkerChart();
    buildTable();
}

// ===== ★ НОВОЕ: сбор норм с учётом фильтров «проект (таб) + пул + даты» =====
// Возвращает среднее уникальных норм или null, если по фильтрам ничего не нашлось.
// Дедупликация — по проекту (Set), как в buildNorms.
function collectFilteredNorms() {
    const normalizeProj = (p) => String(p || '').replace(/_validate$/, '').trim();
    const tab = state.currentTab;
    const mainSet = state.superset._mainProjects || new Set();
    const useMainSet = mainSet.size > 0;

    const matchProj = (p) => {
        const np = normalizeProj(p);
        if (!np) return false;
        if (tab && tab !== 'all') return np === normalizeProj(tab);
        if (useMainSet && !mainSet.has(np)) return false;
        return true;
    };

    const poolFilter = state.filterState.pool;
    const matchPool = (task) => {
        if (!poolFilter || poolFilter.size === 0) return true;
        return poolFilter.has(String(task || '').trim());
    };

    const dateFromStr = document.getElementById('filterDateFrom')?.value || '';
    const dateToStr = document.getElementById('filterDateTo')?.value || '';
    const fTime = dateFromStr ? new Date(dateFromStr).getTime() : null;
    const tTime = dateToStr ? new Date(dateToStr).getTime() + 86400000 : null;

    const matchDate = (d) => {
        if (!fTime && !tTime) return true;
        if (!d) return false;
        const t = d.getTime();
        if (fTime && t < fTime) return false;
        if (tTime && t > tTime) return false;
        return true;
    };
    const matchPeriod = (start, end) => {
        if (!fTime && !tTime) return true;
        const s = start ? start.getTime() : null;
        const e = end ? end.getTime() : null;
        if (s == null && e == null) return false;
        const rowStart = s != null ? s : e;
        const rowEnd = e != null ? e : s;
        if (fTime && rowEnd < fTime) return false;
        if (tTime && rowStart > tTime) return false;
        return true;
    };

    const byProject = {};

    for (const r of state.rawSuperset2) {
        const project = getVal(r, 'Проект');
        if (!matchProj(project)) continue;
        const task = getVal(r, 'Задача');
        if (!matchPool(task)) continue;
        const start = parseExcelDate(getVal(r, 'Дата начала'));
        const end = parseExcelDate(getVal(r, 'Дата окончания'));
        if (!matchPeriod(start, end)) continue;
        const norm = parseNorm(getVal(r, 'Норма качества'));
        if (norm === null) continue;
        const key = normalizeProj(project);
        if (!byProject[key]) byProject[key] = new Set();
        byProject[key].add(norm);
    }

    for (const r of state.rawSuperset3) {
        const project = getVal(r, 'Проект');
        if (!matchProj(project)) continue;
        const task = getVal(r, 'Задача');
        if (!matchPool(task)) continue;
        const date = parseExcelDate(getVal(r, 'Дата'));
        if (!matchDate(date)) continue;
        const norm = parseNorm(getVal(r, 'Норматив'));
        if (norm === null) continue;
        const key = normalizeProj(project);
        if (!byProject[key]) byProject[key] = new Set();
        byProject[key].add(norm);
    }

    const all = [];
    for (const p in byProject) byProject[p].forEach(n => all.push(n));
    if (all.length === 0) return null;
    return all.reduce((a, b) => a + b, 0) / all.length;
}

function hasActiveTopFilters() {
    if (state.filterState.pool && state.filterState.pool.size > 0) return true;
    const f = document.getElementById('filterDateFrom')?.value || '';
    const t = document.getElementById('filterDateTo')?.value || '';
    return f !== '' || t !== '';
}

// ★ ИСПРАВЛЕНО (целевое качество): единая точка получения «целевого качества»
// с учётом таба проекта и фильтров сверху (пул + даты).
// 1) Сначала пробуем пересчитать по отфильтрованным строкам rawSuperset2/3.
// 2) Если активен фильтр (пул/даты) и норм не нашлось — возвращаем null (в карточке «—»).
// 3) Если фильтров нет — fallback на byProject / globalAvg (как раньше).
export function getTargetQualityForCurrentTab() {
    const computed = collectFilteredNorms();
    if (computed !== null) return computed;
    if (hasActiveTopFilters()) return null;

    const tab = state.currentTab;
    if (tab && tab !== 'all') {
        let v = state.superset.norms.byProject[tab];
        if (v != null) return v;
        if (tab.endsWith('_validate')) {
            const parent = tab.slice(0, -'_validate'.length).trim();
            v = state.superset.norms.byProject[parent];
            if (v != null) return v;
        }
    }
    return state.superset.norms.globalAvg;
}

export function updateKPI() {
    const uniqueFiles = new Set();
    let totalFragments = 0;
    for (const r of state.filteredData) {
        if (r._type !== 'validation') continue;
        const fileKey = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '') + '|' + r.fragments;
        if (!uniqueFiles.has(fileKey)) {
            uniqueFiles.add(fileKey);
            totalFragments += (r.fragments || 0);
        }
    }

    const uniqueMarkers = new Set();
    let weightedErrorsCount = 0;
    const qualityKeys = new Set();
    let qualitySum = 0, qualityCount = 0;

    for (const r of state.filteredData) {
        if (r.marker) uniqueMarkers.add(r.marker);
        if (r.result === 'Ошибка') {
            const weight = r.errorType === 'Некритичная ошибка' ? 0.5 : 1;
            weightedErrorsCount += weight;
        }
        if (r.quality != null && isFinite(r.quality)) {
            const key = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
            if (!qualityKeys.has(key)) {
                qualityKeys.add(key);
                qualitySum += r.quality;
                qualityCount++;
            }
        }
    }

    const errorPercent = totalFragments > 0 ? (weightedErrorsCount / totalFragments) * 100 : 0;
    const avgQ = qualityCount ? qualitySum / qualityCount : null;
    const avgQPct = avgQ !== null ? avgQ * 100 : 0;
    const target = getTargetQualityForCurrentTab();

    const isRed = (target != null) && (errorPercent > 5) && (avgQPct < target);
    const isGreen = (target != null) && (errorPercent <= 5) && (avgQPct >= target);
    let qColorClass = 'val-brown';
    let errColorClass = 'val-brown';
    if (isRed) { qColorClass = 'val-red'; errColorClass = 'val-red'; }
    else if (isGreen) { qColorClass = 'val-green'; errColorClass = 'val-green'; }

    let activeTasks = state.superset.table1 || [];
    if (state.currentTab !== 'all') activeTasks = activeTasks.filter(r => r.project === state.currentTab);
    if (state.filterState.pool.size > 0) activeTasks = activeTasks.filter(r => state.filterState.pool.has(r.task));

    const filterFrom = document.getElementById('filterDateFrom')?.value;
    const filterTo = document.getElementById('filterDateTo')?.value;
    if (filterFrom || filterTo) {
        const fTime = filterFrom ? new Date(filterFrom).getTime() : null;
        const tTime = filterTo ? new Date(filterTo).getTime() + 86400000 : null;
        activeTasks = activeTasks.filter(r => {
            let rowStart = r.dateStart ? r.dateStart.getTime() : null;
            let rowEnd = r.dateEnd ? r.dateEnd.getTime() : null;
            if (fTime && rowEnd && rowEnd < fTime) return false;
            if (tTime && rowStart && rowStart > tTime) return false;
            return true;
        });
    }

    const parseHtmlNumberToFloatLocal = (val) => {
        if (val == null) return null;
        let s = String(val).trim().replace(/<[^>]*>/g, '').replace(/\./g, ',');
        if (!s) return null;
        const n = parseFloat(s.replace(',', '.'));
        return isNaN(n) ? null : n;
    };
    const parsePriceToFloatLocal = (val) => {
        if (val == null || val === '') return null;
        const s = String(val).replace(/\s+/g, '').replace(',', '.');
        const n = parseFloat(s);
        return isNaN(n) ? null : n;
    };
    const avgLocal = (arr) => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : null;

    const balls = activeTasks.map(r => parseHtmlNumberToFloatLocal(r.ballsPerHour)).filter(v => v !== null);
    const ballsPerHour = avgLocal(balls);
    const prods = activeTasks.map(r => parseHtmlNumberToFloatLocal(r.prodPerHour)).filter(v => v !== null);
    const prodPerHour = avgLocal(prods);
    const prices = activeTasks.map(r => parsePriceToFloatLocal(r.price)).filter(v => v !== null);
    const avgPrice = avgLocal(prices);

    const timesByTask = {};
    for (const r of activeTasks) {
        const p = parsePriceToFloatLocal(r.price);
        const b = parseHtmlNumberToFloatLocal(r.ballsPerHour);
        if (p === null || p <= 0 || b === null || b <= 0) continue;
        const t = (p * 60) / b;
        const key = (r.project || '') + '|' + (r.task || '');
        if (!timesByTask[key]) timesByTask[key] = [];
        timesByTask[key].push(t);
    }
    const taskAverages = Object.values(timesByTask).map(avgLocal).filter(a => a !== null);
    const avgTime = avgLocal(taskAverages);

    const { dateFrom, dateTo } = state.superset.filters;
    const norms = getNormsForPeriod(dateFrom, dateTo);

    let normValuesHtml = '';
    if (norms.length === 1) {
        normValuesHtml = `<div class="value val-brown">${norms[0].value.toFixed(0)}</div>`;
    } else {
        normValuesHtml = '<div class="norm-values-multi">';
        for (const n of norms) {
            normValuesHtml += `<div class="norm-value-item">
                <div class="value val-brown">${n.value.toFixed(0)}</div>
                ${n.label ? `<div class="norm-label">${escapeHtml(n.label)}</div>` : ''}
            </div>`;
        }
        normValuesHtml += '</div>';
    }

    const container = document.getElementById('mainKpisContainer');
    if (!container) return;

    container.innerHTML = `
        <div class="kpi-card">
            <div class="label">Целевое качество</div>
            <div class="value val-brown">${target != null ? target.toFixed(2) + '%' : '—'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Качество</div>
            <div class="value ${qColorClass}">${avgQ !== null ? avgQPct.toFixed(2) + '%' : '—'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Ошибок</div>
            <div class="value ${errColorClass}">${errorPercent.toFixed(2) + '%'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Разметчиков</div>
            <div class="value val-brown">${uniqueMarkers.size}</div>
        </div>
        <div class="kpi-card">
            <button class="norm-edit-btn" onclick="editSupersetNorm()" title="Редактировать">
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
            </button>
            <div class="label">Норма, у.е./час</div>
            ${normValuesHtml}
        </div>
        <div class="kpi-card">
            <div class="label">Факт, у.е./час</div>
            <div class="value val-brown">${ballsPerHour != null ? ballsPerHour.toFixed(1) : '—'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Стоимость, у.е.</div>
            <div class="value val-brown">${avgPrice != null ? avgPrice.toFixed(2) : '—'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Среднее время разметки, мин</div>
            <div class="value val-brown">${avgTime != null ? avgTime.toFixed(1) : '—'}</div>
        </div>
        <div class="kpi-card">
            <div class="label">Коэффициент</div>
            <div class="value val-brown">${prodPerHour != null ? prodPerHour.toFixed(2) : '—'}</div>
        </div>
    `;
}

function targetLinesForLabels(labels) {
    const target = getTargetQualityForCurrentTab();
    if (target != null) {
        return [{ label: 'Целевое', data: Array(labels.length).fill(target), type: 'line', borderDash: [5, 5], borderColor: '#1f1f1f', borderWidth: 2, pointRadius: 0, order: 1 }];
    }
    return [];
}

export function buildQualityChart() {
    destroyChart(state.charts.quality);
    const byMarker = {};
    const qualityKeys = new Set();
    for (const r of state.filteredData) {
        if (r.marker && r.quality != null && isFinite(r.quality)) {
            const key = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
            if (!qualityKeys.has(key)) {
                qualityKeys.add(key);
                (byMarker[r.marker] = byMarker[r.marker] || []).push(r.quality);
            }
        }
    }
    const labels = Object.keys(byMarker).sort();
    const values = labels.map(m => (byMarker[m].reduce((a, b) => a + b, 0) / byMarker[m].length) * 100);
    const datasets = [
        { label: 'Ср. качество, %', data: values, backgroundColor: '#d4ebd9', borderRadius: 8, order: 2, showLabels: true, isPercentage: true },
        ...targetLinesForLabels(labels)
    ];
    const canvas = document.getElementById('chartQuality');
    if (!canvas) return;

    state.charts.quality = new Chart(canvas, {
        type: 'bar',
        data: { labels: labels.map(l => l.length > 25 ? l.slice(0, 22) + '…' : l), datasets },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#1f1f1f' } } }, scales: { y: { beginAtZero: true, max: 100, grid: { color: '#f0f0f0' }, ticks: { callback: v => v + '%', color: '#7a7a7a' } }, x: { grid: { display: false }, ticks: { color: '#7a7a7a' } } } }
    });
}

export function buildErrorChart() {
    destroyChart(state.charts.errors);
    const byType = {};
    for (const r of state.filteredData) {
        if (!r.errorType) continue;
        byType[r.errorType] = (byType[r.errorType] || 0) + 1;
    }
    const canvas = document.getElementById('chartErrors');
    if (!canvas) return;
    const labels = Object.keys(byType);
    state.charts.errors = new Chart(canvas, {
        type: 'doughnut',
        data: { labels: labels, datasets: [{ data: Object.values(byType), backgroundColor: CHART_COLORS, borderWidth: 0 }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '50%', plugins: { legend: { position: 'bottom', labels: { color: '#1f1f1f' } }, dataLabels: { showLabels: false } } }
    });
}

export function buildPoolQualityChart() {
    destroyChart(state.charts.poolQuality);
    const byPool = {};
    const qualityKeys = new Set();
    for (const r of state.filteredData) {
        if (r.pool && r.quality != null && isFinite(r.quality)) {
            const key = (r.pool || '') + '|' + (r.marker || '') + '|' + (r.project || '') + '|' + (r.fileName || '');
            if (!qualityKeys.has(key)) {
                qualityKeys.add(key);
                (byPool[r.pool] = byPool[r.pool] || []).push(r.quality);
            }
        }
    }
    const labels = Object.keys(byPool).sort();
    const values = labels.map(p => (byPool[p].reduce((a, b) => a + b, 0) / byPool[p].length) * 100);
    const target = getTargetQualityForCurrentTab();
    const datasets = [
        { label: 'Ср. качество, %', data: values, borderColor: '#1f1f1f', backgroundColor: 'rgba(31, 31, 31, 0.05)', tension: .4, fill: true, pointRadius: 4, pointBackgroundColor: '#fff', pointBorderWidth: 2, order: 2 }
    ];
    if (target != null) {
        datasets.push({ label: 'Целевое', data: labels.map(() => target), borderColor: '#e55555', borderDash: [5, 5], borderWidth: 2, pointRadius: 0, order: 1 });
    }
    const canvas = document.getElementById('chartPoolQuality');
    if (!canvas) return;

    state.charts.poolQuality = new Chart(canvas, {
        type: 'line',
        data: { labels: labels.map(l => l.length > 30 ? l.slice(0, 27) + '…' : l), datasets },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#1f1f1f' } } }, scales: { y: { beginAtZero: true, max: 100, grid: { color: '#f0f0f0' }, ticks: { callback: v => v + '%', color: '#7a7a7a' } }, x: { grid: { display: false }, ticks: { color: '#7a7a7a' } } } }
    });
}

export function buildDayQualityChart() {
    destroyChart(state.charts.dayQuality);
    const byDate = {};
    const qualityKeys = new Set();
    for (const r of state.filteredData) {
        if (r.date && r.quality != null && isFinite(r.quality)) {
            const d = new Date(r.date);
            if (isNaN(d.getTime())) continue;
            const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            const k = formatDate(r.date);
            const key = k + '|' + (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
            if (!qualityKeys.has(key)) {
                qualityKeys.add(key);
                if (!byDate[k]) byDate[k] = { iso, values: [] };
                byDate[k].values.push(r.quality);
            }
        }
    }
    const sortedKeys = Object.keys(byDate).sort((a, b) => byDate[a].iso.localeCompare(byDate[b].iso));
    const labels = sortedKeys;
    const values = sortedKeys.map(k => (byDate[k].values.reduce((a, b) => a + b, 0) / byDate[k].values.length) * 100);

    const target = getTargetQualityForCurrentTab();
    const datasets = [
        { label: 'Ср. качество, %', data: values, borderColor: '#1f1f1f', backgroundColor: 'rgba(31, 31, 31, 0.05)', tension: .4, fill: true, pointRadius: 4, pointBackgroundColor: '#fff', pointBorderWidth: 2, order: 2 }
    ];
    if (target != null) {
        datasets.push({ label: 'Целевое', data: labels.map(() => target), borderColor: '#e55555', borderDash: [5, 5], borderWidth: 2, pointRadius: 0, order: 1 });
    }
    const canvas = document.getElementById('chartDayQuality');
    if (!canvas) return;
    state.charts.dayQuality = new Chart(canvas, {
        type: 'line',
        data: { labels, datasets },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#1f1f1f' } } }, scales: { y: { beginAtZero: true, max: 100, grid: { color: '#f0f0f0' }, ticks: { callback: v => v + '%', color: '#7a7a7a' } }, x: { grid: { display: false }, ticks: { color: '#7a7a7a' } } } }
    });
}

export function buildErrorsByMarkerChart() {
    destroyChart(state.charts.errorsByMarker);
    const markers = [...new Set(state.filteredData.map(r => r.marker).filter(Boolean))].sort();
    const errorTypes = [...new Set(state.filteredData.map(r => r.errorType).filter(Boolean))].sort();
    const datasets = errorTypes.map((type, idx) => ({
        label: type,
        data: markers.map(m => state.filteredData.filter(r => r.marker === m && r.errorType === type).length),
        backgroundColor: CHART_COLORS[idx % CHART_COLORS.length],
        borderRadius: 4
    }));
    const canvas = document.getElementById('chartErrorsByMarker');
    if (!canvas) return;

    state.charts.errorsByMarker = new Chart(canvas, {
        type: 'bar',
        data: { labels: markers.map(m => m.length > 20 ? m.slice(0, 18) + '…' : m), datasets },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#1f1f1f' } } }, scales: { x: { stacked: true, grid: { display: false }, ticks: { color: '#7a7a7a' } }, y: { stacked: true, beginAtZero: true, grid: { color: '#f0f0f0' }, ticks: { color: '#7a7a7a' } } } }
    });
}

export function buildTable() {
    const tbody = document.getElementById('tableBody');
    if (!tbody) return;

    const groups = new Map();
    const groupByKey = new Map();

    for (const r of state.filteredData) {
        if (r._type !== 'validation') continue;
        const key = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
        let group = groupByKey.get(key);
        if (!group) {
            group = { _id: r._id, date: r.date, project: r.project, pool: r.pool, marker: r.marker, fileName: r.fileName, quality: r.quality, fragments: r.fragments, url: r.url, orgId: r.orgId, assignmentId: r.assignmentId, itemId: r.itemId, _type: r._type, _linked: r._linked, _domain: r._domain, items: [] };
            groupByKey.set(key, group);
            groups.set(r._id, group);
        }
        group.items.push({ result: r.result, errorType: r.errorType, comment: r.comment, interval: r.interval });
    }

    for (const r of state.filteredData) {
        if (r._type !== 'recommendations') continue;
        let group = null;
        if (r._linked) group = groups.get(r._linked);
        if (!group) {
            const key = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
            group = groupByKey.get(key);
        }
        if (!group) {
            group = { _id: r._id, date: r.date, project: r.project, pool: r.pool, marker: r.marker, fileName: r.fileName, quality: r.quality, fragments: r.fragments, url: r.url, orgId: r.orgId, assignmentId: r.assignmentId, itemId: r.itemId, _type: r._type, _linked: r._linked, _domain: r._domain, items: [] };
            const key = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '');
            groupByKey.set(key, group);
            groups.set(r._id, group);
        }
        group.items.push({ result: r.result, errorType: r.errorType, comment: r.comment, interval: r.interval });
    }

    const groupedArray = Array.from(groups.values());
    groupedArray.sort((a, b) => {
        if (!a.date && !b.date) return 0;
        if (!a.date) return 1;
        if (!b.date) return -1;
        return b.date - a.date;
    });

    const totalItems = groupedArray.length;
    const currentPage = state.pagination.mainData;
    const startIndex = (currentPage - 1) * MAIN_ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + MAIN_ITEMS_PER_PAGE, totalItems);
    const rows = groupedArray.slice(startIndex, endIndex);

    tbody.innerHTML = rows.map(g => {
        let valLink = '—';
        let hasLink = false;
        let linkUrl = '';

        if (g.url) { linkUrl = g.url; hasLink = true; }
        else if (g._type === 'validation' && g.orgId && g.assignmentId && g.itemId) {
            linkUrl = getValidationUrl(g.orgId, g.assignmentId, g.itemId, g._domain);
            if (linkUrl) hasLink = true;
        }

        if (hasLink) valLink = `<a href="${linkUrl}" target="_blank" class="badge-link">Перейти</a>`;

        const fileName = g.fileName ? escapeHtml(g.fileName.slice(0, 40)) : '';
        const fileNameTitle = escapeHtml(g.fileName || '');
        const quality = (g.quality !== null && !isNaN(g.quality)) ? (g.quality * 100).toFixed(2) + '%' : '';

        let itemsHtml = '<div class="items-grid">';
        for (const item of g.items) {
            const badgeClass = item.result === 'Ошибка' ? 'badge-error' : item.result === 'Рекомендация' ? 'badge-rec' : 'badge-ok';
            const resBadge = `<span class="badge ${badgeClass}">${escapeHtml(item.result || '')}</span>`;
            const errType = escapeHtml(item.errorType || '');
            const comment = item.comment ? escapeHtml(item.comment.slice(0, 100)) : '';
            const commentTitle = item.comment ? escapeHtml(item.comment) : '';
            const interval = escapeHtml(item.interval || '');

            itemsHtml += `<div class="item-row"><div>${resBadge}</div><div>${errType}</div><div ${commentTitle ? `title="${commentTitle}"` : ''}>${comment}</div><div>${interval}</div></div>`;
        }
        itemsHtml += '</div>';

        return `<tr>
            <td>${g.date ? formatDate(g.date) : ''}</td>
            <td>${escapeHtml(g.project || '')}</td>
            <td>${escapeHtml(g.pool || '')}</td>
            <td>${escapeHtml(g.marker || '')}</td>
            <td title="${fileNameTitle}">${fileName}</td>
            <td colspan="4" style="padding: 0;">${itemsHtml}</td>
            <td>${quality}</td>
            <td>${valLink}</td>
        </tr>`;
    }).join('');

    renderPaginationControls('pagination-data-controls', 'pagination-data-info', totalItems, 'mainData');
}

export function renderErrorsTable() {
    const container = document.getElementById('errorsCardsContainer');
    if (!container) return;

    const from = document.getElementById('errFilterDateFrom').value;
    const to = document.getElementById('errFilterDateTo').value;

    const filtered = state.processedData.filter(r => {
        if (r._type !== 'validation') return false;
        if (!matchesTab(r)) return false;
        if (r.date) {
            const d = new Date(r.date);
            if (!isNaN(d.getTime())) {
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const rDateStr = `${y}-${m}-${day}`;
                if (from && rDateStr < from) return false;
                if (to && rDateStr > to) return false;
            }
        }
        return true;
    });

    const markerStats = {};
    for (const r of filtered) {
        if (!r.marker) continue;
        if (!markerStats[r.marker]) markerStats[r.marker] = { totalErrors: 0, totalFragments: 0, errorTypes: {}, projectQuality: {} };

        const fileKey = (r.marker || '') + '|' + (r.project || '') + '|' + (r.pool || '') + '|' + (r.fileName || '') + '|' + r.fragments;
        if (!markerStats[r.marker]._files) markerStats[r.marker]._files = new Set();
        if (!markerStats[r.marker]._files.has(fileKey)) {
            markerStats[r.marker]._files.add(fileKey);
            markerStats[r.marker].totalFragments += (r.fragments || 0);
        }

        if (r.project && r.quality != null && isFinite(r.quality)) {
            if (!markerStats[r.marker].projectQuality[r.project]) markerStats[r.marker].projectQuality[r.project] = new Set();
            markerStats[r.marker].projectQuality[r.project].add(r.fileName);
        }

        if (r.result === 'Ошибка') {
            const weight = r.errorType === 'Некритичная ошибка' ? 0.5 : 1;
            markerStats[r.marker].totalErrors += weight;

            const type = r.errorType || 'Неизвестная';
            if (!markerStats[r.marker].errorTypes[type]) markerStats[r.marker].errorTypes[type] = { count: 0, pools: {} };
            markerStats[r.marker].errorTypes[type].count += weight;

            const pool = r.pool || 'Неизвестный пул';
            if (!markerStats[r.marker].errorTypes[type].pools[pool]) markerStats[r.marker].errorTypes[type].pools[pool] = { count: 0, comments: [] };
            markerStats[r.marker].errorTypes[type].pools[pool].count += weight;
            if (r.comment && !markerStats[r.marker].errorTypes[type].pools[pool].comments.includes(r.comment)) {
                markerStats[r.marker].errorTypes[type].pools[pool].comments.push(r.comment);
            }
        }
    }

    const emailToFio = {};
    for (const emp of state.rawEmployeeMap) {
        const email = getVal(emp, 'Почта', 'Почта разметчика', 'Email', 'email');
        const fio = getVal(emp, 'ФИО', 'Фио', 'ФИО разметчика');
        if (email && fio) emailToFio[String(email).trim().toLowerCase()] = String(fio).trim();
    }

    let html = '';
    const sortedMarkers = Object.keys(markerStats).filter(m => markerStats[m].totalErrors > 0).sort();

    if (sortedMarkers.length === 0) {
        container.innerHTML = '<div style="text-align:center; color: var(--muted); padding: 20px;">Нет данных об ошибках за выбранный период.</div>';
        return;
    }

    for (const markerEmail of sortedMarkers) {
        const stats = markerStats[markerEmail];
        const fio = emailToFio[markerEmail.toLowerCase()] || markerEmail;

        const errorRate = stats.totalFragments > 0 ? (stats.totalErrors / stats.totalFragments) * 100 : 0;

        const uniqueFileQuality = {};
        for (const r of filtered) {
            if (r.marker === markerEmail && r.project && r.quality != null && isFinite(r.quality)) {
                uniqueFileQuality[(r.project || '') + '|' + (r.fileName || '')] = r.quality;
            }
        }

        let qualityHtml = '<ul class="project-quality-list">';
        for (const proj in stats.projectQuality) {
            const fileNames = stats.projectQuality[proj];
            let sumQ = 0, cntQ = 0;
            for (const fn of fileNames) {
                if (uniqueFileQuality[proj + '|' + fn] !== undefined) {
                    sumQ += uniqueFileQuality[proj + '|' + fn];
                    cntQ++;
                }
            }
            if (cntQ > 0) qualityHtml += `<li><span>${escapeHtml(proj)}:</span> <strong>${((sumQ/cntQ)*100).toFixed(1)}%</strong></li>`;
        }
        qualityHtml += '</ul>';
        if (Object.keys(stats.projectQuality).length === 0) qualityHtml = '<div style="font-size:0.85rem; color:var(--muted);">Нет данных</div>';

        let typesHtml = '';
        const sortedTypes = Object.keys(stats.errorTypes).sort((a, b) => stats.errorTypes[b].count - stats.errorTypes[a].count);

        for (const type of sortedTypes) {
            const typeData = stats.errorTypes[type];
            const typeRateFromTotal = stats.totalFragments > 0 ? (typeData.count / stats.totalFragments) * 100 : 0;

            let poolListHtml = '<ul class="pool-list">';
            const sortedPools = Object.keys(typeData.pools).sort((a, b) => typeData.pools[b].count - typeData.pools[a].count);

            for (const pool of sortedPools) {
                const poolData = typeData.pools[pool];
                const poolRate = (poolData.count / typeData.count) * 100;
                const comments = poolData.comments.map(c => `<div class="pool-comment">— ${escapeHtml(c)}</div>`).join('');

                poolListHtml += `<li class="pool-item">
                    <div class="pool-header">
                        <span>${escapeHtml(pool)}</span>
                        <span>${poolRate.toFixed(1)}% (${poolData.count.toFixed(1)})</span>
                    </div>
                    ${comments}
                </li>`;
            }
            poolListHtml += '</ul>';

            typesHtml += `
                <details class="error-type-block">
                    <summary class="error-type-header">
                        <span>${escapeHtml(type)}</span>
                        <span class="error-type-percent">${typeRateFromTotal.toFixed(2)}%</span>
                    </summary>
                    <div class="error-type-rate">${typeData.count.toFixed(1)} шт. (всего ошибок)</div>
                    ${poolListHtml}
                </details>
            `;
        }

        html += `
            <div class="marker-card">
                <div class="marker-header">
                    <div class="avatar">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                    </div>
                    <div class="marker-info">
                        <div class="marker-name" title="${escapeHtml(fio)}">${escapeHtml(fio)}</div>
                        <div class="marker-email" title="${escapeHtml(markerEmail)}">${escapeHtml(markerEmail)}</div>
                    </div>
                </div>
                <div class="inner-cards-container">
                    <div class="inner-card">
                        <div class="inner-card-title">Качество по проектам</div>
                        ${qualityHtml}
                    </div>
                    <div class="inner-card">
                        <div class="inner-card-title">Процент ошибок</div>
                        <div class="inner-card-value" style="color: var(--danger);">${errorRate.toFixed(2)}%</div>
                        <div style="font-size: 0.75rem; color: var(--muted); margin-top: 4px;">${stats.totalErrors.toFixed(1)} из ${stats.totalFragments} фрагментов</div>
                    </div>
                    <div class="inner-card">
                        <div class="inner-card-title">Процент ошибок по типам</div>
                        ${typesHtml}
                    </div>
                </div>
            </div>
        `;
    }

    container.innerHTML = html;
}

function renderUpcomingEvents() {
    const container = document.getElementById('upcomingEventsContainer');
    if (!container) return;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const nextWeek = new Date(today);
    nextWeek.setDate(today.getDate() + 7);
    nextWeek.setHours(23, 59, 59, 999);

    const upcoming = state.feedbackData.filter(f => {
        if (!f.date) return false;

        if (f.eventType === 'vacation') {
            const start = new Date(f.startDate || f.date);
            start.setHours(0, 0, 0, 0);
            const end = new Date(f.endDate || f.date);
            end.setHours(23, 59, 59, 999);
            return start <= nextWeek && end >= today;
        }

        const d = new Date(f.date);
        d.setHours(12, 0, 0, 0);
        return d >= today && d <= nextWeek;
    }).sort((a, b) => new Date(a.date) - new Date(b.date));

    if (upcoming.length === 0) {
        container.innerHTML = '<div style="color: var(--muted); padding: 20px;">На ближайшие 7 дней событий не запланировано.</div>';
        return;
    }

    container.innerHTML = upcoming.map(f => {
        let title = '';
        let desc = '';
        let color = 'var(--accent)';

        if (f.eventType === 'task') {
            title = 'Задача';
            desc = `${f.marker}: ${f.description || 'Без названия'} (${f.status || 'Запланировано'})`;
            color = 'var(--success)';
        } else if (f.eventType === 'vacation') {
            title = 'Отпуск';
            desc = `${f.marker}: с ${formatDate(new Date(f.startDate || f.date))} по ${formatDate(new Date(f.endDate || f.date))}`;
            color = '#8b5cf6';
        } else {
            title = 'Обратная связь (ОС)';
            desc = `${f.conductor || 'Без орга'} (${f.project || 'Без проекта'})`;
            color = 'var(--danger)';
        }

        return `
            <div class="event-card" style="border-left-color: ${color};">
                <div class="event-card-title">${title}</div>
                <div class="event-card-desc">${escapeHtml(desc)}</div>
                <div class="event-card-date">${formatDate(f.date)}</div>
            </div>
        `;
    }).join('');
}

function renderMissingPools() {
    const container = document.getElementById('missingPoolsContainer');
    if (!container) return;

    const markerPools = new Set();
    for (const m of state.rawMarkers) {
        const taskStr = getVal(m, 'Задача');
        if (taskStr) {
            const idx = String(taskStr).lastIndexOf('_validate_');
            if (idx !== -1) {
                const pool = String(taskStr).substring(0, idx).trim();
                const project = String(getVal(m, 'Проект') || '').replace(/_validate$/, '').trim();
                if (pool) {
                    if (state.currentTab === 'all' || state.currentTab === project) {
                        markerPools.add(pool);
                    }
                }
            }
        }
    }

    const validatedPools = new Set();
    for (const r of state.processedData) {
        if ((r._type === 'validation' || r._type === 'recommendations') && r.pool) {
            validatedPools.add(r.pool);
        }
    }

    const missing = [...markerPools].filter(p => !validatedPools.has(p)).sort();

    if (missing.length === 0) {
        container.innerHTML = '';
        return;
    }

    let html = `<div class="card" style="border-left: 4px solid var(--danger); background: #fff5f5;">
        <h3 style="margin-bottom: 15px; color: var(--danger); display: flex; align-items: center; gap: 10px;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>
            Отсутствует валидация (${missing.length})
        </h3>
        <p style="color: var(--muted); margin-bottom: 15px; font-size: 0.9rem;">По этим пулам есть задания в Маркерах, но нет ни одной валидации (ни JSON, ни Плоской).</p>
        <div style="display: flex; flex-wrap: wrap; gap: 10px;">
            ${missing.map(p => `<span class="badge" style="background: #ffebee; color: #c62828; padding: 6px 12px; font-size: 0.85rem;">${escapeHtml(p)}</span>`).join('')}
        </div>
    </div>`;

    container.innerHTML = html;
}

export function renderNotificationsTable() {
    const tbody = document.getElementById('notificationsTableBody');
    if (!tbody) return;

    renderMissingPools();
    renderUpcomingEvents();

    const discrepancies = getQualityDiscrepancies();

    if (discrepancies.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color: var(--muted); padding: 20px;">Расхождений в качестве не найдено. Всё идеально!</td></tr>';
        return;
    }

    tbody.innerHTML = discrepancies.map(d => `
        <tr>
            <td>${escapeHtml(d.email)}</td>
            <td>${escapeHtml(d.project)}</td>
            <td>${escapeHtml(d.pool)}</td>
            <td style="color: var(--danger); font-weight: bold;">${d.qsPct}%</td>
            <td style="font-weight: bold;">${d.qfPct}%</td>
            <td style="color: var(--danger);">${d.diff}%</td>
        </tr>
    `).join('');
}

export function renderSupersetPage() {
    renderSupersetFilters();
    renderSupersetTable1();
    renderSupersetTable2();
    renderSupersetTable3();
    renderSupersetTable4();
}

export function renderSupersetFilters() {
    const dateFromEl = document.getElementById('supersetDateFrom');
    const dateToEl = document.getElementById('supersetDateTo');
    if (dateFromEl) dateFromEl.value = state.superset.filters.dateFrom || '';
    if (dateToEl) dateToEl.value = state.superset.filters.dateTo || '';

    const tasksSet = new Set();
    for (const r of state.superset.table1) if (r.task) tasksSet.add(r.task);
    for (const r of state.superset.table2) if (r.task) tasksSet.add(r.task);
    const tasks = Array.from(tasksSet).sort();

    const taskOptions = document.getElementById('msSupersetTask_options');
    if (taskOptions) {
        for (const t of Array.from(state.superset.filters.tasks)) {
            if (!tasks.includes(t)) state.superset.filters.tasks.delete(t);
        }
        taskOptions.innerHTML = tasks.map(t => {
            const safe = escapeHtml(t);
            const checked = state.superset.filters.tasks.has(t) ? 'checked' : '';
            return `<label class="ms-item"><input type="checkbox" value="${safe}" onchange="onSupersetTaskChange(this.value, this.checked)" ${checked}><span style="word-break: break-word;" title="${safe}">${safe}</span></label>`;
        }).join('');
    }
    updateSupersetTaskLabel();
}

export function updateSupersetTaskLabel() {
    const label = document.getElementById('msSupersetTask_label');
    if (!label) return;
    const count = state.superset.filters.tasks.size;
    if (count === 0) {
        label.textContent = 'Все задачи';
        label.classList.add('empty');
    } else if (count === 1) {
        label.textContent = Array.from(state.superset.filters.tasks)[0];
        label.classList.remove('empty');
    } else {
        label.textContent = 'Выбрано: ' + count;
        label.classList.remove('empty');
    }
}

export function onSupersetTaskChange(value, isChecked) {
    if (isChecked) state.superset.filters.tasks.add(value);
    else state.superset.filters.tasks.delete(value);
    updateSupersetTaskLabel();
    state.pagination.superset1 = 1;
    state.pagination.superset2 = 1;
    state.pagination.superset3 = 1;
    state.pagination.superset4 = 1;
    applySupersetFilters();
    renderSupersetPage();
}

export function onSupersetDateChange() {
    state.superset.filters.dateFrom = document.getElementById('supersetDateFrom').value;
    state.superset.filters.dateTo = document.getElementById('supersetDateTo').value;
    state.pagination.superset1 = 1;
    state.pagination.superset2 = 1;
    state.pagination.superset3 = 1;
    state.pagination.superset4 = 1;
    applySupersetFilters();
    renderSupersetPage();
}

export function resetSupersetFilters() {
    state.superset.filters.dateFrom = '';
    state.superset.filters.dateTo = '';
    state.superset.filters.tasks.clear();
    state.superset.tableFilters = { t1: {}, t2: {}, t3: {}, t4: {} };
    const df = document.getElementById('supersetDateFrom');
    const dt = document.getElementById('supersetDateTo');
    if (df) df.value = '';
    if (dt) dt.value = '';
    document.querySelectorAll('#msSupersetTask_options input').forEach(cb => { cb.checked = false; });
    updateSupersetTaskLabel();
    state.pagination.superset1 = 1;
    state.pagination.superset2 = 1;
    state.pagination.superset3 = 1;
    state.pagination.superset4 = 1;
    applySupersetFilters();
    renderSupersetPage();
}

function renderHeaderWithFilter(tableId, label, cfg, fullRows) {
    if (!cfg) return `<th>${escapeHtml(label)}</th>`;

    const values = new Set();
    for (const r of fullRows) {
        const v = cfg.get(r) || '';
        if (v !== '') values.add(v);
    }
    const sorted = Array.from(values).sort();
    const sel = (state.superset.tableFilters[tableId] && state.superset.tableFilters[tableId][cfg.key]) || new Set();
    const cnt = sel.size;
    const isActive = cnt > 0;
    const id = `ms-${tableId}-${cfg.key}`;

    const optionsHtml = sorted.map(v => {
        const safe = escapeHtml(String(v));
        const checked = sel.has(v) ? 'checked' : '';
        return `<label class="ms-item ms-item-compact"><input type="checkbox" value="${safe}" onchange="onSupersetTableFilterChange('${tableId}', '${cfg.key}', this.value, this.checked)" ${checked}><span style="word-break: break-word;" title="${safe}">${safe}</span></label>`;
    }).join('');

    return `<th>
        <div class="multi-select ms-compact" id="${id}">
            <div class="th-filter-wrapper" onclick="toggleDropdown('${id}')">
                <span>${escapeHtml(label)}</span>
                <span class="th-filter-icon" style="color: ${isActive ? 'var(--accent)' : 'inherit'}">▼</span>
            </div>
            <div class="ms-dropdown ms-dropdown-compact" id="${id}_dropdown">
                <input type="text" class="ms-search" placeholder="Поиск..." onkeyup="filterMsOptions(this)">
                <div>${optionsHtml || '<div class="ms-item" style="color:var(--muted);cursor:default;padding:8px;">Нет данных</div>'}</div>
            </div>
        </div>
    </th>`;
}

export function onSupersetTableFilterChange(tableId, colKey, value, isChecked) {
    if (!state.superset.tableFilters[tableId]) state.superset.tableFilters[tableId] = {};
    if (!state.superset.tableFilters[tableId][colKey]) state.superset.tableFilters[tableId][colKey] = new Set();
    const set = state.superset.tableFilters[tableId][colKey];
    if (isChecked) set.add(value);
    else set.delete(value);

    state.pagination.superset1 = 1;
    state.pagination.superset2 = 1;
    state.pagination.superset3 = 1;
    state.pagination.superset4 = 1;

    applySupersetFilters();
    renderSupersetPage();
}

function renderSupersetTable1() {
    const tbody = document.getElementById('supersetTable1Body');
    const thead = document.querySelector('#supersetTable1 thead tr');
    if (!tbody || !thead) return;

    const configs = getTable1Config();
    const allRows = state.superset.table1 || [];

    let thHtml = '<th>Проект</th>';
    thHtml += renderHeaderWithFilter('t1', 'Задача', configs.find(c => c.key === 'task'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Размечено, шт', configs.find(c => c.key === 'fragments'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Норма качества', configs.find(c => c.key === 'normQuality'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Качество', configs.find(c => c.key === 'quality'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Комментарий', configs.find(c => c.key === 'comment'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Без качества, шт', configs.find(c => c.key === 'withoutQuality'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Факт баллов/час', configs.find(c => c.key === 'ballsPerHour'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Кпроизв в час', configs.find(c => c.key === 'prodPerHour'), allRows);
    thHtml += renderHeaderWithFilter('t1', 'Цена', configs.find(c => c.key === 'price'), allRows);

    thead.innerHTML = thHtml;

    const filteredRows = state.superset.filteredTable1 || [];
    const totalItems = filteredRows.length;
    const currentPage = state.pagination.superset1;
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalItems);
    const rows = filteredRows.slice(startIndex, endIndex);

    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color: var(--muted); padding: 30px;">Нет данных.</td></tr>';
    } else {
        tbody.innerHTML = rows.map(r => `<tr>
            <td>${escapeHtml(r.project)}</td>
            <td>${escapeHtml(r.task)}</td>
            <td>${parseFloat(r.fragments || 0).toFixed(1)}</td>
            <td>${escapeHtml(String(r.normQuality))}</td>
            <td>${escapeHtml(String(r.quality))}</td>
            <td>${escapeHtml(String(r.comment))}</td>
            <td>${parseFloat(r.withoutQuality || 0).toFixed(1)}</td>
            <td>${parseFloat(r.ballsPerHour || 0).toFixed(1)}</td>
            <td>${parseFloat(r.prodPerHour || 0).toFixed(1)}</td>
            <td>${parseFloat(r.price || 0).toFixed(1)}</td>
        </tr>`).join('');
    }

    renderPaginationControls('pagination-superset1-controls', 'pagination-superset1-info', totalItems, 'superset1');
}

function renderSupersetTable2() {
    const tbody = document.getElementById('supersetTable2Body');
    const thead = document.querySelector('#supersetTable2 thead tr');
    if (!tbody || !thead) return;

    const configs = getTable2Config();
    const allRows = state.superset.table2 || [];

    let thHtml = '';
    thHtml += renderHeaderWithFilter('t2', 'Дата', configs.find(c => c.key === 'date'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'ФИО', configs.find(c => c.key === 'fio'), allRows);
    thHtml += '<th>Проект</th>';
    thHtml += renderHeaderWithFilter('t2', 'Задача', configs.find(c => c.key === 'task'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Размечено, шт', configs.find(c => c.key === 'fragments'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Размечено, б', configs.find(c => c.key === 'balls'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Качество в суперсете', configs.find(c => c.key === 'qualitySuperset'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Качество факт.', configs.find(c => c.key === 'qualityFact'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Норматив', configs.find(c => c.key === 'norm'), allRows);
    thHtml += renderHeaderWithFilter('t2', 'Без качества, шт', configs.find(c => c.key === 'withoutQuality'), allRows);

    thead.innerHTML = thHtml;

    const filteredRows = state.superset.filteredTable2 || [];
    const totalItems = filteredRows.length;
    const currentPage = state.pagination.superset2;
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalItems);
    const rows = filteredRows.slice(startIndex, endIndex);

    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; color: var(--muted); padding: 30px;">Нет данных.</td></tr>';
    } else {
        tbody.innerHTML = rows.map(r => {
            let qsHtml = '—';
            const qsNum = parseFloat(String(r.qualitySuperset).replace(',', '.'));
            if (!isNaN(qsNum)) {
                let qsPct = qsNum <= 1 ? qsNum * 100 : qsNum;
                let style = '';
                if (r.qualityFact != null) {
                    let qfPct = r.qualityFact * 100;
                    if (Math.abs(qsPct - qfPct) > 0.49) {
                        style = 'style="color: var(--danger); font-weight: bold;"';
                    }
                }
                qsHtml = `<span ${style}>${qsPct.toFixed(1)}%</span>`;
            }
            return `<tr>
                <td>${r.date ? formatDate(r.date) : ''}</td>
                <td>${escapeHtml(r.fio)}</td>
                <td>${escapeHtml(r.project)}</td>
                <td>${escapeHtml(r.task)}</td>
                <td>${parseFloat(r.fragments || 0).toFixed(1)}</td>
                <td>${parseFloat(r.balls || 0).toFixed(1)}</td>
                <td>${qsHtml}</td>
                <td>${r.qualityFact != null ? (r.qualityFact * 100).toFixed(1) + '%' : '—'}</td>
                <td>${escapeHtml(String(r.norm))}</td>
                <td>${parseFloat(r.withoutQuality || 0).toFixed(1)}</td>
            </tr>`;
        }).join('');
    }

    renderPaginationControls('pagination-superset2-controls', 'pagination-superset2-info', totalItems, 'superset2');
}

function renderSupersetTable3() {
    const tbody = document.getElementById('supersetTable3Body');
    const thead = document.querySelector('#supersetTable3 thead tr');
    if (!tbody || !thead) return;

    const configs = getTable3Config();
    const allRows = state.superset.table3 || [];

    let thHtml = '';
    thHtml += renderHeaderWithFilter('t3', 'Дата', configs.find(c => c.key === 'date'), allRows);
    thHtml += '<th>Проект</th>';
    thHtml += renderHeaderWithFilter('t3', 'Цена', configs.find(c => c.key === 'price'), allRows);

    thead.innerHTML = thHtml;

    const filteredRows = state.superset.filteredTable3 || [];
    const totalItems = filteredRows.length;
    const currentPage = state.pagination.superset3;
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalItems);
    const rows = filteredRows.slice(startIndex, endIndex);

    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; color: var(--muted); padding: 30px;">Нет данных.</td></tr>';
    } else {
        tbody.innerHTML = rows.map(r => `<tr>
            <td>${r.date ? formatDate(r.date) : ''}</td>
            <td>${escapeHtml(r.project)}</td>
            <td>${parseFloat(r.price || 0).toFixed(1)}</td>
        </tr>`).join('');
    }

    renderPaginationControls('pagination-superset3-controls', 'pagination-superset3-info', totalItems, 'superset3');
}

function renderSupersetTable4() {
    const tbody = document.getElementById('supersetTable4Body');
    const thead = document.querySelector('#supersetTable4 thead tr');
    if (!tbody || !thead) return;

    const configs = getTable4Config();
    const allRows = state.superset.table4 || [];

    let thHtml = '';
    thHtml += renderHeaderWithFilter('t4', 'ФИО', configs.find(c => c.key === 'fio'), allRows);
    thHtml += renderHeaderWithFilter('t4', 'Качество', configs.find(c => c.key === 'factQuality'), allRows);
    thHtml += renderHeaderWithFilter('t4', 'Норматив', configs.find(c => c.key === 'normQuality'), allRows);

    thead.innerHTML = thHtml;

    const filteredRows = state.superset.filteredTable4 || [];
    const totalItems = filteredRows.length;
    const currentPage = state.pagination.superset4;
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, totalItems);
    const rows = filteredRows.slice(startIndex, endIndex);

    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="3" style="text-align:center; color: var(--muted); padding: 30px;">Нет данных.</td></tr>';
    } else {
        tbody.innerHTML = rows.map(r => `<tr>
            <td>${escapeHtml(r.fio)}</td>
            <td>${r.factQuality != null ? (r.factQuality * 100).toFixed(1) + '%' : '—'}</td>
            <td>${r.normQuality != null ? r.normQuality.toFixed(1) + '%' : '—'}</td>
        </tr>`).join('');
    }

    renderPaginationControls('pagination-superset4-controls', 'pagination-superset4-info', totalItems, 'superset4');
}