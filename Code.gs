/**
 * Cache Order Task — Apps Script backend (Optimized)
 * Spreadsheet: Runner Checklist
 * Timezone rule: Asia/Jakarta (WIB)
 *
 * Public web-app access is intentionally ANYONE (signed-in Google account),
 * while execution runs as the deployer. Keep this permission choice in mind:
 * every signed-in Google account that can open the app can read/import data and
 * update checklist values in the target spreadsheet.
 */
const APP_CONFIG = Object.freeze({
  spreadsheetId: '1pI-D9tlHCqPSKDn8gEeavnUCjJ06tD0RZsQpCfIuc7k',
  timeZone: 'Asia/Jakarta',
  parentOrigin: 'https://ndc-cache-spx.github.io', // Set exact origin; no path or trailing slash.
  orderSheet: 'CacheOrders',
  manualOrderSheet: 'ManualOrders',
  checklistSheet: 'Checklist',
  importLogSheet: 'ImportLog',
  petugasSheet: 'Petugas',
  assignmentSheet: 'Penugasan',
  historySheet: 'RiwayatTugas',
  sessionTtlSeconds: 21600,
  historyLimit: 30,
  pageSizeDefault: 50,
  pageSizeMax: 100,
  maxCsvChars: 2 * 1024 * 1024,
  maxDataRows: 50000,
  minBindedExclusive: 5, // Import only rows with Binded Order Quantity > 5.
  csrfTtlSeconds: 600,
  cacheKey: 'dashboard_raw_data_v2',
  cacheTtlSeconds: 600
});

const ORDER_HEADERS = Object.freeze([
  'Cache Order Task',
  'Total Order Quantity',
  'Binded Order Quantity',
  'RTS Order Quantity',
  'Staging Area Name',
  'Operator',
  'Create Time',
  'Complete Time',
  'Status',
  'Task Remark'
]);
const CHECKLIST_HEADERS = Object.freeze([
  'Cache Order Task',
  'Paket Tipis Checked',
  'Updated At (WIB)',
  'Diperiksa Oleh'
]);
const IMPORT_LOG_HEADERS = Object.freeze([
  'Imported At (WIB)',
  'Filename',
  'Rows Imported',
  'H-1 Filter Applied',
  'H-1 Date'
]);
const PETUGAS_HEADERS = Object.freeze([
  'OPS ID',
  'Nama',
  'Staging Area',
  'PIC'
]);
const ASSIGNMENT_HEADERS = Object.freeze([
  'Cache Order Task',
  'OPS ID',
  'Ditugaskan Ke',
  'Batas Waktu',
  'Ditugaskan Oleh',
  'Ditugaskan Pada (WIB)'
]);
const HISTORY_HEADERS = Object.freeze([
  'Waktu (WIB)',
  'Oleh',
  'Staging Area',
  'Runner',
  'Jumlah Task',
  'Mode',
  'Batas Waktu',
  'Task IDs',
  'OPS ID'
]);
const CATEGORY_NAMES = Object.freeze(['Reguler', 'Paket Tipis', 'Bulky', 'Liquid', 'MESIN', 'KACA', "AL QUR'AN"]);

/** Apps Script web-app entry point. */
function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  const requestId = safeRequestId_(params.requestId);
  if (String(params.action || '') === 'bootstrap') {
    return frameResponse_(requestId, {
      ok: true,
      csrfToken: issueCsrfToken_(),
      kind: 'bootstrap'
    });
  }

  // A top-level visit is useful for completing Google sign-in if an embedded
  // request is blocked by the browser's third-party-cookie settings.
  const html = '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Cache Order Task backend</title></head><body style="font:16px Arial,sans-serif;padding:24px">' +
    '<h2>Cache Order Task backend</h2>' +
    '<p>Jika Anda sudah masuk ke akun Google, kembali ke aplikasi GitHub Pages dan muat ulang halaman.</p>' +
    '<p>Endpoint ini hanya jembatan backend; antarmuka aplikasi dibuka dari situs GitHub Pages.</p>' +
    '</body></html>';
  return HtmlService.createHtmlOutput(html)
    .setTitle('Cache Order Task backend')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Cross-origin form endpoint used by the GitHub Pages frontend. */
function doPost(e) {
  const params = e && e.parameter ? e.parameter : {};
  const requestId = safeRequestId_(params.requestId);
  let nextToken = '';
  let response;

  try {
    if (!consumeCsrfToken_(String(params.csrfToken || ''))) {
      throw new Error('Sesi aplikasi kedaluwarsa. Silakan coba lagi.');
    }
    nextToken = issueCsrfToken_();
    const payload = parseRequestPayload_(params.payload);
    const action = String(params.action || '');

    if (action === 'loginRunner') {
      response = { ok: true, data: loginRunner_(payload) };
    } else if (action === 'loginPic') {
      response = { ok: true, data: loginPic_(payload) };
    } else {
      const session = requireSession_(String(params.sessionToken || payload.sessionToken || ''));
      if (action === 'getDashboard') {
        response = { ok: true, data: getDashboardData_(payload, session) };
      } else if (action === 'setChecklist') {
        response = { ok: true, data: setChecklist_(payload, session) };
      } else if (action === 'importCsv') {
        response = { ok: true, data: importCsv_(payload, session) };
      } else if (action === 'getStagingTasks') {
        response = { ok: true, data: getStagingTasks_(payload, session) };
      } else if (action === 'assignTasks') {
        response = { ok: true, data: assignTasks_(payload, session) };
      } else if (action === 'savePetugas') {
        response = { ok: true, data: savePetugas_(payload, session) };
      } else if (action === 'deletePetugas') {
        response = { ok: true, data: deletePetugas_(payload, session) };
      } else {
        throw new Error('Permintaan aplikasi tidak dikenal.');
      }
    }
  } catch (error) {
    if (!nextToken) nextToken = issueCsrfToken_();
    response = { ok: false, error: publicErrorMessage_(error) };
    if (error && error.authCode) response.code = error.authCode;
  }

  response.csrfToken = nextToken;
  return frameResponse_(requestId, response);
}

/** Run once from the Apps Script editor to verify/create the data tabs. */
function setupBackend() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheets = ensureSchema_();
    invalidateDashboardCache_();
    const props = PropertiesService.getScriptProperties();
    let generatedPassword = '';
    if (!props.getProperty('PIC_PASSWORD')) {
      generatedPassword = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
      props.setProperty('PIC_PASSWORD', generatedPassword);
    }
    return {
      ok: true,
      spreadsheet: SpreadsheetApp.openById(APP_CONFIG.spreadsheetId).getName(),
      tabs: [sheets.orders.getName(), sheets.manualOrders.getName(), sheets.checklist.getName(), sheets.importLog.getName(), sheets.petugas.getName(), sheets.assignments.getName(), sheets.history.getName()],
      picPasswordCreated: generatedPassword || undefined,
      note: generatedPassword ? 'Password PIC baru dibuat. Catat nilainya di picPasswordCreated.' : 'Password PIC sudah ada di Script Properties (PIC_PASSWORD).'
    };
  } finally {
    lock.releaseLock();
  }
}

/** Run from the Apps Script editor to set or replace the PIC password. */
function setPicPassword(newPassword) {
  const password = String(newPassword || '').trim();
  if (password.length < 4) throw new Error('Password PIC minimal 4 karakter.');
  PropertiesService.getScriptProperties().setProperty('PIC_PASSWORD', password);
  return { ok: true, message: 'Password PIC diperbarui. Sesi PIC lama tetap berlaku sampai kedaluwarsa.' };
}

/** Read, filter, sort and paginate the current cache-order dataset. */
function getDashboardData_(request, session) {
  // LockService disingkirkan dari fungsi read-only ini agar tidak terjadi antrean lock antar request pengguna.
  const cache = CacheService.getScriptCache();
  let cachedRaw = cache.get(APP_CONFIG.cacheKey);
  let baseData;

  if (cachedRaw) {
    try {
      baseData = JSON.parse(cachedRaw);
    } catch (e) {
      baseData = null;
    }
  }
  // Old cache entries do not have assignments, roster, or history yet.
  if (baseData && (!baseData.assignments || !baseData.petugas || !baseData.history)) baseData = null;

  if (!baseData) {
    const sheets = ensureSchema_();
    const importedOrders = readOrders_(sheets.orders);
    const manualOrders = readOrders_(sheets.manualOrders);
    const mergedOrders = mergeManualOrders_(importedOrders, manualOrders);
    const lastImport = readLastImport_(sheets.importLog);
    const checklistMap = readChecklistMap_(sheets.checklist);

    baseData = {
      importedOrdersCount: importedOrders.length,
      manualOrdersCount: manualOrders.length,
      allOrders: mergedOrders.allOrders,
      csvOrders: mergedOrders.csvOrders,
      manualOrders: mergedOrders.manualOrders,
      lastImport: lastImport,
      checklistMap: checklistMap,
      assignments: readAssignments_(sheets.assignments),
      petugas: readPetugas_(sheets.petugas),
      history: readHistory_(sheets.history)
    };

    // Cache data selama 10 menit jika ukuran memori mencukupi (<100KB limit CacheService)
    try {
      cache.put(APP_CONFIG.cacheKey, JSON.stringify(baseData), APP_CONFIG.cacheTtlSeconds);
    } catch (e) {
      // Jika data melebihi batas 100KB CacheService, eksekusi tetap berjalan normal tanpa cache
    }
  }

  const allOrders = baseData.allOrders;
  const lastImport = baseData.lastImport;
  const h1Applied = Boolean(lastImport && lastImport.h1Applied && lastImport.h1Date);

  // H-1 applies only to the latest CSV dataset. ManualOrders is always included
  // and can override a CSV row with the same Cache Order Task ID.
  const visibleCsvOrders = h1Applied
    ? baseData.csvOrders.filter(function (order) { return order.completeDate === lastImport.h1Date; })
    : baseData.csvOrders.slice();
  const allOrdersInScope = visibleCsvOrders.concat(baseData.manualOrders);
  const checklistMap = baseData.checklistMap;
  const assignments = baseData.assignments || Object.create(null);
  const opts = request && typeof request === 'object' ? request : {};
  const isRunner = Boolean(session && session.role === 'runner');
  const runnerArea = isRunner ? String(session.area || '').trim().toUpperCase() : '';
  const runnerOpsId = isRunner ? String(session.opsId || '').trim().toUpperCase() : '';
  const isAssignedToRunner = function (order) {
    if (!runnerOpsId) return false;
    const assigned = assignments[order.id];
    return Boolean(assigned && String(assigned.opsId || '').trim().toUpperCase() === runnerOpsId);
  };
  const isInRunnerArea = function (order) {
    const staging = String(order.staging || '').trim().toUpperCase();
    return Boolean(runnerArea && staging && (staging === runnerArea || staging.indexOf(runnerArea) === 0));
  };
  const mineOnly = isRunner && Boolean(opts.assignedToMe);
  const baseOrders = isRunner
    ? allOrdersInScope.filter(function (order) { return mineOnly ? isAssignedToRunner(order) : (isInRunnerArea(order) || isAssignedToRunner(order)); })
    : allOrdersInScope;
  const checklistCounts = countChecklistStatuses_(baseOrders, checklistMap);

  const categoryCounts = { 'Reguler': 0, 'Paket Tipis': 0, 'Bulky': 0, 'Liquid': 0, 'MESIN': 0, 'KACA': 0, "AL QUR'AN": 0 };
  const statusSet = Object.create(null);
  const stagingByKey = Object.create(null);
  const runnerLoad = Object.create(null);
  let completeTimeRows = 0;

  baseOrders.forEach(function (order) {
    if (order.completeDate) completeTimeRows++;
    order.categories.forEach(function (category) {
      if (categoryCounts[category] !== undefined) categoryCounts[category]++;
    });
    if (order.status) statusSet[order.status] = true;
    const stagingName = String(order.staging || '').trim();
    if (stagingName) {
      const stagingKey = stagingName.toLowerCase();
      if (!stagingByKey[stagingKey]) {
        stagingByKey[stagingKey] = { name: stagingName, count: 0, done: 0, open: 0, openBinded: 0, checkers: Object.create(null), assigned: Object.create(null) };
      }
      const bucket = stagingByKey[stagingKey];
      bucket.count++;
      const checklistEntry = checklistMap[order.id];
      if (checklistEntry && checklistEntry.checked) {
        bucket.done++;
        const by = String(checklistEntry.checkedBy || '').trim() || 'Tidak diketahui';
        bucket.checkers[by] = (bucket.checkers[by] || 0) + 1;
      } else {
        bucket.open++;
        bucket.openBinded += numberValue_(order.binded);
        const assigned = assignments[order.id];
        if (assigned && assigned.name) {
          bucket.assigned[assigned.name] = true;
          const loadKey = String(assigned.opsId || '').trim().toUpperCase();
          if (loadKey) runnerLoad[loadKey] = (runnerLoad[loadKey] || 0) + numberValue_(order.binded);
        }
      }
    }
  });
  const stagingOptions = Object.keys(stagingByKey)
    .map(function (key) {
      const bucket = stagingByKey[key];
      return {
        name: bucket.name,
        count: bucket.count,
        done: bucket.done,
        open: bucket.open,
        openBinded: bucket.openBinded,
        checkers: Object.keys(bucket.checkers)
          .map(function (name) { return { name: name, count: bucket.checkers[name] }; })
          .sort(function (a, b) { return (b.count - a.count) || a.name.localeCompare(b.name, 'id'); }),
        assignedTo: Object.keys(bucket.assigned).sort(function (a, b) { return a.localeCompare(b, 'id'); })
      };
    })
    .sort(function (a, b) { return a.name.localeCompare(b.name, 'id'); });

  const search = String(opts.search || '').trim().toLowerCase().slice(0, 120);
  const selectedCategory = CATEGORY_NAMES.indexOf(String(opts.category || '')) >= 0
    ? String(opts.category) : 'all';
  const selectedStatus = String(opts.status || '').trim();
  const requestedChecklistFilter = String(opts.checklistFilter || 'open').trim().toLowerCase();
  const checklistFilter = ['open', 'done', 'all'].indexOf(requestedChecklistFilter) >= 0
    ? requestedChecklistFilter : 'open';
  const bindedFilter = parseBindedFilter_(opts.bindedFilter);
  const selectedStaging = String(opts.stagingFilter || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const selectedStagingKey = selectedStaging.toLowerCase();
  const checkedByFilter = String(opts.checkedBy || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const checkedByKey = checkedByFilter.toLowerCase();
  let page = Math.max(1, parseInt(opts.page, 10) || 1);
  const pageSize = Math.min(APP_CONFIG.pageSizeMax,
    Math.max(1, parseInt(opts.pageSize, 10) || APP_CONFIG.pageSizeDefault));

  const filtered = baseOrders.filter(function (order) {
    if (!checklistFilterMatches_(checklistFilter, isOrderChecked_(checklistMap, order.id))) return false;
    if (!bindedFilterMatches_(bindedFilter, order.binded)) return false;
    if (selectedStagingKey && String(order.staging || '').trim().toLowerCase() !== selectedStagingKey) return false;
    if (checkedByKey) {
      const entry = checklistMap[order.id];
      if (!entry || !entry.checked) return false;
      if (String(entry.checkedBy || '').trim().toLowerCase() !== checkedByKey) return false;
    }
    if (selectedCategory !== 'all' && order.categories.indexOf(selectedCategory) < 0) return false;
    if (selectedStatus && order.status !== selectedStatus) return false;
    if (search) {
      const haystack = [order.id, order.operator, order.staging, order.status, order.remark]
        .join(' ').toLowerCase();
      if (haystack.indexOf(search) < 0) return false;
    }
    return true;
  });

  if (mineOnly) {
    // Tugas Saya: nearest deadline first (tasks without a deadline go last).
    filtered.sort(function (a, b) {
      const aa = assignments[a.id] || {};
      const bb = assignments[b.id] || {};
      const da = aa.deadline || '99:99';
      const db = bb.deadline || '99:99';
      if (da !== db) return da < db ? -1 : 1;
      const ta = Date.parse(aa.at || '') || 0;
      const tb = Date.parse(bb.at || '') || 0;
      return (ta - tb) || (a.sourceIndex - b.sourceIndex);
    });
  } else {
    // Stable descending Binded Order Quantity, with input order as tie-breaker.
    filtered.sort(function (a, b) {
      return (b.binded - a.binded) || (a.sourceIndex - b.sourceIndex);
    });
  }

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  page = Math.min(page, pageCount);
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize).map(function (order) {
    const checklist = checklistMap[order.id];
    return {
      id: order.id,
      total: order.total,
      binded: order.binded,
      rts: order.rts,
      staging: order.staging,
      operator: order.operator,
      createTime: order.createTime,
      completeTime: order.completeTime,
      status: order.status,
      remark: order.remark,
      categories: order.categories,
      checklistChecked: Boolean(checklist && checklist.checked),
      checklistBy: checklist ? checklist.checkedBy : '',
      checklistAt: checklist ? checklist.updatedAt : '',
      assignedTo: assignments[order.id] ? assignments[order.id].name : '',
      assignedOpsId: assignments[order.id] ? assignments[order.id].opsId : '',
      deadline: assignments[order.id] ? assignments[order.id].deadline : '',
      sourceIndex: order.sourceIndex
    };
  });

  const runnerAssignedOpen = isRunner
    ? allOrdersInScope.filter(function (order) { return isAssignedToRunner(order) && !isOrderChecked_(checklistMap, order.id); }).length
    : 0;
  const response = {
    items: items,
    session: session ? { role: session.role, opsId: session.opsId || '', name: session.name || '', area: session.area || '' } : null,
    stats: {
      csvRows: baseData.importedOrdersCount,
      manualRows: baseData.manualOrdersCount,
      totalRows: allOrders.length,
      completeTimeRows: completeTimeRows,
      visibleRows: baseOrders.length,
      filteredRows: filtered.length,
      runnerAssignedOpen: runnerAssignedOpen,
      categories: categoryCounts
    },
    filter: {
      h1Applied: h1Applied,
      h1Date: h1Applied ? lastImport.h1Date : '',
      importedAt: lastImport ? lastImport.importedAt : '',
      label: h1Applied ? 'H-1 aktif' : (lastImport ? 'Semua tanggal' : 'Belum ada CSV')
    },
    lastImport: lastImport,
    statusOptions: Object.keys(statusSet).sort(),
    checklistFilter: checklistFilter,
    checklistCounts: checklistCounts,
    bindedFilter: bindedFilter.token,
    stagingFilter: selectedStaging
      ? (stagingByKey[selectedStagingKey] ? stagingByKey[selectedStagingKey].name : selectedStaging)
      : 'all',
    stagingOptions: stagingOptions,
    checkedBy: checkedByFilter,
    page: page,
    pageSize: pageSize,
    pageCount: pageCount
  };
  if (session && session.role === 'pic') {
    response.petugas = (baseData.petugas || []).map(function (person) {
      return {
        opsId: person.opsId,
        name: person.name,
        area: person.area,
        operators: person.operators,
        load: runnerLoad[String(person.opsId || '').trim().toUpperCase()] || 0
      };
    });
    response.history = baseData.history || [];
  }
  return response;
}

/** Invalidate cached dashboard data when mutations occur. */
function invalidateDashboardCache_() {
  try {
    CacheService.getScriptCache().remove(APP_CONFIG.cacheKey);
  } catch (e) {}
}

/** Checklist entries are objects: { checked, checkedBy, updatedAt }. */
function isOrderChecked_(checklistMap, orderId) {
  const entry = checklistMap && checklistMap[orderId];
  return Boolean(entry && entry.checked);
}

/** Count active tasks independently of search, category, status, or pagination. */
function countChecklistStatuses_(orders, checklistMap) {
  const counts = { open: 0, done: 0, all: 0 };
  (orders || []).forEach(function (order) {
    counts.all++;
    if (isOrderChecked_(checklistMap, order.id)) counts.done++;
    else counts.open++;
  });
  return counts;
}

/**
 * Parse Binded Qty filter tokens from the frontend.
 * Manual ranges are inclusive at both ends. Numeric buckets are half-open to
 * prevent overlap: bucket:10:20 means 20 <= Binded < 30.
 */
function parseBindedFilter_(value) {
  const token = String(value || 'all').trim();
  if (!token || token === 'all') return { type: 'all', token: 'all' };

  let match = token.match(/^range:(\d{1,15}):(\d{1,15})$/);
  if (match) {
    const min = Number(match[1]);
    const max = Number(match[2]);
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min) {
      throw new Error('Rentang Binded Qty tidak valid. Batas harus bilangan bulat nonnegatif dan nilai awal tidak boleh melebihi nilai akhir.');
    }
    return { type: 'range', min: min, max: max, token: 'range:' + min + ':' + max };
  }

  match = token.match(/^bucket:(10|100):(\d{1,15})$/);
  if (match) {
    const size = Number(match[1]);
    const start = Number(match[2]);
    if (!Number.isSafeInteger(start) || start < 0 || start % size !== 0 || !Number.isSafeInteger(start + size)) {
      throw new Error('Kelompok Binded Qty tidak valid. Awal kelompok harus bilangan bulat nonnegatif dan kelipatan 10 atau 100.');
    }
    return { type: 'bucket', size: size, min: start, maxExclusive: start + size,
      token: 'bucket:' + size + ':' + start };
  }

  throw new Error('Filter Binded Qty tidak valid. Pilih ulang rentang atau kelompok.');
}

function bindedFilterMatches_(filter, bindedValue) {
  if (!filter || filter.type === 'all') return true;
  const binded = numberValue_(bindedValue);
  if (filter.type === 'range') return binded >= filter.min && binded <= filter.max;
  if (filter.type === 'bucket') return binded >= filter.min && binded < filter.maxExclusive;
  return true;
}

/** Apply the checklist tab filter. Invalid filters are normalized before calling. */
function checklistFilterMatches_(filter, isChecked) {
  if (filter === 'all') return true;
  if (filter === 'done') return Boolean(isChecked);
  return !isChecked;
}

/** Persist a checkbox separately from imported CSV rows, keyed by task ID. */
function setChecklist_(payload, session) {
  const taskId = String(payload && payload.taskId || '').trim();
  const checked = payload && payload.checked;
  if (!taskId) throw new Error('Cache Order Task wajib diisi.');
  if (typeof checked !== 'boolean') throw new Error('Nilai checklist tidak valid.');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheets = ensureSchema_();
    const exists = sheetHasTaskId_(sheets.orders, taskId) || sheetHasTaskId_(sheets.manualOrders, taskId);
    if (!exists) throw new Error('Task tidak ditemukan di CacheOrders maupun ManualOrders. Muat ulang daftar task.');

    if (session && session.role === 'runner') {
      const order = findOrder_(sheets, taskId);
      const runnerArea = String(session.area || '').trim().toUpperCase();
      const staging = String(order && order.staging || '').trim().toUpperCase();
      const inArea = Boolean(runnerArea && staging && (staging === runnerArea || staging.indexOf(runnerArea) === 0));
      const assigned = readAssignments_(sheets.assignments)[taskId];
      const assignedToRunner = Boolean(assigned && String(assigned.opsId || '').trim().toUpperCase() === String(session.opsId || '').trim().toUpperCase());
      if (!inArea && !assignedToRunner) throw new Error('Task ini di luar area Anda dan bukan tugas dari PIC untuk Anda.');
    }

    const checklistSheet = sheets.checklist;
    const checker = session && session.role === 'runner' ? session.name : resolveCheckerName_(payload.checkerName);
    const safeChecker = /^[=+\-@]/.test(checker) ? "'" + checker : checker;
    const lastRow = checklistSheet.getLastRow();
    ensureSheetDimensions_(checklistSheet, Math.max(2, lastRow + 1), CHECKLIST_HEADERS.length);
    const now = formatNowWib_(new Date());
    if (lastRow >= 2) {
      const saved = checklistSheet.getRange(2, 1, lastRow - 1, CHECKLIST_HEADERS.length).getValues();
      for (let i = 0; i < saved.length; i++) {
        if (String(saved[i][0] || '').trim() === taskId) {
          checklistSheet.getRange(i + 2, 2).setValue(checked);
          checklistSheet.getRange(i + 2, 3).setNumberFormat('@').setValue(now);
          checklistSheet.getRange(i + 2, 4).setNumberFormat('@').setValue(safeChecker);
          invalidateDashboardCache_();
          return { taskId: taskId, checked: checked, updatedAt: now, checkedBy: checker };
        }
      }
    }

    checklistSheet.appendRow([taskId, checked, now, safeChecker]);
    checklistSheet.getRange(checklistSheet.getLastRow(), 3).setNumberFormat('@');
    checklistSheet.getRange(checklistSheet.getLastRow(), 4).setNumberFormat('@');
    invalidateDashboardCache_();
    return { taskId: taskId, checked: checked, updatedAt: now, checkedBy: checker };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Checker identity. The app sends the name typed by the operator because a
 * web app with anonymous access returns an empty active-user email. Fall back
 * to the signed-in Google email, then to a clear placeholder.
 */
function resolveCheckerName_(suppliedName) {
  const name = String(suppliedName || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (name) return name;
  try {
    const email = Session.getActiveUser().getEmail();
    if (email) return String(email).slice(0, 200);
  } catch (error) {}
  return 'Tidak diketahui';
}

/** Validate and replace imported orders; the Checklist tab is never cleared. */
function importCsv_(payload, session) {
  if (!session || session.role !== 'pic') throw new Error('Hanya PIC yang dapat mengunggah CSV.');
  const filename = String(payload && payload.filename || 'cache-orders.csv')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').slice(0, 120);
  let csvText = payload && typeof payload.content === 'string' ? payload.content : '';
  if (!csvText) throw new Error('File CSV kosong atau tidak terbaca.');
  if (csvText.length > APP_CONFIG.maxCsvChars) {
    throw new Error('CSV terlalu besar. Maksimum file sekitar 2 MB.');
  }
  csvText = csvText.replace(/^\uFEFF/, '');

  const importResult = parseAndValidateCsv_(csvText);
  const duplicateRowsSkipped = importResult.duplicateRowsSkipped;
  const now = new Date();
  const hhmm = Utilities.formatDate(now, APP_CONFIG.timeZone, 'HHmm');
  const applyH1 = shouldApplyH1_(hhmm);
  const h1Date = applyH1 ? previousWibDate_(now) : '';
  const importedAt = formatNowWib_(now);

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheets = ensureSchema_();
    const ordersSheet = sheets.orders;
    const oldLastRow = ordersSheet.getLastRow();
    const rows = importResult.rows.map(function (record) { return record.values; });
    const lastNewRow = 1 + rows.length;
    ensureSheetDimensions_(ordersSheet, lastNewRow, ORDER_HEADERS.length);

    // Keep the imported CSV cells as text except the three quantity columns.
    // Text cells beginning with formula operators are prefixed with an apostrophe
    // during parsing to prevent spreadsheet-formula injection.
    if (rows.length) {
      ordersSheet.getRange(2, 1, rows.length, ORDER_HEADERS.length).setNumberFormat('@');
      ordersSheet.getRange(2, 2, rows.length, 3).setNumberFormat('0');
      ordersSheet.getRange(2, 1, rows.length, ORDER_HEADERS.length).setValues(rows);
    }
    if (oldLastRow > lastNewRow) {
      ordersSheet.getRange(lastNewRow + 1, 1, oldLastRow - lastNewRow, ORDER_HEADERS.length).clearContent();
    }

    ensureSheetDimensions_(sheets.importLog, sheets.importLog.getLastRow() + 1, IMPORT_LOG_HEADERS.length);
    sheets.importLog.appendRow([importedAt, safeSheetText_(filename), rows.length, applyH1, h1Date]);
    const logLastRow = sheets.importLog.getLastRow();
    sheets.importLog.getRange(logLastRow, 1, 1, 2).setNumberFormat('@');
    sheets.importLog.getRange(logLastRow, 3).setNumberFormat('0');
    sheets.importLog.getRange(logLastRow, 5).setNumberFormat('@');

    invalidateDashboardCache_();

    return {
      filename: filename,
      rowsImported: rows.length,
      duplicateRowsSkipped: duplicateRowsSkipped,
      importedAt: importedAt,
      h1Applied: applyH1,
      h1Date: h1Date
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Parse the CSV. Duplicate Cache Order Task IDs inside one CSV file are
 * ignored: the first importable row wins and the later duplicates are counted.
 */
function parseAndValidateCsv_(csvText) {
  let parsed;
  try {
    parsed = Utilities.parseCsv(csvText);
  } catch (error) {
    throw new Error('Format CSV tidak valid atau gagal dibaca.');
  }
  if (!parsed || parsed.length < 2) throw new Error('CSV harus berisi header dan minimal satu baris task.');

  const header = parsed[0].map(function (cell) {
    return String(cell || '').replace(/^\uFEFF/, '').trim().toLowerCase();
  });
  const indexes = {};
  header.forEach(function (name, index) { if (name) indexes[name] = index; });
  const missing = ORDER_HEADERS.filter(function (name) {
    return indexes[name.toLowerCase()] === undefined;
  });
  if (missing.length) throw new Error('Kolom CSV belum sesuai. Kolom wajib tidak ditemukan: ' + missing.join(', '));

  const seen = Object.create(null);
  const output = [];
  let nonBlankSourceRows = 0;
  let duplicateRowsSkipped = 0;
  for (let r = 1; r < parsed.length; r++) {
    const source = parsed[r] || [];
    const allBlank = source.every(function (cell) { return String(cell || '').trim() === ''; });
    if (allBlank) continue;
    nonBlankSourceRows++;
    const get = function (name) {
      const value = source[indexes[name.toLowerCase()]];
      return String(value === undefined || value === null ? '' : value).trim();
    };

    const id = get('Cache Order Task');
    if (!id) throw new Error('Cache Order Task kosong pada baris CSV ' + (r + 1) + '.');
    if (id.length > 120) throw new Error('Cache Order Task terlalu panjang pada baris CSV ' + (r + 1) + '.');

    const total = parseNonNegativeInteger_(get('Total Order Quantity'), 'Total Order Quantity', r + 1);
    const binded = parseNonNegativeInteger_(get('Binded Order Quantity'), 'Binded Order Quantity', r + 1);
    const rts = parseNonNegativeInteger_(get('RTS Order Quantity'), 'RTS Order Quantity', r + 1);
    const createTime = get('Create Time');
    const completeTime = get('Complete Time');
    if (completeTime && !/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(completeTime)) {
      throw new Error('Format Complete Time tidak dikenali pada baris CSV ' + (r + 1) + '.');
    }

    // Rows with Binded 0-5 are validated but not written to CacheOrders.
    if (binded <= APP_CONFIG.minBindedExclusive) continue;

    const duplicateKey = id.toUpperCase();
    if (seen[duplicateKey]) {
      duplicateRowsSkipped++;
      continue;
    }
    seen[duplicateKey] = true;

    const values = [
      safeSheetText_(id),
      total,
      binded,
      rts,
      safeSheetText_(get('Staging Area Name')),
      safeSheetText_(get('Operator')),
      safeSheetText_(createTime),
      safeSheetText_(completeTime),
      safeSheetText_(get('Status')),
      safeSheetText_(get('Task Remark'))
    ];
    output.push({ values: values });
    if (output.length > APP_CONFIG.maxDataRows) {
      throw new Error('CSV melebihi batas 50.000 baris task.');
    }
  }
  if (!nonBlankSourceRows) throw new Error('Tidak ada baris task yang dapat diimpor.');
  return { rows: output, duplicateRowsSkipped: duplicateRowsSkipped };
}

function parseNonNegativeInteger_(value, fieldName, rowNumber) {
  const text = String(value || '').trim();
  if (!text) return 0;
  if (!/^\d+$/.test(text)) {
    throw new Error(fieldName + ' harus berupa angka bulat nonnegatif pada baris CSV ' + rowNumber + '.');
  }
  const number = Number(text);
  if (!Number.isSafeInteger(number)) throw new Error(fieldName + ' di luar batas angka pada baris CSV ' + rowNumber + '.');
  return number;
}

function safeSheetText_(value) {
  const text = String(value === null || value === undefined ? '' : value);
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

function readOrders_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  // Menggunakan getValues() alih-alih getDisplayValues() untuk membaca header (3x lebih cepat)
  const headers = sheet.getRange(1, 1, 1, ORDER_HEADERS.length).getValues()[0]
    .map(function (value) { return String(value || '').trim().toLowerCase(); });
  const index = {};
  headers.forEach(function (name, i) { index[name] = i; });
  const missing = ORDER_HEADERS.filter(function (name) { return index[name.toLowerCase()] === undefined; });
  if (missing.length) throw new Error('Header tab CacheOrders berubah. Jalankan setupBackend() dan pulihkan header yang sesuai.');

  const values = sheet.getRange(2, 1, lastRow - 1, ORDER_HEADERS.length).getValues();
  const output = [];
  values.forEach(function (row, sourceIndex) {
    const id = String(row[index['cache order task']] || '').trim();
    if (!id) return;
    const remark = String(row[index['task remark']] || '').trim();
    const operatorRaw = String(row[index['operator']] || '').trim();
    output.push({
      id: id,
      total: numberValue_(row[index['total order quantity']]),
      binded: numberValue_(row[index['binded order quantity']]),
      rts: numberValue_(row[index['rts order quantity']]),
      staging: String(row[index['staging area name']] || '').trim(),
      operator: operatorRaw.replace(/^\[[^\]]+\]\s*/, ''),
      createTime: dateTimeText_(row[index['create time']]),
      completeTime: dateTimeText_(row[index['complete time']]),
      completeDate: datePart_(row[index['complete time']]),
      status: String(row[index['status']] || '').trim(),
      remark: remark,
      categories: classifyCategories_(remark),
      sourceIndex: sourceIndex
    });
  });
  return output;
}

function mergeManualOrders_(importedOrders, manualOrders) {
  const manualIds = Object.create(null);
  manualOrders.forEach(function (order) {
    const key = String(order.id || '').trim().toUpperCase();
    if (!key) return;
    if (manualIds[key]) throw new Error('Cache Order Task duplikat pada tab ManualOrders: ' + order.id + '.');
    manualIds[key] = true;
  });

  // A ManualOrders row replaces its matching imported CSV row; otherwise it is
  // appended as a standalone manual task. Keep CSV order first for stable ties.
  const csvOrders = importedOrders.filter(function (order) {
    return !manualIds[String(order.id || '').trim().toUpperCase()];
  });
  const allOrders = csvOrders.concat(manualOrders);
  allOrders.forEach(function (order, index) { order.sourceIndex = index; });
  return {
    csvOrders: csvOrders,
    manualOrders: manualOrders.slice(),
    allOrders: allOrders
  };
}

function sheetHasTaskId_(sheet, taskId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  // Menggunakan getValues() alih-alih getDisplayValues() agar lebih cepat
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  return ids.some(function (row) { return String(row[0] || '').trim() === taskId; });
}

function readChecklistMap_(sheet) {
  const map = Object.create(null);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;
  const rows = sheet.getRange(2, 1, lastRow - 1, CHECKLIST_HEADERS.length).getValues();
  rows.forEach(function (row) {
    const id = String(row[0] || '').trim();
    if (!id) return;
    map[id] = {
      checked: booleanValue_(row[1]),
      updatedAt: dateTimeText_(row[2]),
      checkedBy: String(row[3] || '').trim()
    };
  });
  return map;
}

function readLastImport_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const row = sheet.getRange(lastRow, 1, 1, IMPORT_LOG_HEADERS.length).getValues()[0];
  if (!String(row[0] || '').trim()) return null;
  return {
    importedAt: dateTimeText_(row[0]),
    filename: String(row[1] || ''),
    rowsImported: numberValue_(row[2]),
    h1Applied: booleanValue_(row[3]),
    h1Date: String(row[4] || '').trim()
  };
}

function ensureSchema_() {
  const spreadsheet = SpreadsheetApp.openById(APP_CONFIG.spreadsheetId);
  return {
    orders: ensureSheetWithHeaders_(spreadsheet, APP_CONFIG.orderSheet, ORDER_HEADERS),
    manualOrders: ensureSheetWithHeaders_(spreadsheet, APP_CONFIG.manualOrderSheet, ORDER_HEADERS),
    checklist: ensureChecklistSheet_(spreadsheet),
    importLog: ensureSheetWithHeaders_(spreadsheet, APP_CONFIG.importLogSheet, IMPORT_LOG_HEADERS),
    petugas: ensurePetugasSheet_(spreadsheet),
    assignments: ensureSheetWithHeaders_(spreadsheet, APP_CONFIG.assignmentSheet, ASSIGNMENT_HEADERS),
    history: ensureSheetWithHeaders_(spreadsheet, APP_CONFIG.historySheet, HISTORY_HEADERS)
  };
}

function ensureChecklistSheet_(spreadsheet) {
  const sheetName = APP_CONFIG.checklistSheet;
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) return ensureSheetWithHeaders_(spreadsheet, sheetName, CHECKLIST_HEADERS);

  ensureSheetDimensions_(sheet, Math.max(1, sheet.getLastRow()), CHECKLIST_HEADERS.length);
  const existing = sheet.getRange(1, 1, 1, CHECKLIST_HEADERS.length).getValues()[0];
  const emptyHeader = existing.every(function (value) { return String(value || '').trim() === ''; });
  if (emptyHeader) return ensureSheetWithHeaders_(spreadsheet, sheetName, CHECKLIST_HEADERS);

  const normalized = existing.map(function (value) { return String(value || '').trim().toLowerCase(); });
  const baseExpected = CHECKLIST_HEADERS.slice(0, 3).map(function (value) { return value.toLowerCase(); });
  if (normalized.slice(0, 3).join('\u001f') !== baseExpected.join('\u001f')) {
    throw new Error('Header tab ' + sheetName + ' tidak sesuai. Data tidak diubah; periksa baris pertama tab tersebut.');
  }

  // Older sheets have 3 columns. Add "Diperiksa Oleh" without changing old data.
  const checkerHeader = CHECKLIST_HEADERS[3].toLowerCase();
  if (!normalized[3]) {
    sheet.getRange(1, 4).setValue(CHECKLIST_HEADERS[3]).setFontWeight('bold').setBackground('#eaf7ef');
  } else if (normalized[3] !== checkerHeader) {
    throw new Error('Header kolom ke-4 tab ' + sheetName + ' harus "' + CHECKLIST_HEADERS[3] + '". Data tidak diubah.');
  }
  if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
  return sheet;
}

/** Petugas sheet: accepts the old "Operator" header and renames it to "PIC". */
function ensurePetugasSheet_(spreadsheet) {
  const sheetName = APP_CONFIG.petugasSheet;
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  const rowCount = sheet.getLastRow();
  let existing = [];
  if (rowCount >= 1) existing = sheet.getRange(1, 1, 1, PETUGAS_HEADERS.length).getValues()[0];
  const emptyHeader = existing.length === 0 || existing.every(function (value) { return String(value || '').trim() === ''; });
  if (emptyHeader) {
    sheet.getRange(1, 1, 1, PETUGAS_HEADERS.length).setValues([PETUGAS_HEADERS]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, PETUGAS_HEADERS.length).setFontWeight('bold').setBackground('#eaf7ef');
    return sheet;
  }
  const normalized = existing.map(function (value) { return String(value || '').trim().toLowerCase(); });
  const expected = PETUGAS_HEADERS.map(function (value) { return value.toLowerCase(); });
  if (normalized.join('\u001f') === expected.join('\u001f')) {
    if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
    return sheet;
  }
  const legacy = expected.slice();
  legacy[3] = 'operator';
  if (normalized.join('\u001f') === legacy.join('\u001f')) {
    sheet.getRange(1, 4).setValue(PETUGAS_HEADERS[3]);
    if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
    return sheet;
  }
  throw new Error('Header tab ' + sheetName + ' tidak sesuai. Data tidak diubah; periksa baris pertama tab tersebut.');
}

function ensureSheetWithHeaders_(spreadsheet, sheetName, headers) {
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) sheet = spreadsheet.insertSheet(sheetName);
  const rowCount = sheet.getLastRow();
  let existing = [];
  if (rowCount >= 1) existing = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  const emptyHeader = existing.length === 0 || existing.every(function (value) { return String(value || '').trim() === ''; });
  if (emptyHeader) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#eaf7ef');
  } else {
    const normalized = existing.map(function (value) { return String(value || '').trim().toLowerCase(); });
    const expected = headers.map(function (value) { return value.toLowerCase(); });
    if (normalized.join('\u001f') !== expected.join('\u001f')) {
      throw new Error('Header tab ' + sheetName + ' tidak sesuai. Data tidak diubah; periksa baris pertama tab tersebut.');
    }
    if (sheet.getFrozenRows() < 1) sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureSheetDimensions_(sheet, requiredRows, requiredColumns) {
  const maxRows = sheet.getMaxRows();
  if (maxRows < requiredRows) sheet.insertRowsAfter(maxRows, requiredRows - maxRows);
  const maxColumns = sheet.getMaxColumns();
  if (maxColumns < requiredColumns) sheet.insertColumnsAfter(maxColumns, requiredColumns - maxColumns);
}

/**
 * Category rules are based on the Task Remark values seen in CacheOrders
 * (BULKY/BULLKY/BULLY/BULKIY/BULKU/BULLKY, LIQUID, TIPIS, PAKET TIPIS, KACA,
 * KAACCAA, AL QURAN, AL-QURAN, ALQUR'AN, regular).
 * Repeated letters are collapsed first (KAACCAA -> KACA, BULLKY -> BULKY).
 * Fuzzy matching (1 edit / transposition) only applies to targets of 5+ letters,
 * so a 4-letter remark such as "KATA" no longer matches "KACA".
 */
function classifyCategories_(remark) {
  const normalizedRemark = String(remark || '').trim().toLowerCase();
  if (!normalizedRemark || normalizedRemark === 'blank') return ['Reguler'];
  const rawTokens = normalizedRemark.match(/[a-z]+/g) || [];
  const tokens = rawTokens.map(function (token) { return collapseRepeatedLetters_(token); });
  const categories = [];
  if (tokens.some(function (token) {
    return token === 'tipis' || (token.length >= 5 && editDistanceAtMostOne_(token, 'tipis'));
  })) categories.push('Paket Tipis');
  if (tokens.some(function (token) {
    return token === 'bul' || token.indexOf('bulk') === 0 ||
      (token.length >= 4 && (editDistanceAtMostOne_(token, 'bulk') || editDistanceAtMostOne_(token, 'bulky')));
  })) categories.push('Bulky');
  if (tokens.some(function (token) {
    return token === 'liquid' || (token.length >= 6 && editDistanceAtMostOne_(token, 'liquid'));
  })) categories.push('Liquid');

  if (tokens.some(function (token) { return isApproximateToken_(token, 'mesin'); })) categories.push('MESIN');
  if (tokens.some(function (token) { return isApproximateToken_(token, 'kaca'); })) categories.push('KACA');
  if (remarkHasApproximateAlQuran_(remark)) categories.push("AL QUR'AN");
  return categories;
}

function collapseRepeatedLetters_(token) {
  return String(token || '').toLowerCase().replace(/([a-z])\1+/g, '$1');
}

function isApproximateToken_(value, target) {
  const token = String(value || '').toLowerCase();
  const expected = String(target || '').toLowerCase();
  if (!token || !expected) return false;
  if (token === expected) return true;
  if (expected.length < 5) return false;
  if (editDistanceAtMostOne_(token, expected)) return true;

  if (token.length !== expected.length) return false;
  for (let i = 0; i < token.length - 1; i++) {
    if (token.charAt(i) === expected.charAt(i)) continue;
    return token.charAt(i) === expected.charAt(i + 1) &&
      token.charAt(i + 1) === expected.charAt(i) &&
      token.slice(i + 2) === expected.slice(i + 2);
  }
  return false;
}

function normalizeRemarkWords_(remark) {
  return String(remark || '').toLowerCase()
    .replace(/[\u2018\u2019\u201B\u2032\u02BC\uFF07]/g, "'")
    .replace(/([a-z])'([a-z])/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function remarkHasApproximateAlQuran_(remark) {
  const words = normalizeRemarkWords_(remark).split(' ').filter(Boolean)
    .map(function (word) { return collapseRepeatedLetters_(word); });
  for (let i = 0; i < words.length; i++) {
    if (isApproximateToken_(words[i], 'alquran')) return true;
    if (words[i] === 'al' && i + 1 < words.length && isApproximateToken_(words[i + 1], 'quran')) return true;
  }
  return false;
}

function editDistanceAtMostOne_(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let previous = [];
  for (let j = 0; j <= b.length; j++) previous[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMinimum = current[0];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1,
        previous[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      rowMinimum = Math.min(rowMinimum, current[j]);
    }
    if (rowMinimum > 1) return false;
    previous = current;
  }
  return previous[b.length] <= 1;
}

function shouldApplyH1_(hhmm) {
  const time = String(hhmm || '');
  return /^\d{4}$/.test(time) && time >= '0001' && time <= '1200';
}

function previousWibDate_(date) {
  const today = Utilities.formatDate(date, APP_CONFIG.timeZone, 'yyyy-MM-dd');
  const parts = today.split('-').map(Number);
  const previousUtc = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]) - 24 * 60 * 60 * 1000);
  return Utilities.formatDate(previousUtc, 'UTC', 'yyyy-MM-dd');
}

function datePart_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.timeZone, 'yyyy-MM-dd');
  }
  const text = String(value || '').trim();
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/);
  if (match) return validIsoDate_(Number(match[1]), Number(match[2]), Number(match[3]));

  match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:$|[ T])/);
  if (match) return validIsoDate_(Number(match[3]), Number(match[2]), Number(match[1]));
  return '';
}

function validIsoDate_(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return '';
  return year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

function pad2_(value) {
  return String(value || '').padStart(2, '0');
}

/** Return "yyyy-MM-dd HH:mm:ss" text with zero-padded hour/minute/second. */
function normalizeWibTimestampText_(value) {
  const text = String(value === null || value === undefined ? '' : value).trim();
  const match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (!match) return text;
  return match[1] + '-' + pad2_(match[2]) + '-' + pad2_(match[3]) + ' ' +
    pad2_(match[4]) + ':' + pad2_(match[5]) + ':' + pad2_(match[6] || '0');
}

function dateTimeText_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, APP_CONFIG.timeZone, 'yyyy-MM-dd HH:mm:ss');
  }
  return normalizeWibTimestampText_(value);
}

function formatNowWib_(date) {
  return Utilities.formatDate(date, APP_CONFIG.timeZone, 'yyyy-MM-dd HH:mm:ss');
}

function numberValue_(value) {
  if (typeof value === 'number' && isFinite(value)) return value;
  const parsed = Number(String(value || '').replace(/,/g, '').trim());
  return isFinite(parsed) ? parsed : 0;
}

function booleanValue_(value) {
  if (value === true || value === 1) return true;
  const text = String(value || '').trim().toLowerCase();
  return text === 'true' || text === 'yes' || text === '1';
}

function parseRequestPayload_(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    throw new Error('Data permintaan tidak dapat dibaca.');
  }
}

/** ---------- Peran, sesi, roster, dan pembagian tugas ---------- */
function authError_(message) {
  const error = new Error(message);
  error.authCode = 'AUTH';
  return error;
}

function normalizePersonName_(value) {
  return String(value || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function createSession_(data) {
  const token = (Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '')).slice(0, 48);
  CacheService.getScriptCache().put('sess:' + token, JSON.stringify(data), APP_CONFIG.sessionTtlSeconds);
  return token;
}

function requireSession_(token) {
  const clean = String(token || '').trim();
  if (!clean || !/^[A-Za-z0-9]{20,80}$/.test(clean)) throw authError_('Sesi berakhir. Silakan masuk lagi.');
  let raw = '';
  try { raw = CacheService.getScriptCache().get('sess:' + clean) || ''; } catch (error) { raw = ''; }
  let session = null;
  try { session = raw ? JSON.parse(raw) : null; } catch (error) { session = null; }
  if (!session || !session.role) throw authError_('Sesi berakhir. Silakan masuk lagi.');
  return session;
}

function loginRunner_(payload) {
  const opsId = String(payload && payload.opsId || '').trim().toUpperCase().slice(0, 40);
  const name = normalizePersonName_(payload && payload.name);
  if (!opsId || !name) throw new Error('Isi OPS ID dan nama terlebih dahulu.');
  const sheets = ensureSchema_();
  const petugas = readPetugas_(sheets.petugas);
  const person = petugas.find(function (p) {
    return String(p.opsId || '').trim().toUpperCase() === opsId && String(p.name || '').trim().toLowerCase() === name.toLowerCase();
  });
  if (!person) throw new Error('OPS ID dan nama tidak cocok dengan tab Petugas. Periksa ejaan atau hubungi PIC.');
  if (!person.area) throw new Error('Staging Area runner belum diisi di tab Petugas. Hubungi PIC.');
  const session = { role: 'runner', opsId: person.opsId, name: person.name, area: person.area, operators: person.operators };
  return {
    token: createSession_(session),
    user: { role: 'runner', opsId: person.opsId, name: person.name, area: person.area, operators: person.operators }
  };
}

function loginPic_(payload) {
  const supplied = String(payload && payload.password || '').slice(0, 200);
  if (!supplied) throw new Error('Isi password PIC terlebih dahulu.');
  const stored = String(PropertiesService.getScriptProperties().getProperty('PIC_PASSWORD') || '');
  if (!stored) throw new Error('Password PIC belum diatur. Jalankan setupBackend() atau setPicPassword() di Apps Script.');
  if (supplied !== stored) throw new Error('Password PIC salah.');
  const session = { role: 'pic', opsId: '', name: 'PIC Shift', area: '' };
  return { token: createSession_(session), user: { role: 'pic', opsId: '', name: session.name, area: '' } };
}

function splitOperators_(value) {
  return String(value || '').split(/[,;/]+/).map(function (part) { return part.trim(); }).filter(Boolean);
}

function readPetugas_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, PETUGAS_HEADERS.length).getValues();
  const people = [];
  rows.forEach(function (row) {
    const opsId = String(row[0] || '').trim();
    const name = String(row[1] || '').trim();
    if (!opsId || !name) return;
    people.push({ opsId: opsId, name: name, area: String(row[2] || '').trim().toUpperCase(), operators: splitOperators_(row[3]) });
  });
  return people;
}

function readAssignmentsWithRows_(sheet) {
  const map = Object.create(null);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;
  const rows = sheet.getRange(2, 1, lastRow - 1, ASSIGNMENT_HEADERS.length).getValues();
  rows.forEach(function (row, index) {
    const id = String(row[0] || '').trim();
    if (!id) return;
    map[id] = {
      row: index + 2,
      opsId: String(row[1] || '').trim(),
      name: String(row[2] || '').trim(),
      deadline: String(row[3] || '').trim(),
      by: String(row[4] || '').trim(),
      at: dateTimeText_(row[5])
    };
  });
  return map;
}

function readAssignments_(sheet) {
  const withRows = readAssignmentsWithRows_(sheet);
  const map = Object.create(null);
  Object.keys(withRows).forEach(function (id) {
    map[id] = { opsId: withRows[id].opsId, name: withRows[id].name, deadline: withRows[id].deadline, by: withRows[id].by, at: withRows[id].at };
  });
  return map;
}

function readHistory_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const startRow = Math.max(2, lastRow - APP_CONFIG.historyLimit + 1);
  const count = lastRow - startRow + 1;
  const rows = sheet.getRange(startRow, 1, count, HISTORY_HEADERS.length).getValues();
  const output = [];
  rows.forEach(function (row) {
    const time = dateTimeText_(row[0]);
    const runner = String(row[3] || '').trim();
    if (!time && !runner) return;
    const ids = String(row[7] || '').split(',').map(function (id) { return id.trim(); }).filter(Boolean);
    output.push({
      time: time,
      by: String(row[1] || '').trim(),
      area: String(row[2] || '').trim(),
      runner: runner,
      count: numberValue_(row[4]) || ids.length,
      mode: String(row[5] || '').trim(),
      deadline: String(row[6] || '').trim(),
      opsId: String(row[8] || '').trim(),
      ids: ids
    });
  });
  return output.reverse();
}

function findOrder_(sheets, taskId) {
  const sources = [sheets.orders, sheets.manualOrders];
  for (let s = 0; s < sources.length; s++) {
    const sheet = sources[s];
    const lastRow = sheet.getLastRow();
    if (lastRow < 2) continue;
    const values = sheet.getRange(2, 1, lastRow - 1, ORDER_HEADERS.length).getValues();
    for (let i = 0; i < values.length; i++) {
      if (String(values[i][0] || '').trim() === taskId) {
        return {
          id: taskId,
          binded: numberValue_(values[i][2]),
          staging: String(values[i][4] || '').trim(),
          operator: String(values[i][5] || '').trim()
        };
      }
    }
  }
  return null;
}

function normalizeDeadline_(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error('Format batas waktu tidak valid. Gunakan JJ:MM.');
  return text;
}

/** Open tasks for one staging area, used by the PIC Tugas PIC panel. */
function getStagingTasks_(payload, session) {
  if (!session || session.role !== 'pic') throw authError_('Hanya PIC yang dapat membagikan tugas.');
  const staging = String(payload && payload.stagingArea || '').trim().slice(0, 120);
  if (!staging) throw new Error('Pilih staging area terlebih dahulu.');
  const sheets = ensureSchema_();
  const merged = mergeManualOrders_(readOrders_(sheets.orders), readOrders_(sheets.manualOrders));
  const checklist = readChecklistMap_(sheets.checklist);
  const assignments = readAssignments_(sheets.assignments);
  const key = staging.toLowerCase();
  const tasks = merged.allOrders.filter(function (order) {
    return String(order.staging || '').trim().toLowerCase() === key && !isOrderChecked_(checklist, order.id);
  }).map(function (order) {
    const assigned = assignments[order.id];
    return {
      id: order.id,
      binded: order.binded,
      operator: order.operator,
      assignedTo: assigned ? assigned.name : '',
      opsId: assigned ? assigned.opsId : '',
      deadline: assigned ? assigned.deadline : ''
    };
  }).sort(function (a, b) { return a.id.localeCompare(b.id, 'id'); });
  return { stagingArea: staging, tasks: tasks.slice(0, 500), truncated: tasks.length > 500 };
}

/** PIC assigns one or more groups of open tasks to runners. */
function assignTasks_(payload, session) {
  if (!session || session.role !== 'pic') throw authError_('Hanya PIC yang dapat membagikan tugas.');
  const staging = String(payload && payload.stagingArea || '').trim().slice(0, 120);
  if (!staging) throw new Error('Pilih staging area terlebih dahulu.');
  const mode = String(payload && payload.mode || 'Pilih sebagian').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 60) || 'Pilih sebagian';
  const deadline = normalizeDeadline_(payload && payload.deadline);
  const groups = Array.isArray(payload && payload.groups) ? payload.groups : [];
  if (!groups.length) throw new Error('Tidak ada tugas yang dipilih.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheets = ensureSchema_();
    const petugas = readPetugas_(sheets.petugas);
    if (!petugas.length) throw new Error('Tab Petugas masih kosong. Tambah runner lewat menu PIC atau isi tab Petugas terlebih dahulu.');
    const merged = mergeManualOrders_(readOrders_(sheets.orders), readOrders_(sheets.manualOrders));
    const byId = Object.create(null);
    merged.allOrders.forEach(function (order) { byId[order.id] = order; });
    const checklist = readChecklistMap_(sheets.checklist);
    const stagingKey = staging.toLowerCase();
    const cleanGroups = [];
    const seenIds = Object.create(null);

    groups.forEach(function (group) {
      const runnerName = normalizePersonName_(group && group.runnerName);
      const runnerOpsId = String(group && group.runnerOpsId || '').trim().toUpperCase();
      const person = petugas.find(function (p) {
        return runnerOpsId ? String(p.opsId || '').trim().toUpperCase() === runnerOpsId : String(p.name || '').trim().toLowerCase() === runnerName.toLowerCase();
      });
      if (!person) throw new Error('Runner tidak ditemukan di tab Petugas: ' + (runnerName || runnerOpsId || '-'));
      const ids = [];
      (Array.isArray(group && group.ids) ? group.ids : []).forEach(function (rawId) {
        const id = String(rawId || '').trim();
        if (!id || seenIds[id]) return;
        const order = byId[id];
        if (!order) throw new Error('Task tidak ditemukan: ' + id);
        if (String(order.staging || '').trim().toLowerCase() !== stagingKey) throw new Error('Task ' + id + ' tidak ada di staging ' + staging + '.');
        if (isOrderChecked_(checklist, id)) throw new Error('Task ' + id + ' sudah selesai dan tidak bisa dibagikan.');
        seenIds[id] = true;
        ids.push(id);
      });
      if (ids.length) cleanGroups.push({ name: person.name, opsId: person.opsId, ids: ids });
    });
    if (!cleanGroups.length) throw new Error('Centang minimal satu task.');

    const assignmentSheet = sheets.assignments;
    const existing = readAssignmentsWithRows_(assignmentSheet);
    const now = formatNowWib_(new Date());
    const appended = [];
    cleanGroups.forEach(function (group) {
      group.ids.forEach(function (id) {
        const row = [id, group.opsId, group.name, deadline, session.name, now];
        if (existing[id] && existing[id].row) {
          assignmentSheet.getRange(existing[id].row, 1, 1, ASSIGNMENT_HEADERS.length).setNumberFormat('@').setValues([row]);
        } else {
          appended.push(row);
        }
      });
    });
    if (appended.length) {
      const start = assignmentSheet.getLastRow() + 1;
      ensureSheetDimensions_(assignmentSheet, start + appended.length - 1, ASSIGNMENT_HEADERS.length);
      assignmentSheet.getRange(start, 1, appended.length, ASSIGNMENT_HEADERS.length).setNumberFormat('@').setValues(appended);
    }

    const historySheet = sheets.history;
    const historyRows = cleanGroups.map(function (group) {
      return [now, session.name, staging, group.name, group.ids.length, mode, deadline, group.ids.join(', '), group.opsId];
    });
    const historyStart = historySheet.getLastRow() + 1;
    ensureSheetDimensions_(historySheet, historyStart + historyRows.length - 1, HISTORY_HEADERS.length);
    historySheet.getRange(historyStart, 1, historyRows.length, HISTORY_HEADERS.length).setNumberFormat('@').setValues(historyRows);

    invalidateDashboardCache_();
    return {
      stagingArea: staging,
      deadline: deadline,
      mode: mode,
      assigned: cleanGroups.reduce(function (sum, group) { return sum + group.ids.length; }, 0),
      groups: cleanGroups.map(function (group) { return { runner: group.name, opsId: group.opsId, count: group.ids.length }; })
    };
  } finally {
    lock.releaseLock();
  }
}

/** PIC adds or edits one runner in the Petugas sheet. */
function savePetugas_(payload, session) {
  if (!session || session.role !== 'pic') throw authError_('Hanya PIC yang dapat mengubah daftar runner.');
  const opsId = String(payload && payload.opsId || '').trim().slice(0, 40);
  const name = normalizePersonName_(payload && payload.name);
  const area = String(payload && payload.area || '').trim().toUpperCase().slice(0, 40);
  const picList = splitOperators_(payload && payload.pic).map(function (part) { return part.slice(0, 60); });
  const originalOpsId = String(payload && payload.originalOpsId || '').trim().slice(0, 40);
  if (!opsId) throw new Error('Isi OPS ID runner.');
  if (!name) throw new Error('Isi nama runner.');
  if (!area) throw new Error('Isi staging area runner.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheets = ensureSchema_();
    const sheet = sheets.petugas;
    const lastRow = sheet.getLastRow();
    const rows = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, PETUGAS_HEADERS.length).getValues() : [];
    const key = opsId.toUpperCase();
    const originalKey = originalOpsId.toUpperCase();
    let targetRow = 0;
    let duplicate = false;
    rows.forEach(function (row, index) {
      const rowKey = String(row[0] || '').trim().toUpperCase();
      if (!rowKey) return;
      if (originalKey && rowKey === originalKey) targetRow = index + 2;
      if (rowKey === key && rowKey !== originalKey) duplicate = true;
    });
    if (duplicate) throw new Error('OPS ID ' + opsId + ' sudah ada di tab Petugas.');
    if (originalKey && !targetRow) throw new Error('Runner dengan OPS ID ' + originalOpsId + ' tidak ditemukan.');
    const rowValues = [opsId, name, area, picList.join(', ')];
    if (targetRow) {
      sheet.getRange(targetRow, 1, 1, PETUGAS_HEADERS.length).setNumberFormat('@').setValues([rowValues]);
    } else {
      const start = Math.max(2, sheet.getLastRow() + 1);
      ensureSheetDimensions_(sheet, start, PETUGAS_HEADERS.length);
      sheet.getRange(start, 1, 1, PETUGAS_HEADERS.length).setNumberFormat('@').setValues([rowValues]);
    }
    invalidateDashboardCache_();
    return { person: { opsId: opsId, name: name, area: area, pic: picList } };
  } finally {
    lock.releaseLock();
  }
}

/** PIC removes one runner from the Petugas sheet. */
function deletePetugas_(payload, session) {
  if (!session || session.role !== 'pic') throw authError_('Hanya PIC yang dapat mengubah daftar runner.');
  const opsId = String(payload && payload.opsId || '').trim().slice(0, 40);
  if (!opsId) throw new Error('Pilih runner yang akan dihapus.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheets = ensureSchema_();
    const sheet = sheets.petugas;
    const lastRow = sheet.getLastRow();
    const rows = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, PETUGAS_HEADERS.length).getValues() : [];
    const key = opsId.toUpperCase();
    let targetRow = 0;
    rows.forEach(function (row, index) {
      if (String(row[0] || '').trim().toUpperCase() === key) targetRow = index + 2;
    });
    if (!targetRow) throw new Error('Runner dengan OPS ID ' + opsId + ' tidak ditemukan.');
    sheet.deleteRow(targetRow);
    invalidateDashboardCache_();
    return { deleted: opsId };
  } finally {
    lock.releaseLock();
  }
}

function issueCsrfToken_() {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CacheService.getScriptCache().put('csrf:' + token, '1', APP_CONFIG.csrfTtlSeconds);
  return token;
}

function consumeCsrfToken_(token) {
  if (!/^[A-Za-z0-9-]{20,100}$/.test(token)) return false;
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const cache = CacheService.getScriptCache();
    const key = 'csrf:' + token;
    const value = cache.get(key);
    if (value !== '1') return false;
    cache.remove(key);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function safeRequestId_(value) {
  const text = String(value || '');
  return /^[A-Za-z0-9_-]{1,80}$/.test(text) ? text : 'invalid-request';
}

function frameResponse_(requestId, payload) {
  const message = safeJsonForScript_({
    app: 'cache-order-task',
    requestId: requestId,
    payload: payload
  });
  const targetOrigin = safeJsonForScript_(validatedParentOrigin_());
  const html = '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    '<script>window.top.postMessage(' + message + ',' + targetOrigin + ');</script>' +
    '<noscript>Permintaan selesai. Kembali ke aplikasi Cache Order Task.</noscript>' +
    '</body></html>';
  return HtmlService.createHtmlOutput(html)
    .setTitle('Cache Order Task response')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function validatedParentOrigin_() {
  const origin = String(APP_CONFIG.parentOrigin || '').trim();
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(origin) || origin.indexOf('YOUR_GITHUB_USERNAME') >= 0) {
    throw new Error('Konfigurasi parentOrigin belum diisi dengan origin HTTPS GitHub Pages yang tepat.');
  }
  return origin;
}

function safeJsonForScript_(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function publicErrorMessage_(error) {
  const message = error && error.message ? String(error.message) : 'Terjadi kesalahan saat memproses permintaan.';
  return message.slice(0, 300);
}
